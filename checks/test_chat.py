"""Contact, UC-15 and UC-16. Use the launch build of the real route, never a public endpoint."""

from contextlib import contextmanager
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from itertools import combinations
import json
import os
from time import monotonic
import re
import subprocess
from threading import Event, Thread

from playwright.sync_api import expect
import pytest

from checks import build, components, policy
from checks.local import ORIGIN, serve
from checks.runtime import isolated
from checks.test_contact_parts import tab
from checks.test_form import DECK, element
from checks.test_information import check_privacy
from checks.test_search import Head
from checks.toolchain import ASTRO

URL = ORIGIN + "/contact/"
LOG = components.fixture("conversation")
START, QUESTION, DRAFT = (LOG[i][1] for i in (1, 2, 3))
DELIVERY = {"echoed": START, "written": LOG[5][1], "never": LOG[7][1]}
FORM = components.fixture("contact.offline-not-sent")["form"]
NOW = datetime(2026, 12, 29, 14, 4, tzinfo=timezone.utc)


def words(key, **fields):
    return DECK["contact." + key, ""].format(**fields)


@pytest.fixture(scope="session")
def launch_build(tmp_path_factory):
    root = tmp_path_factory.mktemp("chat")
    subprocess.run(
        [*ASTRO, "build", "--outDir", root], env={**os.environ, "CARTHAS_CHAT": "enabled"}, check=True
    )
    build.require_inventory(root)
    return root


@pytest.fixture(scope="session")
def launched(launch_build):
    html = (launch_build / "contact/index.html").read_bytes()
    header = (
        (launch_build / "_headers").read_text().split("/contact/\n")[1].split("Policy: ")[1].splitlines()[0]
    )
    return html, header


@pytest.mark.parametrize("screen", ["contact", "privacy"])
def test_AC_app_80_chat_description(launch_build, screen):
    """AC-app-80, and the owner's choice: search results offer the chat only in the build that opens it."""
    key = f"{screen}.screen.description"
    shown = {build.DIST: DECK[key, ""], launch_build: DECK[key + "-with-chat", ""]}
    assert ["chat" in text for text in shown.values()] == [False, True]
    for root, text in shown.items():
        values = Head(f"{screen}/index.html", root).values
        assert values["description"] == values["og:description"] == [text]


def test_AC_app_36_launch(launched):
    """The independent form and the guide each need their own approved script, only on Contact."""
    html, header = launched
    expected = policy.approved_head("contact")
    expected["script"].insert(1, subprocess.check_output(["node", "site/form-script.ts", "chat"]).decode())
    policy.validate(html, header, expected)


def test_AC_UC_09_main_01_with_chat(engine, launch_build):
    """AC-UC-09-main-01 and AC-app-11: the build that opens the chat adds its part, and no AI, to Privacy."""
    page = engine.new_page(java_script_enabled=False)
    page.route("**/*", lambda route: route.fulfill(path=launch_build / "privacy/index.html"))
    page.goto(ORIGIN + "/privacy/")
    check_privacy(page, ("visits", "form", "chat"))
    page.close()


def welcome(last=0, history="first", waiting=False):
    return dict(kind="welcome", v=1, last=last, history=history, answered_by="ai-agent", waiting=waiting)


def events(*items, more=False):
    return dict(kind="visitor-events", items=items, more=more)


def message(n, text, author="ai-agent", identifier=None):
    at = int(NOW.timestamp() * 1000) + (n - 1) * 60_000
    data = dict(n=n, id=identifier or f"m{n}", by=author, text=text, at=at)
    return dict(n=n, event="message", message=data)


class Contact:
    def __init__(self, page, reply=None, *, staged=False):
        self.page = page
        self.requests = []
        self.reply = reply
        self.lines = self.el("spoken").locator("p")
        self.box = self.el("chat-message")
        self.rows = self.el("messages").get_by_role("listitem")
        self.form = self.el("message")
        page.route_web_socket(ORIGIN.replace("https:", "wss:") + "/api/chat", self.accept)
        if len(page.context.pages) == 1:
            page.clock.install(time=NOW.replace(minute=3))
            page.clock.pause_at(NOW)
        page.goto(URL + ("#prerender" if staged else ""))
        if not staged:
            self.wait_requests(1)

    def wait_requests(self, count):
        # Web Locks and the socket route run outside the browser clock. Pump protocol events before advancing it.
        end = monotonic() + 3
        while len(self.requests) < count and monotonic() < end:
            self.page.title()
        assert len(self.requests) == count, [r["kind"] for r in self.requests]

    def el(self, name):
        return element(self.page, "contact." + name)

    def accept(self, socket):
        self.socket = socket

        def receive(data):
            frame = json.loads(data)
            self.requests.append(frame)
            if self.reply:
                for response in self.reply(frame):
                    socket.send(json.dumps(response))

        socket.on_message(receive)

    def answer(self, *frames):
        for frame in frames:
            self.socket.send(json.dumps(frame))
        self.page.clock.run_for(1)

    def tick(self, ms):
        self.page.clock.run_for(ms)

    def send(self, text=START):
        self.box.fill(text)
        self.box.press("Enter")

    def ask(self):
        self.el("clear-chat").click()
        expect(self.el("clear-keep")).to_be_focused()

    def confirm(self):
        self.ask()
        before = len(self.requests)
        self.el("clear-confirm").click()
        self.wait_requests(before + 1)
        expect(self.el("clear-confirm")).to_be_focused()
        expect(self.el("clear-keep")).to_have_attribute("aria-disabled", "true")

    def full(self):
        self.answer(welcome(2), events(message(1, START, "visitor"), message(2, QUESTION)))
        expect(self.rows).to_have_count(3)


