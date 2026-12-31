"""Rules 2, 7, 8 and 10 of the hand-off for the tokens, the components and the assets.

  python3 design/tools/check_items_4_5_7.py [the design folder]

Prints each failure with its rule, file and row, and exits 1 on any. Standard library only.
"""

import csv
import gzip
import re
import struct
import sys
import xml.etree.ElementTree as xml
from pathlib import Path

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))
import generate  # noqa: E402
from tokens import TokenError, contrast, css_color, load  # noqa: E402

COLUMNS = {
    "components.csv": "component,variant,state,happens,looks,behaves,min_size",
    "assets.csv": "asset,kind,file,used_by,color,dark_version,sizes,exports,source,license,label_key",
    "tokens/contrast.csv": "text_or_shape,background,used_for,needed_ratio",
    "components/measured.csv": "cell,theme,layout,size,text,pairs",
}
STATES = [
    "default",
    "hover",
    "pressed",
    "focused",
    "disabled",
    "loading",
    "error",
]  # and selected, for what can be on or off
ROLE_GROUPS = ["text", "background", "line", "accent", "success", "warning", "error", "disabled", "focus"]
CSS_LIMIT = 8 * 1024
TARGET = 44
NAME = re.compile(r"[a-z][a-z0-9]*(-[a-z0-9]+)*")
SIZE_WORDS = {"logo-512": (512, 512), "apple-touch-icon": (180, 180), "share": (1200, 630)}


def read(design, name):
    with open(design / name, newline="", encoding="utf-8") as file:
        rows = list(csv.reader(file))
    return ",".join(rows[0]), [
        {**dict(zip(rows[0], row)), "row": at, "cells": len(row)} for at, row in enumerate(rows[1:], 2)
    ]


def png_size(path):
    head = path.read_bytes()[:24]
    return struct.unpack(">II", head[16:24]) if head[:8] == b"\x89PNG\r\n\x1a\n" else None


def ico_sizes(path):
    data = path.read_bytes()
    return {data[6 + 16 * i] or 256 for i in range(struct.unpack("<H", data[4:6])[0])}


def raw_values(css):
    """Finds a color, a size or a time typed in components.css. Shares of a whole, line heights and 0 are allowed."""
    css = re.sub(r"/\*.*?\*/", lambda m: "\n" * m.group().count("\n"), css, flags=re.S)
    for at, line in enumerate(css.split("\n"), 1):
        for found in re.finditer(
            r"#[0-9a-fA-F]{3,8}\b(?!\s*[{,.:>])|\b(?:rgba?|hsla?|oklch|color-mix)\(|(?<![\w.-])-?\d*\.?\d+(?:px|rem|pt|ms|s|vw|vh)\b|(?<=[: ])(?:white|black|red|blue|gr[ae]y)(?=[ ;])",
            line,
        ):
            text = found.group()
            if text in ("0s", "0px") or (text == "1px" and "calc(var(--hall-" in line):
                continue
            yield at, text


