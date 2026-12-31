"""Draws every state of every component from components/samples.html, by night and by day, and measures it.

  python3 design/tools/render.py                 all components
  python3 design/tools/render.py text-field      only the ones named

Needs the playwright package and Google Chrome. It writes
  components/sheets/<component>.png   every state, night and day side by side; Git ignores this folder
  components/measured.csv             what the browser measured in each cell, also at twice the text size
and fails when words are cut off, a cell scrolls sideways, a control is under 44 by 44, or a fallback font shows.
"""

import asyncio
import csv
import html
import tempfile
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from typography import inspect as inspect_text
from generate import tokens_css, with_breakpoints  # noqa: E402
from tokens import DESIGN, css_color, load  # noqa: E402

from playwright.async_api import async_playwright  # noqa: E402

PARTS = DESIGN / "components"
FONT = DESIGN / "assets" / "fonts" / "space-grotesk-latin-wght.woff2"
LAYOUTS = {"normal": (1120, 2, 100), "narrow": (390, 2, 100), "largest": (320, 2, 200)}
SHEET_CSS = """
body{margin:0} .cell{padding:16px;width:fit-content;max-width:100%;min-width:0;position:relative}
.cell[data-width=wide],.cell[data-width=narrow]{width:100%;padding:16px 28px} .cell:not([data-width]){max-width:min(452px,100%)}
.cell:has(.contact-panel,.message-list,.demo-messages,.text-field,.delete-question,.plain-list){width:min(452px,100%)}
.demo-room{height:3.75rem;width:16rem;max-width:100%} .demo-inline.hall-picture{aspect-ratio:auto;width:44px;height:44px} .demo-inline .round-button{position:static}
.demo-panel{min-height:20.625rem} .demo-panel .chat{min-height:100%} .demo-list{height:14.375rem} .demo-screen{width:200px} .demo-messages{display:flex;flex-direction:column}
.demo-tall .tall{display:block} .demo-tall .wide{display:none} .cell .page-footer{margin-top:0}
/* Reduced motion shortens the fade, not its delay. Measure and draw the settled fallback. */
.picture-box .words{animation-delay:0s!important}
.writing-dots i{animation:dot 1200ms cubic-bezier(.45,0,.55,1) infinite paused!important}
.writing-dots i:nth-child(1){animation-delay:-600ms!important}.writing-dots i:nth-child(2){animation-delay:-400ms!important}.writing-dots i:nth-child(3){animation-delay:-200ms!important}
"""


def measure_script(work):
    import subprocess

    output = work / "measure_cells.js"
    subprocess.run(
        [
            "tsc",
            "--strict",
            "--target",
            "ES2022",
            "--module",
            "esnext",
            "--outDir",
            str(work),
            str(DESIGN / "tools/measure_cells.ts"),
        ],
        check=True,
    )
    return output.read_text().removeprefix('"use strict";').strip().removesuffix(";")


def read_cells():
    """Returns [(component, cell, attributes, markup)] in the order of the file; data-same repeats another cell."""
    text = re.sub(r"<!--.*?-->", "", (PARTS / "samples.html").read_text("utf-8"), flags=re.S)
    out = []
    for section in re.finditer(r'<section data-component="([a-z-]+)">\n(.*?)\n</section>', text, re.S):
        inside = {}
        for line in section.group(2).splitlines():
            match = re.fullmatch(r"<div (data-cell=[^>]*)>(.*)</div>", line.strip())
            if not match:
                raise SystemExit(f"samples.html, {section.group(1)}: not one cell on one line: {line[:80]}")
            attributes = dict(re.findall(r'data-([a-z]+)="([^"]*)"', match.group(1)))
            markup = inside[attributes["same"]] if "same" in attributes else match.group(2)
            inside[attributes["cell"]] = markup
            out.append((section.group(1), attributes["cell"], attributes, markup))
    return out


def with_files(markup):
    def drawing(match):
        source = (DESIGN / "assets" / match.group(2)).read_text("utf-8").strip()
        return source.replace("<svg ", f'<svg {match.group(1)}aria-hidden="true" ', 1)

    markup = re.sub(r'<svg (class="[^"]*" )data-asset="([^"]+)"></svg>', drawing, markup)
    return re.sub(
        r'data-example="([^"]+)"', lambda m: f'src="{(PARTS / "examples" / m.group(1)).as_uri()}"', markup
    )


def width_of(attributes):
    return f' data-width="{attributes["width"]}"' if "width" in attributes else ""


