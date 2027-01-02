"""Apps and each app's two pages, in the site before its first listing and after it."""

from html.parser import HTMLParser
import json
import subprocess
from xml.etree import ElementTree

from playwright.sync_api import expect
import pytest

from checks import build, inputs, stages
from checks.local import ORIGINS, serve

DECK = {(row["key"], row["plural"]): row["text"] for row in inputs.table("copy/en.csv")}
SUPPORT = json.loads((inputs.SITE / "data/generated/profile.json").read_text())["support_email"]
BEFORE, LISTED = ORIGINS["before"], ORIGINS["listed"]
APPS = stages.read()["listed"]
SHOWN = [app for app in APPS if app["listed"]]


class Links(HTMLParser):
    def __init__(self, source):
        super().__init__()
        self.found = []
        self.feed(source)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "a":
            self.found.append((attrs.get("data-element", "").rpartition(".")[2], attrs["href"]))


@pytest.fixture
def page(engine):
    with engine.new_context(reduced_motion="reduce", color_scheme="light") as context:
        context.route("**/*", serve)
        yield context.new_page()


def element(page, name):
    return page.locator(f'[data-element="{name}"]')


def test_AC_app_10_records():
    """AC-app-10: which records get pages, and which ones stop the build."""
    result = subprocess.run(["node", "--test", "checks/apps.test.ts"], capture_output=True, text=True)
    assert result.returncode == 0, result.stdout + result.stderr


@pytest.mark.parametrize("stage", ["before", "listed"])
def test_AC_app_10_stages(staged_site, stage):
    """AC-app-10, AC-UC-14-d-01 and AC-UC-10-c-01: each stage has its own pages and no other under /apps/.
    Every page of the site leads to Apps, or none does and nothing says that an app is coming.
    """
    root = staged_site / stage
    expected = stages.pages(stage)
    assert {p.relative_to(root).as_posix() for p in (root / "apps").rglob("*") if p.is_file()} == set(
        expected
    )
    sitemap = ElementTree.parse(root / "sitemap.xml").getroot()
    addresses = {entry.findtext("{*}loc").removeprefix("https://carthas.com/") for entry in sitemap}
    assert {place for place in addresses if place.startswith("apps/")} == {
        path.removesuffix("index.html") for path in expected
    }
    pages = list(root.rglob("*.html"))
    shared = [path for path, screen in build.routes() if not screen.startswith("app")]
    assert len(pages) == len(shared) + len(expected)
    for path in pages:
        links = Links(path.read_text()).found
        footer = [("footer-apps", "/apps/")] if stage == "listed" else []
        assert [link for link in links if link[1] == "/apps/"] == footer, path
        if path.relative_to(root).as_posix() not in expected:
            assert not [href for _, href in links if href.startswith("/apps/") and href != "/apps/"], path


def test_AC_app_10_public(staged_site):
    """AC-app-10: neither the sample app nor its stores reach the published files."""
    sample = APPS[0]["name"]
    for path in build.DIST.rglob("*"):
        if path.suffix in {".html", ".xml"}:
            text = path.read_text()
            assert sample not in text and "/apps/full/" not in text, path


def test_AC_UC_14_main_01(page, staged_site):
    """AC-UC-14-main-01, a, b, f, AC-apps-full-01 and AC-apps-missing-data-01: Apps in the footer leads to the listed apps.
    Each one shows its purpose and the links it has; each link names its app and opens its own page or store.
    """
    page.goto(LISTED + "/")
    element(page, "home.footer-apps").click()
    page.wait_for_url(LISTED + "/apps/")
    sections = page.get_by_role("main").locator("section")
    expect(sections).to_have_count(len(SHOWN))
    for section, app in zip(sections.all(), SHOWN, strict=True):
        expect(section.get_by_role("heading", level=2)).to_have_text(app["name"])
        expect(section.locator("p")).to_have_text([app["purpose"]])
        wanted = [(key, app[field]) for key, (field, _) in stages.STORES.items() if field in app]
        wanted += [(f"{kind}-link", f"/apps/{app['slug']}/{kind}/") for kind in ("support", "privacy")]
        links = section.get_by_role("link")
        expect(links).to_have_count(len(wanted))
        for link, (key, href) in zip(links.all(), wanted, strict=True):
            expect(link).to_have_text(DECK[f"apps.{key}.label", ""])
            expect(link).to_have_accessible_name(DECK[f"apps.{key}", ""].format(app=app["name"]))
            expect(link).to_have_attribute("href", href)
    for index, app in enumerate(SHOWN):
        for kind in ("support", "privacy"):
            element(page, f"apps.{kind}-link").nth(index).click()
            page.wait_for_url(f"{LISTED}/apps/{app['slug']}/{kind}/")
            expect(page.get_by_role("heading", level=1)).to_have_text(
                DECK[f"app-{kind}.title", ""].format(app=app["name"])
            )
            page.go_back()
            expect(page).to_have_url(LISTED + "/apps/")