@contextmanager
def opened(engine, launched, *, scripts=True, blocked=False, **options):
    html, header = launched
    if blocked:
        chat = subprocess.check_output(["node", "site/form-script.ts", "chat"])
        html = html.replace(chat, b"")
    with engine.new_context(
        java_script_enabled=scripts, reduced_motion="reduce", timezone_id="UTC", **options
    ) as context:
        faults = []
        context.on("weberror", lambda error: faults.append(error.error))
        context.route("**/*", serve)
        context.route(
            URL,
            lambda route: route.fulfill(
                body=html, content_type="text/html", headers={"Content-Security-Policy": header}
            ),
        )
        yield context
        assert not faults


@pytest.fixture
def site(engine, launched):
    with opened(engine, launched) as context:
        yield context


@pytest.fixture
def chat(site):
    view = Contact(site.new_page())
    expect(view.box).to_be_visible()
    return view


@pytest.fixture
def service():
    """The local service reads only visitor frames and commands from this test. EOF closes all its sockets."""
    with subprocess.Popen(
        ["node", "checks/chat-browser.ts"],
        env=isolated(),
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    ) as child:

        def exchange(command):
            print(json.dumps(command), file=child.stdin, flush=True)
            return json.loads(child.stdout.readline())

        try:
            yield exchange
        finally:
            child.stdin.close()
            assert child.wait(timeout=15) == 0


@pytest.mark.parametrize("reply", [True, False])
def test_AC_UC_15_main_01(site, service, reply):
    """Real guide, optional contact and independent confirmation. No summary or private mail on the page."""
    chat = Contact(site.new_page(), service)
    expect(chat.el("agent-note")).to_have_text(words("agent-note"))
    expect(chat.rows.first).to_contain_text(words("messages.greeting"))
    turns = [row[1] for row in LOG if row[0] == "you"]
    if not reply:
        turns = ["Something else", START, "Sam", DRAFT, "skip", "skip", "change 4", "skip", "yes"]
    for index, text in enumerate(turns, 1):
        chat.send(text)
        expect(chat.rows).to_have_count(1 + 2 * index)
        expect(chat.el("writing")).to_have_count(0)
        if index == len(turns) - 1:
            expect(chat.rows.last).to_contain_text(words("messages.q20"))
        elif reply and index < len(turns) - 1:
            expect(chat.rows.last).to_contain_text(LOG[index * 2][1])
    expect(chat.rows.last).to_contain_text(
        words("messages.thanks" if reply else "messages.thanks-no-address")
    )
    start, answers = service("letters")
    assert START not in start["text"] and START in answers["text"]
    assert (DRAFT in answers["text"]) == reply
    assert (turns[-2] in answers["text"]) == reply
    assert words("messages.q20") not in answers["text"]
    assert [r["kind"] for r in chat.requests] == ["hello"] + ["say"] * len(turns)


def test_AC_UC_16_c_dropped(site, service):
    """Restore before the first message, then request erasure. Missing live state is not erasure."""
    chat = Contact(site.new_page(), service)
    chat.send()
    expect(chat.rows.last).to_contain_text(QUESTION)
    assert service("restore")
    chat.reply = None
    chat.confirm()
    expect(chat.el("clear-confirm")).to_have_attribute("aria-disabled", "true")
    chat.tick(10_000)
    expect(chat.el("offline")).to_be_focused()
    delete = chat.requests[-1]
    assert delete["kind"] == "delete"
    old = chat.requests[0]["key"]
    dropped = []

    def retry(request):
        result = service(request)
        dropped.extend(result)
        return result

    chat.reply = retry
    chat.page.reload()
    chat.wait_requests(5)
    expect(chat.box).not_to_be_visible()
    expect(chat.form).to_be_visible()
    expect(chat.lines).to_have_text([words("offline")])
    chat.tick(10_000)
    expect(chat.form).to_be_visible()
    assert dropped == [{"kind": "offline", "forget": False}]
    assert chat.requests[-2]["key"] == old and chat.requests[-1] == delete
    expect(chat.lines).to_have_count(0)
    assert service("remove")["kind"] == "done"
    chat.tick(15_000)
    chat.wait_requests(7)
    expect(chat.form).to_be_visible()
    assert chat.requests[-2]["key"] == old and chat.requests[-1] == delete
    assert dropped[-1] == {"kind": "offline", "forget": True}
    chat.tick(60_000)
    assert len(dropped) == 2 and not chat.lines.count()
    chat.reply = service
    chat.page.reload()
    chat.wait_requests(8)
    expect(chat.rows).to_have_count(1)
    assert chat.requests[-1]["key"] != old