def page_html(cells, theme, root_size):
    base, themes = load()
    css = tokens_css(base, themes).replace("/fonts/space-grotesk-latin-wght.woff2", FONT.as_uri())
    css += with_breakpoints((PARTS / "components.css").read_text("utf-8"), base)
    return sheet_html(cells, theme, root_size, css)


def sheet_html(cells, theme, root_size, css):
    body = "".join(
        f'<div class="cell" id="{component}.{cell}"{width_of(attributes)}>' f"{with_files(markup)}</div>"
        for component, cell, attributes, markup in cells
    )
    return (
        f'<!doctype html><html lang="en" data-theme="{theme}" style="font-size:{root_size}%"><meta charset="utf-8"><title>Components</title>'
        f"<style>{css}{SHEET_CSS}</style><body>{body}</body></html>"
    )


def groups(cells):
    """Splits the work into pages of up to 32 cells, so several can be drawn side by side."""
    for theme in ("dark", "light"):
        for layout in LAYOUTS:
            chosen = [
                c
                for c in cells
                if (layout == "largest" and c[2].get("largest") != "no")
                or layout != "largest"
                and (c[2].get("width") == "narrow") == (layout == "narrow")
            ]
            for start in range(0, len(chosen), 32):
                yield chosen[start : start + 32], theme, layout, start


async def read_all(browser, cells, work, *, drawings=False):
    """What the browser measures in every cell; the drawings for the sheets stay in the work folder."""
    limit = asyncio.Semaphore(6)

    async def one(group):
        async with limit:
            return await draw_page(browser, *group, work, drawings=drawings)

    return [row for rows in await asyncio.gather(*map(one, groups(cells))) for row in rows]


async def draw_page(browser, chosen, theme, layout, start, work, *, drawings=False):
    source = work / f"{theme}.{layout}.{start}.html"
    source.write_text(page_html(chosen, theme, LAYOUTS[layout][2]), "utf-8")
    folder = work if drawings and layout != "largest" else None
    return await capture_page(browser, chosen, theme, layout, source, MEASURE, folder=folder)


async def capture_page(browser, chosen, theme, layout, source, measure, *, folder=None):
    """Measure one page of cells; draw each cell for its sheet only when given a folder."""
    width, scale, _ = LAYOUTS[layout]
    context = await browser.new_context(
        viewport={"width": width, "height": 900},
        device_scale_factor=scale,
        reduced_motion="reduce",
        color_scheme=theme,
        locale="en-US",
        timezone_id="UTC",
        offline=True,
    )
    page = await context.new_page()
    await page.clock.set_fixed_time("2000-01-01T12:00:00Z")
    await page.goto(source.as_uri())
    await page.evaluate("document.fonts.ready")
    client = await context.new_cdp_session(page)
    await client.send("DOM.enable")
    await client.send("CSS.enable")
    root = (await client.send("DOM.getDocument", {"depth": 0}))["root"]["nodeId"]
    for component, cell, attributes, _ in chosen:
        if "force" in attributes:
            node = await client.send(
                "DOM.querySelector", {"nodeId": root, "selector": f'[id="{component}.{cell}"] [data-on]'}
            )
            states = {"focus": ["focus", "focus-visible"], "active": ["hover", "active"], "hover": ["hover"]}[
                attributes["force"]
            ]
            await client.send(
                "CSS.forcePseudoState", {"nodeId": node["nodeId"], "forcedPseudoClasses": states}
            )
            # The frame carries the mark while the messages inside have the focus.
            if component == "message-list":
                await page.eval_on_selector(f'[id="{component}.{cell}"] .message-list', measure + ".focus")
    # Disabling animations in a warm-up capture restarts even the paused dots.
    await page.evaluate(measure + ".resized")
    measured = await page.eval_on_selector_all(".cell", measure + ".cells")
    viewport = await page.evaluate(measure + ".viewport")
    if folder:
        await draw_cells(page, chosen, theme, width, viewport["height"], measure, folder)
    try:
        await inspect_text(page, width, True, components=True)
    finally:
        await context.close()
    if viewport["sideways"] > 0:
        measured[0]["problems"].append(f"a cell on this page is {viewport['sideways']} too wide")
    for row in measured:
        row.update(theme=theme, layout=layout)
    return measured


async def draw_cells(page, chosen, theme, width, height, measure, folder):
    boxes = await page.eval_on_selector_all(".cell", measure + ".boxes")
    await page.set_viewport_size({"width": width, "height": min(height, 12000)})
    await page.evaluate(measure + ".resized")  # else the first picture can show both sizes
    for (component, cell, _, _), box in zip(chosen, boxes):
        path = folder / f"{component}.{cell}.{theme}.png"
        await page.screenshot(path=path, clip=box, full_page=height > 12000)


