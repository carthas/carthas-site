"""Services, About, Privacy and the missing page, as visitors meet them in the published build.

The frame checks own their reading order, roles, keyboard stops, frame links and layout walk. The expected
words are read from the design tables, never from the site's code.
"""

from datetime import date
import re
import tomllib

from playwright.sync_api import expect
import pytest

from checks import build, inputs
from checks.local import ORIGIN, serve

DECK = {row["key"]: row["text"] for row in inputs.table("copy/en.csv")}
PROFILE = tomllib.loads((inputs.DESIGN / "copy/profile.toml").read_text())
MAIL = "mailto:" + PROFILE["email"]
# The owner's ruling of January 1, 2027: the guide asks fixed questions, so Privacy names no AI.
AI = re.compile(
    r"\bAI\b|artificial intelligence|language model|\bmodels?\b|OpenAI|Anthropic|Gemini|GPT", re.I
)


@pytest.fixture
def page(engine):
    with engine.new_context(reduced_motion="reduce", viewport={"width": 390, "height": 844}) as context:
        context.route("**/*", serve)
        yield context.new_page()


def element(page, name):
    return page.locator(f'[data-element="{name}"]')


def leave_and_return(page, link, destination):
    """Follow a link in the same tab, then Back: the page is where the visitor left it."""
    start = page.url
    link.scroll_into_view_if_needed()
    place = page.evaluate("scrollY")
    link.click()
    expect(page).to_have_url(destination)
    assert len(page.context.pages) == 1
    page.go_back()
    expect(page).to_have_url(start)
    page.wait_for_function("place => Math.abs(scrollY - place) <= 1", arg=place)
    return place


def test_AC_UC_04_services(page):
    """AC-UC-04-main-01, a-01, c-01 and d-01: the statement a visitor chose on Home opens at its heading."""
    for name in ("first", "second"):
        page.goto(ORIGIN)
        element(page, f"home.service-{name}").click()
        heading = element(page, f"services.service-{name}-heading")
        expect(heading).to_have_text(DECK[f"home.service-{name}"])
        expect(heading).to_be_in_viewport()
        top = heading.bounding_box()["y"]
        # The room above keeps the heading off the window's edge.
        assert 0 < top < 100, (name, top)
        parts = element(page, f"services.service-{name}").locator("p").all_text_contents()
        assert parts == [DECK[f"services.service-{name}.{part}"] for part in ("problem", "fix", "build")]
    page.goto(ORIGIN)
    element(page, "home.menu-services").click()
    expect(page).to_have_url(ORIGIN + "/services/")
    assert page.evaluate("scrollY") == 0
    for name in (
        "without-signal",
        "whole-stack",
        "how-heading",
        "fit-heading",
        "fits",
        "does-not-fit",
        "pricing",
    ):
        expect(element(page, f"services.{name}")).to_have_text(DECK[f"services.{name}"])
    expect(element(page, "services.closing-email")).to_have_attribute("href", MAIL)
    assert leave_and_return(page, element(page, "services.get-started"), ORIGIN + "/contact/") > 0


def test_AC_UC_02_about(page):
    """AC-UC-02-main-01, a-01 and e-01: the story, the work that shows the last skill, and both profiles."""
    opened = []

    def outside(route):
        opened.append(route.request.url)
        route.fulfill(body="<!doctype html><title>Profile</title>", content_type="text/html")

    for name in ("github", "linkedin"):
        page.context.route(PROFILE[f"{name}_url"] + "**", outside)
    page.goto(ORIGIN + "/about/")
    expect(element(page, "about.name")).to_have_text(DECK["about.name"])
    story = element(page, "about.story").locator("p").all_text_contents()
    assert story == [DECK[f"about.story.{part}"] for part in ("who", "why", "where")]
    skills = element(page, "about.skills")
    assert skills.get_by_role("listitem").all_text_contents() == [
        DECK[f"about.skills.{part}"] for part in ("languages", "systems", "platforms")
    ]
    study = element(page, "about.case-study-links")
    proof = skills.locator("xpath=following-sibling::*[1]")
    expect(proof).to_have_text(f'{DECK["about.case-study-links.lead"]} {study.text_content()}')
    leave_and_return(page, study, ORIGIN + "/work/lesswrong-reader/")
    for name in ("github", "linkedin"):
        leave_and_return(page, element(page, f"about.{name}"), PROFILE[f"{name}_url"])
    assert opened == [PROFILE["github_url"], PROFILE["linkedin_url"]]
    expect(element(page, "about.closing-email")).to_have_attribute("href", MAIL)
    leave_and_return(page, element(page, "about.get-started"), ORIGIN + "/contact/")


def test_AC_UC_09_privacy(page):
    """AC-UC-09-main-01, a-01 and c-01: until the chat opens, the policy tells only of the visit and the form."""
    page.goto(ORIGIN + "/services/")
    leave_and_return(page, element(page, "services.footer-privacy"), ORIGIN + "/privacy/")
    page.go_forward()
    expect(page).to_have_url(ORIGIN + "/privacy/")
    check_privacy(page, ("visits", "form"))
    assert "chat" not in page.get_by_role("main").text_content().lower()


def check_privacy(page, sections):
    """Each section in the deck's order, the address and the day. The phone app's part is never there."""
    rows, current = [], None
    for key, text in DECK.items():
        if not key.startswith("privacy.statement.") or key == "privacy.statement.phone-app":
            continue
        if key.endswith("-heading"):
            current = key.split(".")[-1].removesuffix("-heading")
        if current in sections:
            rows.append(text)
    statement = element(page, "privacy.statement")
    assert statement.locator("h2, p").all_text_contents() == rows
    headings = [DECK[f"privacy.statement.{name}-heading"] for name in sections]
    assert statement.get_by_role("heading", level=2).all_text_contents() == headings
    expect(element(page, "privacy.email-address")).to_have_attribute("href", MAIL)
    day = date.fromisoformat(PROFILE["privacy_date"])
    expect(element(page, "privacy.effective-date")).to_have_text(
        f"In effect since {day:%B} {day.day}, {day.year}."
    )
    assert not AI.search(page.get_by_role("main").text_content())


def test_AC_UC_10_missing_page(page):
    """AC-UC-10-main-01, a-01, b-01, c-01 and f-01: one explanation and three exits, with no hint of a draft.
    checks/test_hosting.py owns the status and the same answer for every unpublished address."""
    missing = (build.DIST / "404.html").read_bytes()
    page.context.route(
        re.compile("/(apps|work/not-published)/$"),
        lambda route: route.fulfill(status=404, body=missing, content_type="text/html"),
    )
    for path in ("/apps/", "/work/not-published/"):
        page.goto(ORIGIN + path)
        expect(page.get_by_role("heading")).to_have_text([DECK["not-found.title"]])
        links = page.get_by_role("main").get_by_role("link")
        expect(links).to_have_text(
            [DECK["not-found.home-link"], DECK["common.menu-work"], DECK["common.menu-contact"]]
        )
        for link, destination in zip(links.all(), ("/", "/work/", "/contact/"), strict=True):
            leave_and_return(page, link, ORIGIN + destination)
