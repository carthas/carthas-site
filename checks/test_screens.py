"""Exercise the page slots and shared head."""

import json
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright
import pytest

from checks import build, inputs
from checks.toolchain import TOOLS
from design.tools.check_items_4_5_7 import ico_sizes, png_size


@pytest.fixture(scope="module")
def browser(chrome_options):
    with sync_playwright() as play:
        chrome = play.chromium.launch(**chrome_options)
        try:
            assert chrome.version == TOOLS["chrome"]["version"]
            yield chrome
        finally:
            chrome.close()


@pytest.fixture(scope="module")
def slots(staged):
    files = {build.DIST / path: name for path, name in build.routes()}
    # The test-only root stands for the refused POST body, never a public GET.
    files[staged / "index.html"] = "contact-failed"
    app = json.loads((inputs.DESIGN / "mockups/fixtures/app.json").read_text())
    slug = app["name"].lower().replace(" ", "-")
    for row in inputs.table("navigation.csv"):
        if row["id"].startswith("address-app"):
            route = urlsplit(row["deep_link"]).path.lstrip("/").replace("<app>", slug)
            files[staged / route / "index.html"] = row["to"]
    return files


def test_AC_app_26_slots(browser, slots):
    """Deep links now; interactions and HTTP responses belong to their named parts."""
    assert set(slots.values()) == {row["screen"] for row in inputs.table("screens.csv")}
    page = browser.new_page(offline=True, java_script_enabled=False)
    try:
        for path, name in slots.items():
            page.goto(path.resolve().as_uri())
            assert page.locator("main").get_attribute("data-screen") == name, path
            assert page.locator("html").get_attribute("lang") == "en-US"
            assert "/" + build.font_file() in page.locator("style").text_content()
            if name in {"contact-sent", "contact-failed", "not-found"}:
                assert page.locator("meta[name=robots]").get_attribute("content") == "noindex"
    finally:
        page.close()
    assert (build.DIST / build.font_file()).read_bytes() == build.FONT.read_bytes()
    assert (build.DIST / "a/fonts" / build.NOTICE.name).read_bytes() == build.NOTICE.read_bytes()


def test_AC_app_79_80_81_icons(browser, slots):
    """AC-app-79, AC-app-80 and AC-app-81: artwork in every opening and staged page head."""
    origin = "https://carthas.com"
    sources = {source.name: source for source in build.artwork()}
    paths = {name: "/" + build.asset_file(source) for name, source in sources.items()}
    # Advertising the smaller frames lets the fixed day mark displace the adaptive SVG in Chrome tabs.
    fallback = max(ico_sizes(sources["favicon.ico"]))
    touch = "x".join(map(str, png_size(sources["apple-touch-icon.png"])))
    width, height = png_size(sources["share.png"])
    alt = next(row["text"] for row in inputs.table("copy/en.csv") if row["key"] == "common.share-picture")
    share = origin + paths["share.png"]
    meta = {
        "og:image": share,
        "og:image:type": "image/png",
        "og:image:width": str(width),
        "og:image:height": str(height),
        "og:image:alt": alt,
        "twitter:card": "summary_large_image",
        "twitter:image": share,
        "twitter:image:alt": alt,
    }
    with browser.new_context(offline=True, java_script_enabled=False) as context:
        page = context.new_page()
        for path, screen in slots.items():
            page.goto(path.resolve().as_uri())
            head = page.locator("head")
            icons = head.locator('link[rel~="icon"], link[rel="apple-touch-icon"]')
            assert [
                tuple(item.get_attribute(key) for key in ("rel", "type", "sizes", "href"))
                for item in icons.all()
            ] == [
                ("icon", "image/x-icon", f"{fallback}x{fallback}", paths["favicon.ico"]),
                ("icon", "image/svg+xml", "any", paths["favicon.svg"]),
                ("apple-touch-icon", "image/png", touch, paths["apple-touch-icon.png"]),
            ], path
            for key, value in meta.items():
                attr = "property" if key.startswith("og:") else "name"
                tags = head.locator(f'meta[{attr}="{key}"]')
                assert [item.get_attribute("content") for item in tags.all()] == [value], (path, key)
            data = head.locator('script[type="application/ld+json"]').all_text_contents()
            logos = [
                (item["@context"], item["logo"])
                for item in map(json.loads, data)
                if item.get("@type") == "Organization"
            ]
            expected = ("https://schema.org", origin + paths["logo-512.png"])
            assert logos == ([expected] if screen == "home" else []), path


@pytest.mark.parametrize("theme", ["light", "dark"])
def test_AC_app_79_scaffold_background(browser, theme):
    """The empty pages paint the ground of the design CSS before their content lands."""
    device = next(inputs.table("mockups/devices.csv"))
    page = browser.new_page(
        offline=True,
        java_script_enabled=False,
        color_scheme=theme,
        viewport={k: int(device[k]) for k in ("width", "height")},
    )
    try:
        css = (inputs.DESIGN / "tokens/generated/site.css").read_text()
        page.set_content(f"<!doctype html><style>{css}</style><main></main>")
        grounds = (
            "['html', 'body'].map(name => getComputedStyle(document.querySelector(name)).backgroundColor)"
        )
        expected = page.evaluate(grounds)
        assert any(color != "rgba(0, 0, 0, 0)" for color in expected)
        page.goto((build.DIST / "index.html").resolve().as_uri())
        assert page.evaluate(grounds) == expected
    finally:
        page.close()
