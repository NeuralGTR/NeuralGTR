"""Training loop shared by pretraining and SFT.

Features mirroring production LLM training stacks, scaled down:

* AdamW (no decay on norms), linear warmup + cosine decay
* gradient accumulation and gradient clipping
* bf16/fp16 autocast where the hardware supports it
* optional ``torch.compile``
* multi-GPU data parallel (DDP) when launched with ``torchrun``
* periodic eval and resumable checkpoints, optionally synced off-machine

Single device (e.g. an M4 MacBook)::

    neuralgtr train --config configs/gtr-1-nano.yaml

Multi-GPU::

    torchrun --nproc_per_node 8 -m neuralgtr.cli train --config configs/gtr-1-mini.yaml
"""

from __future__ import annotations

import dataclasses
import json
import math
import os
import time
from dataclasses import dataclass
from pathlib import Path

import torch
import torch.distributed as dist

from neuralgtr.config import Config
from neuralgtr.modeling.checkpointing import CheckpointSync, snapshot
from neuralgtr.modeling.runtime import autocast_ctx, load_checkpoint, pick_device, pick_dtype, save_checkpoint
from neuralgtr.modeling.transformer import NeuralGTR
from neuralgtr.training.data import TokenBatcher, sft_data_dir


@dataclass
class Schedule:
    lr: float
    min_lr: float
    warmup_steps: int
    max_steps: int

    def __call__(self, step: int) -> float:
        if step < self.warmup_steps:
            return self.lr * (step + 1) / self.warmup_steps
        if step >= self.max_steps:
            return self.min_lr
        progress = (step - self.warmup_steps) / max(1, self.max_steps - self.warmup_steps)
        return self.min_lr + 0.5 * (self.lr - self.min_lr) * (1 + math.cos(math.pi * progress))


def _setup_distributed(device_pref: str) -> tuple[bool, int, int, str]:
    world = int(os.environ.get("WORLD_SIZE", "1"))
    if world > 1:
        dist.init_process_group(backend="nccl" if torch.cuda.is_available() else "gloo")
        rank = dist.get_rank()
        local_rank = int(os.environ.get("LOCAL_RANK", "0"))
        if torch.cuda.is_available():
            torch.cuda.set_device(local_rank)
            return True, rank, world, f"cuda:{local_rank}"
        return True, rank, world, "cpu"
    return False, 0, 1, pick_device(device_pref)


class _InTrainingBenchmark:
    """HellaSwag on a fixed subset during pretraining (rank 0 only).

    Examples are downloaded once and kept in memory. Any failure (e.g. no network)
    prints a warning and disables the benchmark instead of stopping training.
    """

    def __init__(self, cfg: Config, stage: str, master: bool):
        self.enabled = master and stage == "pretrain" and cfg.train.bench_interval > 0
        self.cfg = cfg
        self._examples = None
        self._tokenizer = None

    def run(self, model) -> dict | None:
        from neuralgtr.evals.benchmarks import hellaswag_examples, run_benchmark
        from neuralgtr.modeling.tokenizer import Tokenizer

        try:
            if self._examples is None:
                self._tokenizer = Tokenizer(self.cfg.tokenizer_path)
                self._examples = list(hellaswag_examples(self.cfg.train.bench_examples))
            return run_benchmark(model, self._tokenizer, "hellaswag", examples=self._examples, log_every=0)
        except Exception as e:  # noqa: BLE001 - a benchmark must never kill a paid training run
            print(f"[bench] warning: disabled after error: {e}")
            self.enabled = False
            model.train()
            return None


@torch.no_grad()
def evaluate(model, batcher: TokenBatcher, steps: int, device: str, dtype: torch.dtype) -> float:
    model.eval()
    losses = []
    for _ in range(steps):
        x, y = batcher.next()
        with autocast_ctx(device, dtype):
            _, loss = model(x, y)
        losses.append(loss.item())
    model.train()
    return sum(losses) / len(losses)


