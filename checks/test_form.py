"""The form row: the shipped Worker and the built pages on the local runtime, with an inbox that exists only here.

The expected words come from the design tables, never from the site's code.
"""

from contextlib import contextmanager
from html.parser import HTMLParser
from http.client import HTTPConnection
import json
from pathlib import Path
import re
import subprocess
import tomllib

from playwright.sync_api import expect
import pytest

from checks import build, components, edge, inputs, policy
from checks.test_words import example

ROWS = list(inputs.table("copy/en.csv"))
DECK = {(row["key"], row["plural"]): row["text"] for row in ROWS}
OWNER = "owner@example.com"
HELLO = tomllib.loads((inputs.DESIGN / "copy/profile.toml").read_text())["email"]
FORM_ORDER = ("website", "name", "email", "message")
GOOD = {"name": "Sam Example", "email": "sam@example.com", "message": 'Two people.\nOn laptops, "& <b>%name%'}
LETTER = {
    "from": HELLO,
    "to": OWNER,
    "subject": DECK["mail.form.subject", ""],
    "text": f"From: {GOOD['name']} <{GOOD['email']}>\n\n{GOOD['message']}",
    "replyTo": GOOD["email"],
}
SENDING = DECK["contact-failed.reason.sending", ""]
FAILED = DECK["contact.send-problem", ""]


class Service:
    """The local Worker, its mail service and its inbox."""

    def __init__(self, port):
        self.port = port
        self.origin = f"http://127.0.0.1:{port}"
        self.senders = self.round = 0

    def call(self, method, path, body=None, headers=None):
        connection = HTTPConnection("127.0.0.1", self.port, timeout=20)
        try:
            connection.request(method, path, body, headers or {})
            response = connection.getresponse()
            return response.status, {k.lower(): v for k, v in response.getheaders()}, response.read()
        finally:
            connection.close()

    def mail(self, does, *, same_sender=False, same_round=False):
        """Empty the inbox and choose what the mail service does next, for a sender who has sent nothing yet."""
        self.senders += not same_sender
        self.round += not same_round
        control = {"mail": does, "sender": f"198.51.100.{self.senders}", "round": self.round}
        assert self.call("POST", "/test/control", json.dumps(control))[0] == 200

    def received(self):
        return json.loads(self.call("GET", "/test/inbox")[2])

    def post(self, fields, headers=None, *, tail=b""):
        """What a browser without scripts posts: each line break as two characters."""
        values = {"website": ""} | fields
        parts = [
            f'--edge\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{values[name]}\r\n'
            for name in FORM_ORDER
        ]
        body = "".join(parts).replace("\r\n", "\n").replace("\n", "\r\n").encode() + b"--edge--\r\n" + tail
        native = {"Content-Type": "multipart/form-data; boundary=edge", "Sec-Fetch-Site": "same-origin"}
        return self.call("POST", "/api/contact", body, native | (headers or {}))


@contextmanager
def running(root):
    config = tomllib.loads(Path("wrangler.toml").read_text())
    config["main"] = str(Path("checks/worker/form.ts").absolute())
    config["assets"] |= {"directory": str(build.DIST.absolute()), "run_worker_first": ["/api/*", "/test/*"]}
    config["vars"] = {"OWNER_ADDRESS": OWNER}
    (root / "wrangler.json").write_text(json.dumps(config))
    with edge.local_worker(root) as (port, _):
        yield Service(port)


@pytest.fixture(scope="module")
def service(tmp_path_factory, engine):
    # The three browsers together exceed one Worker's daily allowance of 50 accepted messages.
    with running(tmp_path_factory.mktemp(engine.browser_type.name)) as service:
        yield service


@pytest.fixture(scope="module")
def api(tmp_path_factory):
    with running(tmp_path_factory.mktemp("api")) as service:
        yield service


@pytest.fixture(params=[True, False], ids=["scripts", "no-scripts"])
def scripts(request):
    return request.param


