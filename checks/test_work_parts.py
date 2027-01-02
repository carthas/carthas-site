"""The Work, About and Privacy layouts and the service and support parts in every state of their pages."""

import base64
from datetime import date
from itertools import product
import re
import subprocess
import tomllib
from urllib.parse import urlsplit

from playwright.sync_api import expect
import pytest

from checks import build, cases, components, inputs, policy
from checks.layout import ENGINES, walk
from checks.local import ORIGIN

CASES = cases.read()
DECK = {(row["key"], row["plural"]): row["text"] for row in inputs.table("copy/en.csv")}
SPOKEN = {row["element"]: row for row in inputs.table("accessibility.csv")}
SAMPLE = (inputs.DESIGN / "components/examples/app-screen.svg").read_bytes()
PHONE, DRAWING = 640, 960


@pytest.fixture(scope="module")
def parts(staged):
    """Each state's parts as one page, with the site's own styles, font address and theme script."""
    font = (inputs.SITE / "assets/fonts/space-grotesk-latin-wght.woff2").resolve().as_uri()
    css = components.styles().replace(font, "/" + build.font_file())
    (theme,) = policy.approved_head()["script"]
    return {
        name: f'<!doctype html><html lang="en-US"><meta charset="utf-8"><script>{theme}</script>'
        f'<style>{css}</style><main class="page" data-screen="{CASES[name]["screen"]}">'
        f'{(staged / "parts" / name / "index.html").read_text()}'
        for name in CASES
    }


def serve(parts, asked=None, answer=None):
    """Answer for the pages and the font. Pictures get the sample, unless a test answers for them."""

    def handle(route):
        path = urlsplit(route.request.url).path
        if path.startswith("/example/"):
            if asked is not None:
                asked.append(path.removeprefix("/example/"))
            if answer:
                return answer(route)
            return route.fulfill(body=SAMPLE, content_type="image/svg+xml")
        if path == "/" + build.font_file():
            return route.fulfill(path=build.FONT)
        return route.fulfill(body=parts[path.strip("/")], content_type="text/html")

    return handle


@pytest.fixture
def show(engine, parts):
    contexts = []

    def open_page(name, *, asked=None, answer=None, **options):
        context = engine.new_context(**{"color_scheme": "light", "reduced_motion": "reduce", **options})
        contexts.append(context)
        context.route("**/*", serve(parts, asked, answer))
        page = context.new_page()
        page.goto(f"{ORIGIN}/{name}")
        page.evaluate("document.fonts.ready")
        return page

    yield open_page
    for context in contexts:
        context.close()


def spoken(key, **values):
    return DECK[key, ""].format(**values)


