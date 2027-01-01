"""UC-01, from Home to an inquiry, on the shipped Worker. Each page's own test owns what the page holds."""

from contextlib import contextmanager

from playwright.sync_api import expect
import pytest

from checks import cases
from checks.test_form import DECK, FAILED, GOOD, LETTER, element, fill, holds, running

READER, CHECKUP = cases.read()["work.full"]["projects"][:2]


@pytest.fixture(scope="module")
def service(tmp_path_factory, engine):
    with running(tmp_path_factory.mktemp("inquiry")) as service:
        yield service


@contextmanager
def visit(engine, service, **options):
    service.mail("accepts")
    with engine.new_context(reduced_motion="reduce", base_url=service.origin, **options) as context:
        page = context.new_page()
        page.goto("/")
        yield page


def follow(page, name, path):
    element(page, name).click()
    page.wait_for_url("**" + path)


def choose(page, project):
    page.get_by_role("main").get_by_role("link", name=project["name"], exact=True).click()
    page.wait_for_url(f"**/work/{project['slug']}/")


@pytest.mark.parametrize("scripts", [True, False], ids=["scripts", "no-scripts"])
def test_AC_UC_01_main_01(engine, service, scripts):
    """AC-UC-01-main-01 with chat unavailable: three clicks reach an empty form. Back retraces them."""
    with visit(engine, service, java_script_enabled=scripts) as page:
        follow(page, "home.see-our-work", "/work/")
        expect(page.get_by_role("main").get_by_role("link").first).to_have_accessible_name(READER["name"])
        choose(page, READER)
        expect(element(page, "case-study.meaning")).to_have_text(READER["meaning"])
        follow(page, "case-study.get-started", "/contact/")
        holds(page, dict.fromkeys(GOOD, ""))
        expect(element(page, "contact.send")).to_be_visible()
        expect(element(page, "contact.chat-message")).to_have_count(0)
        for path in (f"/work/{READER['slug']}/", "/work/", "/"):
            page.go_back()
            expect(page).to_have_url(service.origin + path)


def test_AC_UC_01_c_01(engine, service):
    """AC-UC-01-c-01: the planned project says so and ends in Get started. A failed Send can be repeated."""
    with visit(engine, service) as page:
        follow(page, "home.see-our-work", "/work/")
        choose(page, CHECKUP)
        expect(element(page, "project-preview.status")).to_have_text(DECK["common.in-planning", ""])
        expect(element(page, "project-preview.planned").first.get_by_role("listitem")).to_have_text(
            CHECKUP["planned"]
        )
        expect(page.get_by_role("main").get_by_role("link").last).to_have_attribute(
            "data-element", "project-preview.get-started"
        )
        follow(page, "project-preview.get-started", "/contact/")
        fill(page, GOOD)
        page.context.set_offline(True)
        element(page, "contact.send").click()
        expect(element(page, "contact.send-problem")).to_have_text(FAILED)
        holds(page, GOOD)
        page.context.set_offline(False)
        follow(page, "contact.send", "/contact/sent/")
    assert service.received() == {"inbox": [LETTER], "posts": 1}


def test_AC_UC_01_d_01(engine, service):
    """AC-UC-01-d-01: closing the tab on a case study leaves nothing in the browser and nothing sent."""
    with visit(engine, service) as page:
        sent = []
        page.context.on("request", lambda request: sent.append(request.method))
        follow(page, "home.see-our-work", "/work/")
        choose(page, READER)
        page.close()
        assert page.context.storage_state() == {"cookies": [], "origins": []}
        assert sent and set(sent) == {"GET"}
    assert service.received() == {"inbox": [], "posts": 0}


def test_AC_UC_01_e_01(engine, service):
    """AC-UC-01-e-01: Back from either shape of project returns to the same place on Work, not to its top."""
    with visit(engine, service, viewport={"width": 320, "height": 568}) as page:
        follow(page, "home.see-our-work", "/work/")
        for project in (READER, CHECKUP):
            link = page.get_by_role("main").get_by_role("link", name=project["name"], exact=True)
            link.evaluate("e => e.scrollIntoView()")
            place = page.evaluate("scrollY")
            assert place > 0
            choose(page, project)
            page.go_back()
            page.wait_for_url("**/work/")
            page.wait_for_function("place => Math.abs(scrollY - place) <= 1", arg=place)
            expect(link).to_be_in_viewport()


def test_AC_UC_01_f_01(engine, service):
    """AC-UC-01-f-01: without a connection the next page does not open. Back and a second try recover."""
    with visit(engine, service) as page:
        page.context.set_offline(True)
        with page.expect_event("requestfailed"):
            element(page, "home.see-our-work").click()
        if engine.browser_type.name != "webkit":
            # Its test browser has no error page, and stays on Home.
            page.wait_for_url(lambda url: url != service.origin + "/", wait_until="commit")
        page.context.set_offline(False)
        if page.url != service.origin + "/":
            page.go_back()
        expect(element(page, "home.headline")).to_be_visible()
        follow(page, "home.see-our-work", "/work/")
        expect(element(page, "work.title")).to_be_visible()
