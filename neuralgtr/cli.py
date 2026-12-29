"""Command-line entry point: ``neuralgtr <command>`` (or ``python -m neuralgtr``)."""

from __future__ import annotations

import argparse
import dataclasses
import json
import math
import os
import sys
from pathlib import Path

from .config import load_config, load_mix

# Names of the skill suites in neuralgtr/evals/skill_evals.py (kept here so `--help` doesn't import it;
# tests/evals/test_skill_evals.py checks they match).
SKILL_SUITE_NAMES = ["code", "math", "long-source", "helpers", "app-context", "language", "thinking", "lists", "agent"]


def _cmd_info(a):
    from neuralgtr.modeling.transformer import NeuralGTR

    cfg = load_config(a.config)
    m = NeuralGTR(cfg.model)
    print(f"{cfg.name}: {m.num_params() / 1e6:.2f}M params ({m.num_params(True) / 1e6:.2f}M non-embedding)")
    for k, v in vars(cfg.model).items():
        print(f"  {k}: {v}")


def _cmd_prepare(a):
    from neuralgtr.training.data import prepare_pretrain

    prepare_pretrain(load_config(a.config))


def _cmd_prepare_sft(a):
    from neuralgtr.training.data import prepare_sft

    prepare_sft(load_config(a.config))


def _cmd_export_sft(a):
    from neuralgtr.training.data import export_sft

    cfg = load_config(a.config)
    if a.model_id:
        # The id the identity answers use, e.g. a fine-tune of an open-weight model.
        cfg = dataclasses.replace(cfg, name=a.model_id)
    sft = {"identity_base_model": a.base_model} if a.base_model else {}
    if a.identity_examples is not None:
        sft["identity_examples"] = a.identity_examples
    if a.mix:
        cfg = dataclasses.replace(cfg, sft=load_mix(cfg.sft, a.mix))
        if not _mix_ready(cfg.sft):
            raise SystemExit("this mix has app rows: they need node and web/node_modules (cd web && npm ci)")
    if a.max_examples is not None:
        sft.update(max_examples=a.max_examples, sample_primary=True)
    if sft:
        cfg = dataclasses.replace(cfg, sft=dataclasses.replace(cfg.sft, **sft))
    export_sft(cfg, a.out)


def _mix_ready(s) -> bool:
    from neuralgtr.synthetic.app_prompts import available

    app = (s.grounded_long_examples, s.grounded_period_examples, s.research_examples, s.links_examples,
           s.app_context_examples, s.helper_examples, s.app_system_share, s.code_agent_examples,
           s.app_tool_examples)  # fmt: skip
    return not any(app) or available()


GENERAL_SUITE_NAMES = ["mmlu-pro", "gsm8k", "math500", "ifeval", "humaneval", "mbpp", "judge"]
OWN_SUITE_NAMES = ["behavior", "tools", "citations", "visuals", *SKILL_SUITE_NAMES]


def _suite_list(names: list[str]) -> list[str]:
    """Expand ``all`` (our own suites), ``general`` (the public benchmarks) and ``everything``."""
    out: list[str] = []
    for n in names:
        out += {"all": OWN_SUITE_NAMES, "general": GENERAL_SUITE_NAMES}.get(n) or (
            OWN_SUITE_NAMES + GENERAL_SUITE_NAMES if n == "everything" else [n]
        )
    return list(dict.fromkeys(out))


