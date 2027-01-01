"""Home storage: the Python job talks to both real local objects through /api/computer."""

import csv
from datetime import datetime
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
import tomllib
from zoneinfo import ZoneInfo

import pytest

from chat import backup
from checks.runtime import isolated

DAY = 86_400_000


class Local(backup.Service):
    def __init__(self, root, server):
        super().__init__(root / "key")
        self.server = server
        self.host = server.stdout.readline().strip()
        assert self.host.startswith("127.0.0.1:")
        self.root = root
        self.key_text = backup.setup(root)
        self.calls = []
        self.observe = None

    def act(self, action, **fields):
        print(json.dumps(dict(action=action, **fields)), file=self.server.stdin, flush=True)
        return json.loads(self.server.stdout.readline())

    def connect(self):
        return HTTPConnection(self.host, timeout=10)

    def post(self, **body):
        self.next_request = 0  # The local service has no public firewall.
        answer = super().post(**body)
        call = body["call"]
        self.calls.append((call, body.get("after"), len(answer.get("rows", []))))
        if self.observe:
            self.observe(call, answer)
        return answer

    def fetch(self):
        self.calls.clear()
        self.renew = 0
        with backup.locked(self.root):
            return backup.copy(self.root, self)

    def held(self):
        return {p.stem: json.loads(p.read_bytes()) for p in (self.root / "chats").glob("*.json")}

    def cursor(self):
        return json.loads((self.root / "cursor").read_bytes())


@pytest.fixture
def home(tmp_path):
    old = os.umask(0o077)
    try:
        with TemporaryDirectory(dir=tmp_path) as folder, subprocess.Popen(
            ["node", "checks/backup.ts"],
            env=isolated(),
            text=True,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
        ) as server:
            try:
                local = Local(Path(folder), server)
                assert local.act("allow", key=local.key_text)
                yield local
            finally:
                server.stdin.close()
                assert server.wait(timeout=15) == 0
    finally:
        os.umask(old)


def test_reply_withdrawal(home):
    """AC-app-111/116: a new copy replaces the summary, also after a restore."""
    chat = home.act("reply")
    assert home.fetch() == 1
    old = home.held()[chat]["summary"]
    assert old["email"] and old["reply_by"]
    assert home.act("snapshot") and home.act("withdraw", id=chat)
    for restored in (False, True):
        if restored:
            assert home.act("restore")
        assert home.fetch() == 1
        current = home.held()[chat]["summary"]
        assert current["version"] > old["version"]
        assert not {"email", "phone", "reply_by"}.intersection(current)


def test_withdrawal_after_restore_lost_the_address(home):
    """AC-app-104/111: after a restore the visitor may still withdraw a contact held only at home."""
    chat = home.act("reply-with-snapshot")
    assert home.fetch() == 1 and home.act("restore")
    assert home.fetch() == 1 and home.held()[chat]["summary"]["email"]
    assert home.act("resume", id=chat) and home.act("withdraw", id=chat)
    assert home.fetch() == 1
    assert not {"email", "phone", "reply_by"}.intersection(home.held()[chat]["summary"])


@pytest.mark.parametrize("erase", [False, True])
def test_withdrawal_when_only_the_copy_survives(home, erase):
    """AC-app-104/111: the copy must not keep a withdrawn destination if restore lost the chat."""
    assert home.act("snapshot")
    chat = home.act("reply")
    assert home.fetch() == 1
    old = home.held()[chat]["summary"]
    assert old["email"] and home.act("withdraw", id=chat)
    if erase:
        assert home.act("visitor", id=chat)
    assert home.act("restore") and home.act("dropped", id=chat)
    assert home.fetch() == 1
    kept = home.held()[chat]
    assert kept["summary"]["need"] == old["need"]
    assert bool(kept.get("messages")) is not erase
    assert not {"email", "phone", "reply_by"}.intersection(kept["summary"])


