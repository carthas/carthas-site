"""Measure the site's components with the hand-off's samples, never in the public build."""

import asyncio
from html.parser import HTMLParser
from itertools import product
import json
from pathlib import Path
import re
import subprocess

from playwright.async_api import async_playwright

from checks import cases
from checks.inputs import DESIGN, SITE, table
from checks.toolchain import ASTRO, TOOLS
from design.tools import render

BUILT = {
    name
    for r in table("build-plan.csv")
    if r["part"] in ("shared", "contact-parts", "work-parts")
    for name in r["covers"].split()
}
SAMPLES = render.read_cells()
CASES = [
    {"screen": row["screen"], "apps": [{"listed": flag} for flag in flags]}
    for row in table("screens.csv")
    for count in range(3)
    for flags in product([False, True], repeat=count)
]

STAGED = Path(".tools/staged")
EXAMPLES = (DESIGN / "components/examples").resolve().as_uri()
# Characters and pieces that could end a text or an attribute, start an element or decode twice.
PIECES = ["a", "&", "<", ">", '"', "'", "/", "=", "&amp;", "&#", ";", "<script>", "</a>"]
# The longest message the wire contract accepts. Both readers of it count UTF-16 units.
LIMIT = int(
    next(
        r["limit"] for r in table("contact/message-format.csv") if (r["kind"], r["field"]) == ("say", "text")
    ).partition("-")[2]
)
# Drafts around the count and the limit; an emoji takes two units.
DRAFTS = ["x" * size for size in (0, 1, *range(LIMIT - 201, LIMIT + 13), LIMIT * 4)]
DRAFTS += ["\U0001f600" * (size // 2) for size in (LIMIT - 200, LIMIT, LIMIT + 2)]
# Words that a parser could end, decode, trim or drop on their way back into a field.
TYPED_PIECES = ["a", " ", "\n", "&", "<", '"', "'", "&amp;", "&#10;", "</textarea>", "<!--", "\U0001f600"]
TYPED = ["".join(parts) for size in range(1, 4) for parts in product(TYPED_PIECES, repeat=size)]
HOSTILE = ["".join(parts) for size in range(1, 4) for parts in product(PIECES, repeat=size)]


class Words(HTMLParser):
    def __init__(self, source):
        super().__init__()
        self.nodes = []
        self.feed(source)
        self.close()

    def handle_starttag(self, tag, attrs):
        self.nodes += [value for name, value in attrs if name == "value"]

    def handle_data(self, data):
        self.nodes.append(data)


def fixture(name):
    return json.loads((DESIGN / f"mockups/fixtures/{name}.json").read_text())


def entries(state, data):
    """The chat of one design state, oldest first, from the shared conversation."""
    deck = {row["key"]: row["text"] for row in table("copy/en.csv")}
    log = [
        {
            "by": "visitor" if who == "you" else who,
            "text": deck.get(f"contact.messages.{text}", text),
            "time": time,
        }
        for who, text, time in fixture("conversation")
    ]
    count = data["messages"]
    log = log[:1] + [log[1 + index % 2] for index in range(count - 1)] if count > len(log) else log[:count]
    if state == "full-joined":
        person = deck["about.name"]
        log += [
            {"by": "event", "event": data["arrival"], "person": person},
            {"by": "person", "person": person, "text": data["person"], "time": data["time"]},
            {"by": "event", "event": data["departure"], "person": person},
        ]
    return log


def panels():
    """What the contact panel gets in every state of Contact that can happen, and while a deletion waits."""
    out = {}
    for row in table("states.csv"):
        if row["screen"] != "contact" or row["happens"] != "yes":
            continue
        state = row["state"]
        data = fixture(f"contact.{state}")
        if "messages" in data:
            chat = {"messages": entries(state, data), "draft": data["draft"]}
            chat |= {"writing": state == "full-writing", "joinable": state == "full-joined"}
            if state == "full-delete":
                chat["asks"] = "open"
            out[state] = {"look": "chat", "chat": chat, "offline": True}
            continue
        problems = ["name", "email", "message"] if state == "offline-wrong-field" else []
        offline = state != "offline-no-script"
        out[state] = {"look": "form", "offline": offline, "values": data["form"], "problems": problems}
        out[state]["failed"] = state == "offline-not-sent"
    waiting = {**out["full-delete"]["chat"], "asks": "waiting"}
    out["deleting"] = {**out["full-delete"], "chat": waiting}
    # The form keeps the place of a chat it replaced.
    out["offline"]["chat"] = {"messages": entries("full", fixture("contact.full"))}
    return out


def refusals():
    """The refused page with each reason that the English deck has for it."""
    data = fixture("contact-failed.error-field")["form"]
    long = fixture("contact-failed.long-data")["form"]
    over = long["message"][:LIMIT].ljust(LIMIT, "x") + "x" * 12
    return {
        "name": data | {"name": ""},
        "email": data,
        "message-empty": data | {"message": ""},
        "message-long": data | {"message": over},
        "sending": long,
    }


def stage():
    """Draw the later pages and the component examples with the site's components, outside dist/."""
    words = {f"{name}.{state}": Words(markup).nodes for name, state, _, markup in SAMPLES if name in BUILT}
    form = fixture("contact-failed.long-data")["form"]
    limit = int(next(r["max_length"] for r in table("copy/en.csv") if r["key"] == "common.email-link"))
    local, domain = form["email"].split("@")
    longest = local[: limit - len(domain) - 1] + "@" + domain
    data = {
        "samples": words,
        "footers": CASES,
        "longestEmail": longest,
        "hostile": HOSTILE,
        "panels": panels(),
        "refusals": refusals(),
        "drafts": DRAFTS,
        "typed": TYPED,
        "cases": cases.read(),
    }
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
            if name in BUILT
        },
        "headers": [markup(f"headers/{row['screen']}") for row in table("screens.csv")],
        "footers": [markup(f"footers/{index}") for index in range(len(CASES))],
        "controls": markup("controls"),
        "panels": {state: markup(f"panels/{state}") for state in panels()},
        "refusals": {reason: markup(f"refusals/{reason}") for reason in refusals()},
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
        if name not in BUILT:
            continue
        markup = cells[f"{name}.{state}"]
        if on := re.search(r"<(\w+)[^>]* data-on", sample):
            markup = re.sub(rf"<{on[1]} (?=[^>]*data-element)", rf"<{on[1]} data-on ", markup, count=1)
        # The sheet gives some parts a height, as their page would.
        for own, demo in re.findall(r'class="([\w-]+) (demo-[\w-]+)"', sample):
            markup = markup.replace(f'class="{own}"', f'class="{own} {demo}"', 1)
        # The example pictures stand in for the later photo and screens; the missing one never loads.
        yield name, state, attrs, markup.replace('src="/example/', f'src="{EXAMPLES}/')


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
