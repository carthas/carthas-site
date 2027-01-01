"""The layout walk must refuse a page with a fault. The built pages are walked by the tests of their parts."""

from urllib.parse import urlsplit

import pytest

from checks import build
from checks.layout import ENGINES, LARGER, walk
from checks.local import ORIGIN, serve

PAGE = "services/index.html"
# A fault of each kind, as a style that a later page could add, and what the walk must say about it.
FAULTS = {
    "page-heading is cut off": "h1{width:3rem;overflow:hidden;white-space:nowrap}",
    "scrolls sideways": "main{min-width:110vw}",
    "overlap services.title": "h1{position:absolute;top:1rem;left:1rem}",
    "target services.footer-email": ".page-footer .text-link.bar{min-height:0;padding:0}",
    "words: color.line.divider on color.background.page": "h1{color:var(--color-line-divider)}",
    "words: color.text.primary on color.accent.rest": "h1{background:var(--color-accent-rest)}",
    "words: unknown #777777": "h1{color:#777}",
    "span is cut off": ".page-footer span{display:block;width:80px;overflow:hidden;white-space:nowrap}",
}


@pytest.mark.parametrize("name", ENGINES)
def test_AC_app_141_faults(name, chrome_options):
    """AC-app-51, 53, 66 and 141: each fault on a real built page is refused by its name in both themes."""
    source = (build.DIST / PAGE).read_text()
    faults = dict(FAULTS)
    if name == "chromium":
        # Only Chrome tells which font drew a letter.
        faults["fallback"] = "main .page-heading{font-family:monospace}"
    styles = list(faults.values())

    def answer(route):
        number = urlsplit(route.request.url).query
        if not number:
            return serve(route)
        body = source.replace("</head>", f"<style>{styles[int(number)]}</style></head>")
        return route.fulfill(body=body, content_type="text/html")

    pages = [(f"{ORIGIN}/services/?{number}", "services") for number in range(len(styles))]
    options = chrome_options if name == "chromium" else {}
    found = walk(name, options, pages, lambda theme: answer)
    for (address, _), kind in zip(pages, faults, strict=True):
        why = [line for line in found if line[0] == address]
        assert {theme for _, theme, *_, text in why if kind in text} == {"light", "dark"}, (kind, why[:4])
    # The last but one fits at the normal size, so only the enlarged text can show it.
    enlarged = {css for address, _, _, css, text in found if "span is cut off" in text}
    assert LARGER in enlarged and "" not in enlarged
