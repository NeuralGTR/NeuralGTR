import unittest

from shop.catalog import backend, prices, stock, titles
from shop.web.product_page import render


class ShopTest(unittest.TestCase):
    def setUp(self):
        for f in (prices.price_for, stock.stock_at, titles.title_of):
            f.cache.clear()

    def test_us_page(self):
        self.assertEqual(render("A1", "US"), "Trail backpack - $19.00 - In stock")

    def test_titles_are_cached(self):
        before = backend.CALLS["title"]
        titles.title_of("B2")
        titles.title_of("B2")
        self.assertEqual(backend.CALLS["title"], before + 1)


if __name__ == "__main__":
    unittest.main()
