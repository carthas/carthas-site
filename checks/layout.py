"""One walk for every built page and part: each width, both themes, and enlarged and widely spaced text."""

import asyncio
import tempfile
from itertools import product
from pathlib import Path

from playwright.async_api import async_playwright

from checks.inputs import table
from render import load, measure_script, measurement
from render_screens import layout, problems
from tokens import css_color
from typography import inspect

ENGINES = ("chromium", "firefox", "webkit")
LARGER, LARGEST = "html{font-size:140%}", "html{font-size:200%}"
WIDE = "*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}p{margin-bottom:2em}"
TABS = 2


def windows(engine):
    """Width, height and extra style of each reading of one page."""
    sizes = [
        (int(row["width"]), int(row["height"]))
        for row in table("mockups/devices.csv")
        if row["platform"] == engine
    ]
    # AC-app-141 asks for the enlarged text at these three widths.
    larger = [(width, height, LARGER) for width, height in sizes if width in (320, 768, 1440)]
    assert len(larger) == 3
    return [*((*size, "") for size in sizes), *larger, (sizes[0][0], 256, LARGEST), (sizes[0][0], 256, WIDE)]


def unlisted(row, themes):
    """Each measured color pair whose contrast the design does not vouch for in tokens/contrast.csv."""
    roles = themes[row["theme"]]

    def colors(pair):
        return tuple(css_color(roles[role]["final"]) for role in pair)

    # Several roles can share a color, and only one of them stands in the table.
    listed = {colors((r["text_or_shape"], r["background"])) for r in table("tokens/contrast.csv")}
    for pair in filter(None, measurement(row, themes)[-1].split("; ")):
        used = pair.partition(": ")[2].split(" on ")
        if any(role.startswith("unknown") for role in used) or colors(used) not in listed:
            yield pair


async def faults(page, engine, screen, theme, probe, *, fonts=False):
    """What is wrong with the page in the window it has now."""
    found = problems(screen, await layout(page, probe))
    (ink,) = await page.eval_on_selector_all("body", probe + ".cells")
    # Skip has no box until the keyboard reaches it; the frame's keyboard test measures it then.
    found += [why for why in ink["problems"] if not why.startswith("skip-link ")]
    found += [f"color pair: {pair}" for pair in unlisted(ink | {"theme": theme, "layout": ""}, load()[1])]
    if engine == "chromium":
        try:
            await inspect(page, page.viewport_size["width"], fonts)
        except ValueError as why:
            found.append(str(why))
    return found


def walk(engine, options, pages, serve, also=None):
    """Every fault on the pages, given as (address, screen), in every window and both themes.

    serve(theme) answers the requests. also(page, width, css) adds the faults that only some pages can have.
    """
    found = []
    seen = []

    async def tab(browser, theme, chosen, probe):
        context = await browser.new_context(color_scheme=theme, reduced_motion="reduce")
        await context.route("**/*", serve(theme))
        page = await context.new_page()
        for address, screen in chosen:
            await page.goto(address)
            await page.evaluate("document.fonts.ready")
            # About without a portrait shows a drawing alone.
            words = bool((await page.locator("body").inner_text()).strip())
            for at, (width, height, css) in enumerate(windows(engine)):
                await page.set_viewport_size({"width": width, "height": height})
                extra = await page.add_style_tag(content=css) if css else None
                why = await faults(page, engine, screen, theme, probe, fonts=words and not at)
                why += await also(page, width, css) if also else []
                found.extend((address, theme, width, css, one) for one in why)
                seen.append((address, theme))
                if extra:
                    await extra.evaluate("e => e.remove()")
        await context.close()

    async def run():
        with tempfile.TemporaryDirectory() as work:
            probe = measure_script(Path(work))
        async with async_playwright() as play:
            browser = await getattr(play, engine).launch(**options)
            try:
                groups = product(("light", "dark"), range(TABS))
                await asyncio.gather(*(tab(browser, t, pages[i::TABS], probe) for t, i in groups))
            finally:
                await browser.close()

    asyncio.run(run())
    # An empty list of pages must not pass for a clean one.
    assert seen and len(seen) == 2 * len(pages) * len(windows(engine))
    return found
