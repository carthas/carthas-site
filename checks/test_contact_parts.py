"""The contact parts in every state, before the live page, its script and the form's service exist.

The expected elements, words and order come from the design tables and shared samples, never from the site's code.
"""

import asyncio
import re
from urllib.parse import parse_qsl, urlsplit

from playwright.async_api import async_playwright
from playwright.sync_api import expect
import pytest

from checks import components, inputs
from checks.local import ORIGIN
from render import measure_script
from render_screens import layout, problems
from typography import inspect

DECK = {(row["key"], row["plural"]): row["text"] for row in inputs.table("copy/en.csv")}
ELEMENTS = {row["element"]: row for row in inputs.table("elements.csv")}
SPOKEN = {row["element"]: row for row in inputs.table("accessibility.csv")}
ENGINES = ("chromium", "firefox", "webkit")
PANELS = components.panels()
REFUSALS = components.refusals()

CHAT = {"agent-note", "messages", "chat-message", "chat-send"}
FORM = {"prompts", "name", "email", "message", "trap", "send", "reply-promise"}
CLEAR = {"clear-chat"}
ASKS = {"clear-question", "clear-confirm", "clear-keep"}
# What states.csv says that each state shows. The spoken line stands outside both looks in all of them.
SHOWN = {
    "loading": CHAT,
    "empty": CHAT,
    "full": CHAT | CLEAR,
    "full-writing": CHAT | CLEAR | {"writing"},
    "full-delete": CHAT | ASKS,
    "deleting": CHAT | ASKS,
    "full-joined": CHAT | CLEAR | {"joined"},
    "long-data": CHAT | CLEAR | {"chat-length"},
    "offline": FORM | {"offline"},
    "offline-not-sent": FORM | {"offline", "send-problem"},
    "offline-no-script": FORM,
    "offline-wrong-field": FORM | {"offline", "name-problem", "email-problem", "message-problem"},
}
WIDE = "*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}p{margin-bottom:2em}"
FONT = "fonts/space-grotesk-latin-wght.woff2"


def document(markup, theme="light"):
    """A part in the column where Contact will hold it, with the site's own styles."""
    css = components.styles().replace((inputs.SITE / "assets" / FONT).resolve().as_uri(), "/" + FONT)
    column = "main>div{display:grid;max-width:var(--size-column-contact);margin:auto;gap:var(--space-4)}"
    return (
        f'<!doctype html><html lang="en" data-theme="{theme}"><meta charset="utf-8"><title>Contact</title>'
        f'<style>{css}{column}</style><body><main class="page"><div>{markup}</div></main>'
    )


@pytest.fixture(scope="module")
def parts(staged):
    return components.examples()


def answer(parts, theme="light"):
    pages = {
        f"/{kind}/{name}/": html for kind in ("panels", "refusals") for name, html in parts[kind].items()
    }

    def handle(route):
        path = urlsplit(route.request.url).path
        if path == "/" + FONT:
            return route.fulfill(path=inputs.SITE / "assets" / FONT)
        if path in pages:
            return route.fulfill(content_type="text/html", body=document(pages[path], theme))
        return route.fulfill(content_type="text/html", body="<title>Received</title>")

    return handle


@pytest.fixture
def page(engine, parts):
    with engine.new_context(reduced_motion="reduce", color_scheme="light") as context:
        context.route("**/*", answer(parts))
        yield context.new_page()


def element(page, name):
    return page.locator(f'[data-element="{name}"]')


def tab(page):
    """WebKit on macOS reaches every control with Option-Tab under the default keyboard preference."""
    return "Alt+Tab" if page.context.browser.browser_type.name == "webkit" else "Tab"


SIZES = """() => {
  const box = css => document.querySelector(css)?.getBoundingClientRect();
  const read = () => {
    const panel = box(".contact-panel"), chat = box(".chat"), list = box(".message-list");
    const frame = document.querySelector(".message-list > div");
    return {
      place: [panel.x, panel.y, panel.width, panel.height],
      scrolls: frame && frame.scrollHeight > frame.clientHeight, list: list?.height,
      cut: [...document.querySelectorAll(".message, .delete-question, .send-row, .notice-line")]
        .filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.className),
      chat: chat && [chat.y, chat.bottom, box(".delete-question")?.bottom ?? box(".chat-write").bottom],
    };
  };
  const panel = document.querySelector(".contact-panel");
  const own = panel.dataset.look, now = read();
  panel.dataset.look = own === "chat" ? "form" : "chat";
  const other = read().place;
  panel.dataset.look = own;
  return { ...now, other };
}"""


