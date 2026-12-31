"""Write the linked page prototype, measure every page state and draw the guide pictures criteria.csv names.

  python3 design/tools/render_screens.py              all pages
  python3 design/tools/render_screens.py --only home  only the pages named

The measurements are taken in all three browsers at every width of devices.csv and are never saved. A guide is
drawn into mockups/pictures/, which Git ignores, and only when no measured page is cut off, overlapping, out of
order or too small to press.
"""

import argparse
import asyncio
import tempfile
from pathlib import Path

from playwright.async_api import async_playwright

from check_screens import check_box, guides
from render import measure_script
from screen_pages import D, M, P, SCREENS, STATES, page_name, prepare, rows
from typography import inspect as inspect_text

DEVICES = list(rows(M / "devices.csv"))
ELEMENTS = {r["element"]: r for r in rows(D / "elements.csv")}
ENGINES = {
    "chromium": {"channel": "chrome", "args": ["--disable-gpu"]},
    "webkit": {},
    "firefox": {},
}


async def new_page(browser, theme, device):
    return await browser.new_page(
        viewport={"width": int(device["width"]), "height": int(device["height"])},
        color_scheme=theme,
        reduced_motion="reduce",
        locale="en-US",
        timezone_id="UTC",
        offline=True,
    )


async def show(page, state, theme):
    await page.goto((P / page_name(state, theme)).as_uri(), wait_until="load")
    await page.evaluate("document.fonts.ready")


async def layout(page, probe):
    """The box of every element in reading order, in CSS pixels from the top of the page."""
    await page.evaluate(probe + ".resized")
    view = await page.evaluate(probe + ".viewport")
    elements = await page.eval_on_selector_all("[data-element]", probe + ".elements")
    return dict(
        width=page.viewport_size["width"], height=view["height"], sideways=view["sideways"], elements=elements
    )


def problems(name, box):
    found = check_box(name, box, ELEMENTS)
    if box["sideways"] > 0:
        found.append(f"9: scrolls sideways by {box['sideways']}")
    return found


async def measure_page(page, state, theme, devices, probe):
    found = []
    narrow = min(devices, key=lambda d: int(d["width"]))
    await show(page, state, theme)
    # The doubled text comes last: its style stays on the page.
    for device, size in [*((d, "100%") for d in devices), (narrow, narrow["largest_text"])]:
        width = int(device["width"])
        await page.set_viewport_size({"width": width, "height": int(device["height"])})
        if size != "100%":
            await page.add_style_tag(content=f"html{{font-size:{size}}}")
        name = f"{state}.{device['device']}.{theme}.{size}"
        found += [f"{name}: rule {why}" for why in problems(name, await layout(page, probe))]
        # Boxes cannot show a line that leaves its element, or letters from another font.
        if device["platform"] == "chromium" and width in (320, 1440):
            try:
                await inspect_text(page, width, width == 320 and size == "100%")
            except ValueError as why:
                found.append(f"{name}: rule 9: {why}")
    return found


async def measure(engine, options, probe, screens=SCREENS):
    """Every state that can happen, in both themes, at every width and with doubled text at the narrowest."""
    devices = [d for d in DEVICES if d["platform"] == engine]
    found = []
    async with async_playwright() as play:
        browser = await getattr(play, engine).launch(**options)

        async def one_theme(theme):
            # One tab for every page: opening a new one takes longer than measuring in it.
            page = await new_page(browser, theme, devices[0])
            page.on("requestfailed", lambda request: found.append(f"{page.url}: not loaded: {request.url}"))
            for screen, state in STATES:
                if screen in screens:
                    found.extend(await measure_page(page, f"{screen}.{state}", theme, devices, probe))

        try:
            await asyncio.gather(one_theme("light"), one_theme("dark"))
        finally:
            await browser.close()
    return found


async def draw(names):
    devices = {d["device"]: d for d in DEVICES}
    async with async_playwright() as play:
        browser = await play.chromium.launch(**ENGINES["chromium"])
        try:
            for name in names:
                screen, state, device, theme, _ = name.split(".")
                page = await new_page(browser, theme, devices[device])
                await show(page, f"{screen}.{state}", theme)
                await page.screenshot(
                    path=M / "pictures" / f"{name}.png", full_page=True, animations="disabled"
                )
                await page.close()
        finally:
            await browser.close()


async def main():
    args = argparse.ArgumentParser()
    args.add_argument("--only", nargs="*", default=list(SCREENS))
    chosen = args.parse_args().only
    for folder in ("pictures", "prototype"):
        (M / folder).mkdir(exist_ok=True)
    prepare()
    with tempfile.TemporaryDirectory() as work:
        probe = measure_script(Path(work))
    results = await asyncio.gather(
        *(measure(name, options, probe, chosen) for name, options in ENGINES.items())
    )
    found = [line for result in results for line in result]
    if found:
        raise SystemExit("\n".join(found))
    names = [name for name in guides() if name.split(".")[0] in chosen]
    await draw(names)
    print(f"{len(names)} guide pictures drawn")


if __name__ == "__main__":
    asyncio.run(main())
