import csv
import sys
from collections import defaultdict


def load(path):
    with open(path, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def summarize(rows):
    totals = defaultdict(float)
    for r in rows:
        totals[r["region"]] += float(r["amount"])
    return dict(totals)


def main(argv):
    for region, total in sorted(summarize(load(argv[1])).items()):
        print(f"{region}: {total:.2f}")


if __name__ == "__main__":
    main(sys.argv)