@pytest.fixture
def page(engine, service, scripts):
    with opened(engine, service, scripts) as page:
        yield page


@contextmanager
def opened(engine, service, scripts=True):
    with engine.new_context(
        java_script_enabled=scripts, reduced_motion="reduce", base_url=service.origin
    ) as context:
        page = context.new_page()
        refused = []
        # The policy names the rules at the published address, which test_hosting covers. This origin is another.
        rules = f"Refused to load {service.origin}/speculation-rules.json because"

        def note(line):
            if "Security Policy" in line.text and not line.text.startswith(rules):
                refused.append(line.text)

        page.on("console", note)
        page.goto("/contact/")
        yield page
        assert not refused


def element(page, name):
    return page.locator(f'[data-element="{name}"]')


def fill(page, values, screen="contact"):
    for field, value in values.items():
        element(page, f"{screen}.{field}").fill(value)


def holds(page, values, screen="contact"):
    for field, value in values.items():
        expect(element(page, f"{screen}.{field}")).to_have_value(value)


def test_rules():
    """AC-UC-05-h-01, AC-app-132, UC-05.a and b: every order of sends, both limits and both sides of a field."""
    run = subprocess.run(
        ["node", "--test", "--test-reporter=tap", "checks/form.test.ts"],
        capture_output=True,
        text=True,
        timeout=120,
    )
    print(run.stdout)
    assert run.returncode == 0, run.stdout + run.stderr


def test_AC_UC_05_main_sent(page, service):
    """AC-UC-05-main-01, j and k: one mail with the words and the reply address. Reload and Back send nothing."""
    service.mail("accepts")
    fill(page, GOOD)
    element(page, "contact.send").click()
    page.wait_for_url("**/contact/sent/")
    promise = DECK["common.reply-promise", ""]
    expect(element(page, "contact-sent.reply-promise")).to_have_text(promise)
    once = {"inbox": [LETTER], "posts": 1}
    assert service.received() == once
    page.reload()
    expect(element(page, "contact-sent.reply-promise")).to_have_text(promise)
    page.go_back()
    page.wait_for_url("**/contact/")
    expect(element(page, "contact.send")).to_be_visible()
    assert service.received() == once


def test_AC_UC_05_a_wrong_fields(engine, service):
    """AC-UC-05-a-01 with scripts: a line beside each wrong field, focus on the first, and no request."""
    service.mail("accepts")
    limit = components.LIMIT
    lines = {field: DECK[f"contact.{field}-problem", ""] for field in ("name", "email")}
    empty = lines | {"message": DECK["contact.message-problem.empty", ""]}
    with opened(engine, service) as page:
        for values, shown, first in (
            ({"name": " ", "email": "", "message": "\n"}, empty, "name"),
            ({"name": "Sam", "email": "sam.example", "message": "x"}, {"email": lines["email"]}, "email"),
            (
                {"email": "sam@example.com", "message": "x" * (limit + 1)},
                {"message": DECK["contact.message-problem.long", "one"].format(count=1)},
                "message",
            ),
            (
                {"message": "x" * (limit + 1200)},
                {"message": DECK["contact.message-problem.long", "other"].format(count="1,200")},
                "message",
            ),
        ):
            fill(page, values)
            element(page, "contact.send").click()
            expect(element(page, f"contact.{first}")).to_be_focused()
            for field in ("name", "email", "message"):
                line, item = element(page, f"contact.{field}-problem"), element(page, f"contact.{field}")
                expect(line).to_have_count(int(field in shown))
                if field in shown:
                    expect(line).to_have_text(shown[field])
                    expect(item).to_have_accessible_description(re.compile(re.escape(shown[field])))
                    expect(item).to_have_attribute("aria-invalid", "true")
                else:
                    expect(item).not_to_have_attribute("aria-invalid", "true")
            holds(page, values)
        assert service.received()["posts"] == 0
        fill(page, GOOD)
        element(page, "contact.send").click()
        page.wait_for_url("**/contact/sent/")
    assert service.received() == {"inbox": [LETTER], "posts": 1}


