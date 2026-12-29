def page(items, number, size=10):
    """The items on page `number` (counted from 1)."""
    start = (number - 1) * size
    return items[start : start + size]


def page_count(total, size=10):
    return -(-total // size)