def expected(name):
    """Each element in reading order as (id, words or spoken name, words of its items)."""
    case = CASES[name]
    screen = case["screen"]
    if "project" in case:
        project = case["project"]
        yield f"{screen}.title", project["title"], []
        yield f"{screen}.name", project["name"], []
    if screen == "work":
        yield "work.title", spoken("work.title"), []
        yield "work.intro", spoken("work.intro"), []
        for project in case["projects"]:
            planning = project["status"] == "in-planning"
            yield "work.project-preview" if planning else "work.project-case-study", project["name"], []
            yield "work.project-problem", project["problem"], []
            if planning:
                yield "work.project-status", spoken("common.in-planning"), []
            elif "numbers" in project:
                first = project["numbers"][0]
                yield "work.project-number", f'{first["value"]} {first["label"]}', []
    elif screen == "project-preview":
        yield "project-preview.status", spoken("common.in-planning"), []
        yield "project-preview.problem-heading", spoken("project-preview.problem-heading"), []
        yield "project-preview.problem", project["problem_text"], []
        yield "project-preview.planned-heading", spoken("project-preview.planned-heading"), []
        yield "project-preview.planned", None, project["planned"]
        yield "project-preview.planned", project["planned_close"], []
    elif screen == "case-study":
        yield "case-study.ownership", project["ownership"], []
        yield "case-study.availability", project["availability"], []
        if "numbers" in project:
            yield "case-study.numbers", None, [f'{n["value"]} {n["label"]}' for n in project["numbers"]]
            day = date.fromisoformat(project["measured_on"])
            measured = spoken(
                "case-study.numbers-measured",
                date=f"{day:%B} {day.day}, {day.year}",
                note=project["measured_note"],
            )
            yield "case-study.numbers-measured", measured, []
        for key in ("problem", "limits", "built"):
            heading = f"case-study.{key}-heading"
            yield heading, spoken(heading), []
            if key != "built":
                yield f"case-study.{key}", project["problem_text" if key == "problem" else key], []
        yield "case-study.diagram", project["diagram_text"], []
        for picture in project.get("pictures", []):
            yield "case-study.pictures", picture["alt"], []
        yield "case-study.decisions", None, [d["heading"] + d["reason"] for d in project["decisions"]]
        for key in ("result", "meaning", "stack"):
            heading = f"case-study.{key}-heading"
            yield heading, spoken(heading), []
            if key == "stack":
                yield "case-study.stack", None, project["stack"]
            else:
                yield f"case-study.{key}", project[key], []
    elif screen == "services":
        for key in ("services.how-plan", "services.how-build", "services.how-run"):
            yield key, spoken(key + ".name") + spoken(key), []
    elif screen == "about":
        portrait = case.get("portrait")
        words = spoken("about.photo.portrait", person=portrait) if portrait else spoken("about.photo")
        yield "about.title", spoken("about.title"), []
        yield "about.photo", words, []
        yield "about.name", spoken("about.name"), []
        yield "about.story", "".join(spoken(f"about.story.{k}") for k in ("who", "why", "where")), []
        yield "about.skills-heading", spoken("about.skills-heading"), []
        yield "about.skills", None, [
            spoken(f"about.skills.{k}") for k in ("languages", "systems", "platforms")
        ]
        for study in case["studies"]:
            yield "about.case-study-links", study["name"], []
        for site in ("github", "linkedin"):
            if f"{site}_url" in case["profile"]:
                yield f"about.{site}", spoken(f"about.{site}"), []
        yield "about.get-started", spoken("about.get-started"), []
        yield "about.closing-email", case["profile"]["email"], []
    elif screen == "privacy":
        yield "privacy.title", spoken("privacy.title"), []
        statement = [
            text
            for (key, _), text in DECK.items()
            if key.startswith("privacy.statement.") and not key.endswith("phone-app")
        ]
        yield "privacy.statement", "".join(statement), []
        profile = tomllib.loads((inputs.DESIGN / "copy/profile.toml").read_text())
        yield "privacy.email-address", profile["email"], []
        day = date.fromisoformat(profile["privacy_date"])
        since = spoken("common.effective-date", date=f"{day:%B} {day.day}, {day.year}")
        yield "privacy.effective-date", since, []
    else:
        yield "app-support.questions", None, [q["heading"] + q["reason"] for q in case["questions"]]

    if "project" in case:
        if "source_url" in project:
            yield f"{screen}.source-link", spoken(f"{screen}.source-link"), []
        if "next" in case:
            yield "case-study.next-case-study", case["next"]["name"], []
        for key in ("closing-question", "get-started"):
            yield f"{screen}.{key}", spoken(f"{screen}.{key}"), []
        if screen == "case-study":
            yield "case-study.closing-email", tomllib.loads(
                (inputs.DESIGN / "copy/profile.toml").read_text()
            )["email"], []


# First in the file: the other tests keep one browser open until the file ends, and asyncio.run cannot start beside it.
@pytest.mark.parametrize("name", ENGINES)
def test_AC_parts_layout(name, parts, chrome_options):
    """AC-case-study-long-data-01 and AC-app-51, 53, 55, 66 and 141: the longest values fit at every width, in
    both themes, with enlarged and widely spaced text. The columns and the drawing change where the rows say.
    """

    async def forms(page, width, css):
        found = ["the words leave their picture frame"] * await page.evaluate(SPILLED)
        if css:
            return found
        for part in await page.evaluate(COLUMNS):
            beside = part["columns"] == part["most"] and part["columns"] > 1
            if beside != (width > PHONE):
                found.append(str(part))
        for form in await page.evaluate(DRAWN):
            if form["form"] != ("wide" if width > DRAWING else "tall") or form["smallest"] < 13:
                found.append(str(form))
        return found

    options = chrome_options if name == "chromium" else {}
    # The shared frame walk already covers these opening pages, including their real header and footer.
    opening = {
        "work.full",
        "case-study.full",
        "project-preview.full",
        "project-preview.full-carthas",
        "about.full",
    }
    pages = [(f"{ORIGIN}/{case}", case) for case in CASES if case not in opening]
    assert not walk(name, options, pages, lambda theme: serve(parts), forms)


SPILLED = """() => [...document.querySelectorAll('main .frame')].filter(e => e.offsetParent &&
  (e.scrollWidth > e.clientWidth + 1 ||
    e.querySelector('.words')?.getBoundingClientRect().height > e.getBoundingClientRect().height)).length"""
