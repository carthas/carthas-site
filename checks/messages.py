"""Fingerprint a protocol revision without keeping a second editable schema or requiring Git history."""

import csv
import hashlib
import json
from pathlib import Path

CONTACT = Path("design/contact")
GENERATED = Path("chat/generated")
LOCK = Path("chat/v1.lock")


def fields():
    result = {}
    for name, group in [("message-format.csv", "kind"), ("message-parts.csv", "part")]:
        with (CONTACT / name).open(newline="") as stream:
            for row in csv.DictReader(stream):
                key = (group, row.pop(group), row.pop("field"))
                del row["meaning"]
                if key in result:
                    raise ValueError(f"Duplicate field: {key}")
                result[key] = row
    return result


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def fingerprints(rows):
    result = {}
    for key, row in rows.items():
        name = ".".join(key)
        if key[0] == "part" and key[2] == "event" and row["type"] == "one-of":
            # The original names must survive, but adding another event is compatible.
            result[name] = sorted(digest(row | {"limit": event}) for event in row["limit"].split("|"))
        else:
            result[name] = [digest(row)]
    return result


def incompatible(baseline, current):
    now = fingerprints(current)
    groups = {name.rsplit(".", 1)[0] for name in baseline}
    for name, expected in baseline.items():
        if not set(expected).issubset(now.get(name, ())):
            yield name
    for key, row in current.items():
        if ".".join(key[:2]) in groups and ".".join(key) not in baseline and row["required"] != "no":
            yield ".".join(key)


if __name__ == "__main__":
    print(json.dumps(fingerprints(fields()), sort_keys=True, indent=2))
