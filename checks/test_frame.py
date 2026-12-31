"""The frame that every page shares. The rows come from the design tables, never from the site's code."""

import asyncio
import json
from urllib.parse import urlsplit

from playwright.async_api import async_playwright
from playwright.sync_api import expect
import pytest

from checks import inputs
from checks.local import ORIGIN, address, serve
from render import measure_script
from render_screens import layout, problems
from typography import inspect

DECK = json.loads((inputs.SITE / "data/generated/en.json").read_text())
PARTS = ("skip-link", "brand", "menu-", "theme-switch", "title", "headline", "copyright", "footer-")
ELEMENTS = {row["element"]: row for row in inputs.table("elements.csv")}
SPOKEN = {row["element"]: row for row in inputs.table("accessibility.csv")}
ENGINES = ("chromium", "firefox", "webkit")
WIDE = "*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}p{margin-bottom:2em}"


def frame(screen):
    """The frame's elements of one page, in reading order. No app is listed at opening."""
    rows = [row for name, row in ELEMENTS.items() if name.split(".")[0] == screen]
    rows.sort(key=lambda row: int(row["order"]))
    names = [row["element"] for row in rows if row["element"].split(".")[1].startswith(PARTS)]
    return [name for name in names if not name.endswith(".footer-apps")]


def values(path, screen):
    """What fills the open part of a title: the project's title, or the sample app's name."""
    if screen in ("case-study", "project-preview"):
        project = inputs.DESIGN / "content/work" / path.parent.name / "index.json"
        return {"title": json.loads(project.read_text())["title"]}
    app = json.loads((inputs.DESIGN / "mockups/fixtures/app.json").read_text())
    return {"app": app["name"]} if screen.startswith("app-") else {}


@pytest.fixture
def page(engine):
    with engine.new_context(reduced_motion="reduce", color_scheme="light") as context:
        context.route("**/*", serve)
        yield context.new_page()


@pytest.mark.parametrize("name", ENGINES)
def test_AC_app_53_55_66_layout(name, slots, tmp_path, chrome_options):
    """AC-app-53, 55, 57 and 66: every page at every width in both themes, then with doubled and spaced text."""
    probe = measure_script(tmp_path)
    devices = [row for row in inputs.table("mockups/devices.csv") if row["platform"] == name]
    narrow = int(devices[0]["width"])
    found = []

    async def walk(browser, theme):
        page = await browser.new_page(color_scheme=theme, reduced_motion="reduce")
        await page.route("**/*", serve)
        for path, screen in slots.items():
            sizes = [(int(row["width"]), int(row["height"]), None) for row in devices]
            sizes += [(narrow, 256, "html{font-size:200%}"), (narrow, 256, WIDE)]
            for width, height, css in sizes:
                await page.set_viewport_size({"width": width, "height": height})
                if css or width == narrow:
                    await page.goto(address(path))
                    await page.evaluate("document.fonts.ready")
                if css:
                    await page.add_style_tag(content=css)
                box = await layout(page, probe)
                where = path.as_posix(), theme, width, css
                found.extend((*where, why) for why in problems(screen, box))
                if name == "chromium":
                    try:
                        await inspect(page, width, not css and width == narrow)
                    except ValueError as why:
                        found.append((*where, str(why)))
        await page.close()

    async def run():
        async with async_playwright() as play:
            browser = await getattr(play, name).launch(**(chrome_options if name == "chromium" else {}))
            try:
                await asyncio.gather(walk(browser, "light"), walk(browser, "dark"))
            finally:
                await browser.close()

    asyncio.run(run())
    assert not found


def test_AC_app_46_48_62_words_and_order(page, slots):
    """AC-app-46, 48 and 62: title, landmarks, reading order, roles, names and levels on all 14 layouts."""
    for path, screen in slots.items():
        page.goto(address(path))
        names = values(path, screen)
        assert page.title() == DECK[f"{screen}.screen.title"].format(**names), path
        for role in ("banner", "navigation", "main", "contentinfo"):
            expect(page.get_by_role(role)).to_have_count(1)
        items = page.locator("[data-element]")
        assert items.evaluate_all("all => all.map(e => e.dataset.element)") == frame(screen), path
        for name in frame(screen):
            row, item = SPOKEN[name], page.locator(f'[data-element="{name}"]')
            if row["role"] == "text":
                continue
            expect(item).to_have_role(row["role"])
            if row["label_key"] != "common.email-link":
                expect(item).to_have_accessible_name(DECK[row["label_key"]].format(**names))
        expect(page.get_by_role("heading", level=1)).to_have_count(1)


def test_AC_app_57_62_63_keyboard(page, slots):
    """AC-app-57, 62 and 63: Tab follows the reading order both ways, and Skip reaches the heading."""
    # WebKit on macOS traverses links with Option-Tab under the default keyboard preference.
    option = "Alt+" if page.context.browser.browser_type.name == "webkit" else ""
    for path, screen in slots.items():
        page.goto(address(path))
        stops = [name for name in frame(screen) if ELEMENTS[name]["kind"] == "control"]
        for key, order in ((option + "Tab", stops), (option + "Shift+Tab", stops[-2::-1])):
            for name in order:
                page.keyboard.press(key)
                item = page.locator(f'[data-element="{name}"]')
                expect(item).to_be_focused()
                expect(item).to_have_css("outline-style", "solid")
                expect(item).to_have_css("outline-width", "2px")
        skip = page.locator(f'[data-element="{screen}.skip-link"]').bounding_box()
        view = page.viewport_size["width"]
        assert skip["x"] >= 0 and skip["x"] + skip["width"] <= view and skip["height"] >= 44, path
        page.keyboard.press("Enter")
        expect(page.get_by_role("heading", level=1)).to_be_focused()
        page.keyboard.press(option + "Tab")
        after = next(name for name in stops if ".footer-" in name)
        expect(page.locator(f'[data-element="{after}"]')).to_be_focused()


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
    walked = 0
    for path, screen in slots.items():
        start = address(path)
        # Browsers cap the length of a tab's history, so every page starts with its own tab.
        tab = page.context.new_page()
        for row in links:
            if row["from"] != screen or row["to"] == "apps":
                continue
            goal = ORIGIN + routes[row["to"]]
            tab.goto(start)
            entries = tab.evaluate("history.length")
            tab.locator(f'[data-element="{row["element"]}"]').click()
            tab.wait_for_url(goal)
            walked += 1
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
    assert walked == 6 * len(slots)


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
