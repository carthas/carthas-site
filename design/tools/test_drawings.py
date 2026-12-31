"""Browser checks of the design sources, not of a deployed site."""

import asyncio
from copy import deepcopy
import csv
from pathlib import Path
import subprocess

from playwright.async_api import async_playwright
import pytest

import render
import render_screens
from typography import inspect as inspect_text


@pytest.fixture(scope="module")
def scripts(tmp_path_factory):
    work = tmp_path_factory.mktemp("probes")
    render.MEASURE = render.measure_script(work)
    subprocess.run(
        ["tsc", "--strict", "--target", "es2022", "--outDir", work, Path(__file__).with_name("theme.ts")],
        check=True,
    )
    return (work / "theme.js").read_text()


def test_component_glyph_source(scripts, tmp_path, chrome_options):
    """Rule 9: a loaded design font does not excuse a menu rendered in a different face."""
    cells = [c for c in render.read_cells() if c[0] == "menu-link"]

    async def measure():
        async with async_playwright() as play:
            browser = await play.chromium.launch(**chrome_options)
            try:
                await render.draw_page(browser, cells, "dark", "largest", 0, tmp_path)
                name, state, attrs, markup = cells[0]
                cells[0] = name, state, attrs, markup.replace("<a ", '<a style="font-family:system-ui" ')
                with pytest.raises(ValueError, match="fallback"):
                    await render.draw_page(browser, cells, "dark", "largest", 0, tmp_path)
            finally:
                await browser.close()

    asyncio.run(measure())


def test_measured_table(scripts, tmp_path, chrome_options):
    """Rule 8: measured.csv is what the browser measures now, and no component cuts off a word."""

    async def measure():
        async with async_playwright() as play:
            browser = await play.chromium.launch(**chrome_options)
            try:
                return await render.read_all(browser, render.read_cells(), tmp_path)
            finally:
                await browser.close()

    rows = asyncio.run(measure())
    assert not [(row["cell"], row["theme"], row["layout"], p) for row in rows for p in row["problems"]]
    with (render.PARTS / "measured.csv").open(newline="") as source:
        assert render.table_rows(rows) == list(csv.reader(source))[1:]


@pytest.mark.parametrize("engine", render_screens.ENGINES)
def test_AC_app_141_page_layout(scripts, chrome_options, engine):
    """AC-app-141: nothing overlaps, leaves its page, loses its order or is too small to press."""
    options = chrome_options if engine == "chromium" else {}
    assert not asyncio.run(render_screens.measure(engine, options, render.MEASURE))


def test_layout_damage(scripts):
    """AC-app-141: each fault is caught on the measured phone page with the longest conversation."""

    async def phone():
        async with async_playwright() as play:
            browser = await play.webkit.launch()
            try:
                device = next(d for d in render_screens.DEVICES if d["device"] == "webkit-320")
                page = await render_screens.new_page(browser, "light", device)
                await render_screens.show(page, "contact.long-data", "light")
                return await render_screens.layout(page, render.MEASURE)
            finally:
                await browser.close()

    real = asyncio.run(phone())
    assert not render_screens.problems("contact.long-data", real)
    damage = {
        "9: overlap contact.clear-chat contact.email-address": lambda b, e: e["email-address"].update(
            y=e["clear-chat"]["y"], x=e["clear-chat"]["x"]
        ),
        "9: overlap contact.title contact.lead": lambda b, e: e["lead"].update(y=e["title"]["y"]),
        "9: overlap contact.lead contact.email-address": lambda b, e: e["email-address"].update(
            y=e["lead"]["y"]
        ),
        "9: outside contact.email-address": lambda b, e: e["email-address"].update(x=b["width"]),
        "9: scrolls sideways by 1": lambda b, e: b.update(sideways=1),
        "12: target contact.menu-work": lambda b, e: e["menu-work"].update(height=43),
        "12: order": lambda b, e: b["elements"].reverse(),
        "2: unrecognised contact.missing": lambda b, e: e["email-address"].update(element="contact.missing"),
    }
    for expected, break_it in damage.items():
        box = deepcopy(real)
        break_it(box, {e["element"].removeprefix("contact."): e for e in box["elements"] if e["visible"]})
        assert expected in render_screens.problems("contact.long-data", box), expected