def test_AC_UC_01_main_01_chat(site):
    """AC-UC-01-main-01 with chat available: three clicks from Home open it. Back returns to the case."""
    page = site.new_page()
    page.route_web_socket(
        ORIGIN.replace("https:", "wss:") + "/api/chat",
        lambda socket: socket.on_message(lambda _: socket.send(json.dumps(welcome()))),
    )
    page.goto(ORIGIN)
    for name in ("home.see-our-work", "work.project-case-study", "case-study.get-started"):
        element(page, name).click()
    expect(page).to_have_url(URL)
    expect(element(page, "contact.chat-message")).to_be_visible()
    expect(element(page, "contact.send")).not_to_be_visible()
    page.go_back()
    expect(element(page, "case-study.get-started")).to_be_visible()


def test_AC_contact_loading_03_04(chat):
    """AC-contact-empty-02, full-26/27, UC-15.g/k: queue without a claim of receipt, transfer unsent words."""
    for elapsed in [0, 300, 2700]:
        chat.tick(elapsed)
        expect(chat.box).to_have_accessible_description(words("agent-note"))
        expect(chat.rows).to_have_count(1)
        assert not chat.lines.count()
    assert [r["kind"] for r in chat.requests] == ["hello"]
    chat.box.press("Enter")
    chat.box.fill(START)
    chat.box.press("Shift+Enter")
    expect(chat.box).to_have_value(START + "\n")
    chat.el("chat-send").click()
    chat.box.press("Enter")
    expect(chat.box).to_be_focused()
    expect(chat.box).to_have_value("")
    expect(chat.lines).to_have_text([words("spoken.sent")])
    chat.box.fill(DRAFT)
    chat.tick(1999)
    expect(chat.rows).to_have_count(2)
    chat.tick(1)
    expect(chat.form).to_be_focused()
    expect(chat.form).to_have_value(START + "\n\n" + DRAFT)
    expect(chat.form).to_have_accessible_description(words("offline") + " " + words("prompts"))
    expect(chat.lines).to_have_text([words("spoken.sent")])
    assert len(chat.requests) == 1


def test_AC_contact_full_writing_03(chat):
    """AC-contact-full-22/31: only complete answers, never a second echo or partial speech."""
    spoken = words("spoken.answer", who=words("messages.agent"), text=QUESTION)
    for i, delay in enumerate((3000, 8000, 17000)):
        chat.send()
        if not i:
            chat.answer(welcome())
        expect(chat.box).to_be_focused()
        chat.wait_requests(i + 2)
        said = chat.requests[-1]
        assert said["kind"] == "say" and said["text"] == START
        echo = message(2 * i + 1, START, "visitor", said["id"])
        answer = message(2 * i + 2, QUESTION)
        chat.answer(events(echo), dict(kind="writing", id=answer["message"]["id"]))
        expect(chat.el("writing").locator("i")).to_have_count(3)
        writing = chat.lines.filter(has_text=words("writing"))
        if i:
            chat.tick(4998)
            expect(writing).to_have_count(0)
            chat.tick(1)
            expect(writing).to_have_count(1)
            chat.tick(delay - 4999)
        else:
            chat.tick(delay)
        expect(writing).to_have_count(1 if i else 0)
        chat.answer(events(echo, answer), events(answer))
        expect(chat.rows).to_have_count(2 * i + 3)
        expect(chat.rows.last).to_contain_text(QUESTION)
        expect(chat.lines.filter(has_text=spoken)).to_have_count(1)
        chat.tick(10_000)
        expect(chat.lines).to_have_count(0)
    expect(chat.el("messages").get_by_role("list", name=words("messages"))).to_have_count(1)
    expect(chat.page.get_by_role("log")).to_have_count(1)
    assert all(len(r["id"]) for r in chat.requests[1:]) and len(chat.requests) == 4


def test_AC_contact_full_24_25(chat):
    """Overlap, unacknowledged Send, quiet retries, and history replacement on restore."""
    chat.full()
    expect(chat.lines).to_have_text([words("spoken.earlier")])
    chat.send(DRAFT)
    chat.wait_requests(2)
    said = chat.requests[-1]
    chat.box.fill(FORM["message"])
    chat.socket.close()
    for index, delay in enumerate([1000, 1000, 2000, 3000], 1):
        chat.tick(delay)
        chat.wait_requests(index + 2)
        assert chat.requests[-1] == chat.requests[0] | {"after": 2, "history": "first"}
    chat.answer(welcome(2), events(message(2, QUESTION)))
    chat.wait_requests(7)
    assert chat.requests[-1] == said
    expect(chat.lines).to_have_text([words("spoken.earlier"), words("spoken.sent")])
    chat.answer(events(message(3, DRAFT, "visitor", said["id"]), message(4, LOG[4][1])))
    expect(chat.rows).to_have_count(5)
    chat.socket.close()
    chat.tick(1000)
    chat.wait_requests(8)
    chat.answer(welcome(1, "restored"), events(message(1, START, "visitor")))
    expect(chat.rows).to_have_count(2)
    expect(chat.box).to_have_value(FORM["message"])
    expect(chat.lines).to_have_count(0)