@pytest.mark.parametrize("name", ENGINES)
def test_AC_app_53_55_66_layout(name, parts, tmp_path, chrome_options):
    """AC-app-53, 55, and 66: every state fits every width, doubled text and wide spacing, in one place."""
    probe = measure_script(tmp_path)
    devices = [row for row in inputs.table("mockups/devices.csv") if row["platform"] == name]
    sizes = [(int(row["width"]), int(row["height"]), "") for row in devices]
    narrow = sizes[0][0]
    # At the largest text and at the smallest window, the page scrolls and the messages keep a readable part.
    sizes += [(narrow, 256, "html{font-size:200%}"), (narrow, 256, WIDE)]
    found = []

    paths = [f"panels/{state}" for state in PANELS] + [f"refusals/{reason}" for reason in REFUSALS]

    async def walk(browser, theme, paths):
        context = await browser.new_context(color_scheme=theme, reduced_motion="reduce")
        await context.route("**/*", answer(parts, theme))
        page = await context.new_page()
        for path in paths:
            screen = "contact" if path.startswith("panels") else "contact-failed"
            for width, height, css in sizes:
                await page.set_viewport_size({"width": width, "height": height})
                if css or width == narrow:
                    await page.goto(f"{ORIGIN}/{path}/")
                    await page.evaluate("document.fonts.ready")
                if css:
                    await page.add_style_tag(content=css)
                where = path, theme, width, css
                found.extend((*where, why) for why in problems(screen, await layout(page, probe)))
                if name == "chromium":
                    try:
                        await inspect(page, width, not css and width == narrow)
                    except ValueError as why:
                        found.append((*where, str(why)))
                if screen != "contact":
                    continue
                box = await page.evaluate(SIZES)
                if box["place"] != box["other"]:
                    found.append((*where, "the looks differ in place or height", box["place"], box["other"]))
                if (
                    (box["list"] or 110) < 110
                    or box["cut"]
                    or (path.endswith("long-data") and not box["scrolls"])
                ):
                    found.append((*where, "the chat leaves its frame", box))
                if box["chat"] and box["chat"][2] > box["chat"][1] + 1:
                    found.append((*where, "the last line leaves the chat", box))
        await context.close()

    async def run():
        async with async_playwright() as play:
            browser = await getattr(play, name).launch(**(chrome_options if name == "chromium" else {}))
            try:
                walks = [
                    walk(browser, theme, paths[half::2]) for theme in ("light", "dark") for half in range(2)
                ]
                await asyncio.gather(*walks)
            finally:
                await browser.close()

    asyncio.run(run())
    assert not found


def test_every_contact_state_is_covered():
    """AC-app-46: a state that can happen in the design never goes without its built example."""
    happens = {
        row["state"]
        for row in inputs.table("states.csv")
        if (row["screen"], row["happens"]) == ("contact", "yes")
    }
    assert set(SHOWN) == set(PANELS) == happens | {"deleting"}


def test_AC_app_46_62_71_states(page):
    """AC-app-46, 62, 71 and 142: each state's elements in reading order, with their roles, names and hints."""
    for state, shown in SHOWN.items():
        page.goto(f"{ORIGIN}/panels/{state}/")
        found = page.locator("[data-element]:not([inert] *)")
        names = list(dict.fromkeys(found.evaluate_all("all => all.map(e => e.dataset.element)")))
        expected = {f"contact.{name}" for name in shown | {"spoken"}}
        assert names == sorted(expected, key=lambda name: int(ELEMENTS[name]["order"])), state
        fields = 0
        for name in names:
            row, item = SPOKEN[name], element(page, name)
            if row["role"] in ("button", "text field"):
                expect(item).to_have_role("textbox" if row["role"] == "text field" else "button")
                expect(item).to_have_accessible_name(DECK[row["label_key"], ""])
                hints = set(row["hint_key"].split())
                about = [
                    page.locator(f'[id="{hint}"]') for hint in hints if hint.removeprefix("contact.") in shown
                ]
                about += [page.locator(f'[id="{hint}"]') for hint in hints if hint.endswith(".stays")]
                heard = item.evaluate("e => (e.getAttribute('aria-describedby') || '').split(' ')")
                for line in about:
                    assert line.get_attribute("id") in heard, (state, name)
                    expect(item).to_have_accessible_description(re.compile(re.escape(line.text_content())))
            fields += row["role"] == "text field"
        # The hidden look and the field that only a robot fills are out of a reader's reach.
        expect(page.get_by_role("textbox")).to_have_count(fields)
        expect(page.get_by_role("button")).to_have_count(
            sum(SPOKEN[name]["role"] == "button" for name in names)
        )
        expect(page.get_by_role("log")).to_have_count(1)
        assert page.get_by_role("log").text_content() == ""


