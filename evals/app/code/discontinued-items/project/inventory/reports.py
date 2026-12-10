def reorder_list(items):
    """Items at or below their reorder level, lowest stock first."""
    return sorted((i for i in items if i.stock <= i.reorder_at), key=lambda i: i.stock)
