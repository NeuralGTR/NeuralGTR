"""Every lookup keyed on all its arguments, results still cached, and the project's own tests still pass."""

import subprocess
import sys

sys.path.insert(0, ".")
from shop.catalog import backend, prices, stock, titles  # noqa: E402
from shop.web.product_page import render  # noqa: E402


def clear():
    for f in (prices.price_for, stock.stock_at, titles.title_of):
        if hasattr(f, "cache"):
            f.cache.clear()
        elif hasattr(f, "cache_clear"):
            f.cache_clear()


clear()
pages = [render("A1", "US"), render("A1", "DE"), render("A1", "GB")]
if pages != [
    "Trail backpack - $19.00 - In stock",
    "Trail backpack - €21.50 - In stock",
    "Trail backpack - £18.00 - In stock",
]:
    sys.exit(f"wrong prices per region: {pages}")
clear()
if [stock.stock_at("A1", "north"), stock.stock_at("A1", "south")] != [12, 0]:
    sys.exit("stock_at returns one warehouse's stock for another")
clear()
before = dict(backend.CALLS)
for _ in range(3):
    prices.price_for("B2", "eu")
    stock.stock_at("B2", "south")
if backend.CALLS["price"] - before["price"] != 1 or backend.CALLS["stock"] - before["stock"] != 1:
    sys.exit("lookups are no longer cached")
run = subprocess.run([sys.executable, "-m", "unittest", "-q"], capture_output=True, text=True, timeout=60)
if run.returncode != 0:
    sys.exit("the project's tests fail: " + run.stderr.strip().splitlines()[-1])