def _cmd_eval_chat(a):
    import json

    from neuralgtr.evals import suites as evals
    from neuralgtr.evals.evalgen import EVAL_SET_VERSION
    from neuralgtr.evals.general_evals import DEFAULT_LIMITS, RUNNERS, load_rows
    from neuralgtr.evals.skill_evals import SUITES as SKILL_SUITES
    from neuralgtr.evals.skill_evals import openai_ask
    from neuralgtr.evals.stats import ci, merge_samples
    from neuralgtr.evals.suites import GROUNDED_SAMPLING, openai_chat, openai_complete

    evals.WORKERS = a.concurrency
    temperature = a.temperature if a.temperature is not None else (0.7 if a.samples > 1 else 0.0)
    judge = openai_ask(a.judge_url, a.judge_model) if a.judge_url else None
    rows_cache: dict[str, list[dict]] = {}

    def suites_for(sample: int) -> dict:
        """Every suite's runner, with this sample's temperature and seed sent on every request."""
        extra = {"temperature": temperature, "seed": a.seed + sample} if a.samples > 1 or temperature else {}
        complete = openai_complete(a.url, a.model, a.max_tokens, extra=extra or None)
        base_ask = openai_ask(a.url, a.model)

        def ask(messages, max_tokens, more=None):
            return base_ask(messages, max_tokens, (more or {}) | extra)

        out = {
            "behavior": lambda: evals.run_chat_evals(complete),
            "tools": lambda: evals.run_tool_evals(openai_chat(a.url, a.model, max(a.max_tokens, 512), extra=extra)),
            "citations": lambda: evals.run_citation_evals(
                openai_complete(a.url, a.model, a.max_tokens, extra=GROUNDED_SAMPLING | extra)
            ),
            "visuals": lambda: evals.run_visual_evals(
                openai_complete(a.url, a.model, max(a.max_tokens, 1500), extra=extra or None)
            ),
            "real-search": lambda: _real_search(
                a, openai_complete(a.url, a.model, a.max_tokens, extra=GROUNDED_SAMPLING | extra)
            ),
        }
        out |= {name: (lambda fn=fn: fn(ask)) for name, fn in SKILL_SUITES.items()}
        for name, fn in RUNNERS.items():

            def run(name=name, fn=fn):
                if name not in rows_cache:
                    rows_cache[name] = load_rows(name, a.limit or DEFAULT_LIMITS.get(name))
                if name == "judge":
                    return fn(ask, rows_cache[name], judge, a.think)
                return fn(ask, rows_cache[name], a.think)

            out[name] = run
        return out

    report: dict = {"summary": {}, "scores": {}, "eval_set_version": EVAL_SET_VERSION, "samples": a.samples}
    report["sampling"] = {"temperature": temperature, "seed": a.seed}
    for name in _suite_list(a.suite):
        print(f"[eval-chat] {name} ({a.samples} sample{'s' if a.samples > 1 else ''})")
        part = merge_samples(suites_for(i)[name]() for i in range(a.samples))
        report["summary"] |= part.pop("summary")
        report["scores"] |= part.pop("scores", {})
        if "sample_summaries" in part:
            report.setdefault("sample_summaries", {})[name] = part.pop("sample_summaries")
        report |= part
    report["ci"] = {m: list(ci(xs)) for m, xs in report["scores"].items() if xs}
    for m, v in report["summary"].items():
        if isinstance(v, (int, float)):
            xs = report["scores"].get(m)
            band = f"  [{report['ci'][m][0]:.3f}, {report['ci'][m][1]:.3f}] n={len(xs)}" if xs else ""
            print(f"  {m:<36} {v:.3f}{band}")
    if a.out:
        Path(a.out).parent.mkdir(parents=True, exist_ok=True)
        Path(a.out).write_text(json.dumps(report, indent=2, ensure_ascii=False))
        print(f"[eval-chat] full report -> {a.out}")


def _real_search(a, complete):
    from neuralgtr.evals.real_search import run_real_search_evals

    return run_real_search_evals(complete, a.real_set)


def _cmd_freeze_search_set(a):
    from neuralgtr.evals.real_search import freeze

    lines = Path(a.queries).read_text().splitlines()
    queries = [q.strip() for q in lines if q.strip() and not q.lstrip().startswith("#")]
    out = freeze(queries, a.out, a.searxng, fetch=not a.no_fetch, k=a.k)
    print(f"[freeze-search-set] {out}: label each row (must, never, missing, answer_n), then set labeled: true")