def run(
    cfg: Config,
    stage: str = "pretrain",
    init_from: str | None = None,
    resume: bool = False,
    max_hours: float | None = None,
) -> Path:
    """Run a training stage. Returns the path to the final checkpoint."""
    t = cfg.train
    if stage == "pretrain":
        data_dir = Path(cfg.data.out_dir)
        out_dir = Path(t.out_dir)
        batch_size = t.batch_size
        sched = Schedule(t.lr, t.min_lr, t.warmup_steps, t.max_steps)
        max_steps = t.max_steps
    elif stage == "sft":
        s = cfg.sft
        data_dir = sft_data_dir(cfg)
        out_dir = Path(s.out_dir)
        batch_size = s.batch_size
        sched = Schedule(s.lr, s.min_lr, s.warmup_steps, s.max_steps)
        max_steps = s.max_steps
        if init_from is None:
            init_from = str(Path(t.out_dir) / "model.pt")
        # Chat-tuned checkpoints carry the "-chat" model id (e.g. gtr-1-nano-chat).
        if not cfg.name.endswith("-chat"):
            cfg = dataclasses.replace(cfg, name=f"{cfg.name}-chat")
    else:
        raise ValueError(f"unknown stage {stage!r}")

    ddp, rank, world, device = _setup_distributed(t.device)
    master = rank == 0
    torch.manual_seed(t.seed + rank)
    dtype = pick_dtype(t.dtype, device)
    device_type = device.split(":")[0]
    if device_type == "cuda":
        torch.backends.cuda.matmul.allow_tf32 = True
        torch.backends.cudnn.allow_tf32 = True

    model = NeuralGTR(cfg.model).to(device)
    start_step = 0
    ckpt = None
    latest = out_dir / "latest.pt"
    if resume and not latest.exists() and master:
        print(f"[train] warning: --resume given but {latest} not found; starting fresh")
    if resume and latest.exists():
        ckpt = load_checkpoint(latest, device)
        model.load_state_dict(ckpt["model"])
        start_step = ckpt["step"]
        if master:
            print(f"[train] resumed from {latest} at step {start_step}")
    elif init_from:
        if not Path(init_from).exists():
            raise FileNotFoundError(
                f"init checkpoint {init_from} not found (run pretraining first or pass --init-from)"
            )
        init = load_checkpoint(init_from, device)
        model.load_state_dict(init["model"])
        if master:
            print(f"[train] initialized weights from {init_from}")

    optimizer = model.configure_optimizer(sched.lr, t.weight_decay, (t.beta1, t.beta2), device_type)
    if ckpt is not None and "optimizer" in ckpt:
        optimizer.load_state_dict(ckpt["optimizer"])
    scaler = torch.amp.GradScaler(device_type, enabled=(dtype == torch.float16))
    if ckpt is not None and "scaler" in ckpt:
        scaler.load_state_dict(ckpt["scaler"])

    train_model = model
    if t.compile:
        train_model = torch.compile(train_model)
    if ddp:
        from torch.nn.parallel import DistributedDataParallel as DDP

        train_model = DDP(train_model, device_ids=[int(device.split(":")[1])] if device_type == "cuda" else None)

    seq_len = cfg.model.max_seq_len
    train_b = TokenBatcher(data_dir, "train", seq_len, batch_size, device, seed=t.seed + rank + start_step)
    val_b = TokenBatcher(data_dir, "val", seq_len, batch_size, device, seed=t.seed + 10_000)

    if master:
        out_dir.mkdir(parents=True, exist_ok=True)
        n = model.num_params()
        tokens_per_step = batch_size * seq_len * t.grad_accum_steps * world
        print(
            f"[train] stage={stage} params={n / 1e6:.2f}M (non-emb {model.num_params(True) / 1e6:.2f}M) "
            f"device={device} dtype={str(dtype).split('.')[-1]} world={world} tokens/step={tokens_per_step:,}"
        )
    log_path = out_dir / f"{stage}_log.jsonl"
    sync = CheckpointSync(t.sync_cmd, out_dir, cfg.name)
    bench = _InTrainingBenchmark(cfg, stage, master)

    model.train()
    t0 = run_start = time.time()
    stopped_early = False
    tokens_since = 0
    step = start_step
    for step in range(start_step, max_steps):
        lr = sched(step)
        for g in optimizer.param_groups:
            g["lr"] = lr

        loss_accum = 0.0
        for micro in range(t.grad_accum_steps):
            x, y = train_b.next()
            if ddp:
                train_model.require_backward_grad_sync = micro == t.grad_accum_steps - 1
            with autocast_ctx(device, dtype):
                _, loss = train_model(x, y)
                loss = loss / t.grad_accum_steps
            scaler.scale(loss).backward()
            loss_accum += loss.item()
            tokens_since += x.numel() * world

        if t.grad_clip > 0:
            scaler.unscale_(optimizer)
            gnorm = torch.nn.utils.clip_grad_norm_(model.parameters(), t.grad_clip).item()
        else:
            gnorm = float("nan")
        scaler.step(optimizer)
        scaler.update()
        optimizer.zero_grad(set_to_none=True)

        if master and (step % t.log_interval == 0 or step == max_steps - 1):
            if device_type == "mps":
                torch.mps.synchronize()
            dt = time.time() - t0
            tps = tokens_since / dt if dt > 0 else 0.0
            print(f"step {step:6d} | loss {loss_accum:.4f} | lr {lr:.2e} | gnorm {gnorm:.2f} | {tps:,.0f} tok/s")
            with open(log_path, "a") as f:
                f.write(json.dumps({"step": step, "loss": loss_accum, "lr": lr, "gnorm": gnorm, "tok_s": tps}) + "\n")
            t0 = time.time()
            tokens_since = 0

        last = step == max_steps - 1
        if master and (step > 0 and step % t.eval_interval == 0 or last):
            val = evaluate(model, val_b, t.eval_steps, device, dtype)
            print(f"[eval] step {step} | val loss {val:.4f} | ppl {math.exp(min(val, 20)):.2f}")
            with open(log_path, "a") as f:
                f.write(json.dumps({"step": step, "val_loss": val}) + "\n")

        if bench.enabled and (step > 0 and step % t.bench_interval == 0 or last):
            res = bench.run(model)
            if res:
                print(f"[bench] step {step} | hellaswag acc_norm {res['acc_norm']:.4f} (n={res['n']})")
                with open(log_path, "a") as f:
                    f.write(
                        json.dumps({"step": step, "hellaswag_acc": res["acc"], "hellaswag_acc_norm": res["acc_norm"]})
                        + "\n"
                    )

        # Time budget (e.g. a 12-hour Kaggle session): every rank must agree to stop.
        out_of_time = max_hours is not None and time.time() - run_start > max_hours * 3600
        if ddp and max_hours is not None:
            flag = torch.tensor([float(out_of_time)], device=device)
            dist.all_reduce(flag, op=dist.ReduceOp.MAX)
            out_of_time = bool(flag.item())
        if out_of_time and not last:
            stopped_early = True

        if master and ((step > 0 and step % t.ckpt_interval == 0) or last or stopped_early):
            save_checkpoint(latest, model, cfg, step + 1, optimizer, extra={"scaler": scaler.state_dict()})
            snapshot(latest, step + 1, t.keep_ckpts)
            sync(latest)
        if stopped_early:
            if master:
                print(
                    f"[train] time limit of {max_hours}h reached at step {step + 1}/{max_steps}; "
                    f"saved {latest}. Continue with --resume."
                )
            break

    final = out_dir / "model.pt"
    if stopped_early:
        if master:
            sync.wait()
        if ddp:
            dist.barrier()
            dist.destroy_process_group()
        return latest
    if master:
        save_checkpoint(final, model, cfg, max_steps)
        print(f"[train] saved {final}")
        sync(final)
        sync.wait()
    if ddp:
        dist.barrier()
        dist.destroy_process_group()
    return final