async def sheet(browser, component, cells, work):
    """One picture with every state of a component: night at the left, day at the right."""
    rows = ""
    for _, cell, attributes, _ in cells:
        wide = attributes.get("width") == "wide"
        shown = "".join(
            f'<td class="{theme}"><img src="{(work / f"{component}.{cell}.{theme}.png").as_uri()}" '
            f'style="zoom:{.25 if wide else .5}"></td>'
            for theme in ("dark", "light")
        )
        rows += f"<tr><th>{html.escape(cell.replace('.', ' · '))}</th>{shown}</tr>"
    text = (
        '<!doctype html><meta charset="utf-8"><style>body{margin:0;padding:20px;font:14px system-ui;background:#fff;color:#111;width:fit-content}'
        "table{border-collapse:collapse}th{font-weight:500;text-align:left;padding:6px 16px 6px 0;white-space:nowrap}td{padding:0;border:1px solid #999}"
        ".dark{background:#06060c}.light{background:#edf0f5}h1{font-size:17px;margin:0 0 12px}img{display:block}</style>"
        f"<h1>{component}</h1><table><tr><th></th><th>Night</th><th>Day</th></tr>{rows}</table>"
    )
    source = work / f"sheet.{component}.html"
    source.write_text(text, "utf-8")
    # Half-size samples need an integral output scale; fractional sampling can vary at their edges.
    page = await browser.new_page(viewport={"width": 1400, "height": 300}, device_scale_factor=2)
    await page.goto(source.as_uri())
    await (await page.query_selector("body")).screenshot(path=PARTS / "sheets" / f"{component}.png")
    await page.close()


def role_of(color, theme, themes, wanted):
    """Names a measured color by the role that has it; several roles may share one color."""
    numbers = [float(n) for n in re.findall(r"[\d.]+", color)]
    text = "#" + "".join(f"{round(n):02x}" for n in numbers[:3])
    for path in wanted:
        if css_color({**themes[theme][path]["final"]}).lower() in (
            text,
            "#" + text[1::2] if text[1::2] == text[2::2] else text,
        ):
            return path
    return f"unknown {text}"


INKS = [
    "color.text.primary",
    "color.text.secondary",
    "color.text.on-accent",
    "color.accent.rest",
    "color.accent.hover",
    "color.accent.pressed",
    "color.line.control",
    "color.line.divider",
]
GROUNDS = [
    "color.background.page",
    "color.background.surface",
    "color.background.message",
    "color.background.hover",
    "color.background.pressed",
    "color.accent.rest",
    "color.accent.hover",
    "color.accent.pressed",
]


def measurement(row, themes):
    pairs = set()
    theme = row["theme"]
    for pair in row["pairs"]:
        kind, ink, ground = pair.split("|")
        pairs.add(f"{kind}: {role_of(ink, theme, themes, INKS)} on {role_of(ground, theme, themes, GROUNDS)}")
    return [
        row["cell"],
        "night" if theme == "dark" else "day",
        row["layout"],
        row["size"],
        row["text"],
        "; ".join(sorted(pairs)),
    ]


async def main():
    cells = [c for c in read_cells() if not sys.argv[1:] or c[0] in sys.argv[1:]]
    with tempfile.TemporaryDirectory() as tmp:
        await capture(cells, Path(tmp))


def table_rows(rows):
    """The lines of measured.csv, in the order the file keeps."""
    _, themes = load()
    return [measurement(r, themes) for r in sorted(rows, key=lambda r: (r["layout"], r["cell"], r["theme"]))]


async def capture(cells, work):
    (PARTS / "sheets").mkdir(exist_ok=True)
    global MEASURE
    MEASURE = measure_script(work)
    async with async_playwright() as play:
        browser = await play.chromium.launch(channel="chrome", args=["--disable-gpu"])
        rows = await read_all(browser, cells, work, drawings=True)
        for name in dict.fromkeys(c[0] for c in cells):
            await sheet(browser, name, [c for c in cells if c[0] == name], work)
        await browser.close()
    problems = [f"{r['cell']} {r['theme']} {r['layout']}: {p}" for r in rows for p in r["problems"]]
    if not sys.argv[1:]:
        with open(PARTS / "measured.csv", "w", newline="", encoding="utf-8") as file:
            out = csv.writer(file, lineterminator="\n")
            out.writerow(["cell", "theme", "layout", "size", "text", "pairs"])
            out.writerows(table_rows(rows))
    print(f"{len(rows)} cells measured, {len(problems)} problems")
    for problem in problems:
        print(" ", problem)
    raise SystemExit(1 if problems else 0)


if __name__ == "__main__":
    asyncio.run(main())
