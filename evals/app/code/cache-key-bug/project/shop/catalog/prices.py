from shop.catalog import backend
from shop.util.memo import memo


@memo
def price_for(sku, region):
    return backend.fetch_price(sku, region)
