from shop.catalog import backend
from shop.util.memo import memo


@memo
def title_of(sku):
    return backend.fetch_title(sku)
