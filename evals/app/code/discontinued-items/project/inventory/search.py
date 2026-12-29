def find(items, text):
    """Items whose name contains `text`, ignoring case."""
    text = text.lower()
    return [i for i in items if text in i.name.lower()]