@pytest.mark.parametrize("focus", ["messages", "chat-message", "chat-send", "title"])
def test_AC_contact_full_26_29(chat, focus):
    """AC-contact-offline-10/11: ten visible seconds, then the back line before the original author's reply."""
    chat.full()
    chat.box.fill(DRAFT)
    chat.el(focus).focus()
    place = chat.page.locator(".contact-panel").bounding_box()
    chat.socket.close()
    for count, elapsed in enumerate([1000, 1000, 2000, 3000], 2):
        chat.tick(elapsed)
        chat.wait_requests(count)
    chat.tick(2999)
    expect(chat.box).to_be_visible()
    chat.tick(1)
    expected = {"messages": "offline", "title": "title"}.get(focus, "message")
    expect(chat.el(expected)).to_be_focused()
    expect(chat.form).to_have_value(DRAFT)
    assert chat.page.locator(".contact-panel").bounding_box() == place
    expect(chat.lines).to_have_count(int(focus == "title"))
    chat.tick(15_000)
    chat.wait_requests(6)
    chat.answer(welcome(3), events(message(3, QUESTION, "answerer")))
    expect(chat.box).to_have_value(DRAFT)
    expect(chat.el("title") if focus == "title" else chat.box).to_be_focused()
    if focus != "title":
        expect(chat.lines).to_have_count(0)
        chat.tick(700)
    expect(chat.lines).to_have_text(
        [words("spoken.back"), words("spoken.answer", who=DECK["about.name", ""], text=QUESTION)]
    )


def test_AC_UC_15_f_silent(chat):
    """Do not put accepted words in the form or return to waiting dots after twenty seconds."""
    chat.answer(welcome())
    chat.send()
    chat.wait_requests(2)
    chat.answer(events(message(1, START, "visitor", chat.requests[-1]["id"])))
    chat.box.fill(DRAFT)
    chat.tick(19_998)
    expect(chat.box).to_be_visible()
    chat.tick(1)
    expect(chat.form).to_have_value(DRAFT)
    chat.tick(15_000)
    chat.wait_requests(3)
    chat.answer(welcome(1, waiting=True))
    expect(chat.form).to_be_visible()
    chat.tick(30_000)
    chat.wait_requests(4)
    chat.answer(welcome(2), events(message(2, QUESTION)))
    expect(chat.rows.last).to_contain_text(QUESTION)
    expect(chat.box).to_have_value(DRAFT)


def test_AC_contact_long_data_03(chat):
    """Rested count, singular forms, no truncation and no over-limit Send."""
    chat.answer(welcome())
    for size in (3799, 3800, 3850, 3999, 4000, 4001, 4010):
        draft = components.fixture("contact.long-data")["draft"].ljust(size, "x")[:size]
        chat.box.fill(draft)
        chat.tick(999)
        if size == 3799:
            expect(chat.el("chat-length")).to_have_count(0)
            continue
        count = abs(4000 - size)
        direction = "over" if size > 4000 else "left"
        text = DECK[f"contact.chat-length.{direction}", "one" if count == 1 else "other"].format(count=count)
        expect(chat.lines.filter(has_text=re.compile("^" + re.escape(text) + "$"))).to_have_count(0)
        chat.tick(1)
        expect(chat.lines.last).to_have_text(text)
        expect(chat.el("chat-length")).to_have_text(text)
        if size > 4000:
            chat.el("chat-send").click()
            expect(chat.box).to_have_attribute("aria-invalid", "true")
            expect(chat.box).to_be_focused()
            expect(chat.box).to_have_value(draft)
            assert len(chat.requests) == 1


