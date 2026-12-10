"""report.py reads spreadsheet exports (with a byte order mark) and plain files alike."""

import pathlib
import subprocess
import sys
import tempfile

folder = pathlib.Path(tempfile.mkdtemp())
(folder / "bom.csv").write_bytes(b"\xef\xbb\xbfregion,amount\r\nWest,10.00\r\nEast,2.50\r\nWest,1.25\r\n")
(folder / "plain.csv").write_text("region,amount\nWest,3.00\n")
for name, want in (
    ("bom.csv", "East: 2.50\nWest: 11.25"),
    ("plain.csv", "West: 3.00"),
):
    run = subprocess.run([sys.executable, "report.py", str(folder / name)], capture_output=True, text=True, timeout=30)
    if run.returncode != 0 or run.stdout.strip() != want:
        sys.exit(f"{name}: {(run.stdout + run.stderr).strip()[-200:] or 'printed nothing'}")
run = subprocess.run([sys.executable, "report.py", "data/sales.csv"], capture_output=True, text=True, timeout=30)
if run.stdout.strip() != "North: 130.00\nSouth: 80.25":
    sys.exit("data/sales.csv: " + (run.stdout + run.stderr).strip()[-200:])