COLUMNS = """() => [...document.querySelectorAll('.steps, .pictures, .pair-list li')].map(e => ({
  part: e.className || e.parentElement.className, most: e.children.length,
  columns: new Set([...e.children].map(child => Math.round(child.getBoundingClientRect().x))).size,
}))"""
DRAWN = """() => [...document.querySelectorAll('.diagram svg')].filter(e => e.getBoundingClientRect().width).map(e => ({
  form: e.getAttribute('class'),
  smallest: Math.min(...[...e.querySelectorAll('text')].map(t => parseFloat(getComputedStyle(t).fontSize))) *
    e.getBoundingClientRect().width / e.viewBox.baseVal.width,
}))"""


def test_AC_parts_words_order_and_roles(show):
    """AC-UC-13-b-01, AC-app-14, 17, 18 and 20, AC-work-full-10 to 15, AC-case-study-full-10 to 32,
    AC-case-study-full-pictures-02, AC-project-preview-full-10 to 18, AC-services-full-17 to 19,
    AC-work-missing-data-01, AC-case-study-missing-data-01, AC-project-preview-missing-data-01,
    AC-about-full-10, AC-about-missing-data-01, AC-about-full-photo-01, AC-privacy-full-10 to 12 and
    AC-app-support-full-11: what each part says, in order, and nothing for a missing value.
    """
    assert len(CASES) == 25
    for name in CASES:
        page = show(name)
        wanted = list(expected(name))
        items = page.locator("[data-element]")
        assert items.evaluate_all("all => all.map(e => e.dataset.element)") == [w[0] for w in wanted], name
        for item, (key, words, points) in zip(items.all(), wanted, strict=True):
            role = SPOKEN[key]["role"]
            if points:
                expect(item).to_have_role("list")
                rows = item.get_by_role("listitem")
                assert [row.text_content() for row in rows.all()] == points, (name, key)
            elif role in ("link", "image"):
                expect(item).to_have_role("img" if role == "image" else role)
                expect(item).to_have_accessible_name(words)
            else:
                assert item.text_content() == words, (name, key)
            if key.startswith("services.how-"):
                expect(item).to_have_role("listitem")
            level = SPOKEN[key]["heading_level"]
            if key.endswith(".source-link"):
                expect(item).to_have_attribute("href", CASES[name]["project"]["source_url"])
            if key == "case-study.next-case-study":
                expect(item).to_have_attribute("href", f'/work/{CASES[name]["next"]["slug"]}/')
            if role == "heading":
                expect(item).to_have_role("heading")
                expect(item).to_have_js_property("tagName", "H" + level)
            elif role == "link" and level:
                expect(page.get_by_role("heading", level=int(level), name=words, exact=True)).to_have_count(1)
            elif level:
                expect(item.get_by_role("heading", level=int(level))).to_have_count(len(points))
        pictures = [w for w in wanted if SPOKEN[w[0]]["role"] == "image"]
        expect(page.get_by_role("img")).to_have_count(len(pictures))
        # An empty box, dash or zero would be an extra element with no words.
        empty = page.locator("main :is(p, ul, li, h2, h3, figcaption):empty")
        assert empty.count() == 0, name
        page.context.close()


# How many pixels of two pictures of the same place differ by more than a shade nobody sees.
DIFFER = """async sources => {
  const read = async source => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + source;
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, image.width, image.height).data;
  };
  const [one, two] = await Promise.all(sources.map(read));
  if (one.length !== two.length) return -1;
  return one.filter((value, at) => Math.abs(value - two[at]) > 24).length;
}"""