def check(design):
    design = Path(design)
    fails = []

    def fail(rule, file, row, text):
        fails.append(f"rule {rule}: {file}:{row}: {text}")

    try:
        base, themes = load(design)
    except (TokenError, KeyError, ValueError) as problem:
        return [f"rule 7: tokens:1: {problem}"]
    names = set(base) | set(themes["dark"]) | set(themes["light"])
    for path in sorted(set(themes["dark"]) ^ set(themes["light"])):
        fail(7, "tokens", 1, f"{path} is only in one theme")
    for group in ROLE_GROUPS:
        if not any(path.startswith(f"color.{group}.") for path in themes["dark"]):
            fail(7, "tokens", 1, f"no role in color.{group}")
    for path in base:
        if path.startswith("color."):
            fail(7, "tokens", 1, f"{path} is a color role that does not change with the theme")
    for path in sorted(names):
        steps = path.startswith(("raw.", "space."))  # these two scales count their steps
        if not all(NAME.fullmatch(part) or steps and part.isdigit() for part in path.split(".")):
            fail(2, "tokens", 1, f"{path} is not a role path")

    table = {}
    for name, columns in COLUMNS.items():
        head, table[name] = read(design, name)
        if head != columns:
            fail(1, name, 1, f"the columns are {head}")
        for row in table[name]:
            if row["cells"] != len(columns.split(",")):
                fail(1, name, row["row"], "has too many or too few cells")
    if fails:
        return fails

    listed = {theme: set() for theme in themes}
    seen = set()
    for row in table["tokens/contrast.csv"]:
        ink, ground = row["text_or_shape"], row["background"]
        if (ink, ground) in seen:
            fail(2, "tokens/contrast.csv", row["row"], f"{ink} on {ground} is listed twice")
        seen.add((ink, ground))
        for theme, roles in themes.items():
            if ink not in roles or ground not in roles:
                fail(2, "tokens/contrast.csv", row["row"], f"{ink} on {ground}: no such role")
                break
            one, two = roles[ink]["final"], roles[ground]["final"]
            listed[theme].add((css_color(one), css_color(two)))
            ratio = contrast(one, two)
            if ratio < float(row["needed_ratio"]):
                fail(
                    7,
                    "tokens/contrast.csv",
                    row["row"],
                    f"{ink} on {ground} is {ratio:.2f} in {theme} and needs {row['needed_ratio']}",
                )
    missing = {}
    for row in table["components/measured.csv"]:
        theme = {"night": "dark", "day": "light"}[row["theme"]]
        for pair in filter(None, row["pairs"].split("; ")):
            kind, _, colors = pair.partition(": ")
            ink, _, ground = colors.partition(" on ")
            if ink not in themes[theme] or ground not in themes[theme]:
                fail(
                    7,
                    "components/measured.csv",
                    row["row"],
                    f"{row['cell']} shows {colors}, which no role has",
                )
            elif (
                css_color(themes[theme][ink]["final"]),
                css_color(themes[theme][ground]["final"]),
            ) not in listed[theme]:
                missing.setdefault((colors, theme), row)
    for (colors, theme), row in missing.items():
        fail(
            7,
            "components/measured.csv",
            row["row"],
            f"{row['cell']} shows {colors} in {theme}, which contrast.csv does not list",
        )

    css = (design / "components/components.css").read_text("utf-8")
    for at, text in raw_values(css):
        fail(7, "components/components.css", at, f"{text} is typed; name a token")
    variables = (
        set(re.findall(r"(--[a-z0-9-]+):", (design / "tokens/generated/tokens.css").read_text("utf-8")))
        | set(re.findall(r"(--[a-z0-9-]+):", css))
        | {"--room"}
    )
    for at, line in enumerate(css.split("\n"), 1):
        for name in re.findall(r"var\((--[a-z0-9-]+)", line):
            if name not in variables:
                fail(7, "components/components.css", at, f"{name} is no token")
    try:
        for path, text in generate.outputs(design).items():
            if not path.exists() or path.read_text("utf-8") != text:
                fail(7, f"tokens/generated/{path.name}", 1, "is not what the generator writes")
    except SystemExit as problem:
        fail(7, "components/components.css", 1, str(problem))
    folder = design / "tokens/generated"
    for part in ("home", "work", "contact"):
        size = len(
            gzip.compress((folder / "site.css").read_bytes() + (folder / f"{part}.css").read_bytes(), 9)
        )
        if size > CSS_LIMIT:
            fail(
                7,
                f"tokens/generated/{part}.css",
                1,
                f"is {size} bytes with site.css, compressed; the limit is {CSS_LIMIT}",
            )

    kinds = {}
    measured = {row["cell"] for row in table["components/measured.csv"]}
    drawn = set()
    for row in table["components.csv"]:
        name, state = f"{row['component']}.{row['variant']}", row["state"]
        if not NAME.fullmatch(row["component"]) or not NAME.fullmatch(row["variant"]):
            fail(2, "components.csv", row["row"], f"{name} is not in the form of an id")
        if state in kinds.setdefault(name, {}):
            fail(2, "components.csv", row["row"], f"{name} has {state} twice")
        kinds[name][state] = row
        if row["happens"] == "no":
            if not row["looks"]:
                fail(8, "components.csv", row["row"], f"{name} says no to {state} without a reason")
            continue
        if row["happens"] != "yes" or not row["looks"] or not row["behaves"] or not row["min_size"]:
            fail(8, "components.csv", row["row"], f"{name} leaves something blank in {state}")
        if row["looks"].startswith("Nothing: "):  # The trap field and polite line have no ink.
            continue
        drawn.add(f"{name}.{state}")
        if f"{name}.{state}" not in measured:
            fail(8, "components.csv", row["row"], f"{name}.{state} is not drawn or measured")
        for word in re.findall(
            r"(?<![\w./-])(?:color|type|space|size|radius|border|focus|motion|hall|breakpoint|elevation|font)\.[a-z0-9.-]*[a-z0-9]",
            row["looks"] + " " + row["behaves"] + " " + row["min_size"],
        ):
            if word not in names and not any(path.startswith(word + ".") for path in names):
                fail(2, "components.csv", row["row"], f"{name} names {word}, which is no token")
        if re.search(r"#[0-9a-fA-F]{6}|\b\d+ ?(px|ms)\b", row["looks"]):
            fail(8, "components.csv", row["row"], f"{name} gives a value in looks; name a token")
    for name, states in kinds.items():
        for state in STATES:
            if state not in states:
                fail(8, "components.csv", 1, f"{name} has no row for {state}")
        if states.get("default", {}).get("happens") != "yes" and not any(
            row["happens"] == "yes" for row in states.values()
        ):
            fail(8, "components.csv", 1, f"{name} can never be seen")
    for cell in sorted(measured - drawn):
        fail(8, "components/measured.csv", 1, f"{cell} belongs to no row")
    elements_file = design / "elements.csv"
    _, elements = read(design, elements_file.relative_to(design))
    screens, used = {}, set()
    for row in elements:
        screens.setdefault(row["element"].split(".")[0], []).append(row)
        if not row["component"]:
            fail(8, elements_file.name, row["row"], f"{row['element']} names no component")
        for name in row["component"].split():
            used.add(name)
            if name not in kinds:
                fail(
                    8,
                    elements_file.name,
                    row["row"],
                    f"{row['element']} names {name}, which components.csv does not have",
                )
    for name in kinds:
        if name not in used:
            fail(2, "components.csv", 1, f"{name} is used by no element")
    targets = {}
    for row in table["components.csv"]:
        targets[f"{row['component']}.{row['variant']}"] = "size.target" in row["min_size"] or targets.get(
            f"{row['component']}.{row['variant']}", False
        )
    for row in table["components/measured.csv"]:
        name = ".".join(row["cell"].split(".")[:2])
        size = re.fullmatch(r"(\d+) by (\d+)", row["size"])
        if (
            targets.get(name)
            and name not in ("top-bar.page", "page-footer.page")
            and size
            and int(size.group(2)) < TARGET
        ):
            fail(8, "components/measured.csv", row["row"], f"{row['cell']} is {row['size']}, under {TARGET}")

    ids, files, exported = set(), {}, set()
    known = {row["element"] for row in elements} | set(kinds) | names | {"every page"}
    labels = {row["key"] for row in read(design, "copy/en.csv")[1]}
    for row in table["assets.csv"]:
        name = row["asset"]
        if name in ids or not NAME.fullmatch(name):
            fail(2, "assets.csv", row["row"], f"{name} is there twice, or is not in the form of an id")
        ids.add(name)
    for row in table["assets.csv"]:
        name, at = row["asset"], row["row"]
        for column in COLUMNS["assets.csv"].split(","):
            if not row[column]:
                fail(10, "assets.csv", at, f"{name} leaves {column} blank")
        for word in row["used_by"].split():
            if "." in word and word.strip(",") not in known:
                fail(2, "assets.csv", at, f"{name} is used by {word}, which does not exist")
        if "." in row["label_key"] and row["label_key"] not in labels:
            fail(2, "assets.csv", at, f"{name} takes its words from {row['label_key']}, which does not exist")
        if row["file"] == "waiting":
            if "Waiting" not in row["source"] or row["exports"] != "waiting":
                fail(10, "assets.csv", at, f"{name} waits, and does not say for what")
            continue
        for word in re.findall(r"\bcolor\.[a-z.-]*[a-z]", row["color"]):
            if not any(path == word or path.startswith(word + ".") for path in names):
                fail(2, "assets.csv", at, f"{name} takes {word}, which is no token")
        path = design / row["file"]
        files[path] = row
        if not path.exists():
            fail(10, "assets.csv", at, f"{row['file']} does not exist")
            continue
        if row["kind"] in ("icon", "picture") and path.suffix != ".svg":
            fail(10, "assets.csv", at, f"{name} is not a vector")
        if path.suffix == ".svg":
            tree = xml.parse(path).getroot()
            if not tree.get("viewBox"):
                fail(10, "assets.csv", at, f"{row['file']} has no viewBox")
            if name.startswith("icon-") and tree.get("viewBox") != "0 0 24 24":
                fail(10, "assets.csv", at, f"{row['file']} is not on the grid of 24")
            text = path.read_text("utf-8")
            if (
                re.search(r"#[0-9a-fA-F]{3,8}\b|<script|<text(?![^>]*var\()|\bhref=", text)
                and "var(--" not in text
            ):
                fail(10, "assets.csv", at, f"{row['file']} carries its own color")
            if re.search(r"(?:fill|stroke)=\"#|(?:fill|stroke):#|<script", text):
                fail(10, "assets.csv", at, f"{row['file']} carries its own color")
        for word in re.findall(r"assets/\S+?\.(?:txt|md)", row["license"]):
            if not (design / word).exists():
                fail(10, "assets.csv", at, f"the license file {word} does not exist")
        if not re.search(r"assets/\S+?\.(?:txt|md)", row["license"]):
            fail(10, "assets.csv", at, f"{name} names no license file")
        for word in re.findall(r"assets/exports/\S+", row["exports"]):
            exported.add(design / word)
            path = design / word
            if not path.exists():
                fail(10, "assets.csv", at, f"the export {word} does not exist")
            elif path.suffix == ".png" and png_size(path) != SIZE_WORDS.get(path.stem):
                fail(10, "assets.csv", at, f"{word} is {png_size(path)}, not {SIZE_WORDS.get(path.stem)}")
            elif path.suffix == ".ico" and ico_sizes(path) != {16, 32, 48}:
                fail(10, "assets.csv", at, f"{word} holds {sorted(ico_sizes(path))}, not 16, 32 and 48")
    for path in sorted((design / "assets").rglob("*")):
        if (
            path.is_file()
            and path.suffix not in (".txt", ".md")
            and path not in files
            and path not in exported
            and not path.name.startswith(".")
        ):
            fail(10, "assets.csv", 1, f"{path.relative_to(design)} has no row")
    return fails


if __name__ == "__main__":
    found = check(sys.argv[1] if sys.argv[1:] else TOOLS.parent)
    print("\n".join(found) or "no failure in rules 2, 7, 8 and 10")
    sys.exit(bool(found))
