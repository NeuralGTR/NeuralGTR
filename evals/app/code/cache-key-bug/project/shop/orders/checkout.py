from shop.orders.cart import cart_total
from shop.web.region import region_of


def checkout(lines, country):
    region = region_of(country)
    return {"region": region, "total": cart_total(lines, region)}
