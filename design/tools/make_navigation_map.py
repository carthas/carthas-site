"""Draws navigation-map.svg from navigation.csv and screens.csv: python3 design/tools/make_navigation_map.py [--check] [design folder]

A line is one way from a page to another that a link in the page's own content opens.
The header, the footer, addresses, ways out of the site and ways back stand in the notes below the drawing instead.
"""

import collections, csv, html, os, sys

args = [a for a in sys.argv[1:] if not a.startswith("--")]
DESIGN = args[0] if args else os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAP = os.path.join(DESIGN, "navigation-map.svg")

# Where each box stands: column, row.
PLACES = {
    "launch": (0, 0),
    "deep-link": (0, 4),
    "home": (1, 0),
    "not-found": (1, 4),
    "work": (2, 0),
    "services": (2, 1),
    "about": (2, 2),
    "apps": (2, 3),
    "notes": (2, 4),
    "case-study": (3, 0),
    "project-preview": (3, 1),
    "app-support": (3, 3),
    "app-privacy": (3, 4),
    "note": (3, 2),
    "contact": (4, 1),
    "privacy": (4, 4),
    "contact-sent": (5, 0),
    "contact-failed": (5, 1),
}
SHARED = ("-brand", "-menu-", "-footer-")  # links every page carries
LEFT, TOP, WIDE, HIGH, ACROSS, DOWN = 26, 116, 130, 44, 196, 92
FILL = {"page": "#e6ebf8"}


def table(name):
    with open(os.path.join(DESIGN, name), encoding="utf-8", newline="") as file:
        return list(csv.DictReader(file))