def test_AC_app_46_71_messages(page):
    """AC-app-46 and 71: who wrote each message and when; the greeting has no time and an event no author."""
    deck = {key: text for (key, _), text in DECK.items()}
    author = {"agent": deck["contact.messages.agent"], "visitor": deck["contact.messages.you"]}
    for state in ("empty", "full", "full-joined", "long-data"):
        page.goto(f"{ORIGIN}/panels/{state}/")
        listed = page.get_by_role("list", name=deck["contact.messages"], exact=True)
        expected = []
        for entry in PANELS[state]["chat"]["messages"]:
            if entry["by"] == "event":
                expected.append(["", deck[f"contact.joined.{entry['event']}"].format(person=entry["person"])])
                continue
            who = entry.get("person", author.get(entry["by"]))
            expected.append([f"{who} {entry['time']}" if entry.get("time") else who, entry["text"]])
        rows = listed.get_by_role("listitem").evaluate_all(
            "all => all.map(e => [e.querySelector('h2')?.textContent ?? '', (e.querySelector('p') ?? e).textContent])"
        )
        assert rows == expected, state


def test_AC_app_57_62_63_keyboard(page):
    """AC-app-57, 62 and 63: Tab takes each control in reading order both ways, each with an uncut 2 pixel mark."""
    kinds = ("control", "field")
    for state, shown in SHOWN.items():
        stops = [f"contact.{name}" for name in shown if name != "trap"]
        stops = [name for name in stops if ELEMENTS[name]["kind"] in kinds or name == "contact.messages"]
        stops.sort(key=lambda name: int(ELEMENTS[name]["order"]))
        page.goto(f"{ORIGIN}/panels/{state}/")
        for key, order in ((tab(page), stops), (tab(page).replace("Tab", "Shift+Tab"), stops[-2::-1])):
            for name in order:
                page.keyboard.press(key)
                item = element(page, name)
                expect(item).to_be_focused()
                mark = item.locator("..") if name == "contact.messages" else item
                expect(mark).to_have_css("outline-style", "solid")
                expect(mark).to_have_css("outline-width", "2px")
                expect(mark).to_have_css("outline-offset", "2px")


def test_AC_app_57_history_by_arrow_keys(page):
    """AC-app-57: a long chat opens at its newest message, and the arrow keys scroll it while it has the focus."""
    page.goto(f"{ORIGIN}/panels/long-data/")
    frame = element(page, "contact.messages")
    rows = frame.get_by_role("listitem")
    expect(rows).to_have_count(200)
    expect(rows.last).to_be_in_viewport()
    expect(rows.first).not_to_be_in_viewport()
    page.keyboard.press(tab(page))
    expect(frame).to_be_focused()
    start = frame.evaluate("e => e.scrollTop")
    # Safari scrolls for as long as a key is down, so a key let go within one frame moves nothing.
    page.keyboard.down("ArrowUp")
    page.wait_for_function("([e, start]) => e.scrollTop < start", arg=[frame.element_handle(), start])
    page.keyboard.up("ArrowUp")
    page.keyboard.down("Home")
    expect(rows.first).to_be_in_viewport()
    page.keyboard.up("Home")


def test_AC_app_27_69_delete_question(page):
    """AC-app-27 and 69: the question names its two buttons. Both keep the focus while the service has not answered."""
    question = DECK["contact.clear-question", ""]
    for state, busy in (("full-delete", None), ("deleting", "true")):
        page.goto(f"{ORIGIN}/panels/{state}/")
        group = page.get_by_role("group", name=question, exact=True)
        buttons = group.get_by_role("button")
        assert buttons.evaluate_all("all => all.map(e => e.dataset.element)") == [
            "contact.clear-confirm",
            "contact.clear-keep",
        ]
        for button in buttons.all():
            assert button.get_attribute("aria-disabled") == busy
            button.focus()
            expect(button).to_be_focused()


