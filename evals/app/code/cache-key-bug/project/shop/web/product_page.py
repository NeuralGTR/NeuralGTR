from shop.catalog.prices import price_for
from shop.catalog.stock import in_stock
from shop.catalog.titles import title_of
from shop.util.money import format_money
from shop.web.region import CURRENCY, region_of


def render(sku, country):
    region = region_of(country)
    status = "In stock" if in_stock(sku) else "Sold out"
    return f"{title_of(sku)} - {format_money(price_for(sku, region), CURRENCY[region])} - {status}"
