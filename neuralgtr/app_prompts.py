"""The web app's own prompt builders, called from Python (scripts/app-prompts/bridge.mjs).

SFT rows for the app's helper calls (titles, summaries, memory, search planning, canvas edits,
quiz keys) and its system-prompt blocks (date and place, memory, recall, canvas, visuals) are
built with the exact functions the app uses, so a prompt change in ``web/src/lib`` reaches the
next export without anyone copying strings. Needs Node 22.18+ (type stripping) and the repo's
``web/`` checkout (with ``npm install`` done, for the modules that import React).
"""

from __future__ import annotations

import json
import shutil
import subprocess
from datetime import datetime
from functools import cache
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
BRIDGE = ROOT / "scripts" / "app-prompts"


@cache
def available() -> bool:
    if shutil.which("node") is None or not (ROOT / "web" / "src" / "lib").is_dir() or not BRIDGE.is_dir():
        return False
    try:
        return bool(call_many([("visuals", "VISUALS_PROMPT", [])]))
    except (RuntimeError, subprocess.SubprocessError, OSError):
        return False


def date(d: datetime) -> dict:
    """A ``Date`` argument (the bridge turns ``{"$date": ...}`` into one)."""
    return {"$date": d.isoformat()}


def call_many(calls: list[tuple[str, str, list]]) -> list[Any]:
    """Run ``(module, function, args)`` calls in one Node process; a constant's value for a non-function."""
    if not calls:
        return []
    p = subprocess.run(
        ["node", "--no-warnings", "--import", "./register.mjs", "bridge.mjs"],
        input=json.dumps({"calls": [list(c) for c in calls]}),
        capture_output=True,
        text=True,
        cwd=BRIDGE,
        timeout=300,
    )
    if p.returncode != 0:
        raise RuntimeError(f"app prompt bridge failed: {p.stderr.strip()[-2000:]}")
    return json.loads(p.stdout)


def call(module: str, name: str, *args: Any) -> Any:
    return call_many([(module, name, list(args))])[0]


class Batch:
    """Collects bridge calls as placeholders, renders them in one Node run, then fills them in.

    ``b.ref(module, name, *args)`` returns a placeholder string to put in a message; after
    ``b.run()``, ``b.fill(convs)`` replaces every placeholder with the rendered text, and
    ``b.value(ref)`` gives a call's raw result (for non-string results such as decisions).
    """

    def __init__(self) -> None:
        self.calls: list[tuple[str, str, list]] = []
        self.results: list[Any] | None = None

    def ref(self, module: str, name: str, *args: Any) -> str:
        self.calls.append((module, name, list(args)))
        return f"\x00{len(self.calls) - 1}\x00"

    def run(self) -> None:
        self.results = call_many(self.calls)

    def value(self, ref: str) -> Any:
        assert self.results is not None, "call run() first"
        return self.results[int(ref.strip("\x00"))]

    def text(self, s: str) -> str:
        assert self.results is not None, "call run() first"
        out = s
        while "\x00" in out:
            start = out.index("\x00")
            end = out.index("\x00", start + 1)
            out = out[:start] + str(self.results[int(out[start + 1 : end])]) + out[end + 1 :]
        return out

    def fill(self, convs: list[list[dict]]) -> list[list[dict]]:
        return [[{**m, "content": self.text(m["content"])} for m in c] for c in convs]
