def listing(items):
    """What the shop shows: items in stock, by name."""
    return sorted((i for i in items if i.stock > 0), key=lambda i: i.name)
