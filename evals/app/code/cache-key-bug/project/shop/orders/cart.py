from shop.catalog.prices import price_for


def cart_total(lines, region):
    return round(sum(price_for(sku, region) * qty for sku, qty in lines), 2)