@pytest.mark.parametrize("does", ["refuses", "stalls", "breaks", "over the limit"])
def test_AC_UC_05_c_d_f_sending(does, page, service, scripts):
    """AC-UC-05-c-01, d and f: a mail that does not go keeps every word, names no cause, and can be sent again."""
    if does == "over the limit":
        service.mail("accepts")
        for count in range(5):
            assert service.post(GOOD | {"message": f"{count}"})[0] == 303
        service.mail("accepts", same_sender=True)
    else:
        service.mail(does)
    fill(page, GOOD)
    send = element(page, "contact.send")
    send.click()
    if scripts:
        expect(element(page, "contact.send-problem")).to_have_text(FAILED, timeout=9000)
        expect(send).to_be_focused()
        expect(send).not_to_have_attribute("aria-disabled", "true")
        expect(page.get_by_role("log")).to_have_text(FAILED)
        assert page.url.endswith("/contact/")
        screen, again = "contact", send
    else:
        line = element(page, "contact-failed.reason")
        expect(line).to_have_text(SENDING, timeout=9000)
        expect(line).to_be_focused()
        screen, again = "contact-failed", element(page, "contact-failed.send-again")
    holds(page, GOOD, screen)
    assert service.received()["inbox"] == []
    # With scripts, the second try after a stall waits for the first mail and sends no other.
    service.mail("accepts", same_round=True)
    again.click()
    page.wait_for_url("**/contact/sent/")
    assert service.received() == {"inbox": [LETTER], "posts": 1}


@pytest.mark.parametrize("field", ["name", "email", "message"])
def test_AC_UC_05_b_refused_field(field, engine, service):
    """AC-UC-05-b-01 without scripts: a field that only the service refuses is named, focused and ready to fix."""
    service.mail("accepts")
    wrong = {"name": " ", "email": "sam@-example.com", "message": "x" * (components.LIMIT + 12)}
    reasons = {
        "name": DECK["contact-failed.reason.name", ""],
        "email": DECK["contact-failed.reason.email", ""],
        "message": DECK["contact-failed.reason.message-long", "other"].format(count=12),
    }
    values = GOOD | {field: wrong[field]}
    with opened(engine, service, scripts=False) as page:
        fill(page, values)
        if field == "email":
            # The browser's own check knows this rule too.
            element(page, "contact.email").evaluate("e => { e.type = 'text'; }")
        with page.expect_response("**/api/contact") as answered:
            element(page, "contact.send").click()
        assert answered.value.status == 422
        expect(element(page, "contact-failed.reason")).to_have_text(reasons[field])
        expect(element(page, f"contact-failed.{field}")).to_be_focused()
        holds(page, values, "contact-failed")
        fill(page, GOOD, "contact-failed")
        element(page, "contact-failed.send-again").click()
        page.wait_for_url("**/contact/sent/")
    assert service.received() == {"inbox": [LETTER], "posts": 2}


