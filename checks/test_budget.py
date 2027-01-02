"""The sizes, the links and the late font of every built page, and the limits themselves."""

from functools import cache
import json
import random
import subprocess

from playwright.sync_api import expect, sync_playwright
import pytest

from checks import budget, build, inputs
from checks.layout import LARGEST
from checks.local import ORIGIN, serve

PUBLIC = "https://carthas.com"


def address(name):
    return "/" + name.removesuffix("index.html")


def pages():
    return {address(name): (build.DIST / name).read_text() for name, _ in build.routes()}


@cache
def sized(size):
    """Bytes that gzip to exactly this size. Noise does not compress, so one byte more weighs one byte more."""
    noise = random.Random(40)
    data = noise.randbytes(size - 30)
    while budget.weight(data) < size:
        data += noise.randbytes(1)
    assert budget.weight(data) == size
    return data


def test_AC_app_32_34_35_pages():
    """AC-app-32, 34 and 35: every page, with all that a cold visit fetches, stays inside each limit."""
    theme = subprocess.check_output(["node", "site/theme.ts"])
    for name, screen in build.routes():
        html = (build.DIST / name).read_bytes()
        # Count both tab icons, though a browser takes one.
        kinds = ("icon", "src")
        found = {url.lstrip("/") for kind, url in budget.Links(html.decode()).found if kind in kinds}
        assert len(found) >= 2, name
        found |= {build.font_file(), "speculation-rules.json"}
        budget.weigh(screen, html, [(build.DIST / file).stat().st_size for file in found], theme)
        assert html.decode().count(theme.decode()) == 1, name


@pytest.mark.parametrize(
    "limit, part",
    [(1_000, "theme"), (3_000, "loader"), (13_500, "html"), (16_000, "motion")],
)
def test_AC_app_40_parts(limit, part):
    """AC-app-40: each part of a page may weigh its exact limit and not one byte more."""
    page = {"html": b"", "theme": b""}
    budget.weigh("home", files=[], **page | {part: sized(limit)})
    with pytest.raises(ValueError, match=f"^{part} is {limit + 1:,} bytes"):
        budget.weigh("home", files=[], **page | {part: sized(limit + 1)})
    if part in ("loader", "motion"):
        with pytest.raises(ValueError, match="Only Home"):
            budget.weigh("work", files=[], **page | {part: b"1"})


def test_AC_app_40_totals():
    """AC-app-40: the served page, the whole page and Home with its late file each stop at their exact limit."""
    budget.require("served", budget.weight(sized(14_000)))
    with pytest.raises(ValueError, match="^served is 14,001 bytes"):
        budget.require("served", budget.weight(sized(14_001)))
    html, late = sized(13_000), sized(16_000)
    for screen, motion in (("work", None), ("home", None), ("home", sized(1_000)), ("home", late)):
        budget.weigh(screen, html, [87_000], b"", motion=motion)
        # Home's allowance belongs to the late file, so the rest may not grow into it.
        with pytest.raises(ValueError, match="^page is 100,001 bytes"):
            budget.weigh(screen, html, [87_001], b"", motion=motion)
    budget.require("home", 116_000)
    with pytest.raises(ValueError, match="^home is 116,001 bytes"):
        budget.require("home", 116_001)


def test_AC_app_79_links():
    """AC-app-32, 79: every address in the site leads to a page, a part of one or a listed file, and nothing waits."""
    files = {"/" + name for name in build.inventory() if not name.endswith((".html", "_headers"))}
    built = pages()
    assert not list(budget.broken(built, files, PUBLIC))
    for fault in (
        '<a href="/works/">',
        '<a href="/work">',
        '<a href="/work/#missing">',
        '<a href="/design/screens.csv">',
        '<a href="/_headers">',
        '<img src="/a/exports/old.png">',
        f'<meta property="og:url" content="{PUBLIC}/about">',
        '<link rel="preload" href="/work/">',
        '<link rel="stylesheet" href="/work/">',
    ):
        broken = built | {"/": built["/"].replace("</main>", fault + "</main>")}
        assert len(list(budget.broken(broken, files, PUBLIC))) == 1, fault


def sizes():
    """Each width of the design at the normal text size, and the smallest phone at twice that size."""
    devices = [
        (int(d["width"]), int(d["height"]))
        for d in inputs.table("mockups/devices.csv")
        if d["platform"] == "chromium"
    ]
    assert (320, 844) in devices
    return [*((size, "") for size in devices), ((320, 844), LARGEST)]


def test_AC_app_43_every_page(chrome_options, swap_probe):
    """AC-app-43: no page moves by more than 0.01 when its font arrives after the words."""
    moved = {}
    with sync_playwright() as play:
        browser = play.chromium.launch(**chrome_options)
        for name, _ in build.routes():
            for (width, height), css in sizes():
                page = browser.new_page(viewport={"width": width, "height": height})
                held = []
                page.route("**/*", serve)
                page.route(f"{ORIGIN}/{build.font_file()}", held.append)
                page.goto(ORIGIN + address(name), wait_until="domcontentloaded")
                if css:
                    page.add_style_tag(content=css)
                page.add_script_tag(path=swap_probe)
                root = page.locator("html")
                expect(root).to_have_attribute("data-fallback", "loading")
                serve(held[0])
                page.locator("[data-shifts]").wait_for()
                expect(root).to_have_attribute("data-loaded", "true")
                moved[name, width, css] = sum(json.loads(root.get_attribute("data-shifts")))
                page.close()
        browser.close()
    assert len(moved) == len(list(build.routes())) * len(sizes())
    assert not {at: shift for at, shift in moved.items() if shift > 0.01}