def test_nightly(home):
    """chat-service.md: copy in pages of 100; a copy key grants no owner command."""
    tmp_path = home.root
    assert home.act("many")
    assert home.fetch() == 104
    assert home.act("agent") == "carthas-copy"
    chats = home.held()
    long = max(chats, key=lambda key: len(chats[key]["messages"]))
    assert [m["id"] for m in chats[long]["messages"]] == [f"question-{i}" for i in range(264) if i != 1]
    events = [n for call, _, n in home.calls if call == "copy-events"]
    assert events[:-1] == [100] * 5 and 0 < events[-1] <= 100
    assert home.act("status")["count"] == 104
    for p in tmp_path.rglob("*"):
        assert p.stat().st_mode & 0o777 == (0o700 if p.is_dir() else 0o600)
    first = home.cursor()["last"]
    assert home.act("answer", id=long)
    assert home.fetch() == 104
    assert [row for row in home.calls if row[0] == "copy-events"] == [("copy-events", first, 1)]
    new = home.held()[long]["messages"]
    assert new[:-1] == chats[long]["messages"]
    assert new[-1]["text"] == json.loads(Path("design/mockups/fixtures/conversation.json").read_text())[2][1]
    before = home.held()
    assert home.fetch() == 104 and home.held() == before
    assert not any(call == "copy-events" for call, _, _ in home.calls)
    (tmp_path / "cursor").unlink()
    first_id = min(set(before) - {long})
    assert home.act("owner", id=first_id)

    def truncate_second_page(call, page):
        if call == "copy-decisions" and len(page["rows"]) < 100:
            page["rows"].pop()

    home.observe = truncate_second_page
    with pytest.raises(backup.Incomplete):
        home.fetch()
    assert home.held() == before and not (tmp_path / "cursor").exists()
    home.observe = None
    del before[first_id]
    assert home.fetch() == 103 and home.held() == before
    assert [n for call, _, n in home.calls if call == "copy-decisions"] == [100, 4]
    print(
        f"Nightly: {len(chats)} files, pages {events}, one new event then none. Missing cursor: 100 + 4 decisions."
    )

    owner_calls = {
        "pair": {},
        "unpair": {"phone": long},
        "phones": {},
        "chats": {},
        "chat": {"id": long},
        "delete": {"id": long},
        "site": {"open": False},
        "copies": {},
        "allow-copies": {"key": home.key_text},
        "loss": {"time": first},
        "restore": {"time": first},
    }
    for call, fields in owner_calls.items():
        with pytest.raises(backup.Refused):
            home.post(call=call, **{"pass": home.token}, **fields)
    other = tmp_path / "other"
    other.mkdir()
    assert home.act("allow", key=backup.setup(other))
    with pytest.raises(backup.Refused):
        home.read("copy-head")
    with pytest.raises(backup.Refused):
        home.fetch()
    assert home.act("allow", key=home.key_text)
    assert home.fetch() == 103 and home.held() == before
    print(
        f"Access: all {len(owner_calls)} owner operations refused. Replacement blocked the old pass and key."
    )


@pytest.mark.parametrize("expired", [False, True], ids=["covered", "day-61"])
def test_AC_app_116_deletions(home, expired):
    visitor, owner, kept = [home.act("chat") for _ in range(3)]
    assert home.fetch() == 3
    before, cursor, status = home.held(), home.cursor(), home.act("status")
    assert home.act("visitor", id=visitor) and home.act("owner", id=owner)
    if expired:
        assert home.act("expire") == 0
    wanted = "copy-decisions" if expired else "copy-removals"
    for fault in ("blank", "partial", "mixed", "wrong id", "source"):

        def damage(call, page):
            if call != wanted:
                return
            if fault == "blank":
                page.clear()
            elif fault == "partial":
                page["rows"].pop()
            elif fault == "mixed":
                page["revision"] -= 1
            elif fault == "wrong id":
                page["rows"][0]["id"] = "../cursor"
            else:
                page["source"] = page["history"]

        home.observe = damage
        with pytest.raises((backup.Incomplete, KeyError)):
            home.fetch()
        assert (home.held(), home.cursor(), home.act("status")) == (before, cursor, status)
    only = {"id": visitor, "summary": before[visitor]["summary"]}
    observed = []

    def inspect(call, page):
        if call == "copy-events":
            observed.append(home.held())

    home.observe = inspect
    assert home.fetch() == 2
    assert observed == [{visitor: only, kept: before[kept]}]
    after = home.held()
    assert after[visitor] == only and owner not in after
    assert after[kept] == before[kept]
    assert not (home.root / ".draft").exists() and not (home.root / ".ready").exists()
    print(
        f"{wanted}: five damaged replies unchanged; before first import: one summary, one absent, one intact."
    )

    assert home.act("answer", id=kept)
    current = home.cursor()
    initiator = "visitor" if expired else "owner"

    def erase_during_download(call, page):
        if call == "copy-events":
            assert home.act(initiator, id=page["rows"][-1]["id"])

    home.observe = erase_during_download
    with pytest.raises(backup.Incomplete):
        home.fetch()
    assert (home.held(), home.cursor()) == (after, current)
    home.observe = None
    retained = {visitor: only}
    if expired:
        retained[kept] = {"id": kept, "summary": before[kept]["summary"]}
    assert home.fetch() == len(retained) and home.held() == retained
    for chat in retained:
        assert home.act("owner", id=chat)
    if expired:
        assert home.act("expire") == 0
    assert home.fetch() == 0 and not home.held()
    print(
        f"Late {initiator} deletion stopped publication. Retry removed erased words. Owner removed remaining summaries."
    )