def test_AC_contact_offline_not_sent_03(engine, service):
    """AC-contact-offline-not-sent-03 and UC-05.b, e, f: every other answer, or none, is one failure for each Send."""
    service.mail("accepts")
    html = "<title>Sign in</title>"
    answers = [
        lambda route: route.fulfill(status=429),
        lambda route: route.fulfill(status=422),
        lambda route: route.fulfill(status=204),
        lambda route: route.fulfill(status=200, content_type="text/html", body=html),
        lambda route: route.fulfill(status=503, content_type="text/html", body="<title>Worker error</title>"),
        # WebKit needs a real redirect; Playwright cannot fulfill a 303 there.
        lambda route: route.continue_(url=f"{service.origin}/test/redirect"),
        lambda route: route.abort("internetdisconnected"),
        lambda route: None,
    ]
    with opened(engine, service) as page:
        # Unless it is paused, the clock also adds real time, and a slow step here passes the limit of 8 seconds.
        page.clock.install(time="2027-01-01T12:00:00Z")
        page.clock.pause_at("2027-01-01T13:00:00Z")
        fill(page, GOOD)
        send, line = element(page, "contact.send"), element(page, "contact.send-problem")
        for count, answer in enumerate(answers):
            silent = count == len(answers) - 1
            page.route("**/api/contact", answer)
            for _ in range(2):
                send.click()
                if silent:
                    expect(send).to_have_attribute("aria-disabled", "true")
                    page.clock.run_for(7900)
                    expect(line).to_have_count(0)
                    page.clock.run_for(200)
                expect(line).to_have_text(FAILED)
                expect(send).to_be_focused()
                expect(send).not_to_have_attribute("aria-disabled", "true")
                expect(page.get_by_role("log").locator("p")).to_have_count(1)
                holds(page, GOOD)
                assert page.url.endswith("/contact/")
                page.clock.run_for(10_000)
                expect(page.get_by_role("log").locator("p")).to_have_count(0)
                expect(line).to_have_count(1)
            page.unroute("**/api/contact")
        # A Send that finds a wrong field sends nothing, so the line about the last failure goes.
        fill(page, {"email": "sam.example"})
        send.click()
        expect(element(page, "contact.email-problem")).to_have_count(1)
        expect(line).to_have_count(0)
    assert service.received() == {"inbox": [], "posts": 0}


def test_AC_UC_05_e_connection_lost(engine, service):
    """AC-UC-05-e-01 without scripts: Back from the browser's error returns to the filled form."""
    service.mail("accepts")
    with opened(engine, service, scripts=False) as page:
        fill(page, GOOD)
        page.route("**/api/contact", lambda route: route.abort("internetdisconnected"))
        element(page, "contact.send").click()
        if engine.browser_type.name != "webkit":
            # Its test browser has no error page, and stays on the form.
            page.wait_for_url(lambda url: not url.endswith("/contact/"), wait_until="commit")
            # Chromium stores the left page's fields just after its error page opens, without an
            # event for it, and a Back pressed before that returns to an empty form.
            page.wait_for_load_state("networkidle")
            page.go_back()
        holds(page, GOOD)
    assert service.received() == {"inbox": [], "posts": 0}


def test_AC_UC_05_h_double_send(engine, service):
    """AC-UC-05-h-01: one send at a time, and a retry after a lost answer adds no second mail."""
    service.mail("accepts")
    ids = []
    with opened(engine, service) as page:
        held = []
        page.route("**/api/contact", held.append)
        fill(page, {**GOOD, "message": "Another message"})
        send = element(page, "contact.send")
        problem = element(page, "contact.send-problem")
        for _ in range(3):
            send.click(force=True)
        page.keyboard.press("Enter")
        expect(send).to_have_attribute("aria-disabled", "true")
        (route,) = held
        ids.append(route.request.headers["carthas-message"])
        route.fulfill(status=503)
        expect(problem).to_have_text(FAILED)
        page.unroute("**/api/contact")

        def lose(route):
            ids.append(route.request.headers["carthas-message"])
            assert route.fetch().status == 204
            route.abort()

        # The mail goes out, and its answer gets lost on the way back.
        page.route("**/api/contact", lose, times=1)
        fill(page, GOOD)
        send.click()
        expect(send).not_to_have_attribute("aria-disabled", "true")
        expect(problem).to_have_text(FAILED)
        assert len(ids) == 2 and len(service.received()["inbox"]) == 1
        with page.expect_request("**/api/contact") as again:
            send.click()
        ids.append(again.value.headers["carthas-message"])
        page.wait_for_url("**/contact/sent/")
    assert ids[0] != ids[1] == ids[2]
    (mail,) = service.received()["inbox"]
    assert GOOD["message"] in mail["text"]


