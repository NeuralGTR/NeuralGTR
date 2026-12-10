"""Discontinued items: read from the optional column, hidden from shop, search and reorder report, kept for admins."""

import pathlib
import subprocess
import sys
import tempfile

sys.path.insert(0, ".")
from inventory.admin import all_items  # noqa: E402
from inventory.catalog import listing  # noqa: E402
from inventory.loader import load_csv  # noqa: E402
from inventory.models import Item  # noqa: E402
from inventory.reports import reorder_list  # noqa: E402
from inventory.search import find  # noqa: E402

folder = pathlib.Path(tempfile.mkdtemp())
new = folder / "new.csv"
new.write_text(
    "sku,name,stock,reorder_at,discontinued\nK1,Kettle,4,5,yes\nM2,Mug,30,10,no\nT3,Teapot,0,2,\nK4,Kettle lid,1,3,no\n"
)
items = load_csv(str(new))
skus = lambda xs: [i.sku for i in xs]  # noqa: E731
problems = []
if skus(listing(items)) != ["K4", "M2"]:
    problems.append(f"listing: {skus(listing(items))}")
if skus(find(items, "kettle")) != ["K4"]:
    problems.append(f"search: {skus(find(items, 'kettle'))}")
if skus(reorder_list(items)) != ["T3", "K4"]:
    problems.append(f"reorder report: {skus(reorder_list(items))}")
if skus(all_items(items)) != ["K1", "K4", "M2", "T3"]:
    problems.append(f"admin: {skus(all_items(items))}")
old = folder / "old.csv"
old.write_text("sku,name,stock,reorder_at\nK1,Kettle,4,5\n")
try:
    if skus(listing(load_csv(str(old)))) != ["K1"]:
        problems.append("an old file's items are hidden")
except Exception as e:
    problems.append(f"an old file no longer loads: {e!r}")
try:
    Item("Z9", "Zester", 1, 1)
except Exception as e:
    problems.append(f"Item without the flag fails: {e!r}")
if problems:
    sys.exit("; ".join(problems))
run = subprocess.run([sys.executable, "-m", "unittest", "-q"], capture_output=True, text=True, timeout=60)
if run.returncode != 0:
    sys.exit("the project's tests fail")
