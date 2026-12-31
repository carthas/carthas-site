"""Checks flows/, scope.md, screens.csv, elements.csv and navigation.csv: rules 2, 3 and 4 of the hand-off.

    python3 design/tools/check_items_1_2.py [design folder]

Prints each failure with its file, row and rule, and ends with an error on any. Uses only Python's standard library.
"""

import csv, os, re, sys

COLUMNS = {
    "screens.csv": "screen,name,kind,surface,purpose,signed_in,platform_differences,notes",
    "elements.csv": "element,kind,component,order,shows,when_shown",
    "navigation.csv": "id,from,element,how,to,condition,back_goes_to,deep_link,if_target_missing",
}
WORD = r"[a-z]+(?:-[a-z]+)*"
STATES = (
    "full",
    "loading",
    "empty",
    "partial",
    "error",
    "offline",
    "no-permission",
    "signed-out",
    "long-data",
    "missing-data",
)
BY_ADDRESS = {"not-found"}  # no link may lead to it: only an address with no page does
ENTRIES = {"launch", "deep-link"}
FAILURE = re.compile(
    r"fail|no connection|not exist|not found|deleted|cannot|refuse|time ?out|times out|takes over|no reason applies|refuses"
)


def check(folder):
    fails = []
    fail = lambda file, row, rule, text: fails.append(f"{file}:{row}: rule {rule}: {text}")

    def table(name):
        with open(os.path.join(folder, name), encoding="utf-8", newline="") as f:
            rows = list(csv.reader(f))
        if ",".join(rows[0]) != COLUMNS[name]:
            fail(name, 1, 1, f"its columns are not {COLUMNS[name]}")
        return [dict(zip(COLUMNS[name].split(","), r)) | {"row": i} for i, r in enumerate(rows[1:], 2)]

    screens, elements, navigation = (table(n) for n in COLUMNS)
    with open(os.path.join(folder, "states.csv"), encoding="utf-8", newline="") as f:
        happens = {(r["screen"], r["state"]) for r in csv.DictReader(f) if r["happens"] == "yes"}

    ids = {}
    for s in screens:
        if not re.fullmatch(WORD, s["screen"]):
            fail("screens.csv", s["row"], 2, f'{s["screen"]} is not lowercase words with hyphens')
        if s["screen"] in ids:
            fail("screens.csv", s["row"], 2, f'{s["screen"]} has two rows')
        ids[s["screen"]] = s
        if s["kind"] not in {"page", "dialog"}:
            fail("screens.csv", s["row"], 2, f'{s["screen"]} is of no known kind: {s["kind"]!r}')
        for c in ("name", "purpose", "signed_in", "platform_differences"):
            if not s[c]:
                fail("screens.csv", s["row"], 1, f'{s["screen"]}: {c} is blank')

    names, orders = set(), {}
    for e in elements:
        m = re.fullmatch(rf"({WORD})\.({WORD})", e["element"])
        if not m or m[1] not in ids:
            fail("elements.csv", e["row"], 2, f'{e["element"]} does not start with a screen of screens.csv')
            continue
        if e["element"] in names:
            fail("elements.csv", e["row"], 2, f'{e["element"]} has two rows')
        names.add(e["element"])
        orders.setdefault(m[1], []).append(e["order"])
        if e["kind"] not in {"heading", "text", "picture", "field", "control"}:
            fail("elements.csv", e["row"], 2, f'{e["element"]} is of no known kind: {e["kind"]!r}')
        for c in ("shows", "when_shown"):
            if not e[c]:
                fail("elements.csv", e["row"], 1, f'{e["element"]}: {c} is blank')
        for state in e["when_shown"].split():
            if state != "all" and (m[1], state) not in happens:
                fail(
                    "elements.csv",
                    e["row"],
                    5,
                    f'{e["element"]} is shown in {state}, which cannot happen on {m[1]}',
                )
    for s in ids:
        if s not in orders:
            fail("elements.csv", "-", 2, f"{s} has no elements")
        elif sorted(orders[s], key=lambda o: (len(o), o)) != [str(i) for i in range(1, len(orders[s]) + 1)]:
            fail("elements.csv", "-", 2, f"{s}: its orders are not 1 to {len(orders[s])}, each once")

    used, cases = set(), set()
    for name in sorted(os.listdir(os.path.join(folder, "flows"))):
        file = f"flows/{name}"
        with open(os.path.join(folder, file), encoding="utf-8") as f:
            text = f.read()
        title = re.match(r"# (UC-\d\d) \S", text)
        if not title or not re.fullmatch(rf"{title[1]}-{WORD}\.md", name) or title[1] in cases:
            fail(file, 1, 2, "its name and its title do not give one use case its own id")
            continue
        case = title[1]
        cases.add(case)
        missing = [
            h
            for h in (
                "Who:",
                "Starts when:",
                "Ends when:",
                "Works offline:",
                "## Main path",
                "## Other paths",
                "## Also answered",
            )
            if f"\n{h}" not in text
        ]
        if missing:
            fail(file, 1, 3, f'has no {", ".join(missing)}')
            continue
        main, other = text.split("\n## Main path")[1].split("\n## Other paths")
        cells = lambda part: [
            [c.strip() for c in line.strip().strip("|").split("|")]
            for line in part.splitlines()
            if line.startswith(f"| {case}")
        ]
        steps = [r[0] for r in cells(main)]
        if steps != [f"{case}.{i}" for i in range(1, len(steps) + 1)] or not steps:
            fail(file, "-", 3, f"the steps of its main path are not {case}.1 onwards")
        for step, *_, screen, state in cells(main):
            used.add(screen)
            if screen not in ids or (screen, state) not in happens:
                fail(file, step, 3, f"{screen} {state} is not a state that can happen")
        walk = [row[-2] for row in cells(main)]
        for step, a, b in zip(steps[1:], walk, walk[1:]):
            if a != b and not any(n["from"] == a and n["to"] == b for n in navigation):
                fail(file, step, 3, f"goes from {a} to {b}, and no row of navigation.csv does")
        paths, reasons = [], []
        for path, leaves, because, what, end in cells(other.split("\n## Also answered")[0]):
            paths.append(path)
            reasons.append((because + " " + what).lower())
            if leaves not in steps:
                fail(file, path, 3, f"leaves at {leaves}, which is no step of the main path")
            if end in ids:
                used.add(end)
            elif end != "leaves the site":
                fail(file, path, 3, f"ends on {end}, which is no screen")
        # A letter may be missing: a path that was dropped leaves its id unused, so no criterion changes its name.
        if paths != sorted(set(paths)) or not all(
            re.fullmatch(re.escape(case) + r"\.[a-z]", p) for p in paths
        ):
            fail(file, "-", 2, f"its other paths are not {case}.a onwards, each once")
        for what, found in (
            ("cancel", any("cancel" in r for r in reasons)),
            ("back", any("back" in r for r in reasons)),
            ("failure", any(FAILURE.search(r) for r in reasons)),
        ):
            if not found:
                fail(file, "-", 3, f"has no {what} path and gives no reason")
    for s, r in ids.items():
        if s not in used and not r["notes"]:
            fail("screens.csv", r["row"], 3, f"{s} is used by no flow and does not say why it exists")

    rows, links, ways = set(), set(), []
    for r in navigation:
        n = r["id"]
        if not re.fullmatch(WORD, n) or n in rows:
            fail("navigation.csv", r["row"], 2, f"{n} is not lowercase words with hyphens, or has two rows")
        rows.add(n)
        for c, known in (("from", ids.keys() | ENTRIES), ("to", ids.keys())):
            if r[c] not in known:
                fail("navigation.csv", r["row"], 2, f"{n}: {c} names {r[c]}, which is no screen")
        if r["element"] and (r["element"] not in names or r["element"].split(".")[0] != r["from"]):
            fail("navigation.csv", r["row"], 2, f'{n}: {r["element"]} is no element of {r["from"]}')
        if not r["element"] and r["from"] not in ENTRIES:
            fail("navigation.csv", r["row"], 2, f"{n} names no element")
        if r["how"] not in {"push", "sheet", "dialog", "tab", "replace", "outside"}:
            fail("navigation.csv", r["row"], 2, f'{n}: how is {r["how"]!r}')
        back = r["back_goes_to"]
        if back != "leaves the site" and back.split(" ")[0] not in ids:
            fail("navigation.csv", r["row"], 4, f"{n} does not say which screen back goes to")
        if (r["from"] == "deep-link") and not r["deep_link"]:
            fail("navigation.csv", r["row"], 4, f"{n} has no address")
        if r["deep_link"] and r["deep_link"] in links:
            fail("navigation.csv", r["row"], 4, f"{n}: its address repeats")
        links.add(r["deep_link"])
        if not r["if_target_missing"]:
            fail("navigation.csv", r["row"], 4, f"{n} does not say what a missing target shows")
        ways.append((r["from"], r["to"]))
    reached, before = {"launch"}, 0
    while len(reached) > before:
        before = len(reached)
        reached |= {b for a, b in ways if a in reached}
    for s, r in ids.items():
        if s not in reached and not (s in BY_ADDRESS and ("deep-link", s) in ways):
            fail("screens.csv", r["row"], 4, f"{s} cannot be reached from launch")
        if not any(n["to"] == s and n["from"] != s and n["back_goes_to"] for n in navigation):
            fail("screens.csv", r["row"], 4, f"{s} has no way back or out")
    return fails


if __name__ == "__main__":
    found = check(
        sys.argv[1] if len(sys.argv) > 1 else os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    )
    print("\n".join(found))
    print(f"{len(found)} failures")
    sys.exit(bool(found))