def test_AC_UC_05_g_trap(page, service):
    """AC-UC-05-g-01: a robot that fills the hidden field sees the same page, and no mail leaves."""
    service.mail("accepts")
    fill(page, GOOD)
    element(page, "contact.trap").evaluate("e => { e.value = 'https://example.com'; }")
    element(page, "contact.send").click()
    page.wait_for_url("**/contact/sent/")
    expect(element(page, "contact-sent.title")).to_have_text(DECK["contact-sent.title", ""])
    assert service.received() == {"inbox": [], "posts": 1}


def test_AC_UC_06_main_address(engine, service):
    """AC-UC-06-main-01: the address below each form opens a mail to itself alone, and its page sends nothing."""
    service.mail("refuses")
    with opened(engine, service, scripts=False) as page:
        fill(page, GOOD)
        for posts, screen in enumerate(("contact", "contact-failed")):
            link = element(page, f"{screen}.email-address")
            expect(link).to_have_text(HELLO)
            expect(link).to_have_attribute("href", f"mailto:{HELLO}")
            assert service.received() == {"inbox": [], "posts": posts}
            if screen == "contact":
                element(page, "contact.send").click()


def test_api_boundary(api):
    """AC-app-98: every answer of the API has no cookie and is never stored, and only the site's own form is read."""
    api.mail("accepts")
    form = api.post(GOOD)
    answers = {
        "GET": (303, api.call("GET", "/api/contact")),
        "HEAD": (303, api.call("HEAD", "/api/contact")),
        "PUT": (405, api.call("PUT", "/api/contact")),
        "other": (404, api.call("GET", "/api/other")),
        "below": (404, api.call("POST", "/api/contact/")),
        "sent": (303, form),
        "cross-site": (
            403,
            api.post(GOOD, {"Sec-Fetch-Site": "cross-site", "Origin": "https://example.com"}),
        ),
        "sibling": (403, api.post(GOOD, {"Sec-Fetch-Site": "same-site"})),
        "no browser": (403, api.post(GOOD, {"Sec-Fetch-Site": ""})),
        "null origin": (403, api.post(GOOD, {"Sec-Fetch-Site": "", "Origin": "null"})),
        "old browser": (303, api.post(GOOD, {"Sec-Fetch-Site": "", "Origin": api.origin})),
        "preview": (403, api.post(GOOD, {"Host": "0a1b2c3d-carthas-site.example.workers.dev"})),
        "www": (403, api.post(GOOD, {"Host": "www.carthas.com"})),
        "its own host": (303, api.post(GOOD, {"Host": "carthas.com"})),
        "json": (503, api.call("POST", "/api/contact", "{}", {"Sec-Fetch-Site": "same-origin"})),
    }
    for name, (expected, (status, headers, body)) in answers.items():
        assert status == expected, name
        assert headers["cache-control"] == "no-store" and "set-cookie" not in headers, name
        assert headers["x-robots-tag"] == "noindex", name
        assert not body or name == "json", name
    assert answers["GET"][1][1]["location"] == "/contact/" and form[1]["location"] == "/contact/sent/"
    assert answers["PUT"][1][1]["allow"] == "GET, HEAD, POST"
    assert api.received()["inbox"] == [LETTER] * 3


def test_refused_page_policy(api):
    """AC-app-36 and 38: the refused page runs under its own policy, which allows only its compiled blocks."""
    api.mail("refuses")
    for fields, expected in ((GOOD, 503), (GOOD | {"name": "<script>alert(1)</script>", "email": ""}, 422)):
        status, headers, body = api.post(fields)
        assert status == expected
        policy.validate(body, headers["content-security-policy"], policy.approved_head("contact-failed"))
        assert headers["content-type"] == "text/html; charset=utf-8"
        assert headers["x-content-type-options"] == "nosniff"
        assert headers["referrer-policy"] == "no-referrer"


