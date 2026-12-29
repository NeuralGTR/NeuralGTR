def all_items(items):
    """Every item, by SKU, for the admin page."""
    return sorted(items, key=lambda i: i.sku)
