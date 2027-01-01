"""carthas-chat: the owner's command for phones, chats and the chat store.

design/contact/owner-command.md says what each command does. Answers go to the
screen only: nothing here writes a file or a log.
"""

from collections import deque
from contextlib import contextmanager
from datetime import datetime
from http.client import HTTPException
import json
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import time
import unicodedata
from urllib.error import HTTPError
from urllib.request import Request, urlopen

SITE = "https://carthas.com"
FOLDER = Path.home() / "Library/Application Support/carthas-chat"
HELPER, KEY = FOLDER / "carthas-chat", FOLDER / "key"
NOT_CONFIRMED = "Not confirmed. Run it again; that does no harm."
NOTHING = "Nothing was done."
DROPPED = "A restore dropped this chat. Another restore can bring it back."
USAGE = """\
carthas-chat phones                 list the paired phones
carthas-chat phones pair            make a link that pairs one phone within 10 minutes
carthas-chat phones unpair <name>   shut a phone out
carthas-chat chats [words]          list the chats, or those whose summary has these words
carthas-chat chats show <id>        show one chat and its summary
carthas-chat chats delete <id>      delete one chat and its summary
carthas-chat site off | on          close or reopen the chat for new visitors
carthas-chat restore <time>         take the chat store back, such as 2026-12-30 14:05
carthas-chat copies                 say when home storage last fetched its copy
carthas-chat copies allow <key>     let the key of home storage in"""
CAUSES = {
    "turned-off": "you turned it off",
    "limit": "a limit on chats or spending is reached",
    "trouble": "the Carthas guide cannot answer now",
}
WRITERS = {"visitor": "Visitor", "ai-agent": "Carthas guide", "answerer": "You"}


class Stop(Exception):
    """Ends the run with one sentence for the owner."""


@contextmanager
def deadline(seconds):
    """Bound the whole call. A socket timeout starts again with every byte."""

    def expire(*_):
        raise TimeoutError

    previous = signal.signal(signal.SIGALRM, expire)
    signal.setitimer(signal.ITIMER_REAL, seconds)
    try:
        yield
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)
        signal.signal(signal.SIGALRM, previous)


class Mac:
    """The Swift helper. It alone can use the key in the security chip."""

    def __init__(self, helper, key):
        self.helper, self.key = helper, key

    def run(self, *words, text):
        done = subprocess.run([*self.helper, *words], input=text.encode(), capture_output=True)
        return done.stdout.decode().strip() if done.returncode == 0 else None


class Run:
    """One run of the command, with its own approval and its own pass."""

    def __init__(self, mac, address, patience, reason):
        self.address, self.patience = address, patience
        self.sent = deque(maxlen=18)
        self.credentials = {}
        challenge = self.call("challenge")["challenge"]
        proof = json.dumps([challenge, SITE, "computer"], separators=(",", ":"))
        signature = mac.run("sign", str(mac.key), reason, text=proof)
        if not signature:
            raise Stop(f"Not approved. {NOTHING}")
        self.credentials = {"pass": self.call("open", challenge=challenge, signature=signature)["pass"]}

    def call(self, name, **fields):
        # The site blocks a sender after 20 requests in 10 seconds.
        if len(self.sent) == self.sent.maxlen:
            time.sleep(max(0, self.sent[0] + 10.5 - time.monotonic()))
        self.sent.append(time.monotonic())
        body = json.dumps({"call": name, **self.credentials, **fields}).encode()
        headers = {"Content-Type": "application/json", "User-Agent": "carthas-chat"}
        try:
            with deadline(self.patience):
                with urlopen(Request(self.address + "/api/computer", body, headers)) as answer:
                    return json.load(answer)
        except HTTPError as error:
            if error.code == 403:
                why = "The approval came too late, or the site does not know this Mac's key."
                if self.credentials:
                    why = "This run took too long."
                raise Stop(f"{why} {NOTHING}") from None
            if error.code == 400:
                raise Stop(f"The chat service did not accept this. Check what you typed. {NOTHING}") from None
            if not self.credentials:
                raise Stop(f"The chat service takes no commands now. {NOTHING}") from None
            raise Stop(NOT_CONFIRMED) from None
        except (OSError, HTTPException, ValueError):
            raise Stop(NOT_CONFIRMED) from None

    def pages(self, name, entries, **fields):
        while True:
            page = self.call(name, **fields)
            yield page
            if not page.get("more"):
                return
            fields["before"] = page[entries][-1]["n"]


def confirm(question):
    try:
        answer = input(f"{question} Type yes: ")
    except (EOFError, KeyboardInterrupt):
        print()
        answer = ""
    if answer.strip().lower() != "yes":
        raise Stop(NOTHING)


