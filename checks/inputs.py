"""Generate only the approved, app-facing subset of the design pack."""

import argparse
import csv
import json
from pathlib import Path
import re
import tomllib

DESIGN = Path("design")
SITE = Path("site")
GENERATED = (
    Path("data/generated"),
    Path("assets/generated"),
    Path("assets/fonts"),
    Path("assets/scripts/generated"),
)


def table(name):
    with (DESIGN / name).open(encoding="utf-8", newline="") as stream:
        yield from csv.DictReader(stream)


FIELD = re.compile(r"\{\w+\}", re.ASCII)


def english(rows, elsewhere, labels):
    deck, limits, shared = {}, {}, {}
    for row in rows:
        key, form, text = row["key"], row["plural"], row["text"]
        fields = FIELD.findall(text)
        if set(fields) != set(row["placeholders"].split()) or re.search(r"[{}]", FIELD.sub("", text)):
            raise ValueError(f"Invalid placeholders: {key}")
        if form:
            forms = deck.setdefault(key, {})
            if fields != ["{count}"] or not isinstance(forms, dict) or form in forms:
                raise ValueError(f"Invalid plural: {key}")
            forms[form] = text
        else:
            if key in deck or "{count}" in fields:
                raise ValueError(f"Duplicate or missing plural: {key}")
            deck[key] = text
        if fields and row["kind"] != "screen-reader":
            limit = int(row["max_length"])
            if limits.setdefault(key, limit) != limit:
                raise ValueError(f"Conflicting plural limits: {key}")
    for key, forms in deck.items():
        if isinstance(forms, dict) and forms.keys() != {"one", "other"}:
            raise ValueError(f"Incomplete plural: {key}")
    for row in elsewhere:
        element, key = row["element"], row["key"]
        if not key:
            continue
        if element in shared or element in deck or key not in deck or labels[element] not in ("", key):
            raise ValueError(f"Invalid shared label: {element}")
        shared[element] = key
    return deck, {"shared": shared, "limits": limits}


def inputs():
    data, assets, fonts, scripts = GENERATED
    deck, rules = english(
        table("copy/en.csv"),
        table("copy/words-elsewhere.csv"),
        {r["element"]: r["label_key"] for r in table("accessibility.csv")},
    )
    for name, content in [("en.json", deck), ("en-rules.json", rules)]:
        yield data / name, (json.dumps(content, ensure_ascii=False, indent=2) + "\n").encode()
    profile = tomllib.loads((DESIGN / "copy/profile.toml").read_text(encoding="utf-8"))
    yield data / "profile.json", (json.dumps(profile, indent=2) + "\n").encode()
    for name in (
        "site.css",
        "home.css",
        "contact.css",
        "work.css",
        "tokens.css",
        "tokens.ts",
        "theme-color.html",
    ):
        path = DESIGN / "tokens/generated" / name
        target = scripts if path.suffix == ".ts" else assets
        yield target / path.name, path.read_bytes()
    yield scripts / "theme.ts", (DESIGN / "tools/theme.ts").read_bytes()
    names = set()
    for row in table("assets.csv"):
        if row["file"] != "waiting":
            names.add(row["file"])
            names.update(p for p in row["exports"].split() if p.startswith("assets/exports/"))
    for name in sorted(names):
        path = Path(name).relative_to("assets")
        target = fonts / path.name if path.parent.name == "fonts" else assets / path
        yield target, (DESIGN / name).read_bytes()


def stale(root):
    expected = dict(inputs())
    actual = {p.relative_to(root) for folder in GENERATED for p in (root / folder).rglob("*") if p.is_file()}
    return actual ^ expected.keys() | {
        p for p in actual & expected.keys() if (root / p).read_bytes() != expected[p]
    }


def write(root):
    for name, content in inputs():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    if parser.parse_args().write:
        write(SITE)
    if changes := stale(SITE):
        raise SystemExit("Stale or unexpected generated files: " + ", ".join(map(str, sorted(changes))))
