"""Measure the site's components with the hand-off's samples, never in the public build."""

import asyncio
from html.parser import HTMLParser
from itertools import product
import json
from pathlib import Path
import re
import subprocess

from playwright.async_api import async_playwright

from checks.inputs import DESIGN, SITE, table
from checks.toolchain import ASTRO, TOOLS
from design.tools import render

SHARED = set(next(r["covers"] for r in table("build-plan.csv") if r["part"] == "shared").split())
SAMPLES = render.read_cells()
CASES = [
    {"screen": row["screen"], "apps": [{"listed": flag} for flag in flags]}
    for row in table("screens.csv")
    for count in range(3)
    for flags in product([False, True], repeat=count)
]

STAGED = Path(".tools/staged")
# Characters and pieces that could end a text or an attribute, start an element or decode twice.
PIECES = ["a", "&", "<", ">", '"', "'", "/", "=", "&amp;", "&#", ";", "<script>", "</a>"]
HOSTILE = ["".join(parts) for size in range(1, 4) for parts in product(PIECES, repeat=size)]


class Words(HTMLParser):
    def __init__(self, source):
        super().__init__()
        self.nodes = []
        self.feed(source)
        self.close()

    def handle_data(self, data):
        self.nodes.append(data)


def stage():
    """Draw the later pages and the component examples with the site's components, outside dist/."""
    words = {f"{name}.{state}": Words(markup).nodes for name, state, _, markup in SAMPLES if name in SHARED}
    form = json.loads((DESIGN / "mockups/fixtures/contact-failed.long-data.json").read_text())["form"]
    limit = int(next(r["max_length"] for r in table("copy/en.csv") if r["key"] == "common.email-link"))
    local, domain = form["email"].split("@")
    longest = local[: limit - len(domain) - 1] + "@" + domain
    data = {"samples": words, "footers": CASES, "longestEmail": longest, "hostile": HOSTILE}
    STAGED.parent.mkdir(exist_ok=True)
    STAGED.with_suffix(".json").write_text(json.dumps(data))
    subprocess.run([*ASTRO, "build", "--config", "checks/staged/astro.config.ts"], check=True)
    return STAGED


def examples():
    def markup(name):
        text = (STAGED / name / "index.html").read_text()
        if not text.strip():
            raise ValueError(f"Missing component: {name}")
        return text

    return {
        "cells": {
            f"{name}.{state}": markup(f"cells/{name}.{state}")
            for name, state, _, _ in SAMPLES
            if name in SHARED
        },
        "headers": [markup(f"headers/{row['screen']}") for row in table("screens.csv")],
        "footers": [markup(f"footers/{index}") for index in range(len(CASES))],
        "controls": markup("controls"),
    }


def styles():
    assets = SITE / "assets"
    css = "".join(
        (assets / "generated" / f"{part}.css").read_text() for part in ("site", "home", "work", "contact")
    )
    font = "fonts/space-grotesk-latin-wght.woff2"
    return css.replace("/" + font, (assets / font).resolve().as_uri())


def site_cells(cells):
    for name, state, attrs, sample in SAMPLES:
        if name not in SHARED:
            continue
        markup = cells[f"{name}.{state}"]
        if "data-on" in sample:
            markup = re.sub(r"<(a|h1|button) ", r"<\1 data-on ", markup, count=1)
        yield name, state, attrs, markup


async def readings(work, cells, chrome_options):
    """What the browser measures in the site's own parts, at both text sizes and in both themes."""
    measure = render.measure_script(work)
    css = styles()
    limit = asyncio.Semaphore(4)

    async def batch(chosen, theme, layout, start):
        async with limit:
            source = work / f"{theme}.{layout}.{start}.html"
            source.write_text(render.sheet_html(chosen, theme, render.LAYOUTS[layout][2], css))
            return await render.capture_page(browser, chosen, theme, layout, source, measure)

    async with async_playwright() as play:
        browser = await play.chromium.launch(**chrome_options)
        try:
            if browser.version != TOOLS["chrome"]["version"]:
                raise ValueError(f"Unpinned Chrome: {browser.version}")
            results = await asyncio.gather(
                *(batch(*group) for group in render.groups(list(site_cells(cells))))
            )
        finally:
            await browser.close()
    return [row for rows in results for row in rows]