def drawing():
    screens, rows = {r["screen"]: r for r in table("screens.csv")}, table("navigation.csv")
    places = {box: at for box, at in PLACES.items() if box in screens or box in ("launch", "deep-link")}
    missing = sorted(set(screens) - set(PLACES))
    if missing:
        raise SystemExit("Give each new screen a place in PLACES: " + ", ".join(missing))
    later = {s for s, r in screens.items() if r["notes"].find("Not at launch") >= 0}
    left, top = lambda s: LEFT + PLACES[s][0] * ACROSS, lambda s: TOP + PLACES[s][1] * DOWN

    ways, told, again = collections.OrderedDict(), collections.Counter(), collections.defaultdict(list)
    for r in rows:
        start, end = r["from"], r["to"]
        if start == "deep-link":
            told["address"] += 1
        elif any(part in r["id"] for part in SHARED):
            told["shared"] += 1
        elif r["how"] == "outside":
            told["outside"] += 1
        elif start == end:
            again[start].append(r["how"])
        elif PLACES[end][0] < PLACES[start][0]:
            told["back"] += 1
        else:
            ways.setdefault((start, end), set()).add(r["how"])

    # Ends that share one side of a box are spread, and long lines run in the gaps between rows, so no line crosses a box.
    ends = collections.defaultdict(list)
    for way in ways:
        start, end = way
        forward = PLACES[end][0] - PLACES[start][0]
        ends[start, "right" if forward >= 0 else "left"].append(
            (PLACES[end][1], PLACES[end][0], way, "start")
        )
        ends[end, "left" if forward > 0 else "right"].append((PLACES[start][1], PLACES[start][0], way, "end"))
    at = {}
    for (box, side), found in ends.items():
        for n, (_, _, way, which) in enumerate(sorted(found)):
            at[way, which] = (
                left(box) + (WIDE if side == "right" else 0),
                top(box) + HIGH * (n + 1) / (len(found) + 1),
            )

    used, paths = collections.Counter(), []
    for way, hows in ways.items():
        (x1, y1), (x2, y2) = at[way, "start"], at[way, "end"]
        columns = PLACES[way[1]][0] - PLACES[way[0]][0]
        if columns > 1:
            gap = round(((y1 + y2) / 2 - TOP + (DOWN - HIGH) / 2) / DOWN)
            lane = TOP + gap * DOWN - (DOWN - HIGH) / 2 - 12 + 7 * used[gap]
            used[gap] += 1
            a, b = x1 + 34, x2 - 34
            line = f"M{x1} {y1:.1f} C{x1 + 22} {y1:.1f} {a - 16} {lane:.1f} {a + 8} {lane:.1f} L{b - 8} {lane:.1f} C{b + 16} {lane:.1f} {x2 - 22} {y2:.1f} {x2} {y2:.1f}"
        elif columns == 0:
            line = f"M{x1} {y1:.1f} C{x1 + 30} {y1:.1f} {x2 + 30} {y2:.1f} {x2} {y2:.1f}"
        else:
            half = (x1 + x2) / 2
            line = f"M{x1} {y1:.1f} C{half} {y1:.1f} {half} {y2:.1f} {x2} {y2:.1f}"
        dash = ' stroke-dasharray="5 4"' if hows <= {"sheet", "dialog"} else ""
        paths.append(
            f'<path d="{line}" fill="none" stroke="#6f6a60" stroke-width="1.3"{dash} marker-end="url(#end)"><title>{way[0]} to {way[1]}</title></path>'
        )

    wide, high = LEFT * 2 + 5 * ACROSS + WIDE, TOP + 5 * DOWN + 66
    text = (
        lambda x, y, words, size, more="": f'<text x="{x}" y="{y}" font-size="{size}"{more}>{html.escape(words)}</text>'
    )
    out = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {wide} {high}" width="{wide}" height="{high}" font-family="Helvetica, Arial, sans-serif" fill="#23211d">',
        '<rect width="100%" height="100%" fill="#ffffff"/>',
        '<defs><marker id="end" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="#6f6a60"/></marker></defs>',
        text(LEFT, 34, f"How the {len(screens)} pages lead to each other", 18, ' font-weight="700"'),
        text(
            LEFT,
            56,
            f"Drawn from the {len(rows)} rows of navigation.csv. A line is a link in the page’s own content. Dashed pages wait for the first app.",
            13,
            ' fill="#57534a"',
        ),
    ]
    out += paths
    for box in places:
        kind = (
            screens[box]["kind"]
            if box in screens
            else {"launch": "carthas.com is opened", "deep-link": "any other address"}[box]
        )
        out.append(
            f'<rect x="{left(box)}" y="{top(box)}" width="{WIDE}" height="{HIGH}" rx="7" fill="{FILL.get(kind, "#ffffff")}" stroke="#6f6a60"{' stroke-dasharray="4 3"' if box in later else ''}/>'
        )
        out.append(text(left(box) + 10, top(box) + 19, box, 13.5, ' font-weight="700"'))
        out.append(
            text(
                left(box) + 10,
                top(box) + 35,
                kind + (", and another" if again[box] else ""),
                11,
                ' fill="#57534a"',
            )
        )
    menu = [screens[r["to"]]["name"] for r in rows if r["from"] == "home" and "-menu-" in r["id"]]
    notes = [
        f'{told["shared"]} rows are the header and footer of every page: Home, {", ".join(menu)}, Privacy, the email address, and Apps once an app is listed.',
        f'{told["address"]} rows are addresses. Every page but contact-failed has one, so any of them can be the first page a visitor sees.',
        f'{told["back"]} rows lead back to an earlier page from contact, contact-sent or not-found, and {told["outside"]} more leave the site: email, profiles, source code and stores.',
    ]
    out += [text(LEFT, high - 62 + 20 * n, note, 13, ' fill="#57534a"') for n, note in enumerate(notes)]
    return "\n".join(out + ["</svg>", ""])


if __name__ == "__main__":
    new = drawing()
    if "--check" in sys.argv:
        old = open(MAP, encoding="utf-8").read() if os.path.exists(MAP) else ""
        if old != new:
            raise SystemExit("navigation-map.svg is out of date. Run tools/make_navigation_map.py")
        print("navigation-map.svg is up to date")
    else:
        with open(MAP, "w", encoding="utf-8") as file:
            file.write(new)
        print("wrote navigation-map.svg")
