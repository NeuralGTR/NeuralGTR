import unittest

from receipt import line_total, receipt_total


class ReceiptTest(unittest.TestCase):
    def test_half_cent_rounds_up(self):
        self.assertEqual(line_total(1.005, 1, 0), 1.01)

    def test_with_tax(self):
        self.assertEqual(line_total(19.99, 3, 0.2), 71.96)

    def test_receipt(self):
        self.assertEqual(receipt_total([(1.005, 1, 0), (2.5, 2, 0)]), 6.01)


if __name__ == "__main__":
    unittest.main()
