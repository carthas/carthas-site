"""The frame that every page shares. The rows come from the design tables, never from the site's code."""

import json
from urllib.parse import urljoin, urlsplit

from playwright.sync_api import expect
import pytest

from checks import build, inputs, stages
from checks.layout import ENGINES, walk
from checks.local import ORIGINS, address, serve

DECK = json.loads((inputs.SITE / "data/generated/en.json").read_text())
FORM = ("trap", "name", "email", "message")
# Suffixes after the heading, in reading order. Repeat an id for each instance, including each link.
CONTENT = {
    "contact": ("lead", "prompts", *FORM, "send", "reply-promise", "email-address", "spoken"),
    "contact-sent": ("reply-promise", "work-link", "home-link"),
    "contact-failed": ("reason", *FORM, "send-again", "email-address"),
    "home": (
        "intro",
        "get-started",
        "hall",
        "service-first",
        "service-second",
        "see-our-work",
        "closing-question",
        "closing-get-started",
    ),
    "work": (
        "intro",
        "project-case-study",
        "project-problem",
        "project-number",
        "project-preview",
        "project-problem",
        "project-status",
        "project-preview",
        "project-problem",
        "project-status",
    ),
    "case-study": (
        "name",
        "ownership",
        "availability",
        "numbers",
        "numbers-measured",
        "problem-heading",
        "problem",
        "limits-heading",
        "limits",
        "built-heading",
        "diagram",
        "decisions",
        "result-heading",
        "result",
        "meaning-heading",
        "meaning",
        "stack-heading",
        "stack",
        "closing-question",
        "get-started",
        "closing-email",
    ),
    "project-preview": (
        "name",
        "status",
        "problem-heading",
        "problem",
        "planned-heading",
        "planned",
        "planned",
        "closing-question",
        "get-started",
    ),
    "services": (
        "service-first-heading",
        "service-first",
        "service-second-heading",
        "service-second",
        "without-signal",
        "whole-stack",
        "how-heading",
        "how-plan",
        "how-build",
        "how-run",
        "fit-heading",
        "fits",
        "does-not-fit",
        "pricing",
        "get-started",
        "closing-email",
    ),
    "about": (
        "photo",
        "name",
        "story",
        "skills-heading",
        "skills",
        "case-study-links",
        "github",
        "linkedin",
        "get-started",
        "closing-email",
    ),
    "privacy": ("statement", "email-address", "effective-date"),
    "not-found": ("home-link", "work-link", "contact-link"),
    "app-privacy": ("collects", "goes-to", "delete", "email-address", "effective-date"),
    "app-support": ("purpose", "questions", "devices", "email-address"),
}
PARTS = ("skip-link", "brand", "menu-", "theme-switch", "title", "headline", "copyright", "footer-")
ELEMENTS = {row["element"]: row for row in inputs.table("elements.csv")}
SPOKEN = {row["element"]: row for row in inputs.table("accessibility.csv")}


def records(path):
    """The app records that the site of this page was built from."""
    return stages.read()["listed"] if address(path).startswith(ORIGINS["listed"]) else build.apps()


def shelf(apps):
    """Each listed app with the links it has, in the order of the records."""
    for app in apps:
        if app["listed"]:
            stores = [key for key, (field, _) in stages.STORES.items() if field in app]
            yield from ("app-name", "app-purpose", *stores, "support-link", "privacy-link")


def frame(path, screen):
    """The elements of one page, in reading order. Only a site with a listed app has the footer's Apps."""
    rows = [row for name, row in ELEMENTS.items() if name.split(".")[0] == screen]
    rows.sort(key=lambda row: int(row["order"]))
    names = [row["element"] for row in rows if row["element"].split(".")[1].startswith(PARTS)]
    footer = names.index(f"{screen}.copyright")
    content = tuple(shelf(records(path))) if screen == "apps" else CONTENT.get(screen, ())
    names[footer:footer] = [f"{screen}.{suffix}" for suffix in content]
    listed = any(app["listed"] for app in records(path))
    return [name for name in names if listed or not name.endswith(".footer-apps")]


def values(path, screen):
    """What fills the open part of a title: the project's title, or the app's own name."""
    if screen in ("case-study", "project-preview"):
        project = inputs.DESIGN / "content/work" / path.parent.name / "index.json"
        return {"title": json.loads(project.read_text())["title"]}
    names = {app["slug"]: app["name"] for app in records(path)}
    return {"app": names[path.parts[-3]]} if screen.startswith("app-") else {}


@pytest.fixture
def page(engine):
    with engine.new_context(reduced_motion="reduce", color_scheme="light") as context:
        context.route("**/*", serve)
        yield context.new_page()


@pytest.mark.parametrize("name", ENGINES)
def test_AC_app_53_55_66_layout(name, slots, chrome_options):
    """AC-app-51, 53, 55, 57, 66 and 141: every built page, with all that its owner has added, at every width."""
    options = chrome_options if name == "chromium" else {}
    pages = [(address(path), screen) for path, screen in slots.items()]
    assert not walk(name, options, pages, lambda theme: serve)


