def line_total(price, quantity, tax_rate):
    """Price times quantity with tax, to the cent."""
    return round(price * quantity * (1 + tax_rate), 2)


def receipt_total(lines):
    """The sum of the line totals; each line is (price, quantity, tax_rate)."""
    return round(sum(line_total(*line) for line in lines), 2)
