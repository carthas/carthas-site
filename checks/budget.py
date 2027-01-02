"""What a page may weigh, run and ask for. One KB is 1,000 bytes, and every text is measured at gzip level 9."""

import gzip
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit

from checks.build import font_file

LIMITS = {
    "theme": 1_000,
    "loader": 3_000,
    "html": 13_500,
    "served": 14_000,
    "motion": 16_000,
    "page": 100_000,
    "home": 116_000,
}
# Chrome asks for these on its own: a header names the rules and the page's styles name the font. Neither holds the words.
EARLY = {"speculation-rules.json", font_file()}


def weight(data):
    return len(gzip.compress(data, 9))


def require(name, size):
    if size > LIMITS[name]:
        raise ValueError(f"{name} is {size:,} bytes; the limit is {LIMITS[name]:,}")


def weigh(screen, html, files, theme, loader=None, motion=None):
    """Refuse a page above any limit. files holds the sizes of what a cold visit fetches beside it, motion excluded."""
    if screen != "home" and (loader or motion):
        raise ValueError("Only Home may have a loader or a motion file")
    require("theme", weight(theme))
    require("loader", weight(loader) if loader else 0)
    require("html", weight(html))
    require("motion", weight(motion) if motion else 0)
    total = weight(html) + sum(files)
    # The motion file has its own allowance. Nothing else may use it.
    require("page", total)
    require("home", total + (weight(motion) if motion else 0))


def require_early(files):
    """files are what the browser asked for after the document and before the first paint, each once."""
    if sorted(files) != sorted(EARLY.intersection(files)):
        raise ValueError(f"Requests before the first paint: {sorted(files)}")


class Links(HTMLParser):
    """Every address of a page with the kind of place it stands in, and the ids that a fragment can name."""

    def __init__(self, html):
        super().__init__()
        self.found, self.ids, self.waits = [], set(), []
        self.feed(html)
        self.close()

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        self.ids.add(values.get("id"))
        rel = (values.get("rel") or "").split()
        if tag == "link" and not {"canonical", "icon", "apple-touch-icon"}.intersection(rel):
            self.waits.append(" ".join(rel))
        for name in ("href", "src", "action"):
            if values.get(name):
                self.found.append((rel[0] if rel else name, values[name]))
        if tag == "meta" and values.get("property", values.get("name")) in (
            "og:url",
            "og:image",
            "twitter:image",
        ):
            self.found.append(("meta", values.get("content") or ""))


def broken(pages, files, origin):
    """Every address of the pages that leads nowhere. pages maps a public path to its HTML; files are the other paths."""
    read = {path: Links(html) for path, html in pages.items()}
    for path, page in read.items():
        for rel in page.waits:
            yield f"{path}: link {rel} makes the page wait or ask early"
        for kind, address in page.found:
            url = urlsplit(urljoin(origin + path, address))
            # The service, not a file, answers a sent form.
            if url.scheme == "mailto" or f"{url.scheme}://{url.netloc}" != origin or kind == "action":
                continue
            if url.path not in read and url.path not in files:
                yield f"{path}: {address}"
            elif url.fragment and url.path in read and url.fragment not in read[url.path].ids:
                yield f"{path}: {address} names no part"
