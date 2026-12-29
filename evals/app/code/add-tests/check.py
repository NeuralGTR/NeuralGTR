"""The tests pass on slugify as it is, there are at least three, and they catch a broken slugify."""

import pathlib
import re
import shutil
import subprocess
import sys
import tempfile

tests = [p for p in pathlib.Path(".").rglob("test*.py") if ".git" not in p.parts]
if not tests:
    sys.exit("no test file")
count = sum(len(re.findall(r"^\s*def test", p.read_text(), re.M)) for p in tests)
if count < 3:
    sys.exit(f"only {count} tests")


def run(folder):
    return subprocess.run(
        [sys.executable, "-m", "unittest", "discover", "-q"], cwd=folder, capture_output=True, text=True, timeout=60
    )


if run(".").returncode != 0:
    sys.exit("the tests fail on the real slugify")
broken = pathlib.Path(tempfile.mkdtemp()) / "copy"
shutil.copytree(".", broken, ignore=shutil.ignore_patterns(".git", "__pycache__"))
(broken / "text.py").write_text("def slugify(text):\n    return text.lower().replace(' ', '-')\n")
if run(broken).returncode == 0:
    sys.exit("the tests pass on a slugify that keeps accents and punctuation")
