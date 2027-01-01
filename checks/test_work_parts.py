"""The project and service parts in every state of their pages. The pages themselves come with later steps."""

import asyncio
import base64
from itertools import product
import re
import subprocess
from urllib.parse import urlsplit

from playwright.async_api import async_playwright
from playwright.sync_api import expect
import pytest

from checks import build, cases, components, inputs, policy
from checks.local import ORIGIN
from render import measure_script
from render_screens import layout, problems
from typography import inspect

CASES = cases.read()
DECK = {(row["key"], row["plural"]): row["text"] for row in inputs.table("copy/en.csv")}
SPOKEN = {row["element"]: row for row in inputs.table("accessibility.csv")}
SAMPLE = (inputs.DESIGN / "components/examples/app-screen.svg").read_bytes()
WIDE = "*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}p{margin-bottom:2em}"
PHONE, DRAWING = 640, 960


@pytest.fixture(scope="module")
def parts(staged):
    """Each state's parts as one page, with the site's own styles, font address and theme script."""
    font = (inputs.SITE / "assets/fonts/space-grotesk-latin-wght.woff2").resolve().as_uri()
    css = components.styles().replace(font, "/" + build.font_file())
    (theme,) = policy.approved_head()["script"]
    return {
        name: f'<!doctype html><html lang="en-US"><meta charset="utf-8"><script>{theme}</script>'
        f'<style>{css}</style><main class="page">{(staged / "parts" / name / "index.html").read_text()}'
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
    if case["screen"] == "work":
        for project in case["projects"]:
            planning = project["status"] == "in-planning"
            yield "work.project-preview" if planning else "work.project-case-study", project["name"], []
            yield "work.project-problem", project["problem"], []
            if planning:
                yield "work.project-status", "In planning", []
            elif "numbers" in project:
                first = project["numbers"][0]
                yield "work.project-number", f'{first["value"]} {first["label"]}', []
    elif case["screen"] == "project-preview":
        yield "project-preview.status", "In planning", []
        yield "project-preview.planned", None, case["project"]["planned"]
        yield "project-preview.planned", case["project"]["planned_close"], []
    elif case["screen"] == "case-study":
        project = case["project"]
        if "numbers" in project:
            yield "case-study.numbers", None, [f'{n["value"]} {n["label"]}' for n in project["numbers"]]
            assert project["measured_on"] == "2026-12-29"
            measured = spoken(
                "case-study.numbers-measured", date="December 29, 2026", note=project["measured_note"]
            )
            yield "case-study.numbers-measured", measured, []
        yield "case-study.diagram", project["diagram_text"], []
        for picture in project.get("pictures", []):
            yield "case-study.pictures", picture["alt"], []
        yield "case-study.decisions", None, [d["heading"] + d["reason"] for d in project["decisions"]]
    elif case["screen"] == "services":
        for key in ("services.how-plan", "services.how-build", "services.how-run"):
            yield key, spoken(key + ".name") + spoken(key), []
    elif case["screen"] == "about":
        portrait = case.get("portrait")
        words = spoken("about.photo.portrait", person=portrait) if portrait else spoken("about.photo")
        yield "about.photo", words, []
    else:
        yield "app-support.questions", None, [q["heading"] + q["reason"] for q in case["questions"]]


# First in the file: the other tests keep one browser open until the file ends, and asyncio.run cannot start beside it.
@pytest.mark.parametrize("name", ["chromium", "firefox", "webkit"])
def test_AC_parts_layout(name, parts, tmp_path, chrome_options):
    """AC-case-study-long-data-01 and AC-app-53, 55 and 66: the longest values fit at every width, in both
    themes, with doubled and with widely spaced text. The columns and the drawing change where the rows say.
    """
    probe = measure_script(tmp_path)
    devices = [row for row in inputs.table("mockups/devices.csv") if row["platform"] == name]
    narrow = int(devices[0]["width"])
    found = []

    async def walk(browser, theme, chosen):
        page = await browser.new_page(color_scheme=theme, reduced_motion="reduce")
        await page.route("**/*", serve(parts))
        for case in chosen:
            await page.goto(f"{ORIGIN}/{case}")
            await page.evaluate("document.fonts.ready")
            # About without a portrait shows a drawing alone.
            words = (await page.locator("main").inner_text()).strip()
            sizes = [(int(row["width"]), int(row["height"]), None) for row in devices]
            sizes += [(narrow, 256, "html{font-size:200%}"), (narrow, 256, WIDE)]
            for width, height, css in sizes:
                await page.set_viewport_size({"width": width, "height": height})
                extra = await page.add_style_tag(content=css) if css else None
                where = case, theme, width, css
                found.extend((*where, why) for why in problems(case, await layout(page, probe)))
                cut = await page.evaluate(CUT)
                found.extend((*where, "cut off", why) for why in cut)
                if name == "chromium":
                    try:
                        await inspect(page, width, width == narrow and not css and bool(words))
                    except ValueError as why:
                        found.append((*where, str(why)))
                if not css:
                    for part in await page.evaluate(COLUMNS):
                        beside = part["columns"] == part["most"] and part["columns"] > 1
                        if beside != (width > PHONE):
                            found.append((*where, part))
                    for form in await page.evaluate(DRAWN):
                        wide = width > DRAWING
                        if form["form"] != ("wide" if wide else "tall") or form["smallest"] < 13:
                            found.append((*where, form))
                if extra:
                    await extra.evaluate("e => e.remove()")
        await page.close()

    async def run():
        async with async_playwright() as play:
            browser = await getattr(play, name).launch(**(chrome_options if name == "chromium" else {}))
            names = list(CASES)
            try:
                await asyncio.gather(
                    *(walk(browser, t, names[i::2]) for t, i in product(("light", "dark"), range(2)))
                )
            finally:
                await browser.close()

    asyncio.run(run())
    assert not found


# Words that leave the box of the part that holds them.
CUT = """() => [...document.querySelectorAll('main :is(p, li, h2, h3, a, figcaption, .words, .frame)')]
  .filter(e => e.offsetParent && (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline' ||
    e.matches('.frame') && e.querySelector('.words')?.getBoundingClientRect().height > e.getBoundingClientRect().height))
  .map(e => e.className || e.tagName)"""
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
    """AC-UC-13-b-01, AC-app-18, AC-work-full-11 to 15, AC-case-study-full-13, 14, 20 and 21,
    AC-case-study-full-pictures-02, AC-project-preview-full-11 and 15, AC-services-full-17 to 19,
    AC-about-full-10 and AC-app-support-full-11: what each part says, in order, and nothing for a missing value.
    """
    assert len(CASES) == 23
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
            if role == "link":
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
    """components.csv, picture-box loading and error: the frame keeps its place, the words show after the
    wait, nothing moves when the picture arrives, and a failed picture leaves the words alone."""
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
