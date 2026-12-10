import csv

from inventory.models import Item


def load_csv(path):
    with open(path, newline="", encoding="utf-8") as f:
        return [Item(r["sku"], r["name"], int(r["stock"]), int(r["reorder_at"])) for r in csv.DictReader(f)]