def plain(text):
    """Visitors choose these characters. None may move the cursor, hide text or reorder a line."""
    joiners = "\u200c\u200d"
    return "".join(
        " " if c == "\t" else c
        for c in text
        if c in "\n\t" + joiners or unicodedata.category(c) not in {"Cc", "Cf", "Cs", "Zl", "Zp"}
    )


def line(text):
    return " ".join(plain(text).split())


def moment(at):
    return datetime.fromtimestamp(at / 1000).astimezone().strftime("%B %-d, %Y, %-I:%M %p %Z")


def day(at):
    return datetime.fromtimestamp(at / 1000).strftime("%B %-d, %Y")


def number(count, one, more=False):
    return f"{'at least ' if more else ''}{count:,} {one}{'' if count == 1 else 's'}"


def emptiness(phone):
    if phone.get("dropped"):
        return f"dropped by a restore on {moment(phone['at'])}"
    if phone["itself"]:
        return f"unpaired on the phone itself on {moment(phone['at'])}"
    return f"empty since {moment(phone['empty'])}" if phone.get("empty") else "not empty yet"


def phones(run):
    listed = run.call("phones")
    names = [line(phone["name"]) for phone in listed["paired"]]
    if not names:
        print("No phone is paired.")
    for name, phone in zip(names, listed["paired"]):
        last = phone.get("lastConnected")
        twin = f" ({phone['id']})" if names.count(name) > 1 else ""
        seen = f"last connected {moment(last)}" if last else "not connected yet"
        print(f"{name}{twin}: paired on {moment(phone['pairedAt'])}, {seen}")
    for phone in listed["unpaired"]:
        print(f"{line(phone['name'])}: shut out, {emptiness(phone)}")


def pair(run, mac):
    link = run.call("pair")
    if "code" not in link:
        raise Stop("Five phones are paired. Unpair one first.")
    address = f"{SITE}/pair/#{link['code']}"
    if drawn := mac.run("draw", text=address):
        print(camera(drawn.splitlines()))
    print(address)
    print(f"It pairs one phone and ends on {moment(link['expires'])}. Any older link has stopped working.")


def camera(rows):
    """Two rows of squares in each line. The colors are fixed because a dark theme would invert the code."""
    side = len(rows[0]) + 6
    rows = ["0" * side] * 3 + [f"000{row}000" for row in rows] + ["0" * side] * 3
    if len(rows) % 2:
        rows.append("0" * side)
    colors = {"0": 231, "1": 16}
    return "\n".join(
        "".join(f"\x1b[38;5;{colors[a]};48;5;{colors[b]}m▀" for a, b in zip(top, low)) + "\x1b[0m"
        for top, low in zip(rows[::2], rows[1::2])
    )


def unpair(run, wanted):
    listed = run.call("phones")

    def matching(group):
        same = lambda phone: line(phone["name"]).casefold() == line(wanted).casefold()
        return [phone for phone in listed[group] if phone["id"] == wanted or same(phone)]

    found = matching("paired")
    if not found:
        if gone := matching("unpaired"):
            print(f"Already shut out, {emptiness(gone[0])}.")
            return
        raise Stop(f"No paired phone has that name. {NOTHING}")
    if len(found) > 1:
        ids = "\n".join(f"{phone['id']}: paired on {moment(phone['pairedAt'])}" for phone in found)
        raise Stop(f"{len(found)} phones have that name. Use one of these ids instead.\n{ids}")
    name = line(found[0]["name"])
    if len(listed["paired"]) == 1:
        print(
            "This is the last paired phone. Visitors in chats you joined can wait"
            " until another phone answers or leaves."
        )
    confirm(f"Unpair {name}?")
    answer = run.call("unpair", phone=found[0]["id"])
    if not answer["out"]:
        raise Stop(NOT_CONFIRMED)
    print("Shut out. Not empty yet: run `carthas-chat phones` later.")
    if answer.get("unlinked"):
        print("The pairing link you made before has stopped working too.")


def who(chat):
    summary = chat.get("summary", {})
    return line(summary.get("name") or summary.get("email") or summary.get("phone") or "no name")


def fold(text):
    letters = unicodedata.normalize("NFD", text.casefold())
    return " ".join("".join(c for c in letters if unicodedata.category(c) != "Mn").split())


def matches(summary, words):
    fields = [summary.get(name, "") for name in ("name", "email", "phone", "need")]
    text = fold(" ".join([*fields, *(fact["value"] for fact in summary["facts"])]))
    digits = "".join(filter(str.isdigit, summary.get("phone", "")))

    def found(word):
        numeric = "".join(filter(str.isdigit, word))
        return word in text or (numeric and not word.strip("+()-.0123456789") and numeric in digits)

    return all(map(found, fold(words).split()))