def test_AC_app_51_69_wrong_fields(page):
    """AC-app-51 and 69: each wrong field keeps its words and has its line and a 2 pixel outline in the text color."""
    lines = {
        "name": "contact.name-problem",
        "email": "contact.email-problem",
        "message": "contact.message-problem.empty",
    }
    page.goto(f"{ORIGIN}/panels/offline-wrong-field/")
    ink = page.locator("body").evaluate("e => getComputedStyle(e).color")
    for field, key in lines.items():
        item, line = element(page, f"contact.{field}"), element(page, f"contact.{field}-problem")
        assert item.get_attribute("aria-invalid") == "true"
        assert item.input_value() == PANELS["offline-wrong-field"]["values"].get(field, "")
        expect(item).to_have_css("border-top-width", "2px")
        expect(item).to_have_css("border-top-color", ink)
        assert line.text_content() == DECK[key, ""]
        expect(line).to_have_css("font-weight", "600")
    page.goto(f"{ORIGIN}/panels/offline/")
    for field in lines:
        item = element(page, f"contact.{field}")
        assert item.get_attribute("aria-invalid") is None
        expect(item).to_have_css("border-top-width", "1px")


def test_AC_app_69_refused_page(page):
    """AC-app-69, UC-05.b: without scripts the refused page opens on the field to fix, or on its line."""
    for reason, values in REFUSALS.items():
        page.goto(f"{ORIGIN}/refusals/{reason}/")
        wrong = None if reason == "sending" else reason.partition("-")[0]
        line = element(page, "contact-failed.reason")
        many = "other" if reason == "message-long" else ""
        assert line.text_content() == DECK[f"contact-failed.reason.{reason}", many].format(count=12)
        expect(element(page, f"contact-failed.{wrong}") if wrong else line).to_be_focused()
        for field, words in values.items():
            item = element(page, f"contact-failed.{field}")
            assert item.input_value() == words, (reason, field)
            assert item.get_attribute("aria-invalid") == ("true" if field == wrong else None), (reason, field)
            expect(item).to_have_accessible_description(line.text_content() if field == wrong else "")


def test_AC_UC_05_native_form(page):
    """AC-UC-05-a-01 and AC-app-50: the browser's own check holds a wrong form, and Send posts only the form's fields."""
    sent = []
    page.on("request", lambda request: sent.append(request) if request.method == "POST" else None)
    page.goto(f"{ORIGIN}/panels/offline-no-script/")
    fields = {field: element(page, f"contact.{field}") for field in ("name", "email", "message")}
    values = {"name": "Sam Example", "email": "sam@example.com", "message": "Two people.\nOn laptops."}
    send = element(page, "contact.send")
    for field in fields.values():
        field.fill("")
    for field, typed in (("name", ""), ("email", "sam.example"), ("message", "")):
        fields[field].fill(typed)
        send.click()
        expect(fields[field]).to_be_focused()
        assert not sent
        fields[field].fill(values[field])
    send.click()
    expect(page).to_have_title("Received")
    (request,) = sent
    assert urlsplit(request.url).path == "/api/contact"
    # HTML sends each line break of a field as two characters.
    posted = values | {"message": "Two people.\r\nOn laptops.", "website": ""}
    assert dict(parse_qsl(request.post_data, keep_blank_values=True)) == posted


def test_AC_app_50_autofill(page):
    """AC-app-50: name and email say what they are for, and no autofill or keyboard reaches the robot's field."""
    page.goto(f"{ORIGIN}/panels/offline/")
    purposes = {"name": ("name", "text"), "email": ("email", "email"), "trap": ("off", "text")}
    for field, purpose in purposes.items():
        item = element(page, f"contact.{field}")
        assert item.evaluate("e => [e.getAttribute('autocomplete'), e.type]") == list(purpose)
    trap = element(page, "contact.trap")
    assert trap.evaluate("e => [e.tabIndex, e.getAttribute('aria-hidden')]") == [-1, "true"]


DOTS = """(e, at) => {
  const dots = [...e.querySelectorAll(".writing-dots i")];
  const run = dots.flatMap(dot => dot.getAnimations());
  for (const animation of run) { animation.pause(); animation.currentTime = at; }
  return { runs: run.length, inks: dots.map(dot => Number(getComputedStyle(dot).opacity).toFixed(2)) };
}"""


