from shop.catalog import backend
from shop.util.memo import memo


@memo
def stock_at(sku, warehouse):
    return backend.fetch_stock(sku, warehouse)


def in_stock(sku, warehouses=("north", "south")):
    return any(stock_at(sku, w) > 0 for w in warehouses)
