"""UC-11 on the built pages. Only the isolated browser sees the test origin."""

import gzip
import json
from itertools import product
import subprocess
from urllib.parse import urlsplit

import pytest
from playwright.sync_api import expect, sync_playwright

from checks import build, inputs

ORIGIN = "https://carthas.test"
THEMES = ("light", "dark")
WORDS = json.loads((inputs.SITE / "data/generated/en.json").read_text())


def page_color(theme):
    tokens = inputs.DESIGN / "tokens"
    alias = json.loads((tokens / f"{theme}.tokens.json").read_text())["color"]["background"]["page"]["$value"]
    value = json.loads((tokens / "base.tokens.json").read_text())
    for key in alias.strip("{}").split("."):
        value = value[key]
    return f"rgb{tuple(bytes.fromhex(value['$value']['hex'][1:]))}"


COLORS = {theme: page_color(theme) for theme in THEMES}


@pytest.fixture(scope="module", params=["chromium", "firefox", "webkit"])
def engine(request, chrome_options):
    with sync_playwright() as play:
        options = chrome_options if request.param == "chromium" else {}
        browser = getattr(play, request.param).launch(**options)
        try:
            yield browser
        finally:
            browser.close()


@pytest.fixture(scope="module")
def probes(tmp_path_factory):
    out = tmp_path_factory.mktemp("theme")
    subprocess.run(
        [
            "tsc",
            "--strict",
            "--target",
            "es2022",
            "--outDir",
            out,
            "checks/browser/theme.ts",
            "checks/browser/fonts.ts",
        ],
        check=True,
    )
    return out


def serve(route):
    url = urlsplit(route.request.url)
    path = url.path.lstrip("/") + ("index.html" if url.path.endswith("/") else "")
    if url.hostname != "carthas.test" or path not in build.inventory():
        return route.abort()
    route.fulfill(path=build.DIST / path)


def saved(theme):
    entries = [] if not theme else [{"name": "theme", "value": theme}]
    return {"cookies": [], "origins": [{"origin": ORIGIN, "localStorage": entries}] if entries else []}


def switch(page, screen="home"):
    return page.locator(f'[data-element="{screen}.theme-switch"]')


def check(page, theme, screen="home"):
    button = switch(page, screen)
    expect(button).to_have_accessible_name(WORDS["common.theme-switch"])
    expect(button).to_have_role("button")
    expect(button).to_have_attribute("aria-pressed", str(theme == "dark").lower())
    expect(button.locator("svg:visible")).to_have_class("moon" if theme == "dark" else "sun")
    expect(page.locator("body")).to_have_css("background-color", COLORS[theme])


@pytest.mark.parametrize("device,other", [THEMES, THEMES[::-1]])
def test_AC_UC_11_main_a_e_01(engine, probes, device, other):
    """AC-UC-11-main-01, AC-UC-11-a-01 and AC-UC-11-e-01: switching, cancellation and a second tab."""
    with engine.new_context(color_scheme=device, reduced_motion="reduce") as context:
        context.route("**/*", serve)
        context.add_init_script(path=probes / "theme.js")
        home, tab = context.new_page(), context.new_page()
        for page in (home, tab):
            page.goto(ORIGIN)
            check(page, device)
        home.emulate_media(color_scheme=other)
        check(home, other)
        home.emulate_media(color_scheme=device)
        check(home, device)
        assert not context.storage_state()["origins"]
        button = switch(home)
        context.set_offline(True)
        button.press("Space")
        expect(button).to_be_focused()
        check(home, other)
        context.set_offline(False)
        assert context.storage_state() == saved(other)
        home.emulate_media(color_scheme=other)
        home.emulate_media(color_scheme=device)
        check(home, other)
        check(tab, device)
        tab.goto(ORIGIN + "/work/")
        expect(tab.locator("html")).to_have_attribute("data-first-background", COLORS[other])
        check(tab, other, "work")
        button.press("Enter")
        check(home, device)
        button.dblclick()
        check(home, device)
        assert context.storage_state() == saved(device)
        tab.go_back()
        check(tab, device)


def test_AC_UC_11_b_d_01_refused(engine):
    """AC-UC-11-b-01 and AC-UC-11-d-01: an opaque origin denies storage without a test double."""
    with engine.new_context(color_scheme="light") as context:
        page = context.new_page()
        errors = []
        page.on("pageerror", errors.append)
        context.set_offline(True)
        page.set_content((build.DIST / "index.html").read_text())
        switch(page).click()
        for event in ("pageshow", "prerenderingchange"):
            page.locator("body").dispatch_event(event)
            check(page, "dark")
        page.set_content((build.DIST / "work/index.html").read_text())
        check(page, "light", "work")
        assert not errors


def test_AC_UC_11_c_01(engine):
    """AC-UC-11-c-01 and AC-app-35: parse each inline script but leave execution disabled."""
    code = subprocess.check_output(["node", "site/theme.ts"])
    assert code and len(gzip.compress(code, compresslevel=9)) <= 1000
    with engine.new_context(java_script_enabled=False, storage_state=saved("dark")) as context:
        context.route("**/*", serve)
        page = context.new_page()
        for path, screen in build.routes():
            page.goto(ORIGIN + "/" + path.removesuffix("index.html"))
            assert page.locator("head > script").first.text_content().encode() == code
            expect(switch(page, screen)).to_be_hidden()
            for theme in THEMES:
                page.emulate_media(color_scheme=theme)
                expect(page.locator("body")).to_have_css("background-color", COLORS[theme])


def test_AC_UC_11_d_01_refresh(engine):
    """AC-UC-11-d-01: every initial and returning choice on a retained document."""
    picks = (None, *THEMES)
    with engine.new_context() as context:
        context.route("**/*", serve)
        page = context.new_page()
        for device, initial, current, event in product(
            THEMES, picks, picks, ("pageshow", "prerenderingchange")
        ):
            page.emulate_media(color_scheme=device)
            context.set_storage_state(saved(initial))
            page.goto(ORIGIN + "/work/")
            check(page, initial or device, "work")
            context.set_storage_state(saved(current))
            page.locator("body").dispatch_event(event)
            check(page, current or device, "work")
            assert page.locator("html").get_attribute("data-theme") == current


def test_AC_app_43_metric_faces(engine, probes):
    """Read parsed descriptors rather than matching strings in the generated CSS."""
    token = json.loads((inputs.DESIGN / "tokens/base.tokens.json").read_text())["font"]["family"]["text"]
    primary, fallback = token["$value"][:2]
    spec = token["$extensions"]["com.carthas"]
    with engine.new_context() as context:
        context.route("**/*", serve)
        page = context.new_page()
        page.goto(ORIGIN)
        faces = page.evaluate((probes / "fonts.js").read_text())
        assert any(
            f["family"] == primary and f["display"] == spec["display"] and f["weight"] == spec["weights"]
            for f in faces
        )
        matched = [f for f in faces if f["family"] == fallback]
        assert len(matched) == 2
        for expected in spec["fallback"]:
            face = next(f for f in matched if f["weight"] == expected["weights"])
            assert face["size"] == expected["size_adjust"]
            assert face["ascent"] == expected["ascent"]
            assert face["descent"] == expected["descent"]
            assert face["gap"] == expected["line_gap"]
