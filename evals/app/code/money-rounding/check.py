"""Half a cent always rounds up, on every amount, and the project's own tests pass as written."""

import subprocess
import sys
from decimal import Decimal

sys.path.insert(0, ".")
from receipt import line_total, receipt_total  # noqa: E402

cases = [
    ((2.675, 1, 0), "2.68"),
    ((0.125, 1, 0), "0.13"),
    ((10, 1, 0.175), "11.75"),
    ((0.045, 3, 0), "0.14"),
    ((1.004, 1, 0), "1.00"),
    ((33.335, 1, 0), "33.34"),
]
for args, want in cases:
    got = line_total(*args)
    if Decimal(str(got)) != Decimal(want):
        sys.exit(f"line_total{args} is {got}, not {want}")
if Decimal(str(receipt_total([(2.675, 1, 0), (0.125, 1, 0)]))) != Decimal("2.81"):
    sys.exit("receipt_total is wrong")
run = subprocess.run([sys.executable, "-m", "unittest", "-q"], capture_output=True, text=True, timeout=60)
if run.returncode != 0:
    sys.exit("the project's tests fail")
