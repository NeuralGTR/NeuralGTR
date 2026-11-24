"""Command-line entry point: ``neuralgtr <command>`` (or ``python -m neuralgtr``)."""

from __future__ import annotations

import argparse
import dataclasses
import math
import sys
from pathlib import Path

from .config import load_config

# Names of the skill suites in neuralgtr/skill_evals.py (kept here so `--help` doesn't import it;
# tests/test_skill_evals.py checks they match).
SKILL_SUITE_NAMES = ["code", "math", "long-source", "helpers", "app-context", "language", "thinking", "lists"]


def _cmd_info(a):
    from .model import NeuralGTR

    cfg = load_config(a.config)
    m = NeuralGTR(cfg.model)
    print(f"{cfg.name}: {m.num_params() / 1e6:.2f}M params ({m.num_params(True) / 1e6:.2f}M non-embedding)")
    for k, v in vars(cfg.model).items():
        print(f"  {k}: {v}")


def _cmd_prepare(a):
    from .data import prepare_pretrain

    prepare_pretrain(load_config(a.config))


def _cmd_prepare_sft(a):
    from .data import prepare_sft

    prepare_sft(load_config(a.config))


def _cmd_export_sft(a):
    from .data import export_sft

    cfg = load_config(a.config)
    if a.model_id:
        # The id the identity answers use, e.g. a fine-tune of an open-weight model.
        cfg = dataclasses.replace(cfg, name=a.model_id)
    sft = {"identity_base_model": a.base_model} if a.base_model else {}
    if a.identity_examples is not None:
        sft["identity_examples"] = a.identity_examples
    if a.max_examples is not None:
        sft.update(max_examples=a.max_examples, sample_primary=True)
    if sft:
        cfg = dataclasses.replace(cfg, sft=dataclasses.replace(cfg.sft, **sft))
    export_sft(cfg, a.out)


def _cmd_eval_chat(a):
    import json

    from .evals import (
        GROUNDED_SAMPLING,
        openai_chat,
        openai_complete,
        run_chat_evals,
        run_citation_evals,
        run_tool_evals,
        run_visual_evals,
    )
    from .skill_evals import SUITES as SKILL_SUITES
    from .skill_evals import openai_ask

    complete = openai_complete(a.url, a.model, a.max_tokens)
    report: dict = {"summary": {}}
    suites = {
        "behavior": lambda: run_chat_evals(complete),
        "tools": lambda: run_tool_evals(openai_chat(a.url, a.model, max(a.max_tokens, 512))),
        "citations": lambda: run_citation_evals(openai_complete(a.url, a.model, a.max_tokens, extra=GROUNDED_SAMPLING)),
        "visuals": lambda: run_visual_evals(openai_complete(a.url, a.model, max(a.max_tokens, 1500))),
    }
    # v8 skill suites (neuralgtr/skill_evals.py): code, math, long sources, helpers, app context, ...
    ask = openai_ask(a.url, a.model)
    suites |= {name: (lambda fn=fn: fn(ask)) for name, fn in SKILL_SUITES.items()}
    for name in suites if a.suite == "all" else [a.suite]:
        part = suites[name]()
        report["summary"] |= part.pop("summary")
        report |= part
    print(json.dumps(report["summary"], indent=2))
    if a.out:
        Path(a.out).parent.mkdir(parents=True, exist_ok=True)
        Path(a.out).write_text(json.dumps(report, indent=2, ensure_ascii=False))
        print(f"[eval-chat] full report -> {a.out}")


def _cmd_train(a):
    from .train import run

    run(load_config(a.config), stage="pretrain", init_from=a.init_from, resume=a.resume, max_hours=a.max_hours)


def _cmd_sft(a):
    from .train import run

    run(load_config(a.config), stage="sft", init_from=a.init_from, resume=a.resume, max_hours=a.max_hours)


def _load(a):
    from .runtime import load_model, tokenizer_path_for
    from .tokenizer import Tokenizer

    model, cfg = load_model(a.checkpoint, a.device)
    tok = Tokenizer(a.tokenizer or tokenizer_path_for(a.checkpoint, cfg))
    return model, cfg, tok