def _cmd_traces(a):
    from neuralgtr.synthetic import traces

    d = Path(a.dir)
    if a.step == "prompts":
        print(f"[traces] {traces.write_prompts(d / 'prompts.jsonl', n_math=a.math):,} prompts -> {d / 'prompts.jsonl'}")
    elif a.step == "generate":
        traces.generate(d / "prompts.jsonl", d / "raw.jsonl", a.url, a.model, a.concurrency, os.environ.get("API_KEY"))
    else:
        print(json.dumps(traces.check(d / "prompts.jsonl", d / "raw.jsonl", d / "traces.jsonl"), indent=2))


def _cmd_overlap(a):
    import json

    from neuralgtr.training.decontam import build_index, check_export

    index = build_index(a.real_set, benchmarks=a.benchmarks)
    report = check_export(a.data, index)
    print(json.dumps(report, indent=2, ensure_ascii=False))
    if any(r["contaminated"] for r in report.values()):
        sys.exit(1)


def _cmd_export_preference(a):
    from neuralgtr.synthetic.preference import export_preference

    export_preference(a.out, a.examples, seed=a.seed, model_id=a.model_id, base_model=a.base_model)


def _cmd_train(a):
    from neuralgtr.training.train import run

    run(load_config(a.config), stage="pretrain", init_from=a.init_from, resume=a.resume, max_hours=a.max_hours)


def _cmd_sft(a):
    from neuralgtr.training.train import run

    run(load_config(a.config), stage="sft", init_from=a.init_from, resume=a.resume, max_hours=a.max_hours)


def _load(a):
    from neuralgtr.modeling.runtime import load_model, tokenizer_path_for
    from neuralgtr.modeling.tokenizer import Tokenizer

    model, cfg = load_model(a.checkpoint, a.device)
    tok = Tokenizer(a.tokenizer or tokenizer_path_for(a.checkpoint, cfg))
    return model, cfg, tok


def _params(a):
    from neuralgtr.modeling.generate import SamplingParams

    return SamplingParams(
        max_new_tokens=a.max_tokens,
        temperature=a.temperature,
        top_k=a.top_k,
        top_p=a.top_p,
        repetition_penalty=a.repetition_penalty,
        seed=a.seed,
    )


def _cmd_generate(a):
    from neuralgtr.modeling.generate import stream_text

    model, _, tok = _load(a)
    ids = tok.encode(a.prompt) or [tok.eot_id]
    sys.stdout.write(a.prompt)
    for delta in stream_text(tok, model, ids, _params(a), {tok.eot_id}):
        sys.stdout.write(delta)
        sys.stdout.flush()
    sys.stdout.write("\n")


def _cmd_chat(a):
    from neuralgtr.modeling.generate import stream_text

    model, _, tok = _load(a)
    history: list[dict[str, str]] = []
    if a.system:
        history.append({"role": "system", "content": a.system})
    print("NeuralGTR chat. Commands: /reset, /exit")
    while True:
        try:
            user = input("\nyou> ").strip()
        except (EOFError, KeyboardInterrupt):
            print()
            return
        if not user:
            continue
        if user in {"/exit", "/quit"}:
            return
        if user == "/reset":
            history = history[:1] if a.system else []
            print("(history cleared)")
            continue
        history.append({"role": "user", "content": user})
        ids, _ = tok.encode_chat(history, add_generation_prompt=True)
        sys.stdout.write("gtr> ")
        reply = []
        for delta in stream_text(tok, model, ids, _params(a), {tok.im_end_id, tok.eot_id}):
            reply.append(delta)
            sys.stdout.write(delta)
            sys.stdout.flush()
        print()
        history.append({"role": "assistant", "content": "".join(reply)})


def _cmd_serve(a):
    import uvicorn

    from neuralgtr.serving.server import create_app

    model, cfg, tok = _load(a)
    app = create_app(model, tok, model_name=a.name or cfg.name, defaults=_params(a))
    uvicorn.run(app, host=a.host, port=a.port)


