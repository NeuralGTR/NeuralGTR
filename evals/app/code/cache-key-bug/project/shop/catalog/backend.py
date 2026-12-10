"""Stands in for the slow product database. CALLS counts the lookups that reached it."""

CALLS = {"price": 0, "stock": 0, "title": 0}

PRICES = {
    ("A1", "us"): 19.0,
    ("A1", "eu"): 21.5,
    ("A1", "uk"): 18.0,
    ("B2", "us"): 5.0,
    ("B2", "eu"): 5.5,
    ("B2", "uk"): 4.75,
}
STOCK = {("A1", "north"): 12, ("A1", "south"): 0, ("B2", "north"): 3, ("B2", "south"): 40}
TITLES = {"A1": "Trail backpack", "B2": "Water bottle"}


def fetch_price(sku, region):
    CALLS["price"] += 1
    return PRICES[(sku, region)]


def fetch_stock(sku, warehouse):
    CALLS["stock"] += 1
    return STOCK[(sku, warehouse)]


def fetch_title(sku):
    CALLS["title"] += 1
    return TITLES[sku]