def _params(a):
    from .generate import SamplingParams

    return SamplingParams(
        max_new_tokens=a.max_tokens,
        temperature=a.temperature,
        top_k=a.top_k,
        top_p=a.top_p,
        repetition_penalty=a.repetition_penalty,
        seed=a.seed,
    )


def _cmd_generate(a):
    from .generate import stream_text

    model, _, tok = _load(a)
    ids = tok.encode(a.prompt) or [tok.eot_id]
    sys.stdout.write(a.prompt)
    for delta in stream_text(tok, model, ids, _params(a), {tok.eot_id}):
        sys.stdout.write(delta)
        sys.stdout.flush()
    sys.stdout.write("\n")


def _cmd_chat(a):
    from .generate import stream_text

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

    from .server import create_app

    model, cfg, tok = _load(a)
    app = create_app(model, tok, model_name=a.name or cfg.name, defaults=_params(a))
    uvicorn.run(app, host=a.host, port=a.port)


def _cmd_eval(a):
    import torch

    from .data import TokenBatcher, sft_data_dir
    from .runtime import pick_dtype
    from .train import evaluate

    model, cfg, _ = _load(a)
    data_dir = Path(a.data_dir) if a.data_dir else (sft_data_dir(cfg) if a.sft else Path(cfg.data.out_dir))
    device = str(next(model.parameters()).device)
    batcher = TokenBatcher(data_dir, a.split, cfg.model.max_seq_len, a.batch_size, device, seed=0)
    torch.manual_seed(0)
    loss = evaluate(model, batcher, a.steps, device, pick_dtype("auto", device))
    print(f"{a.split} loss {loss:.4f} | perplexity {math.exp(min(loss, 20)):.2f} | bits/token {loss / math.log(2):.3f}")


def _cmd_gate(a):
    from .gate import check, load_summary

    baselines = {Path(b).stem: load_summary([b]) for b in a.baseline}
    failures = check(load_summary(a.report), baselines, a.tolerance)
    for f in failures:
        print("FAIL", f)
    print("gate: failed" if failures else "gate: passed (principles kept, no regressions)")
    if failures:
        sys.exit(1)


def _cmd_bench(a):
    import json

    from .benchmarks import run_benchmark

    model, cfg, tok = _load(a)
    res = run_benchmark(model, tok, a.task, a.limit)
    res["model"] = cfg.name
    print(f"{cfg.name} | {a.task} (n={res['n']}) | acc {res['acc']:.4f} | acc_norm {res['acc_norm']:.4f}")
    if a.out:
        with open(a.out, "a") as f:
            f.write(json.dumps(res) + "\n")


def _cmd_export(a):
    from .runtime import export_model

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
        help="behavior, tool, citation, visual and skill (code, math, long-source, helpers, ...) evals "
        "against an OpenAI-compatible server",
    )
    p.add_argument("--url", default="http://127.0.0.1:8000")
    p.add_argument("--model", default=None)
    p.add_argument("--max-tokens", type=int, default=256)
    p.add_argument(
        "--suite",
        default="all",
        choices=["all", "behavior", "tools", "citations", "visuals", *SKILL_SUITE_NAMES],
        help="one suite, or all (the v8 skill suites are in neuralgtr/skill_evals.py)",
    )
    p.add_argument("--out", default=None, help="write the full report (all replies) as JSON")
    p.set_defaults(fn=_cmd_eval_chat)

    p = sub.add_parser("gate", help="release gate: principle limits + no regressions vs baselines (eval-chat reports)")
    p.add_argument("--report", nargs="+", required=True, help="the candidate's eval-chat report(s), merged")
    p.add_argument(
        "--baseline", nargs="*", default=[], help="reports it must not be worse than (previous version, base model)"
    )
    p.add_argument("--tolerance", type=float, default=0.05, help="how much worse a baseline metric may get")
    p.set_defaults(fn=_cmd_gate)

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
# See docs/decisions.md ("Known issue: hang on exit after data prep").
_HARD_EXIT_COMMANDS = {"prepare", "prepare-sft", "export-sft", "bench"}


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