def test_text_past_the_window(chrome_options):
    """AC-app-141: a line that leaves its own box is found where the box itself still fits."""

    async def measure():
        async with async_playwright() as play:
            browser = await play.chromium.launch(**chrome_options)
            try:
                page = await browser.new_page(offline=True, viewport={"width": 320, "height": 844})
                await page.goto((render_screens.P / "home.full.light.html").as_uri())
                await inspect_text(page, 320, False)
                await page.add_style_tag(content="h1{white-space:nowrap;overflow:visible}")
                with pytest.raises(ValueError, match="text crosses"):
                    await inspect_text(page, 320, False)
            finally:
                await browser.close()

    asyncio.run(measure())


def test_theme_pressed(scripts, tmp_path, chrome_options):
    """UC-11: device changes, restored pages and a refused write keep the button in sync."""
    cell = next(c for c in render.read_cells() if c[:2] == ("round-button", "theme.default"))
    source = tmp_path / "switch.html"
    markup = render.page_html([cell], "light", 100).replace(' data-theme="light"', "")
    source.write_text(markup)

    async def check():
        async with async_playwright() as play:
            browser = await play.chromium.launch(**chrome_options)
            try:
                page = await browser.new_page(offline=True, color_scheme="light")
                await page.goto(source.as_uri())
                await page.add_script_tag(content=scripts)
                switch = page.get_by_role("button", name="Dark theme")
                assert await switch.get_attribute("aria-pressed") == "false"
                await page.emulate_media(color_scheme="dark")
                await page.locator('[aria-pressed="true"]').wait_for(timeout=1500)
                await switch.click()
                assert await page.locator("html").get_attribute("data-theme") == "light"
                await page.emulate_media(color_scheme="light")
                await page.emulate_media(color_scheme="dark")
                assert await switch.get_attribute("aria-pressed") == "false"
                session = await page.context.new_cdp_session(page)
                await session.send("DOMStorage.enable")
                frame = (await session.send("Page.getFrameTree"))["frameTree"]["frame"]
                store = {"storageId": {"securityOrigin": frame["securityOrigin"], "isLocalStorage": True}}
                saved = await session.send("DOMStorage.getDOMStorageItems", store)
                assert ["theme", "light"] in saved["entries"]
                await session.send("DOMStorage.clear", store)
                await page.locator("body").dispatch_event("pageshow")
                assert await page.locator("html").get_attribute("data-theme") is None
                assert await switch.get_attribute("aria-pressed") == "true"
                # An opaque origin refuses persistent storage while still allowing page-local styling.
                tab = await browser.new_page(offline=True, color_scheme="light")
                await tab.set_content(markup)
                await tab.add_script_tag(content=scripts)
                button = tab.get_by_role("button", name="Dark theme")
                await button.click()
                await tab.locator("body").dispatch_event("prerenderingchange")
                assert await tab.locator("html").get_attribute("data-theme") == "dark"
                assert await button.get_attribute("aria-pressed") == "true"
            finally:
                await browser.close()

    asyncio.run(check())


def test_contact_speech_source(chrome_options):
    """AC-contact-full-31: only the persistent status log speaks, not the scrollable history."""

    async def inspect():
        async with async_playwright() as play:
            browser = await play.chromium.launch(**chrome_options)
            try:
                page = await browser.new_page(offline=True)
                for state in ("full-joined", "offline"):
                    path = render.DESIGN / "mockups/prototype" / f"contact.{state}.light.html"
                    await page.goto(path.as_uri())
                    log = page.get_by_role("log")
                    assert await log.count() == 1
                    assert await log.get_attribute("data-element") == "contact.spoken"
                    assert await log.get_attribute("aria-live") == "polite"
                    if state == "full-joined":
                        history = page.get_by_role("list", name="Messages")
                        assert await history.count() == 1
                        assert await history.get_by_role("listitem").count() > 0
            finally:
                await browser.close()

    asyncio.run(inspect())