def chats(run, words):
    # The words stay on this Mac. The service only hears which page comes next.
    shown = 0
    for page in run.pages("chats", "conversations"):
        for chat in page["conversations"]:
            if words and not ("summary" in chat and matches(chat["summary"], words)):
                continue
            shown += 1
            print(f"{chat['id']}  {day(chat['began_at'])}  {who(chat)}  {chat['status']}")
    if not shown:
        print("No summary has these words." if words else "There are no chats.")


def cells(letter):
    """The most columns a terminal may give it."""
    wide = unicodedata.east_asian_width(letter) in "WFA" or unicodedata.category(letter) == "So"
    return 2 if wide else 1


def indented(text):
    """Every row after the first starts with two spaces, also where the terminal would wrap it.
    A visitor could otherwise fill one row and write the next one as if the command had printed it."""
    room = max(shutil.get_terminal_size().columns - 2, 2)
    rows = []
    for row in text.split("\n"):
        rows.append("")
        used = 0
        for letter in row:
            if used + cells(letter) > room:
                kept, _, word = rows[-1].rpartition(" ")
                if not kept.strip():
                    kept, word = rows[-1], ""
                rows[-1:] = [kept, word]
                used = sum(map(cells, word))
            rows[-1] += letter
            used += cells(letter)
    return "\n  ".join(rows)


def describe(chat):
    print(indented(f"{who(chat)}, {chat['status']}, began {moment(chat['began_at'])}"))
    if not (summary := chat.get("summary")):
        print("No summary.")
        return
    print(indented(f"Need: {line(summary['need'])}"))
    print(f"Kind: {summary['kind']}")
    for name in ("email", "phone"):
        if name in summary:
            print(indented(f"{name.capitalize()}: {line(summary[name])}"))
    for fact in summary["facts"]:
        print(indented(f"{fact['label'].capitalize()}: {line(fact['value'])}"))
    if summary["unknown"]:
        print(f"Still open: {', '.join(summary['unknown'])}")
    print(f"Written: {moment(summary['written_at'])}")
    if "reply_by" in summary:
        print(f"Reply by: {day(summary['reply_by'])}")
    if "replied_at" in summary:
        print(f"Replied: {moment(summary['replied_at'])}")


def find(page):
    if "chat" in page:
        return page["chat"]
    if page["dropped"]:
        raise Stop(f"{DROPPED} `carthas-chat chats delete` rules that out.")
    raise Stop("Already deleted." if page["deleted"] else f"No chat has that id. {NOTHING}")


def show(run, chat_id):
    pages = list(run.pages("chat", "messages", id=chat_id))
    # The visitor may delete between two pages. The last page says what still stands.
    chat = find(pages[-1])
    describe(chat)
    if chat["messages_kept"] == "deleted":
        print("\nThe visitor deleted the messages.")
        return
    for page in reversed(pages):
        for message in reversed(page["messages"]):
            print(f"\n{WRITERS[message['by']]}, {moment(message['at'])}")
            print(f"  {indented(plain(message['text']))}")


def delete(run, chat_id):
    page = run.call("chat", id=chat_id)
    if page.get("dropped"):
        print(DROPPED)
    else:
        describe(find(page))
    confirm("Delete this chat and its summary?")
    if not run.call("delete", id=chat_id)["deleted"]:
        raise Stop("Already gone.")
    live = "chat" in page and page["chat"]["status"] == "live"
    print("Deleted." + (" The visitor sees offline." if live else ""))
    print("Paired home storage removes its copy on the next fetch. Delete any mailed summary yourself.")


def site(run, on):
    state = run.call("site", open=on)
    if state["open"]:
        print("The chat is open for new visitors.")
        return
    note = f"The chat is closed for new visitors: {CAUSES[state['cause']]}."
    if state["cause"] != "turned-off":
        note += f" Your switch is {'on' if on else 'off'}."
    if "opens_on" in state:
        note += f" It opens by itself on {day(state['opens_on'])}."
    print(f"{note} Chats already running go on." if state["cause"] == "turned-off" else note)


def restored(result):
    outcome = result.get("outcome")
    if not outcome:
        raise Stop(NOT_CONFIRMED)
    if not outcome["went"]:
        raise Stop("The chat store did not go back. Nothing was lost. Run it again.")
    kept = number(outcome["kept"], "deleted chat")
    print(f"The chat store is back at {moment(result['time'])}. {kept} stayed deleted.")