def test_AC_contact_full_delete_05_08(site, chat):
    """A receipt in the other tab settles both, and duplicates cannot clear a newer chat."""
    chat.full()
    chat.box.fill(DRAFT)
    for key in ("Escape", "Enter"):
        chat.ask()
        expect(chat.page.get_by_role("group")).to_have_accessible_name(words("clear-question"))
        chat.page.keyboard.press(key)
        expect(chat.el("clear-chat")).to_be_focused()
        expect(chat.box).to_have_value(DRAFT)
    other = Contact(site.new_page())
    other.full()
    chat.confirm()
    chat.page.keyboard.press("Escape")
    chat.page.keyboard.press("Enter")
    expect(other.el("chat-send")).to_have_attribute("aria-disabled", "true")
    delete = chat.requests[-1]
    assert chat.requests[0] == other.requests[0] and delete["kind"] == "delete"
    assert len(chat.requests) == 2
    for page in (chat, other):
        expect(page.rows).to_have_count(3)
        expect(page.lines).to_have_text([words("spoken.earlier")])
    receipt = dict(kind="done", call=delete["call"])
    other.answer(receipt, receipt)
    for page in (chat, other):
        expect(page.rows).to_have_count(1)
        page.wait_requests(3)
        assert page.requests[-1]["key"] != chat.requests[0]["key"]
    expect(chat.box).to_be_focused()
    expect(chat.lines).to_have_count(0)
    chat.tick(700)
    for page in (chat, other):
        page.answer(receipt)
        expect(page.lines).to_have_text([words("spoken.deleted")])
    assert chat.requests[-1] == other.requests[-1]


@pytest.mark.parametrize("requester", [True, False])
def test_AC_contact_full_delete_09(site, chat, requester):
    """Deliberate entry, including empty entry, survives a delayed receipt, whichever tab requested it."""
    other = Contact(site.new_page())
    for page in (chat, other):
        page.full()
    chat.confirm()
    expect(other.el("chat-send")).to_have_attribute("aria-disabled", "true")
    delete = chat.requests[-1]
    chat.tick(9999)
    expect(chat.el("clear-confirm")).to_be_focused()
    chat.tick(1)
    for page in (chat, other):
        expect(page.form).to_be_visible()
    expect(chat.el("offline")).to_be_focused()
    held, first = (chat, other) if requester else (other, chat)
    held.el("name").focus()
    if requester:
        held.form.fill(DRAFT)
        held.form.press("Shift+Home")
    first.tick(15_000)
    first.wait_requests(4)
    assert first.requests[-2]["kind"] == "hello" and first.requests[-1] == delete
    first.answer(welcome(1), events(message(1, START)), dict(kind="done", call="wrong"))
    expect(first.form).to_be_visible()
    first.answer(dict(kind="done", call=delete["call"]))
    expect(first.rows).to_have_count(1)
    first.tick(700)
    expect(first.lines).to_have_text([words("spoken.deleted")])
    held.tick(15_000)
    expect(held.form if requester else held.el("name")).to_be_focused()
    if requester:
        held.form.press("Backspace")
    expect(held.form).to_have_value("")
    expect(held.lines).to_have_count(0)
    assert held.requests[-1] == delete


def test_AC_contact_offline_no_script_02(engine, launched):
    """Native form immediately without scripts; with only chat blocked, fallback after five seconds."""
    for scripts in (False, True):
        with opened(engine, launched, scripts=scripts, blocked=scripts) as context:
            page = context.new_page()
            page.goto(URL)
            message = element(page, "contact.message")
            if scripts:
                expect(message).not_to_be_visible()
            expect(message).to_be_visible(timeout=7000)
            expect(element(page, "contact.offline")).to_have_count(1)
            assert element(page, "contact.offline").is_visible() == scripts
            hints = [words("prompts")]
            if scripts:
                hints.insert(0, words("offline"))
            expect(message).to_have_accessible_description(" ".join(hints))
            assert not element(page, "contact.chat-message").is_visible()
            expect(element(page, "contact.email-address")).to_be_visible()


@pytest.fixture(scope="session")
def lifecycle(tmp_path_factory):
    folder = tmp_path_factory.mktemp("lifecycle")
    subprocess.run(
        ["tsc", "--target", "es2022", "--strict", "--outDir", folder, "checks/browser/contact.ts"], check=True
    )
    return folder / "contact.js"


