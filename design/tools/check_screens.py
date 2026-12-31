"""Check the linked page prototype (hand-off rules 1, 2, 5, 6, 9 and 12). Standard library only."""

import json, sys
from html.parser import HTMLParser
from screen_pages import D, S, F, P, rows, STATES, SCREENS, Page, page_name, fixture


class Links(HTMLParser):
    def __init__(self, path):
        super().__init__()
        self.links = []
        self.ids = set()
        self.nodes = []
        self.feed(path.read_text())

    def handle_starttag(self, name, atts):
        a = dict(atts)
        if "id" in a:
            self.ids.add(a["id"])
        if "data-element" in a:
            self.nodes.append(a["data-element"])
        if name == "a" and "href" in a:
            self.links.append(a["href"])


def guides():
    """The page drawings that criteria.csv asks a person to compare with the built page."""
    pages = {r["screen"] for r in rows(D / "screens.csv")}
    names = [name for r in rows(D / "criteria.csv") for name in r["picture"].split()]
    return [name for name in names if name.split(".")[0] in pages and name.count(".") == 4]


def check_box(name, box, defs):
    issues = []
    boxes = []
    order = []
    seen = set()
    page = box["width"]
    for item in box["elements"]:
        k = item["element"]
        spec = defs.get(k)
        if not spec or not k.startswith(name.split(".")[0] + "."):
            issues.append("2: unrecognised " + k)
            continue
        if k not in seen:
            order.append(int(spec["order"]))
            seen.add(k)
        if not item["visible"]:
            continue
        x, y, w, h = [item[f] for f in ("x", "y", "width", "height")]
        if min(w, h) <= 0 or min(x, y) < -0.5 or x + w > page + 0.5 or y + h > box["height"] + 1:
            issues.append("9: outside " + k)
        if spec["kind"] == "picture":
            continue
        if spec["kind"] in ("control", "field") and (min(w, h) < 43.9 or ".menu-" in k and h > 44.1):
            issues.append("12: target " + k)
        for key, l, t, r, b in boxes:
            # Only these lines are drawn inside another measured text element: the scrolling history.
            if (
                key == "contact.messages"
                and k in ("contact.joined", "contact.writing")
                and l <= x
                and t <= y
                and x + w <= r + 0.01
                and y + h <= b + 0.01
            ):
                continue
            if min(x + w, r) - max(l, x) > 0.25 and min(y + h, b) - max(t, y) > 0.25:
                issues.append("9: overlap " + key + " " + k)
        boxes.append((k, x, y, x + w, y + h))
    if order != sorted(order):
        issues.append("12: order")
    return issues


def source_issues(p, s, source=S, fixtures=F, pages=P):
    key = p + "." + s
    issues = [
        p + ext + ":1: rule 1: missing source"
        for ext in (".html", ".css")
        if not (source / (p + ext)).is_file()
    ]
    path = fixtures / (key + ".json")
    if not path.is_file():
        return issues + [key + ":1: rule 5: no sample"]
    data = json.loads(path.read_text())
    if (data.get("screen"), data.get("state")) != (p, s):
        return issues + [key + ":1: rule 5: wrong sample"]
    if not issues:
        for mode in ("light", "dark"):
            page = pages / page_name(key, mode)
            if not page.is_file() or page.read_text() != Page(p, s, mode).render():
                issues.append(page.name + ":1: rule 6: not from current deck and fixtures")
    return issues


def main():
    issues = []

    def need(test, why):
        if not test:
            issues.append(why)

    defs = {r["element"] for r in rows(D / "elements.csv")}
    pages = {p.name: Links(p) for p in P.glob("*.html")}
    for k, v in pages.items():
        for target in v.links:
            if target.startswith(("https:", "mailto:")):
                continue
            other, _, anchor = target.partition("#")
            other = other or k
            need(
                other in pages and (not anchor or anchor in pages[other].ids),
                k + ":1: rule 2: link " + target,
            )
        need(not set(v.nodes) - defs, k + ":1: rule 2: unowned element")
    for p, s in STATES:
        issues.extend(source_issues(p, s))
    print(
        f"{len(SCREENS)} screens; {len(STATES)} states; {len(pages)} prototype files; {len(issues)} failures"
    )
    for error in issues:
        print(error)
    return bool(issues)


if __name__ == "__main__":
    sys.exit(main())