def soonest(earliest):
    """The first whole minute the service still takes a minute from now, written as restore reads it."""
    minutes = -(-earliest // 60_000) + 1
    return datetime.fromtimestamp(minutes * 60).strftime("%Y-%m-%d %H:%M")


def restore(run, at):
    loss = run.call("loss", time=at)
    last = loss.get("last") or {}
    # A lost answer leads here again. Say first that the store is already back.
    done = last.get("time") == at and last.get("outcome", {}).get("went")
    if done:
        restored(last)
        print(f"It went back on {moment(last['at'])}.")
    if "earliest" in loss:
        if done:
            return
        raise Stop(f"The chat store can go back to {soonest(loss['earliest'])} at most. {NOTHING}")
    if done:
        if not any([loss["chats"], loss["messages"], loss["phones"]]):
            return
        print("More came in since. Going back again loses that too.")
    began, sent = (
        number(loss[key], one, loss["more"]) for key, one in (("chats", "chat"), ("messages", "message"))
    )
    came = f"{began} began and {sent} came in since"
    print(f"Everything after {moment(at)} is lost: {came}. Summaries written since are lost too.")
    if loss["phones"]:
        print(f"These phones must pair again: {', '.join(map(line, loss['phones']))}.")
    print(
        "Deleted chats stay deleted, unpaired phones stay out, and your switch for new chats stays as it is."
    )
    confirm("Take the chat store back?")
    restored(run.call("restore", time=at))


def copies(run):
    state = run.call("copies")
    if last := state.get("last"):
        print(f"Home storage last fetched on {moment(last['at'])}: {number(last['count'], 'chat')}.")
    else:
        print("Home storage has not fetched a copy yet.")
    if key := state.get("key"):
        print(f"Its key was let in on {moment(key['since'])}.")
    else:
        print("Its key is not let in yet: run `carthas-chat copies allow <key>` with the key it shows.")


def allow(run, wanted):
    known = run.call("copies").get("key")
    if known and known["key"] == wanted:
        print(f"This key was let in on {moment(known['since'])}.")
        return
    if known:
        print(f"This replaces the key let in on {moment(known['since'])}.")
        print("The old key will no longer receive deletions.")
        print("For a move, stop the job and copy the whole folder before continuing.")
        print("Check the new copy, then erase the old folder with your approval.")
    confirm("Let this key fetch copies of the chats?")
    if run.call("allow-copies", key=wanted).get("key", {}).get("key") != wanted:
        raise Stop(NOT_CONFIRMED)
    print("Let in.")


def instant(words):
    try:
        at = datetime.fromisoformat(words).astimezone()
    except (ValueError, OverflowError):
        raise Stop(f"Write the time like this: 2026-12-30 14:05. {NOTHING}") from None
    if at.timestamp() > time.time():
        raise Stop(f"That time has not come yet. {NOTHING}")
    return round(at.timestamp() * 1000)


def plan(words, mac):
    """What to do, and the reason the Mac shows in its prompt. No argparse: an id can start with a dash."""
    match words:
        case ["phones"]:
            return phones, "list the paired phones"
        case ["phones", "pair"]:
            return lambda run: pair(run, mac), "make a link that pairs a phone"
        case ["phones", "unpair", _, *_]:
            return lambda run: unpair(run, " ".join(words[2:])), "unpair a phone"
        case ["chats", "show", chat_id]:
            return lambda run: show(run, chat_id), "show a chat"
        case ["chats", "delete", chat_id]:
            return lambda run: delete(run, chat_id), "delete a chat"
        case ["chats", "show" | "delete", *_]:
            raise Stop(USAGE)
        case ["chats", *_]:
            return lambda run: chats(run, " ".join(words[1:])), "list the chats"
        case ["site", "on" | "off" as to]:
            return lambda run: site(run, to == "on"), f"turn the site chat {to}"
        case ["restore", _, *_]:
            at = instant(" ".join(words[1:]))
            return lambda run: restore(run, at), "take the chat store back in time"
        case ["copies"]:
            return copies, "look at the copies on home storage"
        case ["copies", "allow", key]:
            return lambda run: allow(run, key), "let home storage fetch copies"
    raise Stop(USAGE)


def main(words, address=SITE, helper=(HELPER,), key=KEY, patience=10):
    mac = Mac(helper, key)
    try:
        act, reason = plan(words, mac)
        if not key.exists():
            raise Stop(f"This Mac is not set up for carthas-chat. {NOTHING}")
        act(Run(mac, address, patience, reason))
    except Stop as stop:
        print(stop)
        return 1
    except KeyboardInterrupt:
        print(f"\n{NOT_CONFIRMED}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