def test_AC_contact_full_joined_03(site, lifecycle):
    """AC-app-119 and AC-contact-full-30: no speculative chat, hidden speech or guide after Join."""
    site.add_init_script(path=lifecycle)
    page = site.new_page()
    chat = Contact(page, staged=True)
    title = page.title()

    def change(state):
        page.goto(URL + state)
        expect(page.locator("html")).to_have_attribute("data-lifecycle", state)

    chat.tick(10_000)
    assert not chat.requests
    change("#activate")
    chat.wait_requests(1)
    chat.answer(welcome())
    chat.send()
    chat.wait_requests(2)
    chat.answer(events(message(1, START, "visitor", chat.requests[-1]["id"])))
    change("#away")
    chat.tick(5000)
    expect(chat.lines).to_have_text([words("spoken.sent")])
    chat.answer(events(dict(n=2, event="joined")))
    person = DECK["about.name", ""]
    expect(page).to_have_title(words("joined.tab-title", person=person))
    expect(chat.box).to_have_accessible_description(words("agent-note.later"))
    expect(chat.el("writing")).to_have_count(0)
    chat.tick(20_000)
    expect(chat.lines).to_have_count(0)
    change("#here")
    expect(page).to_have_title(title)
    expect(chat.lines).to_have_text([words("joined.joined", person=person)])
    chat.tick(20_000)
    expect(chat.lines).to_have_count(0)
    chat.send(DRAFT)
    chat.wait_requests(3)
    reply = components.fixture("contact.full-joined")["person"]
    chat.answer(
        events(
            message(3, DRAFT, "visitor", chat.requests[-1]["id"]),
            message(4, reply, "answerer"),
            dict(n=5, event="left"),
        )
    )
    expect(chat.lines).to_have_text(
        [
            words("spoken.sent"),
            words("spoken.answer", who=person, text=reply),
            words("joined.left", person=person),
        ]
    )
    change("#away")
    chat.socket.close()
    chat.tick(20_000)
    change("#here")
    expect(chat.box).to_be_visible()
    chat.tick(1000)
    chat.wait_requests(4)
    assert chat.requests[-1]["after"] == 5

    # AC-contact-offline-06: validation must keep both hints even when activation followed page load.
    chat.answer(dict(kind="offline", forget=False))
    hints = words("offline") + " " + words("prompts")
    chat.el("send").click()
    expect(chat.form).to_have_accessible_description(words("message-problem.empty") + " " + hints)
    chat.form.fill(DRAFT)
    chat.el("send").click()
    expect(chat.form).to_have_accessible_description(hints)


def test_AC_UC_16_c_expired(chat):
    """Only the old call's verified absence permits a fresh, silent visit. No claim about the initiator."""
    chat.full()
    chat.confirm()
    delete = chat.requests[-1]
    chat.tick(10_000)
    chat.page.reload()
    chat.wait_requests(4)
    assert chat.requests[-1] == delete
    expect(chat.rows).to_have_count(0)
    chat.answer(dict(kind="refused", why="deleted", call="wrong"))
    assert len(chat.requests) == 4
    expect(chat.rows).to_have_count(0)
    chat.answer(dict(kind="refused", why="deleted", call=delete["call"]))
    chat.wait_requests(5)
    assert chat.requests[-1]["key"] != chat.requests[0]["key"]
    expect(chat.rows).to_have_count(1)
    chat.tick(700)
    expect(chat.lines).to_have_count(0)


@pytest.mark.parametrize("owner", [True, False])
def test_AC_UC_15_n_lost_echo(site, chat, owner):
    """UC-15.n / UC-16.c: erasure retires an automatic copy, never the visitor's own form or draft."""
    held = Contact(site.new_page())
    copied = START + "\n" + DRAFT
    for page in (chat, held):
        page.answer(welcome())
        page.send()
        page.wait_requests(2)
        assert page.requests[-1]["text"] == START
        page.box.fill(DRAFT)
    chat.tick(20_000)
    for page in (chat, held):
        expect(page.form).to_have_value(copied)
    held.form.click()
    held.form.press("ControlOrMeta+a")
    if owner:
        chat.tick(15_000)
        chat.wait_requests(3)
        chat.answer(dict(kind="offline", forget=True))
    else:
        peer = Contact(site.new_page())
        peer.full()
        peer.confirm()
        peer.answer(dict(kind="refused", why="deleted", call=peer.requests[-1]["call"]))
    for page in (chat, held):
        expect(page.el("clear-chat")).to_have_count(0)
        expect(page.form).to_be_focused()
        expect(page.lines).to_have_count(0)
    expect(held.form).to_have_value(copied)
    held.form.press("Backspace")
    expect(held.form).to_have_value("")
    expect(chat.form).to_have_value(DRAFT)


@pytest.mark.parametrize("look", ["chat", "form"])
@pytest.mark.parametrize(
    "delivery",
    [states for size in range(4) for states in combinations(DELIVERY, size)],
    ids=lambda states: "+".join(states) or "draft",
)
def test_AC_UC_15_n_never_sent(chat, delivery, look):
    """UC-15.n: owner erasure keeps only messages the page never wrote to a connection."""
    written = [state for state in delivery if state != "never"]
    if written:
        chat.answer(welcome())
        for n, state in enumerate(written, 1):
            chat.send(DELIVERY[state])
            chat.wait_requests(n + 1)
            if state == "echoed":
                chat.answer(events(message(n, DELIVERY[state], "visitor", chat.requests[-1]["id"])))
        chat.socket.close()
        chat.tick(1000)
        chat.wait_requests(len(written) + 2)
    if "never" in delivery:
        chat.send(DELIVERY["never"])
    chat.box.fill(DRAFT)
    if look == "form":
        for delay in [1000, 2000, 3000] if written else []:
            count = len(chat.requests)
            chat.tick(delay)
            chat.wait_requests(count + 1)
        chat.tick(3000 if written else 5000)
        unsent = [DELIVERY[state] for state in delivery if state != "echoed"]
        expect(chat.form).to_have_value("\n".join([*unsent, DRAFT]))
        count = len(chat.requests)
        chat.tick(15_000)
        chat.wait_requests(count + 1)
    chat.answer(dict(kind="offline", forget=True))
    expect(chat.el("clear-chat")).to_have_count(0)
    expect(chat.form).to_have_value("\n".join([DELIVERY["never"]] * ("never" in delivery) + [DRAFT]))
    expect(chat.form).to_be_focused()
    expect(chat.lines).to_have_count(0)
    said = [request["text"] for request in chat.requests if request["kind"] == "say"]
    assert said == [DELIVERY[state] for state in written]


