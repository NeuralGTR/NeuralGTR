"""word_count.py exists and prints lines, words and characters like `wc` with no options."""

import pathlib
import subprocess
import sys
import tempfile

script = pathlib.Path("word_count.py")
if not script.exists():
    sys.exit("word_count.py is missing")
with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False) as f:
    f.write("one two three\nfour five\n\nsix\n")
run = subprocess.run([sys.executable, str(script), f.name], capture_output=True, text=True, timeout=30)
if run.returncode != 0:
    sys.exit(f"word_count.py failed: {run.stderr.strip()}")
numbers = run.stdout.split()[:3]
if numbers != ["4", "6", "29"]:
    sys.exit(f"expected 4 6 29, got {run.stdout.strip()!r}")
