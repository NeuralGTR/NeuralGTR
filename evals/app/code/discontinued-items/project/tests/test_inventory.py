import unittest

from inventory.catalog import listing
from inventory.loader import load_csv
from inventory.reports import reorder_list


class InventoryTest(unittest.TestCase):
    def test_load_and_list(self):
        items = load_csv("data/items.csv")
        self.assertEqual([i.sku for i in listing(items)], ["K1", "M2"])
        self.assertEqual([i.sku for i in reorder_list(items)], ["T3", "K1"])


if __name__ == "__main__":
    unittest.main()