def test_AC_UC_15_n_never_sent_deleted(chat):
    """message-format.md, A visitor's deletion, 4: the visitor's own request covers a queued message."""
    chat.send()
    chat.box.fill(DRAFT)
    chat.ask()
    chat.el("clear-confirm").click()
    chat.wait_requests(3)
    assert [request["kind"] for request in chat.requests] == ["hello", "hello", "delete"]
    chat.answer(dict(kind="offline", forget=True))
    expect(chat.form).to_have_value(DRAFT)
    expect(chat.el("offline")).to_be_focused()


def test_AC_UC_15_n_owner(site, chat):
    """Even a disconnected peer must retire its old key without falsely announcing visitor success."""
    chat.full()
    peer = Contact(site.new_page())
    peer.full()
    peer.socket.close()
    chat.answer(dict(kind="offline", forget=True))
    for page in (chat, peer):
        expect(page.form).to_be_visible()
        expect(page.lines).to_have_text([words("offline")])
    chat.tick(20_000)
    for page in (chat, peer):
        assert len(page.requests) == 1
    peer.page.reload()
    peer.wait_requests(2)
    assert peer.requests[1]["key"] != peer.requests[0]["key"]
    expect(peer.rows).to_have_count(1)


def test_AC_contact_offline_12(chat):
    """Refusal during Send must preserve words, including a later empty field visit and inline form errors."""
    chat.answer(welcome())
    chat.send(START)
    chat.wait_requests(2)
    sent = chat.requests[-1]
    refused = dict(kind="refused", why="too-many", call=sent["id"])
    chat.answer(refused)
    chat.wait_requests(3)
    assert chat.requests[-1] == sent
    chat.answer(refused)
    expect(chat.form).to_have_value(START)
    chat.el("name").focus()
    chat.tick(15_000)
    expect(chat.el("name")).to_be_focused()
    assert len(chat.requests) == 3
    chat.form.fill("")
    chat.el("send").click()
    for field in FORM:
        expect(chat.el(field + "-problem")).to_be_visible()
    expect(chat.el("name")).to_be_focused()
    expect(chat.form).to_have_accessible_description(
        words("message-problem.empty") + " " + words("offline") + " " + words("prompts")
    )


def test_AC_contact_long_data_04(chat, history_probe):
    """AC-contact-full-22/23: preserve the scroll anchor while reading a two-page history."""
    page = chat.page
    page.set_viewport_size({"width": 320, "height": 844})
    history = chat.el("messages")
    data = components.entries("long-data", components.fixture("contact.long-data"))
    items = [
        message(i, row["text"], "visitor" if row["by"] == "visitor" else "ai-agent")
        for i, row in enumerate(data[1:], 1)
    ]
    chat.answer(welcome(199), events(*items[:100], more=True), events(*items[100:]))
    expect(chat.rows).to_have_count(200)
    expect(chat.lines).to_have_text([words("spoken.earlier")])
    chat.box.fill(components.fixture("contact.long-data")["draft"])
    expect(chat.el("chat-length")).to_be_visible()
    page.set_viewport_size({"width": 844, "height": 320})
    page.set_viewport_size({"width": 320, "height": 844})
    history.focus()
    history.scroll_into_view_if_needed()
    # The page's policy refuses an added script tag.
    page.evaluate(history_probe.read_text())
    page.keyboard.down("Home")
    expect(chat.rows.first).to_be_in_viewport()
    page.keyboard.up("Home")
    # The row shows before the scroll ends. Its last steps would count as a jump.
    expect(history).to_have_attribute("data-scroll-end")
    before = chat.rows.first.bounding_box()
    chat.answer(events(message(200, QUESTION)))
    expect(chat.rows).to_have_count(201)
    assert abs(chat.rows.first.bounding_box()["y"] - before["y"]) <= 1
    expect(history).to_be_focused()
    page.keyboard.press(tab(page))
    expect(chat.box).to_be_focused()
    page.keyboard.press(tab(page))
    expect(chat.el("chat-send")).to_be_focused()
    for name in ("clear-chat", "email-address"):
        chat.el(name).scroll_into_view_if_needed()
        expect(chat.el(name)).to_be_in_viewport()