def test_AC_UC_14_c_01(page, staged_site):
    """AC-UC-14-c-01: when a store no longer has the app, its own page shows, and Back returns to Apps."""
    # WebKit on macOS hands an App Store address to the App Store and stays on the page, as Safari does.
    store = SHOWN[0]["google_play_url"]
    page.context.route(
        store, lambda route: route.fulfill(status=404, content_type="text/html", body="<h1>Gone")
    )
    page.goto(LISTED + "/apps/")
    element(page, "apps.google-play").first.click()
    page.wait_for_url(store)
    expect(page.get_by_role("heading")).to_have_text("Gone")
    page.go_back()
    expect(page).to_have_url(LISTED + "/apps/")


@pytest.mark.parametrize("app", [APPS[-1], APPS[1]], ids=["waiting", "long-data"])
def test_AC_UC_07_08_main_01(page, staged_site, app):
    """AC-UC-07-main-01, a, AC-UC-08-main-01, a, AC-app-support-full-01 and AC-app-privacy-full-01: the addresses a
    store asks for open before the listing. Each page holds the record's own facts, then the support address.
    """
    origin = LISTED if app["listed"] else BEFORE
    mail = {"role": "link", "name": SUPPORT}
    page.goto(f"{origin}/apps/{app['slug']}/support/")
    expect(element(page, "app-support.purpose")).to_have_text(app["purpose"])
    rows = element(page, "app-support.questions").get_by_role("listitem")
    expect(rows).to_have_count(len(app["questions"]))
    for row, entry in zip(rows.all(), app["questions"], strict=True):
        expect(row.get_by_role("heading", level=2)).to_have_text(entry["question"])
        expect(row.get_by_text(entry["answer"], exact=True)).to_be_visible()
    expect(element(page, "app-support.devices")).to_have_text(app["devices"])
    expect(page.get_by_role("main").get_by_role(**mail)).to_have_attribute("href", "mailto:" + SUPPORT)

    page.goto(f"{origin}/apps/{app['slug']}/privacy/")
    for key in ("collects", "goes-to", "delete"):
        expect(element(page, f"app-privacy.{key}")).to_have_text(app[key.replace("-", "_")])
    expect(element(page, "app-privacy.effective-date")).to_have_text("In effect since December 29, 2026.")
    expect(page.get_by_role("main").get_by_role(**mail)).to_have_attribute("href", "mailto:" + SUPPORT)


def test_AC_UC_07_08_14_cancel(engine, staged_site):
    """AC-UC-07-b-01, AC-UC-08-b-01 and AC-UC-14-e-01: a closed tab leaves nothing behind, and the page opens again."""
    with engine.new_context(reduced_motion="reduce") as context:
        context.route("**/*", serve)
        sent = []
        context.on("request", lambda request: sent.append((request.method, request.url)))
        for path in ("/apps/", "/apps/full/support/", "/apps/full/privacy/"):
            for _ in range(2):
                page = context.new_page()
                page.goto(LISTED + path)
                expect(page.get_by_role("heading", level=1)).to_be_visible()
                page.close()
        assert sent and all(method == "GET" and url.startswith(LISTED + "/") for method, url in sent), sent
        assert context.storage_state() == {"cookies": [], "origins": []}


@pytest.mark.parametrize(
    "start, link, goal",
    [
        ("/", "home.footer-apps", "/apps/"),
        ("/apps/", "apps.support-link", "/apps/full/support/"),
        ("/apps/full/support/", "app-support.menu-work", "/work/"),
        ("/apps/full/privacy/", "app-privacy.menu-work", "/work/"),
    ],
    ids=["home", "apps", "support", "privacy"],
)
def test_AC_UC_07_08_14_no_connection(page, staged_site, start, link, goal):
    """AC-UC-07-d-01, AC-UC-08-d-01 and AC-UC-14-g-01: without a connection the next page does not open. Back and a
    second try recover.
    """
    page.goto(LISTED + start)
    page.context.route(LISTED + goal, lambda route: route.abort("internetdisconnected"))
    with page.expect_event("requestfailed"):
        element(page, link).first.click()
    if page.context.browser.browser_type.name != "webkit":
        # Its test browser has no error page, and stays where it was.
        page.wait_for_url(lambda url: url != LISTED + start, wait_until="commit")
    page.context.unroute(LISTED + goal)
    if page.url != LISTED + start:
        page.go_back()
    expect(page.get_by_role("heading", level=1)).to_be_visible()
    element(page, link).first.click()
    page.wait_for_url(LISTED + goal)
