"""Read the joined data, including the opening-day artwork and final contact fields."""

import csv
from pathlib import Path

DESIGN = Path(__file__).resolve().parents[1]


def rows(path):
    with open(path, encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def elements():
    return {row["element"]: row for row in rows(DESIGN / "elements.csv")}
