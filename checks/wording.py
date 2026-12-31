"""The publication checks complement the hand-off's source checks in design/tools/check_copy.py."""

import hashlib
from html.parser import HTMLParser
import json
import re
import unicodedata

from checks.inputs import DESIGN, SITE, table


def fingerprints():
    rows = re.findall(
        r"^\| ([^|]+) \| (\d+) \| `([0-9a-f]{64})` \|$", (DESIGN / "acceptance.md").read_text(), re.M
    )
    forbidden = {(int(width), digest): name for name, width, digest in rows}
    if len(forbidden) != 4:
        raise ValueError("Expected four retired copy fingerprints in acceptance.md")
    return forbidden


def check_text(source, text, forbidden):
    tokens = re.findall(r"[a-z0-9]+", unicodedata.normalize("NFKC", text).casefold())
    for width in {size for size, _ in forbidden}:
        for first in range(len(tokens) - width + 1):
            window = " ".join(tokens[first : first + width])
            digest = hashlib.sha256(window.encode()).hexdigest()
            if reason := forbidden.get((width, digest)):
                raise ValueError(f"{source}: retired wording ({reason})")


class Markup(HTMLParser):
    # Keep block boundaries even when text within a word is styled by inline elements.
    blocks = set(
        "br div p main article section aside nav header footer li h1 h2 h3 h4 h5 h6 title style script text".split()
    )

    def __init__(self):
        super().__init__()
        self.attributes = []
        self.nodes = []

    def handle_starttag(self, tag, attrs):
        self.attributes.extend(value for _, value in attrs if value)
        if tag in self.blocks:
            self.nodes.append(" ")

    def handle_endtag(self, tag):
        if tag in self.blocks:
            self.nodes.append(" ")

    def handle_data(self, data):
        self.nodes.append(data)


def strings(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, (list, dict)):
        for item in value.values() if isinstance(value, dict) else value:
            yield from strings(item)


def passages(path):
    text = path.read_text(encoding="utf-8")
    if path.suffix in {".html", ".svg", ".xml"}:
        document = Markup()
        document.feed(text)
        document.close()
        yield from document.attributes
        # Inline markup can divide a word, or be the only boundary between two words.
        yield "".join(document.nodes)
        yield " ".join(document.nodes)
    elif path.suffix == ".json":
        yield from strings(json.loads(text))
    else:
        yield text


def check_publication(*outputs):
    forbidden = fingerprints()
    for row in table("copy/en.csv"):
        for field in ("text", "longest_example"):
            check_text(row["key"], row[field], forbidden)
    for root in (
        DESIGN / "content/work",
        *(SITE / name for name in ("pages", "layouts", "components")),
        SITE / "assets/generated",
        *outputs,
    ):
        check_files(root, forbidden)


def check_files(root, forbidden):
    for path in root.rglob("*"):
        if not path.is_file() or path.suffix in {".png", ".ico", ".woff2"}:
            continue
        for passage in passages(path):
            check_text(path, passage, forbidden)


def check_voice(key, text, kind=None):
    if key not in {"contact.messages.greeting", "contact.messages.declined"} and re.search(r"\bI\b", text):
        raise ValueError(f"{key}: only the agent speaks in first person singular")
    if kind == "button" and text.strip().casefold() in {"ok", "submit"}:
        raise ValueError(f"{key}: name the button action")
