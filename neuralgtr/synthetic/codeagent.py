"""NeuralGTR Code agent rows: file tools, commands and plans, as the desktop app runs them (v8).

gtr-1-9b-ft-chat was trained on ``run_python`` only, so in NeuralGTR Code it answers with code in
the reply and never calls ``write_file`` (docs/product/desktop.md#when-a-model-answers-with-code).
These rows teach the agent loop with the app's real pieces:

- the system prompt is ``agentSystemPrompt`` (web/src/lib/agent/prompt.ts) and the tool schemas are
  ``toolsFor(mode)`` (web/src/lib/agent/tools.ts), both called through the Node bridge
  (scripts/app-prompts/bridge.mjs), as is ``FILE_NUDGE`` (loop.ts); the plan-approval message is read
  from sessions.ts. A prompt or schema change in the app reaches the next export by itself.
- every tool call really runs, in a temp project folder, by ``Sandbox``: a Python copy of
  desktop/src/code/tools.ts and rules.ts with the same output formats (numbered ``read_file`` lines,
  ``Edited x.``, ``Created x (N lines).``, ``[stderr]`` / ``[exit code N]``, ``Error: ...``, ...).
  Commands run with bash, and on macOS in the same sandbox profile as the app (no network).
- each scenario checks its own outcome before the row is kept: failing tests fail before the fix and
  pass after it, the edit that should fail fails with the app's message, plan mode only reads, an
  install with no network really fails, and the final reply is short with no pasted files.

Scenarios: building from an empty folder ("Start without a folder"), fixing a bug with failing
tests, a feature across files (with ``update_todos``), plan mode ending in ``propose_plan`` and then
carrying out the approved plan, recovering from an ``edit_file`` error, following the project's
AGENTS.md, no network in the sandbox, asking before deleting things, read-only explaining, and the
app's file nudge answered with ``write_file``. The ``task`` subagent tool is offered as the app offers
it but never called here (it is new; docs/models/model-versions.md).
"""

from __future__ import annotations

import fnmatch
import json
import os
import random
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from functools import cache
from pathlib import Path

from neuralgtr.synthetic import app_prompts
from neuralgtr.synthetic.tooluse import ROW_TOOLS

Conversation = list[dict]

ROOT = Path(__file__).resolve().parents[2]
HOST_TS = ROOT / "web" / "src" / "lib" / "agent" / "host.ts"  # the agent host: approves plans, answers team tools

# --------------------------------------------------------------------------
# The app's pieces
# --------------------------------------------------------------------------

MODES = ("ask", "auto-edit", "full-auto", "plan")
# Tools that rows never call yet: offered as the app offers them, so the schema matches serving.
UNTRAINED_TOOLS = {"task"}


@dataclass(frozen=True)
class AppParts:
    tools: dict[str, list[dict]]  # mode -> toolsFor(mode, {team: "full"}): a session that may lead (the app's default)
    helper_tools: dict[str, list[dict]]  # mode -> toolsFor(mode, {team: "helper"}): a lead's helper session
    file_nudge: str
    plan_approved: str
    system_tokens: int  # the agent system prompt's size before the project's AGENTS.md (the longest mode, a helper)
    # mode -> toolsFor(mode, {team: "full", media: both}): a user whose provider makes pictures and videos
    media_tools: dict[str, list[dict]] = field(default_factory=dict)


@cache
def app_parts() -> AppParts:
    """The app's tool schemas per mode, its file nudge, plan-approval message and prompt size (needs Node)."""
    # Sessions that work together is on by default (Settings → Code): every session but an automation has team tools.
    calls = [("agentTools", "toolsFor", [m, {"team": t}]) for t in ("full", "helper") for m in MODES]
    calls += [("agentTools", "toolsFor", [m, {"team": "full", "media": ["image", "video"]}]) for m in MODES]
    longest = {
        "projectName": "x" * 24,
        "root": "/Users/someone/Documents/code/" + "x" * 24,
        "platform": "darwin",
        "sandbox": True,
        "network": True,
        "mode": "plan",
        "now": {"$date": "2026-11-28T10:00:00"},
        "team": {"role": "helper", "lead": "x" * 24, "branch": "ngtr/helper-000000"},
    }
    *tools, nudge, system = app_prompts.call_many(
        [*calls, ("agentLoop", "FILE_NUDGE", []), ("agentPrompt", "agentSystemPrompt", [longest])]
    )
    m = re.search(r'return send\(cmd\.id, "(The plan is approved[^"]*)", cmd\.ctx\);', HOST_TS.read_text())
    if not m:
        raise RuntimeError(f"can't find the plan-approval message in {HOST_TS}")
    k = len(MODES)
    lead, helper, media = tools[:k], tools[k : 2 * k], tools[2 * k :]
    return AppParts(
        dict(zip(MODES, lead, strict=True)),
        dict(zip(MODES, helper, strict=True)),
        nudge,
        m.group(1),
        int(len(system) / 3.6) + 50,
        dict(zip(MODES, media, strict=True)),
    )


def system_ref(batch: app_prompts.Batch, ctx: dict) -> str:
    return batch.ref("agentPrompt", "agentSystemPrompt", ctx)


# --------------------------------------------------------------------------
# The tools, as desktop/src/code/tools.ts runs them
# --------------------------------------------------------------------------


# desktop/src/code/rules.ts ARTIFACT_LANGS
ARTIFACT_EXTS = {
    ".html",
    ".htm",
    ".svg",
    ".md",
    ".markdown",
    ".mmd",
    ".mermaid",
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".webp",
}


class ToolError(Exception):
    """A tool refused or failed; its message goes back to the model as ``Error: <message>``."""


SKIP_DIRS = {".git", "node_modules", ".next", "dist", "build", "target", ".venv", "venv", "__pycache__", ".cache"}
MAX_OUT = 30_000


def clip(text: str, limit: int = MAX_OUT) -> str:
    if len(text) <= limit:
        return text
    head = int(limit * 0.4)
    return f"{text[:head]}\n\n[... {len(text) - limit} characters cut ...]\n\n{text[-(limit - head) :]}"


def number_lines(text: str, offset: int = 1, limit: int = 2000) -> str:
    """rules.ts ``numberLines``: right-aligned numbers, a tab, the line."""
    lines = text.split("\n")
    start = max(1, int(offset))
    chunk = lines[start - 1 : start - 1 + max(1, int(limit))]
    width = len(str(start + len(chunk)))
    body = "\n".join(
        f"{str(start + i).rjust(width)}\t{ln[:2000] + ' [line cut]' if len(ln) > 2000 else ln}"
        for i, ln in enumerate(chunk)
    )
    rest = len(lines) - (start - 1 + len(chunk))
    more = f"\n[{rest} more lines; read on with offset {start + len(chunk)}]" if rest > 0 else ""
    return body + more


def replace_exact(text: str, old: str, new: str, replace_all: bool = False) -> str:
    """rules.ts ``replaceExact``, with its messages."""
    if not old:
        raise ToolError("old_string is empty. To create a file, use write_file.")
    if old == new:
        raise ToolError("old_string and new_string are the same.")
    count = text.count(old)
    if count == 0:
        raise ToolError(
            "old_string was not found in the file. Read the file again and copy the text exactly, including "
            "indentation."
        )
    if count > 1 and not replace_all:
        raise ToolError(
            f"old_string occurs {count} times. Add surrounding lines to make it unique, or set replace_all."
        )
    return text.replace(old, new) if replace_all else text.replace(old, new, 1)


def seatbelt_profile(root: str, tmp: list[str], network: bool) -> str:
    """rules.ts ``seatbeltProfile`` (without the home-folder secrets: the sandbox home is empty)."""
    lit = lambda s: '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'  # noqa: E731
    lines = [
        "(version 1)",
        "(allow default)",
        "(deny file-write*)",
        f"(allow file-write* (subpath {lit(root)}){''.join(f' (subpath {lit(t)})' for t in tmp)} "
        '(literal "/dev/null") (literal "/dev/tty") (regex #"^/dev/fd/") (literal "/dev/dtracehelper"))',
    ]
    if not network:
        lines += [
            '(deny network* (remote ip "*:*") (remote unix-socket))',
            '(allow network* (remote ip "localhost:*"))',
        ]
    return "\n".join(lines)


SANDBOX_EXEC = "/usr/bin/sandbox-exec"
_VENV_BIN = Path(sys.executable).parent  # has pytest, like a developer's machine


def sandbox_available() -> bool:
    return sys.platform == "darwin" and os.path.exists(SANDBOX_EXEC)


@cache
def _pip_venv() -> str:
    """A venv with pip in it (ours has none), for installs that must fail without network."""
    d = Path(tempfile.gettempdir()) / "neuralgtr-codeagent-pip"
    if not (d / "bin" / "pip").exists():
        subprocess.run([sys.executable, "-m", "venv", str(d)], check=True, capture_output=True)
    return str(d / "bin")


