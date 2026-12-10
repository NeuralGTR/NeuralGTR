import re
import unicodedata


def slugify(text):
    """A URL-safe slug: accents dropped, punctuation removed, words joined by hyphens, lowercase."""
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    text = re.sub(r"[^\w\s-]", "", text).strip().lower()
    return re.sub(r"[-\s]+", "-", text)
