"""Shared component criteria, not the later page, form, chat or motion journeys."""

import asyncio
from html.parser import HTMLParser
import json
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
import pytest

from checks import components, policy
from checks.inputs import DESIGN, table
from design.tools import render


@pytest.fixture(scope="module")
def parts(staged):
    return components.examples()


def test_built_parts(parts, tmp_path, chrome_options):
    """AC-app-51, 53 and 66: each color pair is in contrast.csv, words fit and controls are 44 by 44."""
    rows = asyncio.run(components.readings(tmp_path, parts["cells"], chrome_options))
    assert {row["cell"] for row in rows} == set(parts["cells"])
    _, themes = render.load()
    listed = [(row["text_or_shape"], row["background"]) for row in table("tokens/contrast.csv")]
    for row in rows:
        where = row["cell"], row["theme"], row["layout"]
        assert not row["problems"], where
        roles = themes[row["theme"]]
        # Several roles can share a color, and only one of them stands in the table.
        checked = {tuple(render.css_color(roles[role]["final"]) for role in pair) for pair in listed}
        for pair in filter(None, render.measurement(row, themes)[-1].split("; ")):
            used = pair.partition(": ")[2].split(" on ")
            assert not any(role.startswith("unknown") for role in used), (*where, pair)
            assert tuple(render.css_color(roles[role]["final"]) for role in used) in checked, (*where, pair)


ROUTES = {
    row["to"]: urlsplit(row["deep_link"]).path
    for row in table("navigation.csv")
    if row["from"] == "deep-link" and row["how"] == "push"
}


class Links(HTMLParser):
    def __init__(self, markup):
        super().__init__()
        self.links = []
        self.current = []
        self.feed(markup)
        self.close()

    def handle_starttag(self, name, attrs):
        if name == "a":
            info = dict(attrs)
            self.links.append((info["data-element"], info["href"]))
            if "aria-current" in info:
                self.current.append((info["data-element"], info["aria-current"]))


def test_AC_app_10_footer_listing(parts):
    """Every layout with every ordered list of up to two listing flags, including an empty catalogue."""
    site = json.loads((DESIGN / "mockups/fixtures/site.json").read_text())
    for case, markup in zip(components.CASES, parts["footers"], strict=True):
        screen = case["screen"]
        expected = [(f"{screen}.footer-privacy", ROUTES["privacy"])]
        if any(app["listed"] for app in case["apps"]):
            expected.append((f"{screen}.footer-apps", ROUTES["apps"]))
        expected.append((f"{screen}.footer-email", "mailto:" + site["email"]))
        assert Links(markup).links == expected, case


def test_AC_app_26_71_top_bar(parts):
    """Match the ordered destinations, including section selection on child pages."""
    navigation = list(table("navigation.csv"))
    current = {"current page": "page", "current section": "true"}
    states = {
        row["element"]: current[row["state_words"]]
        for row in table("accessibility.csv")
        if row["state_words"] in current
    }
    for row, markup in zip(table("screens.csv"), parts["headers"], strict=True):
        screen = row["screen"]
        bar = Links(markup)
        expected = [
            (r["element"], ROUTES[r["to"]])
            for r in navigation
            if r["from"] == screen and r["element"].split(".")[-1].startswith(("brand", "menu-"))
        ]
        assert bar.links == expected
        assert bar.current == [(name, states[name]) for name, _ in expected if name in states], screen


def test_AC_app_78_escaping(staged):
    """Every order of up to three hostile pieces stays one text and one value in the parsed page."""
    seen = []

    class Reader(HTMLParser):
        def handle_starttag(self, name, attrs):
            seen.append((name, attrs))

        def handle_data(self, data):
            seen.append(data)

    reader = Reader()
    reader.feed((staged / "hostile/index.html").read_text())
    reader.close()
    expected = []
    for raw in components.HOSTILE:
        link = [("data-element", raw), ("class", "text-link sentence"), ("href", "/work/?q=" + raw)]
        expected += [("p", [("data-element", raw), ("class", "text-body")]), ("a", link), raw]
    assert len(components.HOSTILE) == 13 + 13**2 + 13**3
    assert seen == expected


@pytest.fixture(scope="module", params=["chromium", "firefox", "webkit"])
def engine(request, chrome_options):
    with sync_playwright() as play:
        name = request.param
        options = chrome_options if name == "chromium" else {}
        browser = getattr(play, name).launch(**options)
        try:
            yield browser
        finally:
            browser.close()