@pytest.mark.parametrize("lost", [0, 1, None], ids=["first-file", "second-file", "folder"])
def test_lost_copy(home, lost):
    """chat-service.md: reconcile every nonempty loss from a two-file mirror with its cursor intact."""
    chats = [home.act("chat") for _ in range(2)]
    assert home.fetch() == 2
    before = home.held()
    folder = home.root / "chats"
    if lost is None:
        shutil.rmtree(folder)
    else:
        (folder / f"{chats[lost]}.json").unlink()
    assert home.fetch() == 2 and home.held() == before
    assert ("copy-decisions", None, 2) in home.calls
    assert [after for call, after, _ in home.calls if call == "copy-events"] == [0]
    assert home.act("status")["count"] == 2
    print(
        "Lost a file or folder with cursor intact: checked both ids, replayed from zero, restored both files."
    )


def test_lost_survivor(home):
    """A restore can leave the only copy of a surviving chat at home."""
    assert home.act("snapshot")
    chat = home.act("chat")
    assert home.fetch() == 1
    assert home.act("restore") and home.act("dropped", id=chat)
    cursor, last = home.cursor(), home.act("status")
    (home.root / "chats" / f"{chat}.json").unlink()
    with pytest.raises(backup.Incomplete):
        home.fetch()
    assert home.cursor() == cursor and home.act("status") == last
    assert not any(call == "copy-finished" for call, _, _ in home.calls)
    print("Missing file unavailable after restore: no completion or cursor change.")


@pytest.mark.parametrize("fault", ["none", "interrupted", "lost"])
def test_AC_app_116_restored_before_summary(home, fault):
    """Visitor deletion removes the words even if a restore dropped the only finished summary."""
    chat = home.act("unsummarized")
    assert home.fetch() == 1 and "summary" not in home.held()[chat]
    cursor, last = home.cursor(), home.act("status")
    assert home.act("snapshot") and home.act("summarize", id=chat)
    assert home.act("visitor", id=chat) and home.act("restore")
    assert home.act("dropped", id=chat)
    new = home.act("chat")
    if fault == "interrupted":

        def stop_before_import(call, page):
            if call == "copy-events":
                raise InterruptedError

        home.observe = stop_before_import
        with pytest.raises(InterruptedError):
            home.fetch()
        home.observe = None
        assert not home.held() and home.cursor() == {**cursor, "ids": []}
        assert home.act("status") == last
    elif fault == "lost":
        (home.root / "chats" / f"{chat}.json").unlink()
        with pytest.raises(backup.Incomplete):
            home.fetch()
        assert not home.held() and home.cursor() == cursor and home.act("status") == last
        assert home.act("owner", id=chat)
    assert home.fetch() == 1 and set(home.held()) == {new}
    assert home.cursor()["ids"] == [new] and home.act("status")["count"] == 1
    print(f"Restore before summary ({fault}): erased words absent, next chat saved.")


def test_AC_app_104_dropped(home):
    """The outside-only owner deletion from chat-service.md can have no corresponding event."""
    assert home.act("snapshot")
    chat = home.act("chat")
    assert home.fetch() == 1
    before = home.held()
    assert home.act("restore") and home.act("dropped", id=chat)
    assert home.fetch() == 1 and home.held() == before
    cursor = home.cursor()
    assert cursor["last"] == 0
    assert home.act("owner", id=chat)
    assert home.fetch() == 0 and not home.held()
    assert home.cursor()["last"] == 0 and home.cursor()["revision"] > cursor["revision"]
    print(
        "Restore to empty history: one file kept. Explicit owner deletion: zero files, event cursor still zero."
    )


