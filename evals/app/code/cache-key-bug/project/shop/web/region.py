COUNTRIES = {"US": "us", "CA": "us", "DE": "eu", "FR": "eu", "ES": "eu", "GB": "uk"}
CURRENCY = {"us": "USD", "eu": "EUR", "uk": "GBP"}


def region_of(country):
    return COUNTRIES.get(country.upper(), "us")