def _cmd_eval(a):
    import torch

    from neuralgtr.modeling.runtime import pick_dtype
    from neuralgtr.training.data import TokenBatcher, sft_data_dir
    from neuralgtr.training.train import evaluate

    model, cfg, _ = _load(a)
    data_dir = Path(a.data_dir) if a.data_dir else (sft_data_dir(cfg) if a.sft else Path(cfg.data.out_dir))
    device = str(next(model.parameters()).device)
    batcher = TokenBatcher(data_dir, a.split, cfg.model.max_seq_len, a.batch_size, device, seed=0)
    torch.manual_seed(0)
    loss = evaluate(model, batcher, a.steps, device, pick_dtype("auto", device))
    print(f"{a.split} loss {loss:.4f} | perplexity {math.exp(min(loss, 20)):.2f} | bits/token {loss / math.log(2):.3f}")


def _cmd_gate(a):
    from neuralgtr.evals.gate import check, load_report

    baselines = {Path(b).stem: load_report([b]) for b in a.baseline}
    failures = check(load_report(a.report), baselines, a.tolerance, a.confidence, a.min_n)
    for f in failures:
        print("FAIL", f)
    print("gate: failed" if failures else "gate: passed (principles kept, no regressions)")
    if failures:
        sys.exit(1)


def _cmd_bench(a):
    import json

    from neuralgtr.evals.benchmarks import run_benchmark

    model, cfg, tok = _load(a)
    res = run_benchmark(model, tok, a.task, a.limit)
    res["model"] = cfg.name
    print(f"{cfg.name} | {a.task} (n={res['n']}) | acc {res['acc']:.4f} | acc_norm {res['acc_norm']:.4f}")
    if a.out:
        with open(a.out, "a") as f:
            f.write(json.dumps(res) + "\n")


def _cmd_export(a):
    from neuralgtr.modeling.runtime import export_model

    out = export_model(a.checkpoint, a.out, a.tokenizer)
    print(f"[export] wrote {out}/ (model.safetensors, config.json, tokenizer.json)")