def test_AC_app_137_warning(home):
    deck = {r["key"]: r["text"] for r in csv.DictReader(Path("design/copy/en.csv").read_text().splitlines())}
    deadline = 20 * DAY

    def alarm(offset, fail=False):
        return home.act("alarm", offset=offset, fail=fail)

    home.read("copy-head")
    assert home.act("status") is None
    early = alarm(deadline - 1)
    assert early["attempts"] == 0 and early["due"] == early["base"] + deadline
    assert early["alarm"] == early["due"]
    failed = alarm(deadline, True)
    assert failed["attempts"] == 1 and not failed["delivered"]
    retry = failed["due"] - failed["base"]
    letter = {
        "from": tomllib.loads(Path("design/copy/profile.toml").read_text())["email"],
        "to": "owner@example.com",
        "subject": deck["mail.no-copy.subject"],
    }
    assert alarm(retry)["delivered"] == [{**letter, "text": deck["mail.no-copy.never"]}]
    assert alarm(retry + DAY)["attempts"] == 0
    assert home.fetch() == 0
    last = home.act("status")["at"]
    assert alarm(deadline - 1)["attempts"] == 0
    date = datetime.fromtimestamp(last / 1000, ZoneInfo("America/Los_Angeles"))
    body = deck["mail.no-copy.body"].format(day=date.strftime("%A, %B ") + str(date.day))
    assert alarm(deadline)["delivered"] == [{**letter, "text": body}]
    assert alarm(deadline + DAY)["attempts"] == 0
    replacement = home.root / "replacement"
    replacement.mkdir()
    assert home.act("allow", key=backup.setup(replacement))
    pending = alarm(0)
    assert pending["due"] == pending["base"] + deadline
    assert home.act("allow", key=home.key_text)
    current = alarm(0)
    assert current["due"] == pending["due"]
    remaining = current["due"] - current["base"]
    assert alarm(remaining - 1)["attempts"] == 0
    assert alarm(remaining)["delivered"] == [{**letter, "text": body}]
    print(
        "No early mail. First copy overdue at day 20; failed delivery retried once. New lapse: last-copy date, no duplicate. Replacement warned too."
    )


def test_AC_app_116_interrupted_publication(home, monkeypatch):
    """chat-service.md: a stopped batch publishes either its files and cursor or neither on restart."""
    ids = [home.act("chat") for _ in range(2)]
    assert home.fetch() == 2
    original, start = home.held(), home.cursor()
    for chat in ids:
        assert home.act("answer", id=chat)
    assert home.fetch() == 2
    updated, end = home.held(), home.cursor()
    assert end["last"] == start["last"] + 2
    assert all(len(updated[chat]["messages"]) == 2 for chat in ids)
    for stop in range(5):
        root = home.root / f"stop-{stop}"
        root.mkdir()
        mirror = backup.Mirror(root)
        for chat in ids:
            backup.write(mirror.chats / f"{chat}.json", original[chat])
            backup.write(mirror.draft / f"{chat}.json", updated[chat])
        backup.write(mirror.cursor, start)
        seen = 0

        def interrupt(operation):
            def attempt(*args, **kwargs):
                nonlocal seen
                if seen == stop:
                    raise InterruptedError
                seen += 1
                return operation(*args, **kwargs)

            return attempt

        with monkeypatch.context() as fault:
            for operation in ("rename", "replace", "rmdir"):
                fault.setattr(Path, operation, interrupt(getattr(Path, operation)))
            with pytest.raises(InterruptedError):
                mirror.commit(end)
        restarted = backup.Mirror(root)
        expected = (original, start) if stop == 0 else (updated, end)
        files = {chat: backup.load(restarted.chats / f"{chat}.json") for chat in ids}
        assert (files, backup.load(restarted.cursor)) == expected
        assert not restarted.ready.exists() and not list(restarted.draft.iterdir())
    print("Two chat files and cursor: five publication stops; every restart had one complete batch.")
