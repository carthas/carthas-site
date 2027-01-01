"""The complete Work pages. The shared frame and parts own their layout and individual controls."""

import json
import subprocess

from playwright.sync_api import expect, sync_playwright

from checks import build, cases, inputs
from checks.layout import LARGEST
from checks.local import ORIGIN, serve


def test_AC_app_43_work_font(chrome_options, tmp_path):
    """AC-app-43, AC-work-long-data-01: the introduction holds its space until the local font arrives."""
    subprocess.run(
        ["tsc", "--strict", "--target", "es2022", "--outDir", tmp_path, "checks/browser/swap.ts"], check=True
    )
    device = next(row for row in inputs.table("mockups/devices.csv") if row["device"] == "web-320")
    with sync_playwright() as play:
        browser = play.chromium.launch(**chrome_options)
        page = browser.new_page(viewport={key: int(device[key]) for key in ("width", "height")})
        held = []
        page.route("**/*", serve)
        page.route(ORIGIN + "/" + build.font_file(), held.append)
        page.goto(ORIGIN + "/work/", wait_until="domcontentloaded")
        page.add_style_tag(content=LARGEST)
        page.add_script_tag(path=tmp_path / "swap.js")
        root = page.locator("html")
        expect(root).to_have_attribute("data-fallback", "loading")
        intro = page.locator('[data-element="work.intro"]')
        before = intro.bounding_box()
        (request,) = held
        serve(request)
        page.locator("[data-shifts]").wait_for()
        expect(root).to_have_attribute("data-loaded", "true")
        expect(root).to_have_attribute("data-lines", "8")
        shifts = json.loads(root.get_attribute("data-shifts"))
        after = intro.bounding_box()
        browser.close()
    assert before == after and sum(shifts) <= 0.01, (before, after, shifts)


def test_AC_work_full_01_destinations(engine):
    """AC-work-full-01, AC-case-study-full-01, AC-project-preview-full-01 and AC-project-preview-full-carthas-01:
    each linked name opens its own project, and both kinds of project lead to Contact without scripts.
    """
    with engine.new_context(java_script_enabled=False) as context:
        context.route("**/*", serve)
        page = context.new_page()
        for index, project in enumerate(cases.read()["work.full"]["projects"]):
            page.goto(ORIGIN + "/work/")
            link = page.get_by_role("main").get_by_role("link").nth(index)
            expect(link).to_have_accessible_name(project["name"])
            link.click()
            assert page.url == f'{ORIGIN}/work/{project["slug"]}/'
            main = page.get_by_role("main")
            expect(main.locator('[data-element$=".name"]')).to_have_text(project["name"])
            expect(main.locator('[data-element$=".get-started"]')).to_have_attribute("href", "/contact/")


def test_AC_app_13_18_project_records():
    """AC-app-13 and 18: ordering, conditional links and incomplete records at build time."""
    result = subprocess.run(["node", "--test", "checks/projects.test.ts"], capture_output=True, text=True)
    assert result.returncode == 0, result.stdout + result.stderr
