"""Checkpoint retention and off-machine sync for training runs.

Rented GPU machines (especially spot/interruptible ones) can disappear at any
time, so training runs keep a few step snapshots locally and copy the output
directory to durable storage after every save, the way large training stacks
mirror checkpoints to object storage.

* ``train.keep_ckpts``: besides ``latest.pt``, keep the last N snapshots as
  ``step_XXXXXXX.pt`` (hard links, so they cost no extra write time).
* ``train.sync_cmd``: a shell command run in the background after each save,
  e.g. ``rclone copy {out_dir} r2:neuralgtr/{name}`` or
  ``aws s3 sync {out_dir} s3://bucket/{name}``. Placeholders: ``{out_dir}``,
  ``{path}`` (the file just saved), ``{name}`` (model id). Training never waits
  for a sync except at the very end.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path


def snapshot(latest: Path, step: int, keep: int) -> Path | None:
    """Keep ``latest`` as ``step_<step>.pt`` and prune to the newest ``keep`` snapshots."""
    if keep <= 0:
        return None
    snap = latest.with_name(f"step_{step:07d}.pt")
    snap.unlink(missing_ok=True)
    try:
        os.link(latest, snap)  # latest.pt is replaced atomically, so the link keeps this version
    except OSError:
        shutil.copy2(latest, snap)
    for old in sorted(latest.parent.glob("step_*.pt"))[:-keep]:
        old.unlink(missing_ok=True)
    return snap


class CheckpointSync:
    """Runs ``sync_cmd`` in the background; at most one sync at a time."""

    def __init__(self, cmd: str | None, out_dir: Path, name: str):
        self.cmd = cmd
        self.out_dir = out_dir
        self.name = name
        self._proc: subprocess.Popen | None = None

    def __call__(self, path: Path) -> None:
        if not self.cmd:
            return
        self.wait()  # never let syncs pile up; the previous one is almost always done
        command = self.cmd.format(out_dir=self.out_dir, path=path, name=self.name)
        print(f"[sync] {command}")
        self._proc = subprocess.Popen(command, shell=True)

    def wait(self) -> None:
        if self._proc is None:
            return
        code = self._proc.wait()
        if code != 0:
            print(f"[sync] warning: sync command exited with {code}; checkpoints are only on this machine")
        self._proc = None