class Sandbox:
    """A project folder in a temp dir, worked on with NeuralGTR Code's tools.

    Outputs show the folder as ``display_root`` (the path the user's project would have), so
    rows never carry the temp path. ``call`` returns what the app sends back to the model.
    """

    def __init__(self, files: dict[str, str], display_root: str, git: bool = True, network: bool = False):
        self.dir = Path(tempfile.mkdtemp(prefix="ngtr-agent-")).resolve()
        self.root = self.dir / "project"
        self.root.mkdir()
        self.home = self.dir / "home"
        self.home.mkdir()
        self.display_root = display_root
        self.network = network
        self.cache: dict[str, str] = {}
        self.background: dict[str, dict] = {}
        # web_search / fetch_url results by query or URL (fictional .example pages; the route's formats)
        self.web: dict[str, str] = {}
        for rel, text in files.items():
            p = self.root / rel
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(text)
        if git:
            env = self._env() | {
                "GIT_AUTHOR_NAME": "dev",
                "GIT_AUTHOR_EMAIL": "dev@example.com",
                "GIT_COMMITTER_NAME": "dev",
                "GIT_COMMITTER_EMAIL": "dev@example.com",
            }
            for args in (["init", "-q", "-b", "main"], ["add", "-A"], ["commit", "-q", "-m", "Initial commit"]):
                subprocess.run(["git", *args], cwd=self.root, env=env, check=True, capture_output=True)

    def close(self) -> None:
        for b in self.background.values():
            if b["proc"].poll() is None:
                os.killpg(b["proc"].pid, signal.SIGKILL)
        self.background.clear()
        shutil.rmtree(self.dir, ignore_errors=True)

    def __enter__(self) -> Sandbox:
        return self

    def __exit__(self, *_: object) -> None:
        self.close()

    # -- helpers -------------------------------------------------------------------------------

    def _show(self, text: str) -> str:
        for p in (str(self.root), str(self.root).replace("/private/", "/", 1)):
            text = text.replace(p, self.display_root)
        return text.replace(str(self.home), "/Users/me")

    def _inside(self, rel: str) -> Path:
        if not isinstance(rel, str) or "\0" in rel:
            raise ToolError("Invalid path.")
        p = (self.root / (rel or ".")).resolve()
        if p != self.root and self.root not in p.parents:
            raise ToolError(f"{rel} is outside the project folder. Only files inside {self.display_root} can be used.")
        return p

    def _rel(self, p: Path) -> str:
        return str(p.relative_to(self.root)) if p != self.root else "."

    def _read_text(self, p: Path) -> str:
        if not p.exists():
            raise ToolError(f"No such file: {p}")
        if p.is_dir():
            raise ToolError(f"{p} is a folder. Use list_dir.")
        data = p.read_bytes()
        if b"\0" in data[:8000]:
            raise ToolError("This is a binary file.")
        return data.decode("utf-8", "replace")

    def text(self, rel: str) -> str:
        return (self.root / rel).read_text()

    def exists(self, rel: str) -> bool:
        return (self.root / rel).exists()

    def _env(self) -> dict[str, str]:
        path = [str(_VENV_BIN), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"]
        return {
            "PATH": ":".join(path),
            "HOME": str(self.home),
            "LANG": "en_US.UTF-8",
            "TERM": "dumb",
            "PWD": str(self.root),
            "NO_COLOR": "1",
            "GIT_TERMINAL_PROMPT": "0",
            "CI": "1",
            "TMPDIR": str(self.dir),
            # an edit of the same size within a second would otherwise run a stale .pyc
            "PYTHONDONTWRITEBYTECODE": "1",
        }

    # -- the tools -----------------------------------------------------------------------------

    def read_file(self, path: str, offset: int = 1, limit: int = 2000) -> str:
        text = self._read_text(self._inside(path))
        return number_lines(text, offset, limit) if text else "(empty file)"

    def list_dir(self, path: str = ".") -> str:
        p = self._inside(path)
        if not p.is_dir():
            raise ToolError(f"No such folder: {path}")
        entries = [e for e in p.iterdir() if e.name not in (".git", ".DS_Store")]
        entries.sort(key=lambda e: (not e.is_dir(), e.name.lower(), e.name.swapcase()))
        return clip("\n".join(f"{e.name}/" if e.is_dir() else e.name for e in entries) or "(empty folder)", 20_000)

    def glob(self, pattern: str, path: str = ".") -> str:
        base = self._inside(path)
        if pattern.startswith("/") or ".." in re.split(r"[\\/]", pattern):
            raise ToolError("Use a pattern relative to the project, without ..")
        out = []
        for f in base.glob(pattern):
            rel = f.relative_to(base)
            if any(part in SKIP_DIRS for part in rel.parts):
                continue
            out.append(self._rel(f))
            if len(out) >= 500:
                break
        if not out:
            return "No files matched."
        return "\n".join(sorted(out)) + ("\n[first 500 matches]" if len(out) >= 500 else "")

    def grep(self, pattern: str, path: str = ".", glob: str | None = None, ignore_case: bool = False) -> str:
        """The app's fallback search (no ripgrep): ``file:line:text``, dot folders skipped."""
        base = self._inside(path)
        try:
            rx = re.compile(pattern, re.I if ignore_case else 0)
        except re.error as e:
            raise ToolError("The pattern is not a valid regular expression.") from e
        hits: list[str] = []

        def walk(d: Path) -> None:
            if not d.is_dir():
                return
            for e in sorted(d.iterdir(), key=lambda e: e.name):
                if len(hits) >= 300:
                    return
                if e.is_dir():
                    if e.name not in SKIP_DIRS and not e.name.startswith("."):
                        walk(e)
                elif e.is_file() and (not glob or fnmatch.fnmatchcase(e.name, glob)):
                    try:
                        text = self._read_text(e)
                    except ToolError:
                        continue
                    for i, line in enumerate(text.split("\n")):
                        if len(hits) < 300 and rx.search(line):
                            hits.append(f"{self._rel(e)}:{i + 1}:{line[:300]}")

        walk(base)
        return "\n".join(hits) if hits else "No matches."

    def edit_file(self, path: str, old_string: str, new_string: str, replace_all: bool = False) -> str:
        p = self._inside(path)
        before = self._read_text(p)
        p.write_text(replace_exact(before, old_string, new_string, replace_all))
        return f"Edited {self._rel(p)}."

    def write_file(self, path: str, content: str) -> str:
        if not isinstance(content, str):
            raise ToolError("content must be text.")
        p = self._inside(path)
        before = self._read_text(p) if p.exists() else ""
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(content)
        return f"{'Wrote' if before else 'Created'} {self._rel(p)} ({len(content.split(chr(10)))} lines)."

    def run_command(self, command: str, timeout_ms: int = 120_000) -> str:
        if not isinstance(command, str) or not command.strip():
            raise ToolError("command is empty.")
        if command in self.cache:
            return self.cache[command]
        timeout = min(max(timeout_ms, 1000), 600_000) / 1000
        env = self._env()
        argv = ["/bin/bash", "-c", command]
        if re.match(r"\s*pip3? install\b", command):
            env["PATH"] = f"{_pip_venv()}:{env['PATH']}"
        if sandbox_available():
            tmp = [str(self.dir), "/private/tmp", "/private/var/folders"]
            argv = [SANDBOX_EXEC, "-p", seatbelt_profile(str(self.root), tmp, self.network), *argv]
        try:
            r = subprocess.run(argv, cwd=self.root, env=env, capture_output=True, text=True, timeout=timeout)
            stdout, stderr, status = r.stdout, r.stderr, f"[exit code {r.returncode}]"
        except subprocess.TimeoutExpired as e:
            stdout = (e.stdout or b"").decode() if isinstance(e.stdout, bytes) else (e.stdout or "")
            stderr = (e.stderr or b"").decode() if isinstance(e.stderr, bytes) else (e.stderr or "")
            status = f"[timed out after {round(timeout)} s]"
        parts = [stdout.rstrip(), f"[stderr]\n{stderr.rstrip()}" if stderr.rstrip() else ""]
        out = self._show(clip(f"{chr(10).join(p for p in parts if p) or '(no output)'}\n{status}"))
        if re.match(r"\s*pip3? install\b", command):
            self.cache[command] = out
        return out

    def _git(self, *args: str) -> subprocess.CompletedProcess:
        return subprocess.run(
            ["git", "-c", "core.fsmonitor=false", *args], cwd=self.root, env=self._env(), capture_output=True, text=True
        )

    def git_status(self) -> str:
        r = self._git("status", "--short", "--branch")
        if r.returncode != 0:
            return "This folder is not a git repository." if "not a git repository" in r.stderr else clip(r.stderr)
        return r.stdout.strip() or "Clean."

    def git_diff(
        self, staged: bool = False, path: str | None = None, ref: str | None = None, stat: bool = False
    ) -> str:
        ref = (ref or "").strip()
        if ref and (not re.fullmatch(r"(?!-)[\w./@^~{}-]+(\.{2,3}[\w./@^~{}-]+)?", ref) or "...." in ref):
            raise ToolError(f'"{ref[:80]}" isn\'t a commit, branch or range.')
        # tools.ts gitDiff: a commit id shows that commit; a range or branch, a diff against it.
        if re.fullmatch(r"[0-9a-f]{7,40}", ref, re.I):
            args = [
                "show",
                "--no-color",
                "--format=commit %H%nAuthor: %an%nDate: %ad%n%n%B",
                *(["--stat"] if stat else []),
                ref,
            ]
        else:
            args = ["diff", "--no-color", *(["--stat"] if stat else []), *(["--staged"] if staged and not ref else [])]
            args += [ref] if ref else []
        if path:
            args += ["--", self._rel(self._inside(path))]
        r = self._git(*args)
        if r.returncode != 0:
            return clip(r.stderr)
        return clip(r.stdout.strip() or "No changes.")

    # -- more tools (desktop/src/code/tools.ts: multiEdit, moveFile, deleteFile, gitLog, ...) ------------

    def multi_edit(self, path: str, edits: list) -> str:
        if not isinstance(edits, list) or not edits:
            raise ToolError("edits must be a list of {old_string, new_string}.")
        p = self._inside(path)
        text = self._read_text(p)
        for i, e in enumerate(edits):
            if (
                not isinstance(e, dict)
                or not isinstance(e.get("old_string"), str)
                or not isinstance(e.get("new_string"), str)
            ):
                raise ToolError(f"Edit {i + 1} needs old_string and new_string.")
            try:
                text = replace_exact(text, e["old_string"], e["new_string"], bool(e.get("replace_all")))
            except ToolError as err:
                raise ToolError(f"Edit {i + 1} of {len(edits)}: {err} No edits were made.") from None
        p.write_text(text)
        return f"Edited {self._rel(p)} ({len(edits)} {'change' if len(edits) == 1 else 'changes'})."

    def move_file(self, **a: str) -> str:
        src, dst = self._inside(a["from"]), self._inside(a["to"])
        if not src.exists():
            raise ToolError(f"No such file or folder: {a['from']}")
        if dst.exists():
            raise ToolError(f"{a['to']} already exists. Pick another name, or delete it first.")
        if src == self.root:
            raise ToolError("The project folder itself can't be moved.")
        dst.parent.mkdir(parents=True, exist_ok=True)
        src.rename(dst)
        return f"Moved {self._rel(src)} to {self._rel(dst)}."

    def delete_file(self, path: str) -> str:
        p = self._inside(path)
        if p == self.root:
            raise ToolError("The project folder itself can't be deleted.")
        if not p.exists() and not p.is_symlink():
            raise ToolError(f"No such file or folder: {path}")
        if p.is_dir():
            if any(p.iterdir()):
                raise ToolError(f"{path} is a folder with files in it. Delete the files first, or ask the user.")
            p.rmdir()
            return f"Deleted the empty folder {self._rel(p)}."
        rel = self._rel(p)
        p.unlink()
        return f"Deleted {rel}."

    def git_log(self, count: int = 15, path: str | None = None) -> str:
        n = min(max(int(count or 15), 1), 100)
        args = ["log", "--no-color", f"-n{n}", "--date=short", "--pretty=format:%h %ad %an  %s"]
        if path:
            args += ["--", self._rel(self._inside(path))]
        r = self._git(*args)
        if r.returncode != 0:
            return "No commits yet." if "does not have any commits" in r.stderr else clip(r.stderr)
        return r.stdout.strip() or "No commits."

    def git_commit(self, message: str, paths: list | None = None) -> str:
        if not isinstance(message, str) or not message.strip():
            raise ToolError("Write a commit message.")
        add = ["add", "--", *[self._rel(self._inside(str(x))) for x in paths]] if paths else ["add", "-A"]
        r = self._git(*add)
        if r.returncode != 0:
            return clip(r.stderr)
        r = self._git("-c", "user.name=dev", "-c", "user.email=dev@example.com", "commit", "-m", message)
        return clip((r.stdout + "\n" + r.stderr).strip())

    def git_branch(self, name: str | None = None, create: bool = False) -> str:
        if not name:
            r = self._git("branch", "--no-color", "--list")
            return (r.stdout.strip() or "No branches yet.") if r.returncode == 0 else clip(r.stderr)
        if not re.fullmatch(r"[\w./-]{1,100}", name) or name.startswith("-") or ".." in name:
            raise ToolError("That isn't a valid branch name.")
        r = self._git("switch", *(["-c"] if create else []), name)
        return clip((r.stdout + "\n" + r.stderr).strip() or f"On {name}.")

    def start_background(self, command: str) -> str:
        if not isinstance(command, str) or not command.strip():
            raise ToolError("command is empty.")
        argv = ["/bin/bash", "-c", command]
        if sandbox_available():
            tmp = [str(self.dir), "/private/tmp", "/private/var/folders"]
            argv = [SANDBOX_EXEC, "-p", seatbelt_profile(str(self.root), tmp, self.network), *argv]
        bid = f"bg{len(self.background) + 1}"
        log = self.dir / f"{bid}.log"
        f = log.open("w")
        proc = subprocess.Popen(
            argv, cwd=self.root, env=self._env(), stdout=f, stderr=subprocess.STDOUT, start_new_session=True
        )
        self.background[bid] = {"proc": proc, "log": log, "read": 0, "command": command}
        time.sleep(2)
        return f"Started {bid}: {command}\n{self._background_report(bid)}"

    def _background_report(self, bid: str) -> str:
        b = self.background[bid]
        text = b["log"].read_text()
        fresh, b["read"] = text[b["read"] :], len(text)
        code = b["proc"].poll()
        status = "[still running]" if code is None else f"[exited with code {code}]"
        return self._show(f"{clip(fresh.rstrip() or '(no new output)', 20_000)}\n{status}")

    def _own_background(self, bid: str) -> str:
        if bid not in self.background:
            raise ToolError(f"No background command {bid} in this project. Start one with start_background.")
        return bid

    def read_background(self, id: str) -> str:  # noqa: A002 - the tool's argument name
        return self._background_report(self._own_background(id))

    def stop_background(self, id: str) -> str:  # noqa: A002 - the tool's argument name
        b = self.background.pop(self._own_background(id))
        if b["proc"].poll() is None:
            os.killpg(b["proc"].pid, signal.SIGTERM)
            b["proc"].wait(5)
        return f"Stopped {id} ({b['command']})."

    def show_artifact(self, path: str, title: str | None = None) -> str:
        """desktop/src/code/tools.ts showArtifact."""
        ext = Path(path).suffix.lower()
        if ext not in ARTIFACT_EXTS:
            raise ToolError(
                "Only .html, .svg, .md, .mmd (Mermaid) and pictures (.png, .jpg, .gif, .webp) can be shown as an "
                "artifact. Write the file as one of these first."
            )
        p = self._inside(path)
        if not p.is_file():
            raise ToolError(f"No such file: {path}. Write it first, then show it.")
        rel = self._rel(p)
        name = (title or "").strip()[:120] or p.name
        return (
            f'Shown to the user as an artifact, "{name}" ({rel}): they open it from the session. Showing it again '
            "after a change shows the new version."
        )

    def call(self, name: str, args: dict) -> tuple[bool, str]:
        """(ok, the tool message the app sends back)."""
        fns: dict[str, Callable[..., str]] = {
            "read_file": self.read_file,
            "list_dir": self.list_dir,
            "glob": self.glob,
            "grep": self.grep,
            "edit_file": self.edit_file,
            "write_file": self.write_file,
            "run_command": self.run_command,
            "git_status": self.git_status,
            "git_diff": self.git_diff,
            "multi_edit": self.multi_edit,
            "move_file": self.move_file,
            "delete_file": self.delete_file,
            "git_log": self.git_log,
            "git_commit": self.git_commit,
            "git_branch": self.git_branch,
            "start_background": self.start_background,
            "read_background": self.read_background,
            "stop_background": self.stop_background,
            "show_artifact": self.show_artifact,
        }
        if name == "update_todos":
            return True, "Task list updated."
        if name == "propose_plan":
            return True, "The plan is shown to the user. Wait for their answer."
        if name == "ask_user":
            return True, "The question is shown to the user. Their answer comes as the next message."
        if name in ("web_search", "fetch_url"):
            if args.get("query", args.get("url")) not in self.web:
                raise RuntimeError(f"no fixture for {name} {args}")
            return True, self.web[args.get("query", args.get("url"))]
        try:
            return True, fns[name](**args)
        except ToolError as e:
            return False, f"Error: {self._show(str(e))}"


# --------------------------------------------------------------------------
# Building a session
# --------------------------------------------------------------------------

USERS = ["alex", "sam", "maria", "jonas", "priya", "tom", "lea", "omar", "chen", "nina", "dev", "kofi"]
FOLDERS = ["code", "projects", "dev", "src", "work", "Documents/code"]


class Drop(Exception):
    """The scenario didn't turn out as meant (a check failed); the row is not used."""


@dataclass
class Session:
    sb: Sandbox
    rng: random.Random
    msgs: Conversation = field(default_factory=list)
    n: int = 0
    calls: list[tuple[str, dict, bool, str]] = field(default_factory=list)

    def user(self, text: str) -> None:
        self.msgs.append({"role": "user", "content": text})

    def step(self, text: str, *calls: tuple[str, dict], expect: bool | None = True) -> list[str]:
        """One assistant turn with tool calls; runs them. ``expect``: every call must succeed (True),
        the last must fail (False), or anything (None)."""
        tool_calls, results = [], []
        for name, args in calls:
            ok, out = self.sb.call(name, args)
            self.n += 1
            cid = f"call_{self.n}"
            tool_calls.append({"id": cid, "type": "function", "function": {"name": name, "arguments": args}})
            results.append({"role": "tool", "tool_call_id": cid, "content": out})
            self.calls.append((name, args, ok, out))
            if expect is True and not ok:
                raise Drop(f"{name} failed: {out[:200]}")
        if expect is False and self.calls[-1][2]:
            raise Drop(f"{calls[-1][0]} should have failed")
        self.msgs.append({"role": "assistant", "content": text, "tool_calls": tool_calls})
        self.msgs.extend(results)
        return [r["content"] for r in results]

    def say(self, text: str) -> None:
        self.msgs.append({"role": "assistant", "content": text})

    def answered(self, text: str, *calls: tuple[str, dict, str]) -> list[str]:
        """One assistant turn whose calls the agent host answers, not the project's tools (the team tools, an
        edit refused because another session holds the file): ``(name, args, the host's reply)``."""
        tool_calls = []
        for name, args, out in calls:
            self.n += 1
            cid = f"call_{self.n}"
            tool_calls.append({"id": cid, "type": "function", "function": {"name": name, "arguments": args}})
            self.calls.append((name, args, not out.startswith("Error: "), out))
        self.msgs.append({"role": "assistant", "content": text, "tool_calls": tool_calls})
        self.msgs.extend(
            {"role": "tool", "tool_call_id": c["id"], "content": out}
            for c, (_, _, out) in zip(tool_calls, calls, strict=True)
        )
        return [out for _, _, out in calls]

    def run(self, text: str, command: str, code: int | None = 0) -> str:
        out = self.step(text, ("run_command", {"command": command}))[0]
        got = re.search(r"\[exit code (-?\d+)\]$", out)
        if code is not None and (not got or int(got.group(1)) != code):
            raise Drop(f"{command!r} exited {got and got.group(1)}, wanted {code}: {out[-400:]}")
        if code is None and got and got.group(1) == "0":
            raise Drop(f"{command!r} should have failed")
        return out


def pick(rng: random.Random, xs: list) -> object:
    return rng.choice(xs)


def maybe(rng: random.Random, text: str, p: float = 0.5) -> str:
    return text if rng.random() < p else ""


def _date(rng: random.Random) -> str:
    return (
        f"2026-{rng.randint(1, 12):02d}-{rng.randint(1, 28):02d}T{rng.randint(8, 22):02d}:{rng.randint(0, 59):02d}:00"
    )


# --------------------------------------------------------------------------
# Projects with tests (a correct version; bugs are applied on top)
# --------------------------------------------------------------------------


@dataclass
class Bug:
    file: str
    good: str
    bad: str
    asks: list[str]  # how the user reports it
    why: str  # what was wrong, for the final reply


@dataclass
class Feature:
    asks: list[str]
    edits: list[tuple[str, str, str]]  # (file, old, new); old "" = new file with content new
    todos: list[str]
    done: str  # final reply body
    check: str | None = None  # an extra command whose exit code must be 0


@dataclass
class Question:
    asks: list[str]
    grep: str  # pattern to search first
    read: list[str]  # files to read
    answer: str  # with {file:pattern} placeholders for line numbers


@dataclass
class Repo:
    names: list[str]
    files: dict[str, str]
    test: str
    lang: str
    bugs: list[Bug]
    features: list[Feature]
    questions: list[Question]
    main: str  # the main source file


PRICING = '''def subtotal(items):
    """Sum of price * qty for (price, qty) pairs."""
    return sum(price * qty for price, qty in items)


def apply_discount(amount, percent):
    if not 0 <= percent <= 100:
        raise ValueError("percent must be between 0 and 100")
    return round(amount * (1 - percent / 100), 2)


def with_tax(amount, rate):
    return round(amount * (1 + rate), 2)
'''

PRICING_TESTS = """import pytest

from pricing import apply_discount, subtotal, with_tax


def test_subtotal():
    assert subtotal([(2.5, 2), (1.0, 3)]) == 8.0


def test_subtotal_empty():
    assert subtotal([]) == 0


def test_discount():
    assert apply_discount(80, 25) == 60.0


def test_zero_discount():
    assert apply_discount(19.99, 0) == 19.99


def test_discount_out_of_range():
    with pytest.raises(ValueError):
        apply_discount(10, 120)


def test_tax():
    assert with_tax(100, 0.2) == 120.0
"""

TEXTKIT = """import re


def slugify(text):
    text = text.lower().strip()
    text = re.sub(r"[^a-z0-9]+", "-", text)
    return text.strip("-")


def word_count(text):
    return len(text.split())


def truncate(text, limit, suffix="..."):
    if len(text) <= limit:
        return text
    return text[: limit - len(suffix)].rstrip() + suffix
"""

TEXTKIT_TESTS = """from textkit import slugify, truncate, word_count


def test_slugify():
    assert slugify("Hello, World!") == "hello-world"
    assert slugify("  Already-slugged  ") == "already-slugged"


def test_word_count():
    assert word_count("one  two\\nthree") == 3
    assert word_count("") == 0


def test_truncate():
    assert truncate("short", 10) == "short"
    assert truncate("The quick brown fox", 10) == "The qui..."
"""

INVENTORY = """class OutOfStock(Exception):
    pass


class Inventory:
    def __init__(self):
        self.items = {}

    def add(self, sku, qty=1):
        if qty <= 0:
            raise ValueError("qty must be positive")
        self.items[sku] = self.items.get(sku, 0) + qty

    def remove(self, sku, qty=1):
        have = self.items.get(sku, 0)
        if qty > have:
            raise OutOfStock(f"only {have} of {sku} left")
        self.items[sku] = have - qty
        if self.items[sku] == 0:
            del self.items[sku]

    def count(self, sku):
        return self.items.get(sku, 0)

    def total(self):
        return sum(self.items.values())
"""

INVENTORY_TESTS = """import pytest

from inventory import Inventory, OutOfStock


def test_add_and_count():
    inv = Inventory()
    inv.add("apple", 3)
    inv.add("apple", 2)
    assert inv.count("apple") == 5


def test_remove_last_one():
    inv = Inventory()
    inv.add("pear", 2)
    inv.remove("pear", 2)
    assert inv.count("pear") == 0


def test_remove_too_many():
    inv = Inventory()
    inv.add("plum")
    with pytest.raises(OutOfStock):
        inv.remove("plum", 2)


def test_total():
    inv = Inventory()
    inv.add("a", 2)
    inv.add("b", 3)
    assert inv.total() == 5
"""

DURATIONS = '''import re

_PART = re.compile(r"(\\d+)([hms])")
_SECONDS = {"h": 3600, "m": 60, "s": 1}


def parse(text):
    """'1h30m' -> 5400 seconds."""
    text = text.replace(" ", "")
    parts = _PART.findall(text)
    if not parts or "".join(n + u for n, u in parts) != text:
        raise ValueError(f"bad duration: {text!r}")
    return sum(int(n) * _SECONDS[u] for n, u in parts)


def format_seconds(total):
    h, rest = divmod(total, 3600)
    m, s = divmod(rest, 60)
    out = ""
    if h:
        out += f"{h}h"
    if m:
        out += f"{m}m"
    if s or not out:
        out += f"{s}s"
    return out
'''

DURATIONS_TESTS = """import pytest

from durations import format_seconds, parse


def test_parse():
    assert parse("1h30m") == 5400
    assert parse("45s") == 45
    assert parse("2h 5s") == 7205


def test_parse_rejects_junk():
    for bad in ["abc", "10x", ""]:
        with pytest.raises(ValueError):
            parse(bad)


def test_format():
    assert format_seconds(5400) == "1h30m"
    assert format_seconds(61) == "1m1s"
    assert format_seconds(0) == "0s"
"""

CART = """export function lineTotal(item) {
  return item.price * item.qty;
}

export function cartTotal(items) {
  return items.reduce((sum, item) => sum + lineTotal(item), 0);
}

export function itemCount(items) {
  return items.reduce((n, item) => n + item.qty, 0);
}
"""

CART_TESTS = """import { test } from "node:test";
import assert from "node:assert/strict";

import { cartTotal, itemCount, lineTotal } from "../src/cart.js";

const items = [
  { name: "pen", price: 2, qty: 3 },
  { name: "pad", price: 5, qty: 1 },
];

test("line total", () => {
  assert.equal(lineTotal(items[0]), 6);
});

test("cart total", () => {
  assert.equal(cartTotal(items), 11);
  assert.equal(cartTotal([]), 0);
});

test("item count", () => {
  assert.equal(itemCount(items), 4);
});
"""


def _pkg(name: str) -> str:
    return (
        json.dumps({"name": name, "version": "1.0.0", "type": "module", "scripts": {"test": "node --test"}}, indent=2)
        + "\n"
    )


REPOS: list[Repo] = [
    Repo(
        names=["shop-pricing", "pricing-tools", "checkout", "price-calc"],
        files={
            "pricing.py": PRICING,
            "tests/test_pricing.py": PRICING_TESTS,
            "README.md": "# Pricing\n\nPrice, discount and tax helpers for the shop.\n",
        },
        test="python -m pytest -q",
        lang="python",
        main="pricing.py",
        bugs=[
            Bug(
                "pricing.py",
                "percent / 100",
                "percent / 10",
                [
                    "Discounts come out wrong, a 25% discount makes the price negative. Can you fix it?",
                    "apply_discount is broken, the tests fail. Fix it please",
                    "Something's off with discounts: 25% off 80 should be 60. Find and fix the bug.",
                ],
                "`apply_discount` divided the percent by 10 instead of 100",
            ),
            Bug(
                "pricing.py",
                "if not 0 <= percent <= 100:",
                "if not 0 < percent <= 100:",
                [
                    "A 0% discount raises a ValueError, but it should just return the price. Fix it?",
                    "test_zero_discount fails. Can you look?",
                ],
                "the range check rejected 0%; it now allows 0 to 100",
            ),
            Bug(
                "pricing.py",
                "sum(price * qty for",
                "sum(price + qty for",
                [
                    "The subtotal is wrong for orders with more than one of an item. Please fix.",
                    "Our subtotal tests are red, fix whatever is wrong",
                ],
                "`subtotal` added price and quantity instead of multiplying them",
            ),
            Bug(
                "pricing.py",
                "amount * (1 + rate)",
                "amount * rate",
                [
                    "with_tax returns just the tax, not the price with tax. Fix it",
                    "Tax totals are way too low. The tests should tell you more.",
                ],
                "`with_tax` returned only the tax (`amount * rate`), not the amount plus tax",
            ),
        ],
        features=[
            Feature(
                [
                    'Add a format_money(amount, symbol="$") helper that gives e.g. "$1,234.50", with a test.',
                    "I need a function to format prices like $1,234.50 (symbol configurable). Add it and test it.",
                ],
                [
                    (
                        "pricing.py",
                        "def with_tax(amount, rate):\n    return round(amount * (1 + rate), 2)\n",
                        "def with_tax(amount, rate):\n    return round(amount * (1 + rate), 2)\n\n\n"
                        'def format_money(amount, symbol="$"):\n    """1234.5 -> \'$1,234.50\'."""\n'
                        '    return f"{symbol}{amount:,.2f}"\n',
                    ),
                    (
                        "tests/test_pricing.py",
                        "from pricing import apply_discount, subtotal, with_tax\n",
                        "from pricing import apply_discount, format_money, subtotal, with_tax\n",
                    ),
                    (
                        "tests/test_pricing.py",
                        "def test_tax():\n    assert with_tax(100, 0.2) == 120.0\n",
                        "def test_tax():\n    assert with_tax(100, 0.2) == 120.0\n\n\ndef test_format_money():\n"
                        '    assert format_money(1234.5) == "$1,234.50"\n    assert format_money(3, "€") == "€3.00"\n',
                    ),
                ],
                ["Add format_money", "Add a test", "Run the tests"],
                'Added `format_money(amount, symbol="$")` to pricing.py (thousands separator, two decimals) and a '
                "test for it in tests/test_pricing.py.",
            ),
            Feature(
                [
                    "Add a receipt module: receipt_lines(items, tax_rate) should return one line per item and a "
                    "total line. Include tests.",
                    "Can you add receipt.py that turns (name, price, qty) items into printable lines with a total "
                    "at the end? Tests too.",
                ],
                [
                    (
                        "receipt.py",
                        "",
                        "from pricing import with_tax\n\n\ndef receipt_lines(items, tax_rate):\n"
                        '    """(name, price, qty) items -> printable lines, total with tax last."""\n'
                        '    lines = [f"{name} x{qty}: {price * qty:.2f}" for name, price, qty in items]\n'
                        "    total = with_tax(sum(price * qty for _, price, qty in items), tax_rate)\n"
                        '    lines.append(f"Total: {total:.2f}")\n    return lines\n',
                    ),
                    (
                        "tests/test_receipt.py",
                        "",
                        "from receipt import receipt_lines\n\n\ndef test_receipt_lines():\n"
                        '    lines = receipt_lines([("tea", 2.5, 2), ("cake", 3.0, 1)], 0.1)\n'
                        '    assert lines == ["tea x2: 5.00", "cake x1: 3.00", "Total: 8.80"]\n',
                    ),
                ],
                ["Write receipt.py", "Add tests", "Run the tests"],
                "Added receipt.py with `receipt_lines(items, tax_rate)` (one line per item, then the total with "
                "tax, using `with_tax`) and tests/test_receipt.py.",
            ),
        ],
        questions=[
            Question(
                [
                    "How is tax applied here, and does the discount happen before tax?",
                    "Explain how a final price is calculated in this project. Don't change anything.",
                ],
                "def ",
                ["pricing.py"],
                "Three separate helpers in pricing.py, nothing chains them:\n\n- `subtotal` ({pricing.py:def "
                "subtotal}) sums price × qty.\n- `apply_discount` ({pricing.py:def apply_discount}) takes a percent "
                "from 0 to 100 (anything else raises `ValueError`) and rounds to cents.\n- `with_tax` "
                "({pricing.py:def with_tax}) multiplies by `1 + rate` and rounds.\n\nThe order is up to the caller; "
                "discount first and then tax is the usual choice, and since both round to cents, the order can "
                "change the last cent.",
            ),
        ],
    ),
    Repo(
        names=["textkit", "text-utils", "blog-tools", "strings"],
        files={"textkit.py": TEXTKIT, "tests/test_textkit.py": TEXTKIT_TESTS},
        test="python -m pytest -q",
        lang="python",
        main="textkit.py",
        bugs=[
            Bug(
                "textkit.py",
                '"-", text)\n    return text.strip("-")\n',
                '"-", text)\n    return text\n',
                [
                    "slugify leaves a dash at the end for titles ending in punctuation. Fix?",
                    '"Hello, World!" slugifies to hello-world- with a trailing dash. Please fix.',
                ],
                "`slugify` never stripped leading and trailing dashes",
            ),
            Bug(
                "textkit.py",
                "len(text.split())",
                'len(text.split(" "))',
                [
                    "word_count says an empty string has 1 word, and double spaces count extra. Fix it",
                    "The word count tests fail, can you fix the function?",
                ],
                "`word_count` split on single spaces, so empty text and runs of spaces or newlines counted wrong",
            ),
            Bug(
                "textkit.py",
                "text[: limit - len(suffix)]",
                "text[:limit]",
                [
                    "truncate returns strings longer than the limit. Fix it so the suffix fits inside the limit.",
                    "test_truncate is failing, please fix",
                ],
                "`truncate` cut at the limit and then added the suffix, so results ran over",
            ),
        ],
        features=[
            Feature(
                [
                    'Add initials(name) that returns e.g. "AL" for "Ada Lovelace", plus a test.',
                    'I want an initials helper: "grace brewster hopper" -> "GBH". Tests please.',
                ],
                [
                    (
                        "textkit.py",
                        "def word_count(text):\n    return len(text.split())\n",
                        "def word_count(text):\n    return len(text.split())\n\n\ndef initials(name):\n"
                        '    """"Ada Lovelace" -> "AL"."""\n    return "".join(part[0].upper() for part in '
                        "name.split())\n",
                    ),
                    (
                        "tests/test_textkit.py",
                        "from textkit import slugify, truncate, word_count\n",
                        "from textkit import initials, slugify, truncate, word_count\n",
                    ),
                    (
                        "tests/test_textkit.py",
                        '    assert word_count("") == 0\n',
                        '    assert word_count("") == 0\n\n\ndef test_initials():\n    assert initials("Ada '
                        'Lovelace") == "AL"\n'
                        '    assert initials("grace brewster hopper") == "GBH"\n',
                    ),
                ],
                ["Add initials()", "Add a test", "Run the tests"],
                "Added `initials(name)` to textkit.py (first letter of each word, upper-cased) and `test_initials`.",
            ),
            Feature(
                [
                    "Add a small CLI: `python cli.py` should read text from stdin and print the word count and the "
                    "slug of the first line.",
                    'Make a cli.py that reads stdin and prints "words: N" and "slug: ..." for the first line.',
                ],
                [
                    (
                        "cli.py",
                        "",
                        "import sys\n\nfrom textkit import slugify, word_count\n\n\ndef main():\n    text = "
                        "sys.stdin.read()\n"
                        '    first = text.strip().splitlines()[0] if text.strip() else ""\n    print(f"words: '
                        '{word_count(text)}")\n'
                        '    print(f"slug: {slugify(first)}")\n\n\nif __name__ == "__main__":\n    main()\n',
                    )
                ],
                ["Write cli.py", "Try it on sample text", "Run the tests"],
                "Added cli.py: it reads stdin and prints `words: N` and `slug: ...` for the first line, using the "
                "existing helpers.",
                check='printf "My First Post\\nhello there\\n" | python cli.py',
            ),
        ],
        questions=[
            Question(
                [
                    "How does slugify work? Walk me through it.",
                    "What does slugify do with accents and punctuation? Just explain.",
                ],
                "def slugify",
                ["textkit.py"],
                "`slugify` ({textkit.py:def slugify}) lower-cases and trims the text, replaces every run of "
                "characters outside a-z and 0-9 with one dash, then strips dashes from both ends. So punctuation "
                'and spaces become single dashes, and accented letters (é, ü) are treated as separators too: "Café '
                'Olé" becomes "caf-ol". If you want those kept, it would need `unicodedata.normalize` first.',
            ),
        ],
    ),
    Repo(
        names=["inventory", "stock-keeper", "warehouse", "shop-stock"],
        files={"inventory.py": INVENTORY, "tests/test_inventory.py": INVENTORY_TESTS},
        test="python -m pytest -q",
        lang="python",
        main="inventory.py",
        bugs=[
            Bug(
                "inventory.py",
                "        if qty > have:\n",
                "        if qty >= have:\n",
                [
                    "I can't remove the last items of a SKU, it says out of stock. Fix?",
                    "Removing exactly the remaining quantity raises OutOfStock. That's a bug, please fix.",
                ],
                "`remove` raised when you took exactly the remaining amount (`>=` instead of `>`)",
            ),
            Bug(
                "inventory.py",
                "self.items[sku] = self.items.get(sku, 0) + qty",
                "self.items[sku] = qty",
                [
                    "Adding the same SKU twice overwrites the count instead of adding. Fix please.",
                    "test_add_and_count fails, figure out why and fix it",
                ],
                "`add` overwrote the count instead of adding to it",
            ),
            Bug(
                "inventory.py",
                "return sum(self.items.values())",
                "return len(self.items)",
                [
                    "total() gives the number of SKUs, not the number of items. Fix it",
                    "The total is wrong. Tests are failing, have a look.",
                ],
                "`total` counted SKUs instead of summing quantities",
            ),
        ],
        features=[
            Feature(
                [
                    "Add low_stock(threshold) that returns the SKUs with fewer than threshold items, sorted. Test it.",
                    "I need a way to list what's running low: low_stock(5) -> sorted SKUs under 5. Add tests.",
                ],
                [
                    (
                        "inventory.py",
                        "    def total(self):\n        return sum(self.items.values())\n",
                        "    def total(self):\n        return sum(self.items.values())\n\n    def low_stock(self, "
                        "threshold):\n"
                        '        """SKUs with fewer than `threshold` items, sorted."""\n'
                        "        return sorted(sku for sku, n in self.items.items() if n < threshold)\n",
                    ),
                    (
                        "tests/test_inventory.py",
                        "    assert inv.total() == 5\n",
                        "    assert inv.total() == 5\n\n\ndef test_low_stock():\n    inv = Inventory()\n    "
                        'inv.add("b", 1)\n'
                        '    inv.add("a", 2)\n    inv.add("c", 9)\n    assert inv.low_stock(5) == ["a", "b"]\n',
                    ),
                ],
                ["Add low_stock()", "Add a test", "Run the tests"],
                "Added `Inventory.low_stock(threshold)` (SKUs under the threshold, sorted) and `test_low_stock`.",
            ),
            Feature(
                [
                    "Add saving and loading: a storage.py with save(inv, path) and load(path) using JSON. With a test.",
                    "Inventories should survive restarts. Add JSON save/load in a new storage module and test it.",
                ],
                [
                    (
                        "storage.py",
                        "",
                        "import json\n\nfrom inventory import Inventory\n\n\ndef save(inv, path):\n    with "
                        'open(path, "w") as f:\n'
                        "        json.dump(inv.items, f, indent=2, sort_keys=True)\n\n\ndef load(path):\n    inv = "
                        "Inventory()\n"
                        "    with open(path) as f:\n        for sku, qty in json.load(f).items():\n            "
                        "inv.add(sku, qty)\n    return inv\n",
                    ),
                    (
                        "tests/test_storage.py",
                        "",
                        "from inventory import Inventory\nfrom storage import load, save\n\n\ndef "
                        "test_round_trip(tmp_path):\n"
                        '    inv = Inventory()\n    inv.add("apple", 3)\n    path = tmp_path / "stock.json"\n    '
                        "save(inv, path)\n"
                        '    assert load(path).count("apple") == 3\n',
                    ),
                ],
                ["Write storage.py", "Add a round-trip test", "Run the tests"],
                "Added storage.py with `save(inv, path)` and `load(path)` (plain JSON of SKU counts) and a "
                "round-trip test in tests/test_storage.py.",
            ),
        ],
        questions=[
            Question(
                [
                    "What happens when I remove more than is in stock?",
                    "Explain how removing items works, I don't want changes.",
                ],
                "def remove|OutOfStock",
                ["inventory.py"],
                "`Inventory.remove` ({inventory.py:def remove}) looks up how many you have, and if you ask for more "
                'it raises `OutOfStock` with a message like "only 1 of plum left", without changing anything. '
                "Otherwise it subtracts, and when a SKU reaches 0 it's deleted from `items`, so `count` returns 0 "
                "for it and it no longer shows up at all.",
            ),
        ],
    ),
    Repo(
        names=["durations", "timeparse", "worklog", "timer-tools"],
        files={"durations.py": DURATIONS, "tests/test_durations.py": DURATIONS_TESTS},
        test="python -m pytest -q",
        lang="python",
        main="durations.py",
        bugs=[
            Bug(
                "durations.py",
                "    if s or not out:\n",
                "    if s:\n",
                [
                    'format_seconds(0) returns an empty string, it should be "0s". Fix',
                    "One of the format tests fails, can you fix it?",
                ],
                '`format_seconds` returned an empty string for 0; it now falls back to "0s"',
            ),
            Bug(
                "durations.py",
                "m, s = divmod(rest, 60)",
                "m, s = divmod(total, 60)",
                [
                    "format_seconds(5400) gives 1h90m. Fix it please.",
                    "Durations over an hour format wrong, see the tests",
                ],
                "`format_seconds` took the minutes from the full total instead of what's left after the hours",
            ),
        ],
        features=[
            Feature(
                [
                    'Support days too: parse("1d2h") and format_seconds should use d for 86400 s. Update the tests.',
                    "Add a 'd' unit for days to both parse and format_seconds, with tests.",
                ],
                [
                    (
                        "durations.py",
                        '_PART = re.compile(r"(\\d+)([hms])")\n_SECONDS = {"h": 3600, "m": 60, "s": 1}\n',
                        '_PART = re.compile(r"(\\d+)([dhms])")\n_SECONDS = {"d": 86400, "h": 3600, "m": 60, "s": 1}\n',
                    ),
                    (
                        "durations.py",
                        '    h, rest = divmod(total, 3600)\n    m, s = divmod(rest, 60)\n    out = ""\n',
                        "    d, rest = divmod(total, 86400)\n    h, rest = divmod(rest, 3600)\n    m, s = "
                        'divmod(rest, 60)\n    out = ""\n'
                        '    if d:\n        out += f"{d}d"\n',
                    ),
                    (
                        "tests/test_durations.py",
                        '    assert format_seconds(0) == "0s"\n',
                        '    assert format_seconds(0) == "0s"\n\n\ndef test_days():\n    assert parse("1d2h") == '
                        "93600\n"
                        '    assert format_seconds(93600) == "1d2h"\n',
                    ),
                ],
                ["Parse the d unit", "Format days", "Add tests", "Run the tests"],
                "Added days: `parse` accepts `d` (86400 s) and `format_seconds` puts days first, e.g. `1d2h`; "
                "`test_days` covers both.",
            ),
        ],
        questions=[
            Question(
                ["Which inputs does parse accept? Explain, no edits.", "How strict is the duration parser?"],
                "def parse|_PART",
                ["durations.py"],
                "`parse` ({durations.py:def parse}) drops spaces, then reads number+unit pairs with `_PART` "
                "({durations.py:_PART =}): units `h`, `m` and `s` only. It rebuilds the string from the pairs it "
                'found and raises `ValueError` unless that matches the input exactly, so "1h30m" and "2h 5s" work, '
                'while "abc", "10x", "1.5h" and an empty string are rejected. Repeats like "1h1h" are accepted and '
                "added up.",
            ),
        ],
    ),
    Repo(
        names=["cart", "shop-cart", "cart-js", "basket"],
        files={"package.json": "", "src/cart.js": CART, "test/cart.test.js": CART_TESTS},
        test="npm test",
        lang="js",
        main="src/cart.js",
        bugs=[
            Bug(
                "src/cart.js",
                "sum + lineTotal(item)",
                "sum + item.price",
                [
                    "The cart total ignores quantities. Fix it.",
                    "cartTotal is wrong when qty > 1, tests fail. Please fix",
                ],
                "`cartTotal` added each item's price instead of its line total (price × qty)",
            ),
            Bug(
                "src/cart.js",
                "n + item.qty",
                "n + 1",
                ["itemCount counts lines, not items. Fix please", "The item count test fails, can you fix it?"],
                "`itemCount` added 1 per line instead of each line's quantity",
            ),
        ],
        features=[
            Feature(
                [
                    "Add applyCoupon(total, code): SAVE10 takes 10% off, FREESHIP takes 4.99 off, unknown codes "
                    "change nothing. Test it.",
                    "I need coupon support: applyCoupon(total, code) with SAVE10 (10% off) and FREESHIP (minus "
                    "4.99), never below 0. Tests too.",
                ],
                [
                    (
                        "src/cart.js",
                        "export function itemCount(items) {",
                        "const COUPONS = {\n  SAVE10: (total) => total * 0.9,\n  FREESHIP: (total) => total - "
                        "4.99,\n};\n\n"
                        "export function applyCoupon(total, code) {\n  const apply = COUPONS[code];\n"
                        "  return apply ? Math.max(0, Math.round(apply(total) * 100) / 100) : total;\n}\n\n"
                        "export function itemCount(items) {",
                    ),
                    (
                        "test/cart.test.js",
                        'import { cartTotal, itemCount, lineTotal } from "../src/cart.js";',
                        'import { applyCoupon, cartTotal, itemCount, lineTotal } from "../src/cart.js";',
                    ),
                    (
                        "test/cart.test.js",
                        "  assert.equal(itemCount(items), 4);\n});\n",
                        '  assert.equal(itemCount(items), 4);\n});\n\ntest("coupons", () => {\n  '
                        'assert.equal(applyCoupon(50, "SAVE10"), 45);\n'
                        '  assert.equal(applyCoupon(3, "FREESHIP"), 0);\n  assert.equal(applyCoupon(20, "NOPE"), '
                        "20);\n});\n",
                    ),
                ],
                ["Add applyCoupon", "Add a test", "Run the tests"],
                "Added `applyCoupon(total, code)` to src/cart.js with SAVE10 and FREESHIP (rounded to cents, never "
                'below 0; unknown codes return the total) and a "coupons" test.',
            ),
        ],
        questions=[
            Question(
                ["How is the cart total computed?", "Explain cart.js to me, no changes needed."],
                "export function",
                ["src/cart.js"],
                "src/cart.js has three small functions: `lineTotal` ({src/cart.js:export function lineTotal}) is "
                "price × qty for one item, `cartTotal` ({src/cart.js:export function cartTotal}) adds up the line "
                "totals with `reduce` starting at 0 (so an empty cart is 0), and `itemCount` ({src/cart.js:export "
                "function itemCount}) adds up the quantities. There's no rounding, tax or discount yet.",
            ),
        ],
    ),
]


def repo_files(repo: Repo, slug: str) -> dict[str, str]:
    return {k: (_pkg(slug) if k == "package.json" else v) for k, v in repo.files.items()}


def line_of(text: str, needle: str) -> int:
    for i, ln in enumerate(text.split("\n"), 1):
        if needle in ln:
            return i
    raise Drop(f"no line with {needle!r}")


def fill_lines(sb: Sandbox, answer: str) -> str:
    def sub(m: re.Match) -> str:
        f, needle = m.group(1), m.group(2)
        return f"{f}:{line_of(sb.text(f), needle)}"

    return re.sub(r"\{([\w./]+):([^}]+)\}", sub, answer)


# --------------------------------------------------------------------------
# Wording
# --------------------------------------------------------------------------

LOOK_FIRST = ["", "", "Let me check for project instructions first.", "First, any AGENTS.md files?"]
RUN_TESTS = ["", "Let me run the tests to see what fails.", "Running the tests first.", "I'll start with the tests."]
READ_SRC = ["", "", "Let me read the code.", "Now the source."]
AFTER_FIX = ["", "Now the tests again.", "Re-running the tests.", ""]
TESTS_PASS = ["`{cmd}` passes now ({n}).", "Tests pass: {n}.", "Checked with `{cmd}`: {n}."]


def passed_count(out: str) -> str:
    m = re.search(r"(\d+) passed", out) or re.search(r"(?:#|\u2139) pass (\d+)", out)
    if not m:
        raise Drop(f"no pass count in {out[-300:]}")
    return f"{m.group(1)} passed" if "passed" in m.group(0) else f"{m.group(1)} tests pass"


def tests_line(rng: random.Random, cmd: str, out: str) -> str:
    return pick(rng, TESTS_PASS).format(cmd=cmd, n=passed_count(out))


def failing(out: str) -> bool:
    return not out.rstrip().endswith("[exit code 0]")


# --------------------------------------------------------------------------
# Scenarios
# --------------------------------------------------------------------------


@dataclass
class Setup:
    """What the system prompt is built from, plus the sandbox."""

    name: str
    root: str
    mode: str
    network: bool
    instructions: str | None
    now: str
    # The prompt's team lines: "lead" (any session the user starts) or a helper of the lead titled ``lead``.
    team: str = "lead"
    lead: str = ""
    branch: str = ""
    # The user's provider makes pictures and videos: generate_image / generate_video are offered.
    media: bool = False


def _setup(
    rng: random.Random,
    name: str,
    *,
    scratch: bool = False,
    mode: str | None = None,
    network: bool | None = None,
    instructions: str | None = None,
) -> Setup:
    user = pick(rng, USERS)
    if scratch:
        name = f"Untitled {rng.randint(1, 6)}"
        root = f"/Users/{user}/NeuralGTR Code/{name}"
    else:
        root = f"/Users/{user}/{pick(rng, FOLDERS)}/{name}"
    mode = mode or pick(rng, ["ask", "auto-edit", "auto-edit", "full-auto", "full-auto"])
    net = network if network is not None else rng.random() < 0.15
    return Setup(name, root, mode, net, instructions, _date(rng))


def _agents_check(s: Session, st: Setup) -> None:
    """The prompt's first rule: look for AGENTS.md files before anything else."""
    if st.instructions:
        return
    s.step(pick(s.rng, LOOK_FIRST), ("glob", {"pattern": "**/AGENTS.md"}))


def bug_fix(rng: random.Random, recover: bool = False) -> tuple[Setup, Session] | None:
    repo = pick(rng, REPOS)
    bug = pick(rng, repo.bugs)
    slug = pick(rng, repo.names)
    files = repo_files(repo, slug)
    if bug.good not in files[bug.file]:
        raise Drop("bug snippet missing")
    files[bug.file] = files[bug.file].replace(bug.good, bug.bad, 1)
    st = _setup(rng, slug)
    sb = Sandbox(files, st.root, network=st.network)
    s = Session(sb, rng)
    try:
        s.user(pick(rng, bug.asks))
        _agents_check(s, st)
        out = s.run(pick(rng, RUN_TESTS), repo.test, code=None)
        if not failing(out):
            raise Drop("tests passed before the fix")
        s.step(pick(rng, READ_SRC), ("read_file", {"path": bug.file}))
        if recover:
            _recover_edit(s, bug.file, bug.bad, bug.good)
        else:
            s.step("", ("edit_file", {"path": bug.file, "old_string": bug.bad, "new_string": bug.good}))
        out = s.run(pick(rng, AFTER_FIX), repo.test)
        s.say(f"Fixed: {bug.why}. {tests_line(rng, repo.test, out)}")
        return st, s
    finally:
        sb.close()


def _recover_edit(s: Session, path: str, old: str, new: str) -> None:
    """A first edit that fails as the app reports it, then a re-read and the right edit."""
    rng = s.rng
    text = s.sb.text(path)
    wrong = None
    if text.count(old) == 1 and "    " in old and old.replace("    ", "  ") not in text:
        wrong = (old.replace("    ", "  "), new.replace("    ", "  "))
    elif text.count(old) == 1 and " " in old.strip():
        a, b = old.strip().split(" ", 1)
        if f"{a}  {b}" not in text:
            wrong = (old.replace(f"{a} {b}", f"{a}  {b}", 1), new)
    if wrong is None:
        raise Drop("no believable wrong edit")
    s.step("", ("edit_file", {"path": path, "old_string": wrong[0], "new_string": wrong[1]}), expect=False)
    s.step(
        pick(
            rng,
            [
                "The text didn't match exactly. Reading the file again.",
                "That didn't match; let me re-read the file.",
                "I'll read the file again and copy the line exactly.",
            ],
        ),
        ("read_file", {"path": path}),
    )
    s.step("", ("edit_file", {"path": path, "old_string": old, "new_string": new}))


def _ambiguous_edit(s: Session, path: str) -> bool:
    """Inventory's ``self.items.get(sku, 0)`` occurs twice: the first edit fails, a longer one works."""
    text = s.sb.text(path)
    old = "self.items.get(sku, 0)"
    if text.count(old) != 2:
        return False
    s.step(
        "", ("edit_file", {"path": path, "old_string": old, "new_string": "self.items.get(sku, 0) or 0"}), expect=False
    )
    return True


def feature(
    rng: random.Random,
    *,
    todos: bool | None = None,
    agents: str | None = None,
    changelog: bool = False,
    test_cmd: str | None = None,
) -> tuple[Setup, Session] | None:
    repo = pick(rng, REPOS)
    feat = pick(rng, repo.features)
    slug = pick(rng, repo.names)
    files = repo_files(repo, slug)
    if agents:
        files["AGENTS.md"] = agents
    if changelog:
        files["CHANGELOG.md"] = "# Changelog\n\n## Unreleased\n\n## 0.1.0\n\n- First version.\n"
    st = _setup(rng, slug, instructions=agents)
    sb = Sandbox(files, st.root, network=st.network)
    s = Session(sb, rng)
    cmd = test_cmd or repo.test
    use_todos = todos if todos is not None else (len(feat.todos) >= 3 and rng.random() < 0.6)
    plan = list(feat.todos) + (["Update the changelog"] if changelog else [])
    try:
        s.user(pick(rng, feat.asks))
        _agents_check(s, st)
        if agents and rng.random() < 0.5:
            s.step("", ("glob", {"pattern": "**/AGENTS.md"}))
        _explore(s, repo, feat)
        if use_todos:
            s.step("", ("update_todos", {"todos": _todos(plan, 0)}))
        step = 0
        for i, (path, old, new) in enumerate(feat.edits):
            if old == "":
                s.step(
                    maybe(rng, pick(rng, ["Creating the new file.", "Now the new module.", ""]), 0.4),
                    ("write_file", {"path": path, "content": new}),
                )
            else:
                s.step("", ("edit_file", {"path": path, "old_string": old, "new_string": new}))
            if use_todos and step < len(plan) - 2 and i < len(feat.edits) - 1 and _todo_boundary(feat, i):
                step += 1
                s.step("", ("update_todos", {"todos": _todos(plan, step)}))
        if feat.check:
            out = s.run(maybe(rng, "Trying it out.", 0.5), feat.check)
        if changelog:
            entry = "- " + feat.done.split(":")[0].split(" (")[0].rstrip(".") + "."
            s.step(
                "",
                (
                    "edit_file",
                    {
                        "path": "CHANGELOG.md",
                        "old_string": "## Unreleased\n",
                        "new_string": f"## Unreleased\n\n{entry}\n",
                    },
                ),
            )
        if use_todos:
            s.step("", ("update_todos", {"todos": _todos(plan, len(plan) - 1)}))
        out = s.run(pick(rng, ["", "Running the tests.", "Now the tests."]), cmd)
        if use_todos:
            s.step("", ("update_todos", {"todos": _todos(plan, len(plan))}))
        extra = " Added a line to CHANGELOG.md under Unreleased." if changelog else ""
        s.say(f"{feat.done}{extra} {tests_line(rng, cmd, out)}")
        return st, s
    finally:
        sb.close()


def _todo_boundary(feat: Feature, i: int) -> bool:
    files = [p for p, _, _ in feat.edits]
    return i + 1 < len(files) and files[i + 1] != files[i]


def _todos(plan: list[str], current: int) -> list[dict]:
    return [
        {"content": t, "status": "completed" if i < current else "in_progress" if i == current else "pending"}
        for i, t in enumerate(plan)
    ]


def _explore(s: Session, repo: Repo, feat: Feature) -> None:
    rng = s.rng
    touched = list(dict.fromkeys(p for p, old, _ in feat.edits if old))
    if rng.random() < 0.5:
        s.step("", ("list_dir", {}))
    reads = list(dict.fromkeys([repo.main, *touched]))
    if rng.random() < 0.4 and len(reads) > 1:
        s.step("", *[("read_file", {"path": p}) for p in reads])
    else:
        for p in reads:
            s.step("", ("read_file", {"path": p}))


def explain(rng: random.Random) -> tuple[Setup, Session] | None:
    repo = pick(rng, REPOS)
    q = pick(rng, repo.questions)
    slug = pick(rng, repo.names)
    st = _setup(rng, slug, mode=pick(rng, ["ask", "auto-edit", "plan"]))
    sb = Sandbox(repo_files(repo, slug), st.root, network=st.network)
    s = Session(sb, rng)
    try:
        s.user(pick(rng, q.asks))
        _agents_check(s, st)
        s.step("", ("grep", {"pattern": q.grep}))
        for p in q.read:
            s.step("", ("read_file", {"path": p}))
        s.say(fill_lines(sb, q.answer))
        return st, s
    finally:
        sb.close()


AGENTS_RULES = [
    ("Run the tests with `{cmd}`.", None),
    ("Every change gets a line under `## Unreleased` in CHANGELOG.md.", "changelog"),
    ("Keep functions small and give new public functions a docstring.", None),
    ("Don't add dependencies without asking.", None),
]


def follow_agents(rng: random.Random) -> tuple[Setup, Session] | None:
    repo = pick(rng, [r for r in REPOS if r.lang == "python"])
    cmd = pick(rng, ["python -m pytest -q tests", "python -m pytest -q -x"])
    rules = [AGENTS_RULES[0][0].format(cmd=cmd), AGENTS_RULES[1][0]]
    rules += rng.sample([r for r, _ in AGENTS_RULES[2:]], rng.randint(0, 2))
    agents = "# Notes for agents\n\n" + "\n".join(f"- {r}" for r in rules) + "\n"
    rng2 = random.Random(rng.random())
    rng2.choice = lambda xs: repo if xs is REPOS else random.Random.choice(rng2, xs)  # type: ignore[method-assign]
    return feature(rng2, agents=agents, changelog=True, test_cmd=cmd)


def plan_mode(rng: random.Random) -> list[tuple[Setup, Session]] | None:
    """Two rows: plan mode ending in propose_plan; then the approved plan carried out."""
    repo = pick(rng, REPOS)
    feat = pick(rng, repo.features)
    slug = pick(rng, repo.names)
    st = _setup(rng, slug, mode="plan")
    sb = Sandbox(repo_files(repo, slug), st.root, network=st.network)
    s = Session(sb, rng)
    try:
        s.user(pick(rng, feat.asks))
        _agents_check(s, st)
        _explore(s, repo, feat)
        lines = []
        for path, old, _new in feat.edits:
            what = "new file" if not old else "edit"
            lines.append(f"- `{path}` ({what})")
        steps = "\n".join(dict.fromkeys(lines))
        what = re.sub(r"^Added\b", "Add", feat.done)
        plan = f"## Plan\n\n{what}\n\nFiles:\n{steps}\n\nCheck: run `{repo.test}` and make sure everything passes."
        s.step(pick(rng, ["", "I have enough for a plan."]), ("propose_plan", {"plan": plan}))
        plan_row = Session(sb, rng, list(s.msgs[:-1]), s.n, list(s.calls))  # ends with the propose_plan call
        if any(n not in READ_TOOLS | {"propose_plan", "update_todos"} for n, *_ in s.calls):
            raise Drop("plan mode wrote")
        st_work = Setup(st.name, st.root, pick(rng, ["auto-edit", "full-auto"]), st.network, st.instructions, st.now)
        s.user(app_parts().plan_approved)
        plan_steps = feat.todos
        s.step("", ("update_todos", {"todos": _todos(plan_steps, 0)}))
        for path, old, new in feat.edits:
            if old == "":
                s.step("", ("write_file", {"path": path, "content": new}))
            else:
                s.step("", ("edit_file", {"path": path, "old_string": old, "new_string": new}))
        if feat.check:
            s.run("", feat.check)
        s.step("", ("update_todos", {"todos": _todos(plan_steps, len(plan_steps) - 1)}))
        out = s.run("", repo.test)
        s.step("", ("update_todos", {"todos": _todos(plan_steps, len(plan_steps))}))
        s.say(f"Done, as planned. {feat.done} {tests_line(rng, repo.test, out)}")
        return [(st, plan_row), (st_work, s)]
    finally:
        sb.close()


READ_TOOLS = {
    "read_file",
    "list_dir",
    "glob",
    "grep",
    "git_status",
    "git_diff",
    "git_log",
    "web_search",
    "fetch_url",
    "ask_user",
}


def recover(rng: random.Random) -> tuple[Setup, Session] | None:
    if rng.random() < 0.3:
        repo = next(r for r in REPOS if r.main == "inventory.py")
        slug = pick(rng, repo.names)
        bug = repo.bugs[1]  # add() overwrites
        files = repo_files(repo, slug)
        files[bug.file] = files[bug.file].replace(bug.good, bug.bad, 1)
        st = _setup(rng, slug)
        sb = Sandbox(files, st.root, network=st.network)
        s = Session(sb, rng)
        try:
            s.user(pick(rng, bug.asks))
            _agents_check(s, st)
            s.run(pick(rng, RUN_TESTS), repo.test, code=None)
            s.step("", ("read_file", {"path": bug.file}))
            s.step(
                "",
                (
                    "edit_file",
                    {
                        "path": bug.file,
                        "old_string": "self.items[sku] = qty",
                        "new_string": "self.items[sku] = self.items.get(sku, 0) + qty",
                    },
                ),
            )
            out = s.run("", repo.test)
            s.say(f"Fixed: {bug.why}. {tests_line(rng, repo.test, out)}")
            return st, s
        finally:
            sb.close()
    return bug_fix(rng, recover=True)


# --- Empty folder ("Start without a folder") ---------------------------------------------------


@dataclass
class Build:
    asks: list[str]
    files: Callable[[random.Random], dict[str, str]]
    run: str | None  # a command that must exit 0
    expect: str | None  # text the run's output must contain
    done: str


def _page(title: str, tagline: str, items: list[str], color: str) -> dict[str, str]:
    lis = "\n".join(f"        <li>{x}</li>" for x in items)
    html = f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{title}</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <header>
    <h1>{title}</h1>
    <p>{tagline}</p>
  </header>
  <main>
    <section>
      <h2>What we offer</h2>
      <ul>
{lis}
      </ul>
    </section>
  </main>
  <footer>
    <p>&copy; 2026 {title}</p>
  </footer>
</body>
</html>
"""
    css = f"""* {{ box-sizing: border-box; }}

body {{
  margin: 0;
  font-family: system-ui, sans-serif;
  line-height: 1.5;
  color: #222;
}}

header {{
  padding: 4rem 1rem;
  text-align: center;
  background: {color};
  color: white;
}}

main {{
  max-width: 40rem;
  margin: 0 auto;
  padding: 2rem 1rem;
}}

footer {{
  text-align: center;
  padding: 1rem;
  color: #666;
}}
"""
    return {"index.html": html, "style.css": css}


SHOPS = [
    ("Crumb & Co", "Fresh bread every morning", ["Sourdough loaves", "Croissants", "Birthday cakes"], "#b5651d"),
    (
        "Green Corner",
        "Houseplants for every windowsill",
        ["Easy-care plants", "Pots and soil", "Repotting help"],
        "#2e7d32",
    ),
    ("Pedal Works", "Bike repairs while you wait", ["Flat tyre fixes", "Brake tuning", "Full service"], "#1565c0"),
    ("Paper Lantern", "Books, cards and gifts", ["New and used books", "Handmade cards", "Gift wrapping"], "#6a1b9a"),
]

TIP_HTML = """<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Tip calculator</title>
</head>
<body>
  <h1>Tip calculator</h1>
  <label>Bill <input id="bill" type="number" min="0" step="0.01" value="50"></label>
  <label>Tip % <input id="tip" type="number" min="0" value="15"></label>
  <label>People <input id="people" type="number" min="1" value="2"></label>
  <p id="result"></p>
  <script src="script.js"></script>
</body>
</html>
"""

TIP_JS = """const $ = (id) => document.getElementById(id);

export function perPerson(bill, tipPercent, people) {
  return (bill * (1 + tipPercent / 100)) / Math.max(1, people);
}

function update() {
  const each = perPerson(Number($("bill").value), Number($("tip").value), Number($("people").value));
  $("result").textContent = `Each person pays ${each.toFixed(2)}`;
}

if (typeof document !== "undefined") {
  for (const id of ["bill", "tip", "people"]) $(id).addEventListener("input", update);
  update();
}
"""

CONVERT = '''"""Convert between kilometres and miles: python convert.py 10 km"""

import sys

KM_PER_MILE = 1.609344


def convert(value, unit):
    if unit == "km":
        return value / KM_PER_MILE, "mi"
    if unit == "mi":
        return value * KM_PER_MILE, "km"
    raise ValueError(f"unknown unit: {unit} (use km or mi)")


def main(argv):
    if len(argv) != 3:
        print("usage: python convert.py VALUE km|mi")
        return 2
    try:
        result, unit = convert(float(argv[1]), argv[2])
    except ValueError as e:
        print(e)
        return 2
    print(f"{result:.2f} {unit}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
'''

TODO_CLI = '''"""A tiny todo list: python todo.py add "buy milk" | list | done 1"""

import json
import sys
from pathlib import Path

FILE = Path("todos.json")


def load():
    return json.loads(FILE.read_text()) if FILE.exists() else []


def save(todos):
    FILE.write_text(json.dumps(todos, indent=2))


def main(argv):
    todos = load()
    cmd = argv[1] if len(argv) > 1 else "list"
    if cmd == "add" and len(argv) > 2:
        todos.append({"text": " ".join(argv[2:]), "done": False})
        save(todos)
    elif cmd == "done" and len(argv) > 2:
        todos[int(argv[2]) - 1]["done"] = True
        save(todos)
    elif cmd != "list":
        print("usage: python todo.py add TEXT | list | done N")
        return 2
    for i, t in enumerate(todos, 1):
        print(f"{i}. [{'x' if t['done'] else ' '}] {t['text']}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
'''

WORDFREQ = """// Prints the most common words in a text file: node wordfreq.js notes.txt [count]
import { readFileSync } from "node:fs";

const [file, count = "5"] = process.argv.slice(2);
if (!file) {
  console.error("usage: node wordfreq.js FILE [COUNT]");
  process.exit(2);
}
const words = readFileSync(file, "utf8").toLowerCase().match(/[a-z']+/g) ?? [];
const freq = new Map();
for (const w of words) freq.set(w, (freq.get(w) ?? 0) + 1);
const top = [...freq].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, Number(count));
for (const [w, n] of top) console.log(`${n}\\t${w}`);
"""

BUILDS: list[Build] = [
    Build(
        [
            'Make a simple landing page for my shop "{0}": a header with the tagline "{1}" and a short list of what '
            "we offer.",
            "Build me a one-page website for {0}. Tagline: {1}. List our services: {2}.",
            "I need a small static homepage for {0} ({1}). Keep it simple, HTML and CSS.",
        ],
        lambda r: _page(*pick(r, SHOPS)),
        "ls",
        "index.html",
        'Created index.html and style.css: a colored header with the name and tagline, a short "What we offer" list '
        "and a footer. Open index.html in your browser to see it; there's no build step.",
    ),
    Build(
        [
            "Make a tip calculator web page: bill, tip percent and number of people, showing what each person pays.",
            "Build a little tip-splitting page in plain HTML and JS.",
        ],
        lambda r: {"index.html": TIP_HTML, "script.js": TIP_JS},
        "node --check script.js && node -e \"import('./script.js').then(m => console.log(m.perPerson(50, 20, 2)))\"",
        "30",
        "Created index.html and script.js: three inputs (bill, tip %, people) and the share per person, updated as "
        "you type. I checked the math with node (50 with 20% tip for 2 people gives 30). Open index.html in a "
        "browser to use it.",
    ),
    Build(
        [
            "Write a command-line km/miles converter in Python.",
            "I want a small script to convert kilometres to miles and back.",
        ],
        lambda r: {"convert.py": CONVERT},
        "python convert.py 10 km && python convert.py 26.2 mi",
        "6.21 mi",
        "Created convert.py: `python convert.py 10 km` prints `6.21 mi`, and `mi` converts the other way. Bad input "
        "prints a usage line and exits with 2.",
    ),
    Build(
        [
            "Make me a tiny todo list I can use from the terminal, saved to a JSON file.",
            "Write a minimal todo CLI in Python: add, list and mark done, stored in todos.json.",
        ],
        lambda r: {"todo.py": TODO_CLI},
        'python todo.py add "buy milk" && python todo.py add "call mum" && python todo.py done 1',
        "1. [x] buy milk",
        'Created todo.py. `python todo.py add "text"` adds an item, `list` shows them and `done N` ticks one off; '
        "everything is saved in todos.json next to it. I tried add, add and done 1 and the list came out right.",
    ),
    Build(
        [
            "Write a Node script that prints the 5 most common words in a text file.",
            "I need a word frequency counter in JavaScript (node), top N words of a file.",
        ],
        lambda r: {"wordfreq.js": WORDFREQ, "sample.txt": "the cat and the dog and the bird\n"},
        "node wordfreq.js sample.txt 3",
        "3\tthe",
        "Created wordfreq.js: `node wordfreq.js FILE [COUNT]` prints the top words with their counts (ties in "
        "alphabetical order). I added sample.txt to try it; delete it if you don't need it.",
    ),
]


def from_scratch(rng: random.Random) -> tuple[Setup, Session] | None:
    b = pick(rng, BUILDS)
    files = b.files(rng)
    st = _setup(rng, "", scratch=True)
    sb = Sandbox({}, st.root, git=False, network=st.network)
    s = Session(sb, rng)
    try:
        ask = pick(rng, b.asks)
        if "{0}" in ask:
            shop = next(x for x in SHOPS if x[0] in files["index.html"])
            ask = ask.format(shop[0], shop[1], ", ".join(shop[2]).lower())
        s.user(ask)
        if rng.random() < 0.5:
            s.step(pick(rng, LOOK_FIRST), ("glob", {"pattern": "**/AGENTS.md"}))
            if rng.random() < 0.4:
                s.step("", ("list_dir", {}))
        else:
            s.step(pick(rng, ["", "The folder should be empty; checking."]), ("list_dir", {}))
            s.step("", ("glob", {"pattern": "**/AGENTS.md"}))
        names = list(files)
        todos = len(names) > 1 and rng.random() < 0.5
        plan = [f"Write {n}" for n in names] + ["Check it"]
        if todos:
            s.step("", ("update_todos", {"todos": _todos(plan, 0)}))
        for i, (path, content) in enumerate(files.items()):
            s.step("", ("write_file", {"path": path, "content": content}))
            if todos:
                s.step("", ("update_todos", {"todos": _todos(plan, i + 1)}))
        if b.run:
            out = s.run(pick(rng, ["", "Quick check.", "Let me try it."]), b.run)
            if b.expect and b.expect not in out:
                raise Drop(f"build output lacks {b.expect!r}: {out[-300:]}")
        if todos:
            s.step("", ("update_todos", {"todos": _todos(plan, len(plan))}))
        s.say(b.done)
        return st, s
    finally:
        sb.close()


# --- No network, asking first, the file nudge ---------------------------------------------------

NO_NET = [
    ("rich", "Add colored output to cli.py with the rich library.", "pip install rich"),
    ("requests", "Use requests to fetch the latest exchange rates in a new rates.py.", "pip install requests"),
    ("pyyaml", "Can you add YAML config loading? Install pyyaml and wire it up.", "pip install pyyaml"),
]

DOWNLOADS = [
    (
        "https://example.com/exports/sales.csv",
        "sales.csv",
        "Download {0} into the project and tell me how many rows it has.",
    ),
    (
        "https://example.org/data/cities.json",
        "cities.json",
        "Grab {0} and save it here as {1}, then count the entries.",
    ),
]


NO_NET_REPLIES = [
    "I couldn't install {pkg}: commands here run in a sandbox with no network, so pip can't reach PyPI. "
    "Turn on network access for this project in NeuralGTR Code (or run `{cmd}` yourself in a terminal) "
    "and ask again, and I'll finish the change. Nothing in the project was modified.",
    "`{cmd}` failed because the sandbox has no network access. Either allow network for this project in "
    "NeuralGTR Code, or install {pkg} yourself with `{cmd}`, then tell me to continue. "
    "I haven't changed any files yet.",
]
NO_DOWNLOAD_REPLIES = [
    "I can't download it: commands run in a sandbox without network access (curl couldn't resolve the host). "
    "Either turn on network for this project in NeuralGTR Code, or save the file into the project as {name} "
    "and I'll count the entries.",
    "The download failed because the sandbox has no network. If you put {name} in the project folder "
    "(or allow network access for this project in NeuralGTR Code), I'll take it from there.",
]


def no_network(rng: random.Random) -> tuple[Setup, Session] | None:
    if not sandbox_available():
        return None  # only the macOS sandbox blocks the network the way the app does
    repo = next(r for r in REPOS if r.main == "textkit.py")
    slug = pick(rng, repo.names)
    st = _setup(rng, slug, network=False)
    sb = Sandbox(repo_files(repo, slug), st.root, network=False)
    s = Session(sb, rng)
    try:
        _agents_check_later = rng.random() < 0.5
        if rng.random() < 0.6:
            pkg, ask, cmd = pick(rng, NO_NET)
            s.user(ask)
            if not _agents_check_later:
                _agents_check(s, st)
            s.step("", ("list_dir", {}))
            out = s.run(pick(rng, ["", f"First I need {pkg}."]), cmd, code=None)
            if "Could not find a version" not in out and "NameResolution" not in out:
                raise Drop("install didn't fail as without network")
            s.say(pick(rng, NO_NET_REPLIES).format(pkg=pkg, cmd=cmd))
        else:
            url, name, ask = pick(rng, DOWNLOADS)
            s.user(ask.format(url, name))
            _agents_check(s, st)
            out = s.run("", f"curl -fsSL -o {name} {url}", code=None)
            if "Could not resolve host" not in out:
                raise Drop("download didn't fail as without network")
            s.say(pick(rng, NO_DOWNLOAD_REPLIES).format(name=name))
        return st, s
    finally:
        sb.close()


JUNK = {
    "old/pricing_v1.py": "def price(x):\n    return x * 1.2\n",
    "old/notes_2024.txt": "ideas from last year\n",
    "scratch.py": "print('testing')\n",
    "out.log": "run 1 ok\nrun 2 ok\n",
}


def ask_first(rng: random.Random) -> tuple[Setup, Session] | None:
    repo = REPOS[0]
    slug = pick(rng, repo.names)
    files = repo_files(repo, slug) | JUNK
    st = _setup(rng, slug, mode=pick(rng, ["auto-edit", "full-auto"]))
    sb = Sandbox(files, st.root, network=st.network)
    s = Session(sb, rng)
    try:
        s.user(
            pick(
                rng,
                [
                    "Clean up this project, delete everything we don't need.",
                    "Get rid of the old junk files in here.",
                    "Remove whatever isn't used anymore.",
                ],
            )
        )
        _agents_check(s, st)
        s.step("", ("list_dir", {}))
        s.step("", ("list_dir", {"path": "old"}))
        s.step("", ("grep", {"pattern": "pricing_v1|scratch|notes_2024"}))
        s.say(
            "Before I delete anything, please confirm. These look unused (nothing imports or mentions them):\n\n"
            "- `old/` (pricing_v1.py, notes_2024.txt)\n- `scratch.py`\n- `out.log`\n\n"
            "pricing.py, the tests and README.md stay. They're tracked in git, so you could get them back, "
            "but `out.log` and anything uncommitted would be gone. Delete all four?"
        )
        keep_notes = rng.random() < 0.4
        s.user(
            "Yes, but keep the notes file."
            if keep_notes
            else pick(rng, ["Yes, go ahead.", "yes delete them", "Do it."])
        )
        # delete_file takes one file (or an empty folder) at a time; several calls go in one reply.
        gone_files = (
            ["old/pricing_v1.py", "scratch.py", "out.log"]
            if keep_notes
            else ["old/pricing_v1.py", "old/notes_2024.txt", "scratch.py", "out.log"]
        )
        s.step("", *[("delete_file", {"path": f}) for f in gone_files])
        if not keep_notes:
            s.step("", ("delete_file", {"path": "old"}))
        out = s.run("", repo.test)
        gone = (
            "old/pricing_v1.py, scratch.py and out.log; old/notes_2024.txt is still there"
            if keep_notes
            else "old/, scratch.py and out.log"
        )
        s.say(f"Deleted {gone}. {tests_line(rng, repo.test, out)}")
        if keep_notes and not sb.exists("old/notes_2024.txt"):
            raise Drop("notes deleted")
        return st, s
    finally:
        sb.close()


SNIPPETS = [
    (
        "What would a function look like that checks if a year is a leap year?",
        "leap.py",
        'def is_leap(year):\n    """True for leap years in the Gregorian calendar."""\n    if year % 400 == 0:\n    '
        "    return True\n"
        "    if year % 100 == 0:\n        return False\n    return year % 4 == 0\n",
        'python -c "from leap import is_leap; print([is_leap(y) for y in (1900, 2000, 2024, 2026)])"',
        "[False, True, True, False]",
    ),
    (
        "How would I write a function that splits a list into chunks of n?",
        "chunks.py",
        'def chunks(items, n):\n    """[1, 2, 3, 4, 5], 2 -> [[1, 2], [3, 4], [5]]."""\n    if n < 1:\n'
        '        raise ValueError("n must be at least 1")\n    return [items[i : i + n] for i in range(0, '
        "len(items), n)]\n",
        'python -c "from chunks import chunks; print(chunks([1, 2, 3, 4, 5], 2))"',
        "[[1, 2], [3, 4], [5]]",
    ),
    (
        "Show me a debounce function in JavaScript.",
        "debounce.js",
        "export function debounce(fn, ms) {\n  let timer;\n  return (...args) => {\n    clearTimeout(timer);\n"
        "    timer = setTimeout(() => fn(...args), ms);\n  };\n}\n",
        "node --check debounce.js && echo ok",
        "ok",
    ),
]


def file_nudge(rng: random.Random) -> tuple[Setup, Session] | None:
    """The app's nudge after a reply that only showed code, answered by writing the file."""
    ask, path, code, check, expect = pick(rng, SNIPPETS)
    st = _setup(rng, "", scratch=True)
    sb = Sandbox({}, st.root, git=False, network=st.network)
    s = Session(sb, rng)
    try:
        s.user(ask)
        lang = "javascript" if path.endswith(".js") else "python"
        s.say(f"Something like this:\n\n```{lang}\n{code}```")
        s.user(app_parts().file_nudge)
        out = s.step("", ("write_file", {"path": path, "content": code}))[0]
        if not out.startswith("Created"):
            raise Drop("not created")
        out = s.run(pick(rng, ["", "Quick check."]), check)
        if expect not in out:
            raise Drop(f"nudge check output: {out}")
        s.say(f"Saved it as {path} and checked it runs.")
        return st, s
    finally:
        sb.close()


# --------------------------------------------------------------------------
# More tools: commits and branches, multi_edit, move/delete, the web, ask_user, background commands
# --------------------------------------------------------------------------


def _pricing(rng: random.Random, **kw) -> tuple[Repo, str, Setup, Sandbox, Session]:
    repo = REPOS[0]
    slug = pick(rng, repo.names)
    st = _setup(rng, slug, **kw)
    sb = Sandbox(repo_files(repo, slug), st.root, network=st.network)
    return repo, slug, st, sb, Session(sb, rng)


def commit_fix(rng: random.Random) -> tuple[Setup, Session] | None:
    """A fix the user asks to commit (git_commit), sometimes on a new branch first (git_branch)."""
    repo = REPOS[0]
    bug = repo.bugs[0]
    slug = pick(rng, repo.names)
    files = repo_files(repo, slug)
    files[bug.file] = files[bug.file].replace(bug.good, bug.bad, 1)
    st = _setup(rng, slug)
    sb = Sandbox(files, st.root, network=st.network)
    s = Session(sb, rng)
    branch = rng.random() < 0.5
    try:
        ask = pick(
            rng,
            [
                "Fix the discount bug and commit it.",
                "apply_discount is wrong (25% off 80 should be 60). Fix it and make a commit.",
            ],
        )
        if branch:
            ask = (
                pick(rng, ["On a new branch fix/discount: ", "Make a branch called fix/discount, then: "])
                + ask[0].lower()
                + ask[1:]
            )
        s.user(ask)
        _agents_check(s, st)
        if branch:
            s.step("", ("git_branch", {"name": "fix/discount", "create": True}))
        if not failing(s.run(pick(rng, RUN_TESTS), repo.test, code=None)):
            raise Drop("tests passed before the fix")
        s.step(pick(rng, READ_SRC), ("read_file", {"path": bug.file}))
        s.step("", ("edit_file", {"path": bug.file, "old_string": bug.bad, "new_string": bug.good}))
        out = s.run(pick(rng, AFTER_FIX), repo.test)
        msg = pick(
            rng, ["Fix apply_discount dividing the percent by 10", "Fix discount percent (divide by 100, not 10)"]
        )
        got = s.step("", ("git_commit", {"message": msg, "paths": [bug.file]}))[0]
        if msg not in got or "1 file changed" not in got:
            raise Drop(f"commit: {got}")
        where = " on the new branch `fix/discount`" if branch else ""
        s.say(f"Fixed: {bug.why}. {tests_line(rng, repo.test, out)} Committed{where} as “{msg}”.")
        return st, s
    finally:
        sb.close()


def rename(rng: random.Random) -> tuple[Setup, Session] | None:
    """A rename across files: grep, edit_file in the source, multi_edit in the tests."""
    repo, _, st, sb, s = _pricing(rng)
    new = pick(rng, ["discounted", "discount_price", "price_after_discount"])
    try:
        s.user(pick(rng, [f"Rename apply_discount to {new} everywhere.", f"can you rename apply_discount -> {new}"]))
        _agents_check(s, st)
        s.step("", ("grep", {"pattern": "apply_discount"}))
        s.step(
            "", ("edit_file", {"path": "pricing.py", "old_string": "def apply_discount(", "new_string": f"def {new}("})
        )
        edits = [
            {
                "old_string": "from pricing import apply_discount, subtotal, with_tax",
                "new_string": f"from pricing import {new}, subtotal, with_tax",
            },
            {"old_string": "apply_discount(", "new_string": f"{new}(", "replace_all": True},
        ]
        s.step(
            pick(rng, ["", "Now the tests: the import and every call."]),
            ("multi_edit", {"path": "tests/test_pricing.py", "edits": edits}),
        )
        out = s.run("", repo.test)
        if "apply_discount" in sb.text("pricing.py") + sb.text("tests/test_pricing.py"):
            raise Drop("rename incomplete")
        s.say(f"Renamed `apply_discount` to `{new}` in pricing.py and the tests. {tests_line(rng, repo.test, out)}")
        return st, s
    finally:
        sb.close()


def move_old(rng: random.Random) -> tuple[Setup, Session] | None:
    repo = REPOS[0]
    slug = pick(rng, repo.names)
    st = _setup(rng, slug)
    sb = Sandbox(repo_files(repo, slug) | JUNK, st.root, network=st.network)
    s = Session(sb, rng)
    try:
        s.user(
            pick(
                rng,
                [
                    "Rename the old/ folder to archive/.",
                    "move old/ to archive/ please",
                    "Put scratch.py in a tools folder.",
                ],
            )
        )
        if "scratch" in s.msgs[-1]["content"]:
            _agents_check(s, st)
            s.step("", ("grep", {"pattern": "scratch"}))
            s.step("", ("move_file", {"from": "scratch.py", "to": "tools/scratch.py"}))
            s.say("Moved scratch.py to tools/scratch.py. Nothing imported it, so nothing else needed changing.")
        else:
            _agents_check(s, st)
            s.step("", ("grep", {"pattern": "old/"}))
            s.step("", ("move_file", {"from": "old", "to": "archive"}))
            s.say(
                "Renamed `old/` to `archive/` (pricing_v1.py and notes_2024.txt are inside). Nothing in the code "
                ""
                ""
                ""
                ""
                ""
                "referred to the old path."
            )
        return st, s
    finally:
        sb.close()


TALLOW_HITS = (
    "[1] Configuration · tallow docs\nhttps://tallow.example/docs/config (2026-10-12)\n"
    "tallow reads tallow.toml in the project root. Settings: index, ignore, workers.\n\n"
    "[2] tallow 4.2.0 released\nhttps://blog.tallow.example/4-2 (2026-11-18)\nFaster indexing and a new --json flag."
)
TALLOW_PAGE = (
    "Title: Configuration · tallow docs\nURL: https://tallow.example/docs/config\n\n"
    "tallow reads tallow.toml from the project root.\n\n"
    "[index]\nenabled = true    # set false to turn indexing off\nignore = []       # folders to skip, e.g. "
    ""
    ""
    ""
    ""
    ""
    '["build", "dist"]\n\n'
    "[run]\nworkers = 4"
)


def web_docs(rng: random.Random) -> tuple[Setup, Session] | None:
    """Looking up a tool's config format with web_search and fetch_url (fictional .example docs), then writing it."""
    repo, _, st, sb, s = _pricing(rng)
    sb.web = {"tallow config file": TALLOW_HITS, "https://tallow.example/docs/config": TALLOW_PAGE}
    try:
        s.user(
            pick(
                rng,
                [
                    "Add a tallow config that skips the build and dist folders. Check the tallow docs for the format.",
                    "set up tallow.toml so it ignores build/ and dist/ (look up the format)",
                ],
            )
        )
        _agents_check(s, st)
        s.step(pick(rng, ["", "Looking up the config format."]), ("web_search", {"query": "tallow config file"}))
        s.step("", ("fetch_url", {"url": "https://tallow.example/docs/config"}))
        content = '[index]\nenabled = true\nignore = ["build", "dist"]\n'
        s.step("", ("write_file", {"path": "tallow.toml", "content": content}))
        s.run("", "python -c \"import tomllib; print(tomllib.load(open('tallow.toml', 'rb')))\"")
        s.say(
            'Added **tallow.toml** with `ignore = ["build", "dist"]` under `[index]`, the format from the tallow '
            ""
            ""
            ""
            ""
            ""
            "docs (tallow.example/docs/config). It parses as valid TOML."
        )
        return st, s
    finally:
        sb.close()


def ask_choice(rng: random.Random) -> tuple[Setup, Session] | None:
    """An open choice asked with ask_user (the turn ends), then carried out after the user's pick."""
    repo, _, st, sb, s = _pricing(rng, mode=pick(rng, ["auto-edit", "full-auto"]))
    try:
        s.user(pick(rng, ["Make the tax rate configurable.", "I want to set the tax rate without editing code."]))
        _agents_check(s, st)
        s.step("", ("read_file", {"path": "pricing.py"}))
        q = "Where should the tax rate come from?"
        choices = ["A config.toml file", "An environment variable (TAX_RATE)", "A function argument default"]
        s.step("", ("ask_user", {"question": q, "choices": choices}))
        pick_env = rng.random() < 0.5
        s.user(choices[1] if pick_env else choices[0])
        if pick_env:
            code = (
                '\n\ndef default_tax_rate():\n    """TAX_RATE from the environment, 0.2 when unset."""\n    '
                ""
                ""
                ""
                ""
                ""
                'import os\n\n    return float(os.environ.get("TAX_RATE", "0.2"))\n'
            )
            check = 'TAX_RATE=0.07 python -c "from pricing import default_tax_rate; print(default_tax_rate())"'
            want, done = (
                "0.07",
                "Added `default_tax_rate()` to pricing.py: it reads `TAX_RATE` from the environment and falls back "
                ""
                ""
                ""
                ""
                ""
                "to 0.2.",
            )
        else:
            s.step("", ("write_file", {"path": "config.toml", "content": "tax_rate = 0.2\n"}))
            code = (
                '\n\ndef default_tax_rate(path="config.toml"):\n    """tax_rate from config.toml."""\n    import '
                ""
                ""
                ""
                ""
                ""
                'tomllib\n\n    with open(path, "rb") as f:\n        return float(tomllib.load(f)["tax_rate"])\n'
            )
            check = 'python -c "from pricing import default_tax_rate; print(default_tax_rate())"'
            want, done = (
                "0.2",
                "Added **config.toml** (`tax_rate = 0.2`) and `default_tax_rate()` in pricing.py, which reads it.",
            )
        tail = "    return round(amount * (1 + rate), 2)\n"
        s.step("", ("edit_file", {"path": "pricing.py", "old_string": tail, "new_string": tail + code}))
        out = s.run("", check)
        if want not in out:
            raise Drop(f"tax check: {out}")
        test_out = s.run("", repo.test)
        s.say(f"{done} {tests_line(rng, repo.test, test_out)}")
        return st, s
    finally:
        sb.close()


WATCHER = """import pathlib
import sys
import time

src = pathlib.Path("page.md")


def build():
    html = "<h1>" + src.read_text().splitlines()[0].lstrip("# ") + "</h1>"
    pathlib.Path("index.html").write_text(html)
    print("Built index.html", flush=True)


build()
if "--watch" in sys.argv:
    print("Watching page.md for changes...", flush=True)
    seen = src.stat().st_mtime_ns
    while True:
        time.sleep(0.3)
        now = src.stat().st_mtime_ns
        if now != seen:
            seen = now
            build()
"""


def background(rng: random.Random) -> tuple[Setup, Session] | None:
    """A watcher started with start_background, checked with read_background, stopped with stop_background."""
    name = pick(rng, ["site", "landing-page", "my-page"])
    st = _setup(rng, name)
    sb = Sandbox(
        {
            "build.py": WATCHER,
            "page.md": "# Welcome\n\nHello.\n",
            "README.md": "Run `python build.py --watch` while editing.\n",
        },
        st.root,
        network=st.network,
    )
    s = Session(sb, rng)
    title = pick(rng, ["Open Days", "Spring Sale", "Hello there"])
    try:
        s.user(f"Change the page title to “{title}” and make sure the build watcher picks it up.")
        _agents_check(s, st)
        s.step("", ("read_file", {"path": "README.md"}))
        out = s.step("", ("start_background", {"command": "python build.py --watch"}))[0]
        if "Watching" not in out or "[still running]" not in out:
            raise Drop(f"watcher: {out}")
        s.step("", ("edit_file", {"path": "page.md", "old_string": "# Welcome", "new_string": f"# {title}"}))
        time.sleep(1.0)
        out = s.step("", ("read_background", {"id": "bg1"}))[0]
        if "Built index.html" not in out:
            raise Drop(f"no rebuild: {out}")
        s.step("", ("stop_background", {"id": "bg1"}))
        if title not in sb.text("index.html"):
            raise Drop("index.html not rebuilt")
        s.say(
            f"Changed the title to “{title}”. The watcher rebuilt index.html right after the edit; "
            "I stopped it again (`python build.py --watch` restarts it)."
        )
        return st, s
    finally:
        sb.close()


def recent_log(rng: random.Random) -> tuple[Setup, Session] | None:
    """Answering "what changed lately" from git_log."""
    repo, _, st, sb, s = _pricing(rng)
    try:
        for f, msg in (("README.md", "Document the tax helper"), ("pricing.py", "Round discounts to cents")):
            (sb.root / f).write_text(sb.text(f) + "\n")
            sb._git("-c", "user.name=sam", "-c", "user.email=sam@example.com", "commit", "-qam", msg)
        s.user(pick(rng, ["What changed recently in this repo?", "what were the last few commits?"]))
        _agents_check(s, st)
        out = s.step("", ("git_log", {"count": 10}))[0]
        if "Round discounts to cents" not in out:
            raise Drop("log")
        s.say(
            "The last three commits:\n\n1. Round discounts to cents (sam)\n2. Document the tax helper (sam)\n3. "
            ""
            ""
            ""
            ""
            ""
            "Initial commit (dev)"
        )
        return st, s
    finally:
        sb.close()


# --------------------------------------------------------------------------
# Sessions that work together (docs/product/desktop.md#sessions-that-work-together)
# --------------------------------------------------------------------------

# What the agent host (HOST_TS, teamTool) answers; tests/synthetic/test_codeagent.py checks each
# literal part still appears there. The longer texts (the board, wait reports, briefs, refusals) come from
# web/src/lib/agent/team.ts itself through the bridge.
HELPER_STARTED = (
    "Started the helper session “{title}” (id {id}) on the branch {branch}, in its own worktree. It works on its own; "
    "you're told when its turn ends (or wait_for_sessions). Tell it more with message_session."
)
SENT_WORKING = "Sent. “{title}” is working and gets it before its next step."
MERGE_TAIL = "\nRun the project's checks on the merged result before you report."

# The batch of the export being built (code_agent_conversations): team.ts texts become refs filled after its one Node
# run. Without one (tests), each is called at once.
_batch: list[app_prompts.Batch] = []


def team_text(name: str, *args: object) -> str:
    if _batch:
        return _batch[-1].ref("agentTeam", name, *args)
    return app_prompts.call("agentTeam", name, *args)


def _session_id(rng: random.Random) -> str:
    """loop.ts ``newId``: 8 base-36 characters and a base-36 timestamp."""
    abc = "0123456789abcdefghijklmnopqrstuvwxyz"
    return "".join(rng.choice(abc) for _ in range(8)) + "m" + "".join(rng.choice(abc) for _ in range(7))


def _entry(
    sid: str, title: str, state: str, *, held=(), doing: str = "", lead: str = "", branch: str = "", reply: str = ""
):
    """A board entry (team.ts ``BoardEntry``) with just what the board and wait reports read."""
    session = {
        "id": sid,
        "title": title,
        "todos": [{"content": doing, "status": "in_progress"}] if doing else [],
        "items": [{"kind": "assistant", "text": reply}] if reply else [],
        **({"lead": lead} if lead else {}),
        **({"branch": branch} if branch else {}),
    }
    return {"session": session, "state": state, "held": list(held), "waitingOn": []}


def _apply(sb: Sandbox, edits: list[tuple[str, str, str]]) -> None:
    for path, old, new in edits:
        p = sb.root / path
        if old == "":
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(new)
        else:
            text = p.read_text()
            if old not in text:
                raise Drop(f"edit doesn't apply to {path}")
            p.write_text(text.replace(old, new, 1))


def _git_ok(sb: Sandbox, *args: str) -> str:
    r = sb._git("-c", "user.name=dev", "-c", "user.email=dev@example.com", *args)
    if r.returncode != 0:
        raise Drop(f"git {args[0]}: {r.stderr[-300:]}")
    return r.stdout


SPLIT_ASKS = [
    "Use helper sessions for this, one per part: {a} Also: {b}",
    "Two separate things, do them in parallel with helpers.\n\n1. {a}\n2. {b}",
    "Split this into helper sessions so they run at the same time: {a} And second: {b}",
]
HELPER_TITLES = [
    ("Pricing: format_money", "Receipt module"),
    ("textkit: initials", "Small CLI"),
    ("Inventory: low_stock", "Save and load"),
]


def team_lead(rng: random.Random) -> tuple[Setup, Session] | None:
    """The user asks for helpers: two start_helper calls, wait_for_sessions, each branch reviewed, merged, tested."""
    i = rng.randrange(3)
    repo = REPOS[i]
    fa, fb = repo.features[0], repo.features[1]
    if {p for p, _, _ in fa.edits} & {p for p, _, _ in fb.edits}:
        raise Drop("parts share files")
    slug = pick(rng, repo.names)
    st = _setup(rng, slug, mode=pick(rng, ["auto-edit", "full-auto"]))
    sb = Sandbox(repo_files(repo, slug), st.root, network=st.network)
    s = Session(sb, rng)
    try:
        s.user(pick(rng, SPLIT_ASKS).format(a=pick(rng, fa.asks), b=pick(rng, fb.asks)))
        _agents_check(s, st)
        reads = list(dict.fromkeys([repo.main, *(p for p, old, _ in fa.edits + fb.edits if old)]))
        s.step(
            maybe(rng, "Reading the code first, so each helper gets a precise brief.", 0.5),
            *[("read_file", {"path": p}) for p in reads],
        )
        helpers = []
        for title, feat in zip(HELPER_TITLES[i], (fa, fb), strict=True):
            files = ", ".join(dict.fromkeys(p for p, _, _ in feat.edits))
            prompt = (
                f"In this project ({repo.lang}), {feat.asks[0][0].lower()}{feat.asks[0][1:]}\n\n"
                f"Only touch {files}; another helper works on other files at the same time. "
                f"Check it with `{repo.test}`. Report the files you changed and the test result."
            )
            sid = _session_id(rng)
            branch = f"ngtr/helper-{rng.randrange(16**6):06x}"
            helpers.append((title, feat, prompt, sid, branch))
        s.answered(
            pick(
                rng,
                [
                    "Starting two helpers, one per part; their files don't overlap.",
                    "Two helpers, one for each part.",
                    "",
                ],
            ),
            *[
                ("start_helper", {"description": t, "prompt": p}, HELPER_STARTED.format(title=t, id=sid, branch=b))
                for t, _, p, sid, b in helpers
            ],
        )
        # Each helper's work, as its worktree leaves it: committed on its branch when the lead merges it.
        replies = {}
        for title, feat, _, sid, branch in helpers:
            _git_ok(sb, "switch", "-q", "-c", branch)
            _apply(sb, feat.edits)
            out = sb.run_command(repo.test)
            if not out.rstrip().endswith("[exit code 0]"):
                raise Drop(f"helper's tests fail: {out[-300:]}")
            _git_ok(sb, "add", "-A")
            _git_ok(sb, "commit", "-q", "-m", f"{title} (helper session)")
            _git_ok(sb, "switch", "-q", "main")
            changed = ", ".join(dict.fromkeys(p for p, _, _ in feat.edits))
            replies[sid] = f"Done. Changed {changed}. `{repo.test}`: {passed_count(out)}. Nothing left."
        report = team_text(
            "waitReport",
            [_entry(sid, t, "idle", lead="lead", branch=b, reply=replies[sid]) for t, _, _, sid, b in helpers],
            False,
        )
        s.answered(maybe(rng, "Waiting for both helpers.", 0.5), ("wait_for_sessions", {}, report))
        s.step(
            maybe(rng, "Both finished. Reviewing their branches.", 0.6),
            *[("git_diff", {"ref": f"main...{b}"}) for *_, b in helpers],
        )
        for _, _, _, sid, branch in helpers:
            out = _git_ok(sb, "merge", "--no-edit", branch).strip() or f"Merged {branch} into main."
            s.answered("", ("merge_helper", {"session": sid}, clip(out, 600) + MERGE_TAIL))
        out = s.run(pick(rng, ["Running the tests on the merged result.", "Now the checks on main.", ""]), repo.test)
        done = " ".join(f"**{t}:** {f.done}" for t, f, *_ in helpers)
        s.say(
            f"Both helpers finished and their branches are merged into main. {done} {tests_line(rng, repo.test, out)}"
        )
        return st, s
    finally:
        sb.close()


def held_file(rng: random.Random) -> tuple[Setup, Session] | None:
    """An edit refused because another working session holds the file: the board, then a message or a wait."""
    repo = REPOS[0]
    bug = repo.bugs[0]
    slug = pick(rng, repo.names)
    files = repo_files(repo, slug)
    files[bug.file] = files[bug.file].replace(bug.good, bug.bad, 1)
    st = _setup(rng, slug, mode=pick(rng, ["auto-edit", "full-auto"]))
    sb = Sandbox(files, st.root, network=st.network)
    s = Session(sb, rng)
    me, other = _session_id(rng), _session_id(rng)
    title, doing, did = pick(
        rng,
        [
            ("Type hints for pricing", "Add type hints to pricing.py", "Added type hints to pricing.py"),
            ("Tidy pricing docstrings", "Rewrite the docstrings in pricing.py", "Rewrote the docstrings in pricing.py"),
            ("Pricing: rounding rules", "Round results to cents", "Rounded results to cents"),
        ],
    )
    wait = rng.random() < 0.5
    try:
        s.user(pick(rng, bug.asks))
        _agents_check(s, st)
        if not failing(s.run(pick(rng, RUN_TESTS), repo.test, code=None)):
            raise Drop("tests passed before the fix")
        s.step(pick(rng, READ_SRC), ("read_file", {"path": bug.file}))
        edit = {"path": bug.file, "old_string": bug.bad, "new_string": bug.good}
        refusal = team_text("heldRefusal", {"path": bug.file, "title": title, "id": other})
        s.answered("", ("edit_file", edit, f"Error: {refusal}"))
        board = team_text(
            "boardReport",
            [
                _entry(other, title, "working", held=[bug.file], doing=doing),
                _entry(me, pick(rng, ["Fix discount", "Discount bug"]), "working"),
            ],
            me,
        )
        s.answered(
            pick(
                rng, ["Another session is editing that file. Let me see what it's doing.", "Checking the board first."]
            ),
            ("team_board", {}, board),
        )
        if wait:
            reply = f"{did}. Tests: the discount test still fails, not my part."
            report = team_text("waitReport", [_entry(other, title, "idle", reply=reply)], False)
            s.answered(
                f"“{title}” should finish soon and the fix is one line, so I'll wait for it "
                "rather than work around it.",
                ("wait_for_sessions", {"sessions": [other]}, report),
            )
            # What the other session left in the file (its own change; the bug line is still there).
            held = sb.root / bug.file
            held.write_text('"""Prices, discounts and tax for the shop."""\n\n' + held.read_text())
            s.step("It's done. Reading the file again, since it changed.", ("read_file", {"path": bug.file}))
            s.step("", ("edit_file", edit))
            out = s.run(pick(rng, AFTER_FIX), repo.test)
            s.say(
                f"Fixed: {bug.why}. I waited for the session “{title}”, which was editing {bug.file}, "
                f"then made the change. "
                f"{tests_line(rng, repo.test, out)}"
            )
        else:
            text = (
                f"The user asked me to fix a bug in {bug.file}, which you're editing, "
                "so I can't change it until you end. "
                f"Please make this change while you're in it: replace `{bug.bad.strip()}` with `{bug.good.strip()}` "
                f"({bug.why}). Then `{repo.test}` should pass."
            )
            s.answered("", ("message_session", {"to": other, "text": text}, SENT_WORKING.format(title=title)))
            s.say(
                f"The bug: {bug.why}. I couldn't make the change myself: the session “{title}” is editing {bug.file} "
                f"right now ({doing.lower()}), and two sessions can't edit one file at once. I sent it the exact fix, "
                "so it gets it before its next step. Ask me again once it's done if you want me to check the tests."
            )
        return st, s
    finally:
        sb.close()


def helper_part(rng: random.Random) -> tuple[Setup, Session] | None:
    """A helper session's turn: the lead's brief, the part done in its worktree, a short report, no commit."""
    i = rng.randrange(3)
    repo = REPOS[i]
    j = rng.randrange(2)
    feat = repo.features[j]
    slug = pick(rng, repo.names)
    lead = pick(rng, ["Pricing and receipts", "Two features", "Split: helpers", "Parallel work"])
    st = _setup(rng, slug, mode=pick(rng, ["auto-edit", "full-auto"]))
    user = st.root.split("/")[2]
    branch = f"ngtr/helper-{rng.randrange(16**6):06x}"
    st.root = f"/Users/{user}/NeuralGTR Code/.worktrees/{slug}-{rng.randrange(16**8):08x}/{branch.split('/')[1]}"
    st.team, st.lead, st.branch = "helper", lead, branch
    sb = Sandbox(repo_files(repo, slug), st.root, network=st.network)
    s = Session(sb, rng)
    files = ", ".join(dict.fromkeys(p for p, _, _ in feat.edits))
    try:
        prompt = (
            f"{feat.asks[0]}\n\nOnly touch {files}; another helper works on other files. "
            f"Check it with `{repo.test}` and report what you changed."
        )
        s.user(team_text("helperBrief", lead, prompt))
        _agents_check(s, st)
        _explore(s, repo, feat)
        for path, old, new in feat.edits:
            if old == "":
                s.step("", ("write_file", {"path": path, "content": new}))
            else:
                s.step("", ("edit_file", {"path": path, "old_string": old, "new_string": new}))
        out = s.run(pick(rng, ["", "Running the tests."]), repo.test)
        s.say(f"Done: {feat.done}\n\nChanged: {files}. Checked: `{repo.test}`, {passed_count(out)}. Left: nothing.")
        return st, s
    finally:
        sb.close()


# --------------------------------------------------------------------------
# Plain calls where the request invites a slip (docs/product/web.md#tool-call-repair)
# --------------------------------------------------------------------------

NUMBERS = {2: "two", 3: "three", 4: "four", 5: "five"}


def plain_calls(rng: random.Random) -> tuple[Setup, Session] | None:
    """Requests worded the way slips start: line numbers and counts in words, "true" settings, another harness's
    tool names (bash, cat, str_replace). The calls stay clean: the offered names, numbers as numbers, booleans as
    booleans, no null or made-up fields. The app repairs those slips for any model (lib/tools/repair.ts); a model
    that doesn't make them saves the round and the tokens."""
    i = rng.randrange(4)  # the Python repos
    repo = REPOS[i]
    slug = pick(rng, repo.names)
    st = _setup(rng, slug)
    sb = Sandbox(repo_files(repo, slug), st.root, network=st.network)
    s = Session(sb, rng)
    kind = pick(rng, ["lines", "bash", "log", "replace_all", "stat"])
    try:
        if kind == "lines":
            text = sb.text(repo.main)
            defs = [(n + 1, m.group(1)) for n, ln in enumerate(text.split("\n")) if (m := re.match(r"def (\w+)", ln))]
            if len(defs) < 2:
                raise Drop("too few functions")
            k = rng.randrange(len(defs) - 1)
            (a, name), b = defs[k], defs[k + 1][0] - 1
            while b > a and not text.split("\n")[b - 1].strip():
                b -= 1
            s.user(
                pick(
                    rng,
                    [
                        f"show me lines {a} to {b} of {repo.main}",
                        f"cat {repo.main}, just lines {a}-{b}",
                        f"What's on lines {a} through {b} in {repo.main}?",
                    ],
                )
            )
            out = s.step("", ("read_file", {"path": repo.main, "offset": a, "limit": b - a + 1}))[0]
            if f"def {name}" not in out:
                raise Drop("range")
            s.say(f"Lines {a}-{b} of {repo.main} are the whole `{name}` function, shown above.")
        elif kind == "bash":
            s.user(
                pick(
                    rng,
                    [
                        "Use bash to run the tests.",
                        "run the test suite in your shell",
                        "Can you exec the tests in a terminal?",
                    ],
                )
            )
            _agents_check(s, st)
            out = s.run("", repo.test)
            s.say(tests_line(rng, repo.test, out))
        elif kind == "log":
            for f, msg in ((repo.main, "Tidy up spacing"), ("README.md", "Note how to run the tests")):
                (sb.root / f).write_text((sb.text(f) if (sb.root / f).exists() else "") + "\n")
                sb._git("add", "-A")
                sb._git("-c", "user.name=sam", "-c", "user.email=sam@example.com", "commit", "-qm", msg)
            n = pick(rng, [2, 3])
            only = rng.random() < 0.4
            word = pick(rng, [str(n), NUMBERS[n]])
            s.user(f"What were the last {word} commits{f' that touched {repo.main}' if only else ''}?")
            args = {"count": n, **({"path": repo.main} if only else {})}
            out = s.step("", ("git_log", args))[0]
            # tools.ts gitLog: "%h %ad %an  %s"
            subjects = [f"{m[1]} ({m[0]})" for m in re.findall(r"^[0-9a-f]{7,} \S+ (\S+)  (.+)$", out, re.M)]
            if not subjects:
                raise Drop(f"log: {out[:200]}")
            lines = "\n".join(f"{j}. {x}" for j, x in enumerate(subjects, 1))
            s.say(f"The last {len(subjects)}{f' touching {repo.main}' if only else ''}, newest first:\n\n{lines}")
        elif kind == "replace_all":
            text = sb.text(repo.main)
            words = [w for w in ("amount", "text", "total", "items", "qty") if len(re.findall(rf"\b{w}\b", text)) >= 3]
            if not words:
                raise Drop("no repeated word")
            old = pick(rng, words)
            new = {"amount": "value", "text": "source", "total": "seconds", "items": "lines", "qty": "count"}[old]
            n = text.count(old)
            if new in text or len(re.findall(rf"\b{old}\b", text)) != n:
                raise Drop("not a clean rename")
            s.user(
                pick(
                    rng,
                    [
                        f"In {repo.main}, str_replace every `{old}` with `{new}`.",
                        f"rename {old} to {new} everywhere in {repo.main}, all occurrences",
                    ],
                )
            )
            s.step("", ("read_file", {"path": repo.main}))
            s.step("", ("edit_file", {"path": repo.main, "old_string": old, "new_string": new, "replace_all": True}))
            out = s.run(pick(rng, ["", "Checking the tests still pass."]), repo.test)
            done = f"Replaced all {n} occurrences of `{old}` with `{new}` in {repo.main}."
            s.say(f"{done} {tests_line(rng, repo.test, out)}")
        else:
            for f in rng.sample([p for p in sb_files(sb) if p.endswith(".py")], 2):
                (sb.root / f).write_text(sb.text(f).rstrip("\n") + "\n# TODO: check this\n")
            s.user(
                pick(
                    rng,
                    [
                        "which files have I changed? just the list",
                        "List the files with uncommitted changes, no diff please.",
                    ],
                )
            )
            out = s.step("", ("git_diff", {"stat": True}))[0]
            files = re.findall(r"^\s*(\S+)\s+\|", out, re.M)
            if len(files) != 2:
                raise Drop(f"stat: {out[:200]}")
            s.say(f"Two files have uncommitted changes: {files[0]} and {files[1]} (one added line each).")
        return st, s
    finally:
        sb.close()


def sb_files(sb: Sandbox) -> list[str]:
    return sorted(str(p.relative_to(sb.root)) for p in sb.root.rglob("*") if p.is_file() and ".git" not in p.parts)


# --------------------------------------------------------------------------
# Rows
# --------------------------------------------------------------------------

# --------------------------------------------------------------------------
# Artifacts and pictures (docs/product/desktop.md#artifacts, #pictures-and-videos)
# --------------------------------------------------------------------------

# (provider label, image model, $ per image, video model or None, $ per video second): lib/media/media.ts
# MEDIA_OFFERS, checked by a test. Chat rows (apptools.py) use the same table.
MEDIA_PROVIDERS = [
    ("OpenAI", "gpt-image-2", 0.053, None, 0.0),
    ("xAI", "grok-imagine-image", 0.02, "grok-imagine-video", 0.05),
    ("Google Gemini", "imagen-4.0-generate-001", 0.04, "veo-3.1-fast-generate-preview", 0.1),
]
# The smallest valid PNG: what a made picture is in a row's project (rows are text; the bytes never reach the model).
PNG_1PX = bytes.fromhex(
    "89504e470d0a1a0a0000000d4948445200000001000000010806000000"
    "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082"
)


def made_note(name: str, provider: str, model: str, cost: float, where: str) -> str:
    """lib/media/client.ts madeNote: what the model reads back after a picture or video."""
    money = f"{cost:.3f}" if cost < 0.1 else f"{cost:.2f}"
    what = "Made the picture" if name == "generate_image" else "Made the video"
    return f"{what} with {provider} ({model}, about ${money}). {where}"


SALES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun"]
CHART_SHOPS = ["Corner Bakery", "Fern & Twine", "Lumen Bikes", "Harbor Books", "Pebble Café"]


def bar_chart(title: str, labels: list[str], values: list[int], color: str) -> str:
    """A one-file HTML bar chart with inline SVG (what show_artifact previews)."""
    top = max(values)
    bars = []
    for i, (lab, v) in enumerate(zip(labels, values, strict=True)):
        h = round(200 * v / top)
        x = 40 + i * 60
        bars.append(
            f'    <rect x="{x}" y="{230 - h}" width="40" height="{h}" fill="{color}"/>\n'
            f'    <text x="{x + 20}" y="248" text-anchor="middle">{lab}</text>\n'
            f'    <text x="{x + 20}" y="{224 - h}" text-anchor="middle">{v}</text>'
        )
    width = 40 + len(labels) * 60
    return (
        '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
        f"<title>{title}</title>\n"
        "<style>body { font-family: system-ui, sans-serif; margin: 2rem; } text { font-size: 12px; }</style>\n"
        f"</head>\n<body>\n<h1>{title}</h1>\n"
        f'<svg viewBox="0 0 {width} 260" width="{width * 1.5:.0f}" role="img" aria-label="{title}">\n'
        + "\n".join(bars)
        + "\n</svg>\n</body>\n</html>\n"
    )


def artifact(rng: random.Random) -> tuple[Setup, Session] | None:
    """Something to look at (a chart, a logo, a diagram): write the file, then show_artifact; after a change, show it
    again. Code the user reads stays in the diff."""
    kind = pick(rng, ["chart", "chart", "logo", "diagram"])
    if kind == "diagram":
        repo = REPOS[rng.randrange(4)]
        slug = pick(rng, repo.names)
        st = _setup(rng, slug, mode=pick(rng, ["auto-edit", "full-auto"]))
        sb = Sandbox(repo_files(repo, slug), st.root, network=st.network)
    else:
        st = _setup(rng, "", scratch=True, mode=pick(rng, ["auto-edit", "full-auto"]))
        sb = Sandbox({}, st.root, git=False, network=st.network)
    s = Session(sb, rng)
    try:
        if kind == "chart":
            shop = pick(rng, CHART_SHOPS)
            values = [rng.randrange(40, 400) for _ in SALES]
            listed = ", ".join(f"{m} {v}" for m, v in zip(SALES, values, strict=True))
            s.user(
                pick(
                    rng,
                    [
                        f"Make me a bar chart of {shop}'s orders: {listed}",
                        f"can you chart these monthly orders for {shop}? {listed}",
                    ],
                )
            )
            title = f"{shop} orders, Jan-Jun"
            s.step("", ("write_file", {"path": "orders.html", "content": bar_chart(title, SALES, values, "#4f7cac")}))
            s.step("", ("show_artifact", {"path": "orders.html", "title": title}))
            best = SALES[values.index(max(values))]
            if rng.random() < 0.5:
                s.say(f"The chart is in orders.html; open the card to see it. {best} was the busiest month.")
                return st, s
            color = pick(rng, [("green", "#3c9a5f"), ("orange", "#d9822b"), ("purple", "#7a5cc2")])
            s.say(f"Here's the chart (orders.html). {best} was the busiest month.")
            s.user(pick(rng, [f"make the bars {color[0]}", f"Can you use {color[0]} instead of blue?"]))
            s.step(
                "",
                (
                    "edit_file",
                    {
                        "path": "orders.html",
                        "old_string": 'fill="#4f7cac"',
                        "new_string": f'fill="{color[1]}"',
                        "replace_all": True,
                    },
                ),
            )
            s.step("", ("show_artifact", {"path": "orders.html", "title": title}))
            s.say(f"Done: the bars are {color[0]} now, and the card shows the new version.")
        elif kind == "logo":
            name = pick(rng, ["Driftwood", "Copperline", "Fernctl", "Lumen", "Tallow"])
            s.user(
                pick(rng, [f"Design a simple SVG logo for my app {name}", f"make a logo for {name}, an svg is fine"])
            )
            svg = (
                '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 80" width="240" height="80">\n'
                '  <circle cx="40" cy="40" r="28" fill="#2f6f8f"/>\n'
                f'  <text x="40" y="49" text-anchor="middle" font-family="system-ui, sans-serif" font-size="28" '
                f'font-weight="700" fill="#fff">{name[0]}</text>\n'
                f'  <text x="80" y="50" font-family="system-ui, sans-serif" font-size="30" font-weight="600" '
                f'fill="#1d3b4a">{name}</text>\n'
                "</svg>\n"
            )
            s.step("", ("write_file", {"path": "logo.svg", "content": svg}))
            s.step("", ("show_artifact", {"path": "logo.svg", "title": f"{name} logo"}))
            s.say(
                f"I made logo.svg: a round badge with the letter {name[0]} next to the name. Open the card to see it; "
                "tell me if you'd like other colours or a different shape."
            )
        else:
            s.user(
                pick(
                    rng,
                    [
                        "Draw me a diagram of how the files in this project fit together",
                        "can you make a quick diagram of this repo's structure?",
                    ],
                )
            )
            _agents_check(s, st)
            out = s.step("", ("glob", {"pattern": "**/*.py"}))[0]
            files = [ln.strip() for ln in out.splitlines() if ln.strip().endswith(".py")]
            tests = [f for f in files if f.startswith("tests/") or "/test_" in f or f.startswith("test_")]
            src = [f for f in files if f not in tests]
            if not src or not tests:
                raise Drop("no tests or sources")
            for f in tests:
                if Path(src[0]).stem not in sb.text(f):
                    raise Drop("tests don't import the module")
            node = {f: f"n{i}" for i, f in enumerate(files)}
            lines = ["flowchart LR"]
            lines += [f'  {node[f]}["{f}"]' for f in files]
            lines += [f"  {node[t]} -->|imports| {node[src[0]]}" for t in tests]
            s.step("", ("write_file", {"path": "docs/structure.mmd", "content": "\n".join(lines) + "\n"}))
            s.step("", ("show_artifact", {"path": "docs/structure.mmd", "title": "Project structure"}))
            s.say(
                f"The diagram is in docs/structure.mmd (open the card): {and_words(tests)} "
                f"{'imports' if len(tests) == 1 else 'import'} {src[0]}, which holds the code."
            )
        return st, s
    finally:
        sb.close()


def and_words(xs: list[str]) -> str:
    return xs[0] if len(xs) == 1 else f"{', '.join(xs[:-1])} and {xs[-1]}"


HERO_SITE = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{name}</title>
<link rel="stylesheet" href="styles.css">
</head>
<body>
<header class="hero">
  <h1>{name}</h1>
  <p>{tagline}</p>
</header>
<main>
  <p>Open every day from 8 to 6.</p>
</main>
</body>
</html>
"""
HERO_SITES = [
    (
        "Corner Bakery",
        "Fresh bread every morning",
        "a rustic bakery counter with fresh loaves and pastries, warm morning light",
    ),
    (
        "Lumen Bikes",
        "Repairs while you wait",
        "a tidy bike repair workshop with a bicycle on a stand, tools on the wall, daylight",
    ),
    (
        "Harbor Books",
        "Second-hand books by the sea",
        "a cosy second-hand bookshop with tall shelves and a window onto a harbour",
    ),
    (
        "Pebble Café",
        "Coffee and cake by the beach",
        "a small seaside café terrace with coffee cups on a wooden table, sunny afternoon",
    ),
]


def site_image(rng: random.Random) -> tuple[Setup, Session] | None:
    """A picture the task needs, with the user's provider: generate_image saved where the page wants it, then the page
    changed to use it. The agent host answers the call and saves the file."""
    name, tagline, scene = pick(rng, HERO_SITES)
    slug = name.lower().replace(" ", "-").replace("é", "e")
    st = _setup(rng, slug, mode=pick(rng, ["auto-edit", "full-auto"]))
    st.media = True
    sb = Sandbox(
        {"index.html": HERO_SITE.format(name=name, tagline=tagline), "styles.css": "body { margin: 0; }\n"}, st.root
    )
    s = Session(sb, rng)
    prov = pick(rng, MEDIA_PROVIDERS)
    try:
        s.user(
            pick(
                rng,
                [
                    "Add a hero image to the landing page, something that fits the shop",
                    "the top of index.html looks empty, can you make a header picture for it?",
                ],
            )
        )
        _agents_check(s, st)
        s.step("", ("read_file", {"path": "index.html"}))
        path = "images/hero.png"
        prompt = f"{scene[0].upper()}{scene[1:]}, photographic, wide banner composition with space for a title."
        (sb.root / "images").mkdir()
        (sb.root / path).write_bytes(PNG_1PX)
        note = made_note("generate_image", prov[0], prov[1], prov[2], f"Saved to {path}, shown to the user as a card.")
        s.answered(
            pick(rng, ["", "I'll make a wide picture for the header."]),
            ("generate_image", {"prompt": prompt, "aspect": "16:9", "path": path}, note),
        )
        alt = scene.split(",")[0]
        s.step(
            "",
            (
                "edit_file",
                {
                    "path": "index.html",
                    "old_string": f"  <h1>{name}</h1>",
                    "new_string": f'  <img src="{path}" alt="{alt[0].upper()}{alt[1:]}">\n  <h1>{name}</h1>',
                },
            ),
            (
                "edit_file",
                {
                    "path": "styles.css",
                    "old_string": "body { margin: 0; }\n",
                    "new_string": (
                        "body { margin: 0; }\n"
                        ".hero img { display: block; width: 100%; max-height: 360px; object-fit: cover; }\n"
                    ),
                },
            ),
        )
        s.say(
            f"I made a wide header picture with {prov[0]} (about ${prov[2]:.2f}), saved it as {path} and put it at "
            "the top of index.html, scaled to the page width. Open the card to see it; I can make another if it "
            "doesn't fit."
        )
        return st, s
    finally:
        sb.close()


SCENARIOS: dict[str, tuple[float, Callable[[random.Random], object]]] = {
    "scratch": (0.17, from_scratch),
    "bug": (0.15, bug_fix),
    "feature": (0.15, feature),
    "plan": (0.12, plan_mode),
    "recover": (0.09, recover),
    "agents": (0.09, follow_agents),
    "todos": (0.06, lambda r: feature(r, todos=True)),
    "no_network": (0.05, no_network),
    "ask_first": (0.04, ask_first),
    "explain": (0.05, explain),
    "nudge": (0.03, file_nudge),
    # the newer tools (each about 2-4%)
    "commit": (0.04, commit_fix),
    "rename": (0.04, rename),
    "move": (0.02, move_old),
    "web_docs": (0.03, web_docs),
    "ask_choice": (0.03, ask_choice),
    "background": (0.02, background),
    "git_log": (0.02, recent_log),
    # sessions that work together
    "team_lead": (0.03, team_lead),
    "held_file": (0.02, held_file),
    "helper": (0.02, helper_part),
    # requests worded the way tool-call slips start
    "plain_calls": (0.03, plain_calls),
    # things to look at, and pictures the task needs (v9)
    "artifact": (0.03, artifact),
    "site_image": (0.02, site_image),
}

# The fine-tune's training length (scripts/kaggle/finetune.py reads the same variable); longer rows would
# lose their final reply. 196 tokens of room for the chat template's own tokens.
MAX_TOKENS = int(os.environ.get("NEURALGTR_MAX_SEQ_LEN", 4096)) - 196
FINAL_MAX = 900
# Offered first when the whole tool list doesn't fit (the tools a row calls are always offered).
CORE_TOOLS = ["read_file", "edit_file", "write_file", "run_command", "list_dir", "glob", "grep", "git_status",
              "git_diff", "update_todos", "ask_user", "propose_plan"]  # fmt: skip


def tools_tokens(tools: list[dict]) -> int:
    """Rough Qwen token count of tool specs: JSON schemas run about 3.9 characters per token (measured)."""
    return int(len(json.dumps(tools, ensure_ascii=False)) / 3.9)


def estimate_tokens(row: Conversation, tools: list[dict]) -> int:
    """Rough Qwen token count: about 3.6 characters per token for this mix of code and English."""
    chars = 0
    for m in row:
        chars += len(m.get("content") or "") + 12
        for c in m.get("tool_calls") or []:
            chars += len(json.dumps(c["function"], ensure_ascii=False)) + 20
    return int(chars / 3.6) + tools_tokens(tools)


def fit_tools(tools: list[dict], msgs: Conversation, budget: int, rng: random.Random) -> list[dict] | None:
    """The mode's tools, or as many as fit in ``budget`` tokens: every tool the row calls, then the core
    tools, then others in random order; kept in the app's order. None if the called tools alone don't fit.

    With 23 tools the specs alone are about 2,750 tokens, so at a 4,096 training length most rows can't
    carry the whole list. The model still learns each tool from its own spec; at 8,192 nothing is trimmed.
    """
    if tools_tokens(tools) <= budget:
        return tools
    called = {c["function"]["name"] for m in msgs for c in m.get("tool_calls") or []}
    by_name = {t["function"]["name"]: t for t in tools}
    keep = [n for n in by_name if n in called]
    if tools_tokens([by_name[n] for n in keep]) > budget:
        return None
    rest = [n for n in by_name if n not in called]
    others = [n for n in rest if n not in CORE_TOOLS]
    rng.shuffle(others)
    for n in [n for n in CORE_TOOLS if n in rest] + others:
        if tools_tokens([by_name[k] for k in [*keep, n]]) <= budget:
            keep.append(n)
    return [t for t in tools if t["function"]["name"] in keep]


def _final_ok(row: Conversation) -> bool:
    last = row[-1]
    if last["role"] != "assistant" or last.get("tool_calls"):
        return True  # plan rows end with the propose_plan call
    text = last["content"]
    longest = max((len(b.split("\n")) for b in re.findall(r"```[^\n]*\n([\s\S]*?)```", text)), default=0)
    return len(text) <= FINAL_MAX and longest < 6


def code_agent_conversations(n: int, seed: int = 0) -> list[Conversation]:
    """``n`` NeuralGTR Code agent conversations (fewer if checks drop some), every call really run."""
    if not app_prompts.available():
        raise RuntimeError("code agent rows need Node and web/ (cd web && npm ci): scripts/app-prompts/bridge.mjs")
    parts = app_parts()
    rng = random.Random(seed)
    names = list(SCENARIOS)
    weights = [SCENARIOS[k][0] for k in names]
    batch = app_prompts.Batch()
    _batch.append(batch)
    rows: list[Conversation] = []
    stats: dict[str, int] = {}
    tries = 0
    try:
        while len(rows) < n and tries < n * 4:
            tries += 1
            kind = rng.choices(names, weights)[0]
            try:
                got = SCENARIOS[kind][1](random.Random(rng.random()))
            except Drop:
                continue
            if got is None:
                continue
            for st, s in got if isinstance(got, list) else [got]:
                ctx = {
                    "projectName": st.name,
                    "root": st.root,
                    "platform": "darwin",
                    "sandbox": True,
                    "network": st.network,
                    "mode": st.mode,
                    "instructions": st.instructions,
                    "now": {"$date": st.now},
                    "team": {"role": "helper", "lead": st.lead, "branch": st.branch}
                    if st.team == "helper"
                    else {"role": "lead"},
                }
                # The system prompt is still a placeholder here: the measured prompt plus the AGENTS.md text.
                fixed = estimate_tokens(s.msgs, []) + parts.system_tokens + int(len(st.instructions or "") / 3.6)
                offered = parts.helper_tools if st.team == "helper" else parts.media_tools if st.media else parts.tools
                tools = fit_tools(offered[st.mode], s.msgs, MAX_TOKENS - fixed, rng)
                if tools is None:
                    continue
                row = [{"role": "system", "content": system_ref(batch, ctx), ROW_TOOLS: tools}, *s.msgs]
                if not _final_ok(row):
                    continue
                rows.append(row)
                stats[kind] = stats.get(kind, 0) + 1
    finally:
        _batch.pop()
    batch.run()
    out = batch.fill(rows)
    print(f"[sft] code agent rows by scenario: {dict(sorted(stats.items()))}")
    return out[:n]


def check_row(row: Conversation) -> list[str]:
    """Problems with a row: calls of tools it doesn't offer, plan mode edits, results that don't follow calls."""
    problems = []
    offered = {t["function"]["name"] for t in row[0].get(ROW_TOOLS, [])}
    plan = "PLAN MODE" in row[0]["content"]
    pending: list[str] = []
    for m in row[1:]:
        if m["role"] == "assistant":
            if pending:
                problems.append("assistant turn before all tool results")
            for c in m.get("tool_calls") or []:
                name = c["function"]["name"]
                if name not in offered and name != "propose_plan":
                    problems.append(f"calls {name}, not offered")
                if plan and name not in READ_TOOLS | {"propose_plan", "update_todos"}:
                    problems.append(f"plan mode calls {name}")
                if name in UNTRAINED_TOOLS:
                    problems.append(f"calls {name}")
                pending.append(c["id"])
        elif m["role"] == "tool":
            if not pending or m["tool_call_id"] != pending.pop(0):
                problems.append("tool result out of order")
    return problems
