"""Home's body. The frame checks own the reading order, keyboard stops and layout walk."""

from playwright.sync_api import expect

from checks.inputs import table
from checks.local import ORIGIN, serve
from design.tools.tokens import load


def test_AC_app_26_home_links(engine):
    """AC-UC-01-a-01 and b-01, AC-home-full-11, 14–16 and 18: each link without scripts, with both
    Services fragments."""
    with engine.new_context(java_script_enabled=False) as context:
        context.route("**/*", serve)
        page = context.new_page()
        page.goto(ORIGIN)
        for name, destination in (
            ("get-started", "/contact/"),
            ("service-first", "/services/#services.service-first-heading"),
            ("service-second", "/services/#services.service-second-heading"),
            ("see-our-work", "/work/"),
            ("closing-get-started", "/contact/"),
        ):
            link = page.locator(f'[data-element="home.{name}"]')
            assert link.count() == 1, name
            link.click()
            expect(page).to_have_url(ORIGIN + destination)
            page.go_back()
            expect(page).to_have_url(ORIGIN + "/")


def test_AC_home_full_still_01(engine):
    """AC-UC-01-h-01, AC-home-full-10 and 12–15: the still keeps the words, picture focus
    target and both emphases."""
    with engine.new_context(reduced_motion="reduce", color_scheme="light") as context:
        context.route("**/*", serve)
        page = context.new_page()
        page.goto(ORIGIN)
        main = page.get_by_role("main")
        deck = {row["key"]: row["text"] for row in table("copy/en.csv")}
        expect(main.locator('[data-element="home.intro"]')).to_have_text(deck["home.intro"])
        picture = main.get_by_role("img")
        expect(picture).to_have_accessible_name(deck["home.hall"])
        picture.focus()
        expect(picture).to_be_focused()
        expect(picture.locator("svg")).to_be_visible()
        expect(main.get_by_role("button")).to_have_count(0)
        primary = load()[1]["light"]["color.text.primary"]["final"]["hex"]
        for service in ("first", "second"):
            link = main.get_by_role("heading", level=2).locator(f'[data-element="home.service-{service}"]')
            expect(link).to_have_css("color", f"rgb{tuple(bytes.fromhex(primary[1:]))}")