def test_AC_app_29_writing_dots(engine, parts):
    """AC-app-29: each dot starts 200 ms after the one before, and after 4 rounds of 1.2 s all rest at full ink."""
    for motion, times in (
        ("no-preference", {200: (3, True), 4700: (3, True), 5600: (3, False)}),
        ("reduce", {at: (None, False) for at in (0, 300, 700, 5600)}),
    ):
        with engine.new_context(reduced_motion=motion) as context:
            context.route("**/*", answer(parts))
            page = context.new_page()
            page.goto(f"{ORIGIN}/panels/full-writing/")
            writing = element(page, "contact.writing")
            if motion == "no-preference":
                # One dot's reading comes back in the next dot a step later.
                early, late = writing.evaluate(DOTS, 300)["inks"], writing.evaluate(DOTS, 500)["inks"]
                assert early[0] == late[1] != late[0]
            for at, (runs, moving) in times.items():
                now = writing.evaluate(DOTS, at)
                assert runs in (None, now["runs"]), (motion, at)
                assert (now["inks"] != ["1.00"] * 3) == moving, (motion, at, now)


def test_AC_app_72_forced_colors(engine, parts):
    """AC-app-72: in a contrast theme the visitor's messages keep a border and the dots take the system ink."""
    if engine.browser_type.name == "webkit":
        pytest.skip("Safari has no contrast themes")
    with engine.new_context(forced_colors="active", reduced_motion="reduce") as context:
        context.route("**/*", answer(parts))
        page = context.new_page()
        page.goto(f"{ORIGIN}/panels/full-writing/")
        ink, ground = page.evaluate("""() => {
              const probe = document.body.appendChild(document.createElement("i"));
              return ["CanvasText", "Canvas"].map(name => {
                probe.style.color = name;
                return getComputedStyle(probe).color;
              });
            }""")
        assert ink != ground
        sent = page.locator(".message.visitor").first
        expect(sent).to_have_css("border-top-style", "solid")
        expect(sent).to_have_css("border-top-color", ink)
        for dot in page.locator(".writing-dots i").all():
            expect(dot).to_have_css("background-color", ink)


def test_AC_app_69_78_131_typed_words_return(engine, staged):
    """Every order of up to three hostile pieces comes back from each field and message exactly as it was typed."""
    page = engine.new_page()
    page.set_content((staged / "typed/index.html").read_text())
    rows = page.locator("section").evaluate_all(
        """all => all.map(e => [...e.querySelectorAll("input, textarea")].map(field => field.value)
          .concat(e.querySelector(".message p").textContent, e.querySelectorAll("*").length))"""
    )
    page.close()
    assert len(components.TYPED) == 12 + 12**2 + 12**3
    parts = rows[0][-1]
    for text, row in zip(components.TYPED, rows, strict=True):
        # A field of one line holds no line break in any browser.
        assert row == [text.replace("\n", ""), text, text, text, parts], repr(text)


def test_AC_app_131_length_counts(engine, staged):
    """Characters typed and characters left or too many always add up to the limit of the message format."""
    page = engine.new_page()
    page.set_content((staged / "drafts/index.html").read_text())
    rows = page.locator("section").evaluate_all("""all => all.map(e => {
          const [chat, form] = e.querySelectorAll("textarea");
          const line = name => e.querySelector(`[data-element="contact.${name}"]`)?.textContent ?? "";
          return [line("chat-length"), chat.getAttribute("aria-invalid"), line("message-problem"), form.value];
        })""")
    page.close()
    for draft, row in zip(components.DRAFTS, rows, strict=True):
        # The format's readers count as JavaScript and Kotlin do, in units of two bytes.
        left = components.LIMIT - len(draft.encode("utf-16-le")) // 2
        count, unit = f"{abs(left):,}", "character" if abs(left) == 1 else "characters"
        if left < 0:
            expected = [f"{count} {unit} too many.", "true", f"Shorten your message by {count} {unit}."]
        else:
            expected = [f"{count} {unit} left." if left <= 200 else "", None, "Write a message."]
        assert row == [*expected, draft], len(draft)


def test_AC_app_142_no_ink(page):
    """AC-app-142: the robot's field and the spoken line take no room, not even a gap."""
    page.goto(f"{ORIGIN}/panels/offline/")
    box = page.locator("main > div").bounding_box()
    for name in ("contact.trap", "contact.spoken"):
        item = element(page, name)
        assert item.count() == 1
        item.evaluate("e => e.remove()")
        assert page.locator("main > div").bounding_box() == box, name