class Fields(HTMLParser):
    """The fields in submission order on Contact or a refused page."""

    def __init__(self, page):
        super().__init__()
        self.found = {}
        self.area = False
        self.feed(page)
        self.close()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "input":
            self.found[attrs["name"]] = (
                attrs["value"] if attrs["name"] != "website" else attrs.get("value", "")
            )
        self.area = tag == "textarea"

    def handle_data(self, data):
        if self.area:
            self.found["message"] = self.found.get("message", "") + data

    def handle_endtag(self, tag):
        self.area = False


def test_more_than_the_service_reads(api):
    """design/contact/form.md, step 1: a body over 20 KB sends no mail, and the words within it come back."""
    api.mail("accepts")
    # With the trap last, the cut falls in its header and the parser loses even the name and email.
    long = "é" * 10_125
    status, _, body = api.post(GOOD | {"message": long})
    assert status == 422
    found = Fields(body.decode()).found
    contact = api.call("GET", "/contact/")[2]
    assert tuple(Fields(contact.decode()).found) == tuple(found) == FORM_ORDER
    assert (found["name"], found["email"]) == (GOOD["name"], GOOD["email"])
    words = found["message"].removeprefix("\n")
    assert 9_500 < len(words) < len(long) and long.startswith(words)
    # A short message with bytes after the form is not a message that this service has read whole.
    assert api.post(GOOD, tail=b"x" * 20 * 1024)[0] == 503
    assert api.received()["inbox"] == []


@pytest.fixture(scope="module")
def returned(api):
    """The form of the refused page for every order of up to three hostile pieces, from the running service."""
    api.mail("refuses")
    forms = []
    for text in components.TYPED:
        status, _, body = api.post(
            {"name": text.replace("\n", " "), "email": text.replace("\n", " "), "message": text}
        )
        assert status == 422, repr(text)
        forms.append(re.search(r"<form.*?</form>", body.decode(), re.S)[0])
    return forms


def test_AC_app_69_words_return(engine, returned):
    """AC-app-69 and UC-05.b: each hostile text comes back from the service into its field exactly as typed."""
    page = engine.new_page()
    page.set_content("".join(f"<section>{form}</section>" for form in returned))
    rows = page.locator("section").evaluate_all(
        """all => all.map(e => [...["name", "email", "message"].map(name => e.querySelector(`[name=${name}]`).value),
          e.querySelectorAll("*").length])"""
    )
    page.close()
    assert len(rows) == 12 + 12**2 + 12**3
    parts = rows[0][-1]
    for text, row in zip(components.TYPED, rows, strict=True):
        line = text.replace("\n", " ")
        # Browsers trim the value of an email field themselves.
        assert row == [line, line.strip(" \n"), text, parts], repr(text)


def test_AC_app_01_mail_kinds(api):
    """AC-app-01: every kind of mail in the deck passes the local mail service to the one address, words unchanged."""
    api.mail("accepts")
    mails = {}
    for row in ROWS:
        if row["key"].startswith("mail."):
            kind, _, part = row["key"].removeprefix("mail.").partition(".")
            mails.setdefault(kind, {})[part] = example(row)["expected"]
    assert set(mails) == {"form", "offline", "back", "chat-began", "summary", "no-copy"}
    sent = []
    for kind, parts in mails.items():
        subject = parts.pop("subject")
        for text in parts.values():
            mail = {"subject": subject, "text": text} | ({"reply": GOOD["email"]} if kind == "form" else {})
            assert api.call("POST", "/test/mail", json.dumps(mail))[0] == 200
            letter = {"from": HELLO, "to": OWNER, "subject": subject, "text": text}
            sent.append(letter | ({"replyTo": GOOD["email"]} if kind == "form" else {}))
    assert api.received()["inbox"] == sent