@pytest.mark.parametrize("name", ["about.full-photo", "case-study.full-pictures"])
def test_AC_parts_late_and_missing_pictures(show, name):
    """AC-UC-01-i-01 and components.csv, picture-box loading and error: the frame keeps its place, the
    words show after the wait, nothing moves when the picture arrives, and a failed picture leaves the words
    alone."""
    boxes = (
        "all => all.map(e => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })"
    )
    held = []
    page = show(name, answer=held.append)
    page.set_viewport_size({"width": 1040, "height": 2400})
    frames, words = page.locator(".frame"), page.locator(".frame .words")
    before = page.locator("figure, .frame, figcaption, .pair-list").evaluate_all(boxes)
    ratio = 4 / 5 if name.startswith("about") else 9 / 19.5
    for _, _, width, height in frames.evaluate_all(boxes):
        assert abs(width / height - ratio) < 0.01
    tokens = (inputs.DESIGN / "tokens/generated/tokens.css").read_text()
    wait = re.search(r"--motion-wait-picture:([\d.]+)(m?s)", tokens)
    delay = float(wait[1]) / (1000 if wait[2] == "ms" else 1)
    assert delay > 0
    for item in words.all():
        expect(item).to_have_css("animation-delay", f"{delay:g}s")
        expect(item).to_have_css("opacity", "1")
        expect(item).to_be_visible()
    page.wait_for_function("count => document.images.length >= count", arg=frames.count())
    late = [page.screenshot(clip=dict(zip(("x", "y", "width", "height"), box))) for box in before[:1]]

    assert len(held) == frames.count()
    for route in held:
        # Not the shape of the frame, so a picture in the flow would stretch it.
        route.fulfill(body=SAMPLE.replace(b'height="780"', b'height="1500"'), content_type="image/svg+xml")
    page.wait_for_function(
        "[...document.images].filter(i => i.checkVisibility()).every(i => i.complete && i.naturalWidth)"
    )
    assert page.locator("figure, .frame, figcaption, .pair-list").evaluate_all(boxes) == before
    top = "e => { const r = e.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2).tagName; }"
    assert {frame.evaluate(top) for frame in frames.all()} == {"IMG"}

    failed = show(name, answer=lambda route: route.abort())
    failed.set_viewport_size({"width": 1040, "height": 2400})
    failed.wait_for_function("[...document.images].filter(i => i.checkVisibility()).every(i => i.complete)")
    assert failed.locator("figure, .frame, figcaption, .pair-list").evaluate_all(boxes) == before
    for item in failed.locator(".frame .words").all():
        expect(item).to_have_css("opacity", "1")
    broken = failed.screenshot(clip=dict(zip(("x", "y", "width", "height"), before[0])))
    failed.evaluate("document.querySelectorAll('img').forEach(image => image.remove())")
    alone = failed.screenshot(clip=dict(zip(("x", "y", "width", "height"), before[0])))
    shots = [base64.b64encode(shot).decode() for shot in (broken, alone, late[0])]
    assert failed.evaluate(DIFFER, shots[:2]) == 0, "a browser's sign for a failed picture shows"
    assert failed.evaluate(DIFFER, shots[1:]) == 0


@pytest.mark.parametrize("device", ["light", "dark"])
def test_AC_case_study_full_pictures_01_theme(show, device):
    """AC-case-study-full-pictures-01: the pictures of the selected theme, and no request for the others."""
    day = {picture["file"] for picture in CASES["case-study.full-pictures"]["project"]["pictures"]}
    night = {picture["file_dark"] for picture in CASES["case-study.full-pictures"]["project"]["pictures"]}
    assert len(day | night) == 6
    for choice in (None, "light", "dark"):
        asked = []
        kept = [{"name": "theme", "value": choice}] if choice else []
        page = show(
            "case-study.full-pictures",
            asked=asked,
            color_scheme=device,
            storage_state={"cookies": [], "origins": [{"origin": ORIGIN, "localStorage": kept}]},
        )
        page.locator(".pictures").scroll_into_view_if_needed()
        page.wait_for_function(
            "[...document.images].filter(i => i.checkVisibility()).every(i => i.complete && i.naturalWidth)"
        )
        theme = choice or device
        assert page.evaluate("[...document.images].filter(i => i.checkVisibility()).length") == 3
        assert set(asked) == (day if theme == "light" else night), (device, choice)
        page.context.close()


def test_AC_app_51_forced_colors(show, engine):
    """AC-app-51 in a contrast theme: the words of the drawing keep 4.5 to 1 on their own boxes."""
    if engine.browser_type.name == "webkit":
        pytest.skip("Safari has no contrast themes")
    for scheme in ("light", "dark"):
        for choice in ("light", "dark"):
            page = show("case-study.full", forced_colors="active", color_scheme=scheme)
            page.evaluate("choice => document.documentElement.dataset.theme = choice", choice)
            page.set_viewport_size({"width": 1040, "height": 900})
            colors = page.evaluate("""() => {
                  const svg = document.querySelector('.diagram .wide');
                  const fills = [...svg.querySelectorAll('text')].map(e => getComputedStyle(e).fill);
                  const box = getComputedStyle(svg.querySelector('g path')).fill;
                  return [getComputedStyle(svg.parentElement).backgroundColor, box, ...new Set(fills)];
                }""")
            grounds, inks = colors[:2], colors[2:]
            for ground, ink in product(grounds, inks):
                assert contrast(ground, ink) >= 4.5, (scheme, choice, ground, ink)


def contrast(one, two):
    def light(color):
        parts = [float(n) for n in re.findall(r"[\d.]+", color)]
        assert len(parts) == 3, color
        linear = [c / 12.92 if (c := n / 255) <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for n in parts]
        return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]

    dark, bright = sorted((light(one), light(two)))
    return (bright + 0.05) / (dark + 0.05)


def test_scope_dates():
    """scope.md: dates read December 26, 2026. A day that does not exist stops the build."""
    result = subprocess.run(["node", "--test", "checks/dates.test.ts"], capture_output=True, text=True)
    assert result.returncode == 0, result.stdout + result.stderr