@pytest.fixture
def controls(engine, tmp_path, parts):
    source = tmp_path / "index.html"
    (theme,) = policy.approved_head()["script"]
    source.write_text(
        f'<!doctype html><script>{theme}</script><style>{components.styles()}</style><body class="page">{parts["controls"]}'
    )
    with engine.new_context(offline=True, reduced_motion="reduce", color_scheme="light") as ctx:
        page = ctx.new_page()
        page.goto(source.as_uri())
        page.evaluate("document.fonts.ready")
        yield page


def test_AC_app_71_pause_names(controls, parts):
    deck = {row["key"]: row["text"] for row in table("copy/en.csv")}
    for state, action in [("default", "pause"), ("selected", "play")]:
        controls.set_content(parts["cells"][f"round-button.pause.{state}"])
        sign = controls.get_by_role("button", name=deck[f"home.pause.{action}"], exact=True)
        assert sign.count() == 1 and sign.get_attribute("aria-pressed") is None


def test_AC_app_52_57_62_64_keyboard_and_cancel(controls):
    page = controls
    page.set_viewport_size({"width": 1440, "height": 900})
    first = page.locator('[data-element="home.service-first"]')
    skip = page.locator('[data-element="home.skip-link"]')
    top = page.locator("header").bounding_box()
    # WebKit on macOS traverses links with Option-Tab under the default keyboard preference.
    tab = "Alt+Tab" if page.context.browser.browser_type.name == "webkit" else "Tab"
    page.keyboard.press(tab)
    expect(skip).to_be_focused()
    assert skip.bounding_box()["height"] >= 44
    assert page.locator("header").bounding_box() == top
    page.keyboard.press("Enter")
    expect(page.get_by_role("heading", level=1)).to_be_focused()
    page.keyboard.press(tab)
    expect(first).to_be_focused()
    expect(first).to_have_css("outline-style", "solid")
    expect(first).to_have_css("text-decoration-line", "none")
    first.hover()
    expect(first).to_have_css("text-decoration-line", "underline")
    before = page.url
    page.mouse.down()
    page.mouse.move(1000, 600)
    # Firefox starts a native drag for links; Escape returns its held press to the page.
    page.keyboard.press("Escape")
    page.mouse.up()
    assert page.url == before
    expect(first).to_have_css("text-decoration-line", "none")
    switch = page.locator('[data-element="home.theme-switch"]')
    switch.hover()
    page.mouse.down()
    page.mouse.move(1000, 600)
    page.mouse.up()
    assert switch.get_attribute("aria-pressed") == "false"
    page.go_back()
    assert not urlsplit(page.url).fragment


def test_AC_app_27_busy_controls(controls):
    """Loading stays focusable, but cannot submit a form. Chat never waits on Send."""
    for key in ("contact.send", "contact.clear-confirm", "contact.clear-keep"):
        item = controls.locator(f'[data-element="{key}"]')
        assert item.get_attribute("aria-disabled") == "true"
        assert item.get_attribute("type") == "button"
        item.focus()
        item.press("Space")
        expect(item).to_be_focused()
    chat = controls.locator('[data-element="contact.chat-send"]')
    assert chat.is_enabled() and chat.get_attribute("type") == "button"
    assert controls.locator('[data-element="contact-failed.send-again"]').get_attribute("type") == "submit"


def test_AC_app_53_55_66_long_labels(controls):
    """Long actions, wrapped menus and mail at small widths, with large text or wide spacing."""
    controls.set_viewport_size({"width": 320, "height": 256})
    for css in (
        "html{font-size:140%}",
        "html{font-size:200%}",
        "*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}p{margin-bottom:2em}",
    ):
        controls.add_style_tag(content=css)
        assert controls.evaluate("document.documentElement.scrollWidth") == 320, css
        for item in controls.locator("a:not(.skip-link), button").all():
            box = item.bounding_box()
            # Use the hand-off's thousandth CSS pixel precision for fractional Firefox rectangles.
            assert min(round(box[axis], 3) for axis in ("width", "height")) >= 44, (
                item.get_attribute("data-element"),
                box,
            )
            assert box["x"] >= 0 and box["x"] + box["width"] <= 320, (item.get_attribute("data-element"), box)
        controls.reload()
        controls.evaluate("document.fonts.ready")