def _add_sampling(p):
    p.add_argument("--checkpoint", required=True, help="training .pt checkpoint or exported directory")
    p.add_argument("--tokenizer", default=None, help="override tokenizer path stored in the checkpoint")
    p.add_argument("--device", default="auto")
    p.add_argument("--max-tokens", type=int, default=256)
    p.add_argument("--temperature", type=float, default=0.8)
    p.add_argument("--top-k", type=int, default=50)
    p.add_argument("--top-p", type=float, default=0.95)
    p.add_argument("--repetition-penalty", type=float, default=1.1)
    p.add_argument("--seed", type=int, default=None)


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="neuralgtr", description="NeuralGTR language model toolkit")
    sub = ap.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("info", help="print parameter count for a config")
    p.add_argument("--config", required=True)
    p.set_defaults(fn=_cmd_info)

    p = sub.add_parser("prepare", help="train tokenizer and tokenize pretraining data")
    p.add_argument("--config", required=True)
    p.set_defaults(fn=_cmd_prepare)

    p = sub.add_parser("prepare-sft", help="download, filter and tokenize chat data")
    p.add_argument("--config", required=True)
    p.set_defaults(fn=_cmd_prepare_sft)

    p = sub.add_parser("export-sft", help="filtered chat data as JSONL, for fine-tuning open-weight models")
    p.add_argument("--config", required=True)
    p.add_argument("--out", required=True, help="output directory for train.jsonl / val.jsonl")
    p.add_argument("--model-id", default=None, help="model id in identity answers (default: <config name>-chat)")
    p.add_argument("--base-model", default=None, help="open-weight base being fine-tuned (e.g. Qwen3.5-9B)")
    p.add_argument("--identity-examples", type=int, default=None, help="override sft.identity_examples")
    p.add_argument("--max-examples", type=int, default=None, help="sample this many from the whole primary dataset")
    p.add_argument("--mix", default=None, help="YAML of sft overrides, e.g. configs/mixes/v8.yaml")
    p.set_defaults(fn=_cmd_export_sft)

    for name, fn, help_ in [("train", _cmd_train, "pretrain the base model"), ("sft", _cmd_sft, "chat fine-tune")]:
        p = sub.add_parser(name, help=help_)
        p.add_argument("--config", required=True)
        p.add_argument("--init-from", default=None, help="checkpoint to initialize weights from")
        p.add_argument("--resume", action="store_true", help="resume from latest.pt in the output dir")
        p.add_argument(
            "--max-hours", type=float, default=None, help="save latest.pt and stop after this many hours (resume later)"
        )
        p.set_defaults(fn=fn)

    p = sub.add_parser("generate", help="continue a text prompt")
    _add_sampling(p)
    p.add_argument("--prompt", required=True)
    p.set_defaults(fn=_cmd_generate)

    p = sub.add_parser("chat", help="interactive chat in the terminal")
    _add_sampling(p)
    p.add_argument("--system", default=None, help="optional system prompt")
    p.set_defaults(fn=_cmd_chat)

    p = sub.add_parser("serve", help="OpenAI-compatible HTTP API")
    _add_sampling(p)
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=8000)
    p.add_argument("--name", default=None, help="model id reported by the API")
    p.set_defaults(fn=_cmd_serve)

    p = sub.add_parser("eval", help="validation loss and perplexity")
    p.add_argument("--checkpoint", required=True)
    p.add_argument("--tokenizer", default=None)
    p.add_argument("--device", default="auto")
    p.add_argument("--data-dir", default=None)
    p.add_argument("--sft", action="store_true", help="evaluate on the SFT split instead of pretraining data")
    p.add_argument("--split", default="val")
    p.add_argument("--steps", type=int, default=50)
    p.add_argument("--batch-size", type=int, default=16)
    p.set_defaults(fn=_cmd_eval)

    p = sub.add_parser(
        "eval-chat",
        help="behavior, tool, citation, visual, skill and general-benchmark evals against an OpenAI-compatible server",
    )
    p.add_argument("--url", default="http://127.0.0.1:8000")
    p.add_argument("--model", default=None)
    p.add_argument("--max-tokens", type=int, default=256)
    p.add_argument(
        "--suite",
        nargs="+",
        default=["all"],
        choices=["all", "general", "everything", *OWN_SUITE_NAMES, "real-search", *GENERAL_SUITE_NAMES],
        help="suites to run: all (our own), general (MMLU-Pro, GSM8K, MATH-500, IFEval, HumanEval, MBPP, judge), "
        "everything, or names (docs/models/evals.md)",
    )
    p.add_argument("--samples", type=int, default=1, help="answer every case this many times and average per case")
    p.add_argument("--temperature", type=float, default=None, help="default: 0, or 0.7 with --samples > 1")
    p.add_argument("--seed", type=int, default=0, help="seed of the first sample (sample i uses seed + i)")
    p.add_argument("--concurrency", type=int, default=4, help="requests in flight at once")
    p.add_argument("--limit", type=int, default=None, help="general benchmarks: score N rows (spread evenly)")
    p.add_argument("--think", action="store_true", help="general benchmarks with thinking on")
    p.add_argument("--judge-url", default=None, help="judge suite: a different, stronger model's server")
    p.add_argument("--judge-model", default=None)
    p.add_argument("--real-set", default="data/evals/real-search-v1.jsonl", help="frozen real-search set (labeled)")
    p.add_argument("--out", default=None, help="write the full report (all replies, per-case scores) as JSON")
    p.set_defaults(fn=_cmd_eval_chat)

    p = sub.add_parser("gate", help="release gate: principle limits + no regressions vs baselines (eval-chat reports)")
    p.add_argument("--report", nargs="+", required=True, help="the candidate's eval-chat report(s), merged")
    p.add_argument(
        "--baseline", nargs="*", default=[], help="reports it must not be worse than (previous version, base model)"
    )
    p.add_argument(
        "--tolerance", type=float, default=0.05, help="suites under --min-n cases: how much worse a metric may get"
    )
    p.add_argument("--confidence", type=float, default=0.95, help="one-sided confidence that a drop is real")
    p.add_argument("--min-n", type=int, default=100, help="cases needed for the statistical test")
    p.set_defaults(fn=_cmd_gate)

    p = sub.add_parser("freeze-search-set", help="search hand-written queries once and save the results to label")
    p.add_argument("--queries", default="evals/real-search/queries.txt")
    p.add_argument("--out", default="data/evals/real-search-v1.jsonl")
    p.add_argument("--searxng", default="http://127.0.0.1:8888")
    p.add_argument("--k", type=int, default=5, help="results per query")
    p.add_argument("--no-fetch", action="store_true", help="keep SearXNG snippets instead of reading the pages")
    p.set_defaults(fn=_cmd_freeze_search_set)

    p = sub.add_parser("traces", help="reasoning traces for Think mode: prompts, generate (thinking on), check")
    p.add_argument("step", choices=["prompts", "generate", "check"])
    p.add_argument("--dir", default="data/traces/v8", help="holds prompts.jsonl, raw.jsonl, traces.jsonl")
    p.add_argument("--math", type=int, default=800, help="math prompts (plus every Python code task)")
    p.add_argument("--url", action="append", default=[], help="OpenAI-compatible server; repeat for several")
    p.add_argument("--model", default="base")
    p.add_argument("--concurrency", type=int, default=4, help="requests at once per server")
    p.set_defaults(fn=_cmd_traces)

    p = sub.add_parser("overlap", help="check an export-sft directory against every eval (exit 1 on overlap)")
    p.add_argument("--data", required=True, help="directory with train.jsonl / val.jsonl")
    p.add_argument("--real-set", default="data/evals/real-search-v1.jsonl")
    p.add_argument("--benchmarks", action="store_true", help="also the general benchmarks + HellaSwag (downloads)")
    p.set_defaults(fn=_cmd_overlap)

    p = sub.add_parser(
        "export-preference", help="DPO preference pairs as JSONL (docs/models/fine-tuning.md#preference-stage)"
    )
    p.add_argument("--out", required=True, help="output directory for train.jsonl / val.jsonl")
    p.add_argument("--examples", type=int, default=6000)
    p.add_argument("--seed", type=int, default=1337)
    p.add_argument("--model-id", default="gtr-1-9b-ft-chat")
    p.add_argument("--base-model", default=None)
    p.set_defaults(fn=_cmd_export_preference)

    p = sub.add_parser("bench", help="multiple-choice benchmark (HellaSwag)")
    p.add_argument("--checkpoint", required=True)
    p.add_argument("--tokenizer", default=None)
    p.add_argument("--device", default="auto")
    p.add_argument("--task", default="hellaswag", choices=["hellaswag"])
    p.add_argument("--limit", type=int, default=None, help="score only the first N examples")
    p.add_argument("--out", default=None, help="append the result as a JSON line to this file")
    p.set_defaults(fn=_cmd_bench)

    p = sub.add_parser("export", help="export a checkpoint as safetensors + config + tokenizer")
    p.add_argument("--checkpoint", required=True)
    p.add_argument("--out", required=True, help="output directory, e.g. exports/gtr-1-nano-chat")
    p.add_argument("--tokenizer", default=None, help="override tokenizer path stored in the checkpoint")
    p.set_defaults(fn=_cmd_export)
    return ap


# Commands that stream from the Hugging Face Hub. After they finish, native
# threads in the streaming stack can block interpreter shutdown indefinitely,
# so these exit immediately once all output files are written and closed.
# See docs/project/decisions.md ("Known issue: hang on exit after data prep").
_HARD_EXIT_COMMANDS = {"prepare", "prepare-sft", "export-sft", "bench", "eval-chat", "overlap"}


def main(argv: list[str] | None = None) -> None:
    # Line-buffer output so logs redirected to a file update live.
    sys.stdout.reconfigure(line_buffering=True)
    args = build_parser().parse_args(argv)
    args.fn(args)
    if args.cmd in _HARD_EXIT_COMMANDS and argv is None:
        import os

        sys.stdout.flush()
        sys.stderr.flush()
        os._exit(0)


if __name__ == "__main__":
    main()