def test_AC_UC_16_main_01(site, service, engine, launched):
    """AC-UC-15-l and UC-16.a/b/e/f/g: Back, reopen, resume, then visit without the old browser key."""
    page = site.new_page()
    page.goto(ORIGIN)
    chat = Contact(page, service)
    chat.send()
    expect(chat.rows.last).to_contain_text(QUESTION)
    chat.el("theme-switch").click()
    expect(chat.rows).to_have_count(3)
    page.go_back()
    expect(page).to_have_url(ORIGIN + "/")
    page.goto(URL)
    expect(chat.rows).to_have_count(3)
    expect(chat.lines).to_have_text([words("spoken.earlier")])
    assert chat.requests[-1] == chat.requests[0]
    records = site.storage_state()["origins"][0]["localStorage"]
    assert all(START not in item["value"] and QUESTION not in item["value"] for item in records)
    chat.send(DRAFT)
    expect(chat.rows.last).to_contain_text(LOG[4][1])
    expect(chat.rows).to_have_count(5)
    page.go_back()
    expect(page).to_have_url(ORIGIN + "/")
    with opened(engine, launched) as separate:
        fresh = Contact(separate.new_page(), service)
        assert fresh.requests[0]["key"] != chat.requests[0]["key"]
        expect(fresh.rows).to_have_count(1)
        expect(fresh.lines).to_have_count(0)


def test_AC_contact_offline_not_sent_01(chat):
    """UC-15.f: a manual refusal opens the independent form, which keeps the draft on failed mail."""
    chat.box.fill(FORM["message"])
    chat.answer(dict(kind="offline", forget=False))
    expect(chat.form).to_have_value(FORM["message"])
    for name in ("name", "email"):
        chat.el(name).fill(FORM[name])
    chat.page.route("**/api/contact", lambda route: route.fulfill(status=503))
    chat.el("send").click()
    expect(chat.el("send-problem")).to_have_text(words("send-problem"))
    expect(chat.lines).to_have_text([words("send-problem")])
    chat.tick(60_000)
    expect(chat.el("send")).to_be_focused()
    for name, value in FORM.items():
        expect(chat.el(name)).to_have_value(value)
    assert len(chat.requests) == 1


def test_AC_UC_15_i_pagehide(site, lifecycle):
    """Only leaving the page signals normal closure to the store, not a fallback or reconnect."""
    site.add_init_script(path=lifecycle)
    chat = Contact(site.new_page())
    chat.full()
    codes = []
    chat.socket.on_close(lambda code, reason: codes.append(code))
    chat.answer(dict(kind="offline", forget=False))
    expect(chat.form).to_be_visible()
    assert codes == [None]
    chat.tick(15_000)
    chat.wait_requests(2)
    chat.answer(welcome(2))
    expect(chat.box).to_be_visible()
    chat.socket.on_close(lambda code, reason: codes.append(code))
    chat.page.goto(URL + "#hide")
    expect(chat.page.locator("html")).to_have_attribute("data-lifecycle", "#hide")
    assert codes == [None, 1000]


def test_AC_app_83_hidden_page(launch_build, launched, chrome_options, tmp_path):
    """AC-app-83: a Contact page drawn behind the scenes asks no service for anything until it is seen, and loads once.

    Chrome holds back a hidden page's socket itself, so the script's own wait is the loading test's to check. Chrome draws no page ahead while a debugger watches, so this one runs alone and the server keeps the record.
    """
    _, header = launched
    seen, drawn, show, connected = [], Event(), Event(), Event()
    rules = '{"prerender":[{"urls":["/contact/"],"eagerness":"immediate"}]}'
    start = f"""<!doctype html><script type="speculationrules">{rules}</script>
<script>fetch("/wait").then(() => location.href = "/contact/")</script>""".encode()

    class Site(SimpleHTTPRequestHandler):
        def __init__(self, *args):
            super().__init__(*args, directory=launch_build)

        def do_GET(self):
            seen.append((self.path, self.headers.get("Sec-Purpose"), show.is_set()))
            if self.path == "/" + build.font_file():
                drawn.set()
            if self.path == "/api/chat":
                connected.set()
            if self.path not in ("/start", "/wait"):
                return super().do_GET()
            if self.path == "/wait":
                show.wait(60)
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.end_headers()
            self.wfile.write(start)

        def end_headers(self):
            if self.path == "/contact/":
                self.send_header("Content-Security-Policy", header)
            super().end_headers()

        def log_message(self, *args):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Site) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        flags = ["--headless=new", "--no-first-run", "--disable-gpu", f"--user-data-dir={tmp_path}"]
        command = [chrome_options["executable_path"], *flags, f"http://localhost:{server.server_port}/start"]
        with subprocess.Popen(command, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) as browser:
            try:
                assert drawn.wait(30)
                # The chat would connect as soon as its page is read, which the font's request follows.
                opened = connected.wait(2)
                show.set()
                assert connected.wait(30)
            finally:
                show.set()
                browser.terminate()
                browser.wait(20)
        server.shutdown()
    assert not opened
    assert [entry for entry in seen if entry[0] == "/contact/"] == [
        ("/contact/", "prefetch;prerender", False)
    ]
    assert [entry[2] for entry in seen if entry[0].startswith("/api/")] == [True]