def test_AC_app_46_48_62_words_and_order(page, slots):
    """AC-app-46, 48 and 62: title, landmarks, reading order, roles, names and levels on all 14 layouts."""
    for path, screen in slots.items():
        page.goto(address(path))
        names = values(path, screen)
        assert page.title() == DECK[f"{screen}.screen.title"].format(**names), path
        for role in ("banner", "navigation", "main", "contentinfo"):
            expect(page.get_by_role(role)).to_have_count(1)
        items = page.locator("[data-element]")
        assert items.evaluate_all("all => all.map(e => e.dataset.element)") == frame(path, screen), path
        for name, item in zip(frame(path, screen), items.all(), strict=True):
            row = SPOKEN[name]
            if row["role"] not in ("heading", "link", "button", "text field", "log"):
                continue
            expect(item).to_have_role("textbox" if row["role"] == "text field" else row["role"])
            if row["role"] == "heading":
                expect(item).to_have_js_property("tagName", "H" + row["heading_level"])
            # Page checks resolve labels specific to a repeated item rather than to the whole page.
            label = DECK[row["label_key"]] if row["label_key"] else ""
            if (
                label
                and label not in ("{email}", "{project}")
                and not (screen == "apps" and "{app}" in label)
            ):
                expect(item).to_have_accessible_name(label.format(**names))
        expect(page.get_by_role("heading", level=1)).to_have_count(1)


def test_AC_app_57_62_63_keyboard(page, slots):
    """AC-app-57, 62 and 63: Tab follows the reading order both ways, and Skip reaches the heading."""
    # WebKit on macOS traverses links with Option-Tab under the default keyboard preference.
    option = "Alt+" if page.context.browser.browser_type.name == "webkit" else ""
    for path, screen in slots.items():
        page.goto(address(path))
        elements = zip(frame(path, screen), page.locator("[data-element]").all(), strict=True)
        stops = [
            (name, item)
            for name, item in elements
            if ELEMENTS[name]["kind"] in ("control", "field") and not name.endswith(".trap")
        ]
        # A refused page opens on its wrong field, so Tab goes on from there.
        opened = page.evaluate("document.activeElement.dataset.element ?? null")
        ahead = stops[[name for name, _ in stops].index(opened) + 1 :] if opened else stops
        for key, order in ((option + "Tab", ahead), (option + "Shift+Tab", stops[-2::-1])):
            for _, item in order:
                page.keyboard.press(key)
                expect(item).to_be_focused()
                expect(item).to_have_css("outline-style", "solid")
                expect(item).to_have_css("outline-width", "2px")
        skip = page.locator(f'[data-element="{screen}.skip-link"]').bounding_box()
        view = page.viewport_size["width"]
        assert skip["x"] >= 0 and skip["x"] + skip["width"] <= view and skip["height"] >= 44, path
        page.keyboard.press("Enter")
        expect(page.get_by_role("heading", level=1)).to_be_focused()
        page.keyboard.press(option + "Tab")
        title = next(name for name in frame(path, screen) if ELEMENTS[name]["kind"] == "heading")
        after = next(
            item for name, item in stops if int(ELEMENTS[name]["order"]) > int(ELEMENTS[title]["order"])
        )
        expect(after).to_be_focused()


def test_AC_app_26_28_history(page, slots):
    """AC-app-26 and 28: each frame link adds one entry, and Back and Forward are the browser's own."""
    routes = {
        row["to"]: urlsplit(row["deep_link"]).path
        for row in inputs.table("navigation.csv")
        if row["from"] == "deep-link" and row["how"] == "push"
    }
    links = [
        row
        for row in inputs.table("navigation.csv")
        if row["how"] == "push" and row["element"].split(".")[-1].startswith(("brand", "menu-", "footer-"))
    ]
    walked = {}
    for path, screen in slots.items():
        start = address(path)
        # Browsers cap the length of a tab's history, so every page starts with its own tab.
        tab = page.context.new_page()
        for row in links:
            if row["from"] != screen or row["element"] not in frame(path, screen):
                continue
            goal = urljoin(start, routes[row["to"]])
            tab.goto(start)
            entries = tab.evaluate("history.length")
            tab.locator(f'[data-element="{row["element"]}"]').click()
            tab.wait_for_url(goal)
            walked[path] = walked.get(path, 0) + 1
            if goal == start:
                # The browser replaces an entry with itself, so Back still leaves the page.
                assert tab.evaluate("history.length") == entries, row["id"]
                continue
            expect(tab.locator("main")).to_have_attribute("data-screen", row["to"])
            assert tab.evaluate("history.length") == entries + 1, row["id"]
            tab.go_back()
            assert tab.url == start, row["id"]
            tab.go_forward()
            assert tab.url == goal, row["id"]
        tab.close()
    # The mark, the four of the menu and Privacy, and Apps once an app is listed.
    assert walked == {path: 6 + any(app["listed"] for app in records(path)) for path in slots}


def test_AC_app_51_forced_colors(slots, engine):
    """AC-app-51 in a contrast theme: the mark follows the link color and the switch the button color."""
    if engine.browser_type.name == "webkit":
        pytest.skip("Safari has no contrast themes")
    with engine.new_context(forced_colors="active", color_scheme="light") as context:
        context.route("**/*", serve)
        page = context.new_page()
        for path, screen in slots.items():
            page.goto(address(path))
            colors = page.evaluate(
                """() => {
                  const probe = document.body.appendChild(document.createElement("i"));
                  return ["LinkText", "ButtonText", "Canvas"].map(name => {
                    probe.style.color = name;
                    return getComputedStyle(probe).color;
                  });
                }"""
            )
            link, button, ground = colors
            assert ground not in (link, button)
            shapes = page.locator(f'[data-element="{screen}.brand"] svg [fill]')
            assert shapes.count(), path
            for fill in shapes.evaluate_all("all => all.map(e => getComputedStyle(e).fill)"):
                assert fill == link, path
            sun = page.locator(f'[data-element="{screen}.theme-switch"] svg:visible')
            expect(sun).to_have_css("fill", button)
