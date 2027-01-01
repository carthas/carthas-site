"""The home copy. Python 3.11+, OpenSSL and a private, local POSIX filesystem."""

import argparse
from base64 import urlsafe_b64encode
from contextlib import contextmanager
import fcntl
from http.client import HTTPSConnection, HTTPException
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import time

HOST = "carthas.com"
DAY = 86_400_000


class Incomplete(Exception):
    """The service did not certify a complete page at the requested revision."""


class Refused(Incomplete):
    """The Worker refused this key or pass."""


def require(condition):
    if not condition:
        raise Incomplete


def number(value):
    require(type(value) is int and 0 <= value < 2**53)
    return value


def identifier(value):
    require(isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9_-]{1,64}", value))
    return value


def encode(data):
    return urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def compact(value):
    return json.dumps(value, separators=(",", ":")).encode()


def openssl(*args, data=b""):
    return subprocess.run(["openssl", *args], input=data, capture_output=True, check=True).stdout


def setup(root):
    key = root / "key"
    if not key.exists():
        require(not any(root.iterdir()))
        private = openssl("genpkey", "-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:P-256")
        with key.open("xb") as f:
            f.write(private)
    private_file(key)
    public = openssl("pkey", "-in", key, "-pubout", "-outform", "DER")
    # The owner command takes the uncompressed P-256 point, not SubjectPublicKeyInfo.
    require(
        public[:-65] == bytes.fromhex("3059301306072a8648ce3d020106082a8648ce3d030107034200")
        and public[-65] == 4
    )
    return encode(public[-65:])


def sign(key, challenge):
    private_file(key)
    payload = compact([identifier(challenge), f"https://{HOST}", "copy"])
    der = openssl("dgst", "-sha256", "-sign", key, data=payload)
    # OpenSSL emits two DER integers. Web Crypto takes two unsigned 32-byte fields instead.
    require(der[0] == 48 and der[1] == len(der) - 2)
    pos = 2
    raw = bytearray()
    for _ in range(2):
        require(der[pos] == 2)
        end = pos + 2 + der[pos + 1]
        raw.extend(int.from_bytes(der[pos + 2 : end], "big").to_bytes(32, "big"))
        pos = end
    require(pos == len(der))
    return encode(raw)


class Service:
    def __init__(self, key):
        self.key = key
        self.renew = self.next_request = 0

    def connect(self):
        return HTTPSConnection(HOST, timeout=30)

    def post(self, **body):
        # Stay below the site's twenty requests per ten seconds, even on a long catch-up.
        wait = self.next_request - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        self.next_request = time.monotonic() + 0.6
        conn = self.connect()
        try:
            conn.request(
                "POST",
                "/api/computer",
                compact(body),
                {"Content-Type": "application/json", "User-Agent": "carthas-copy"},
            )
            reply = conn.getresponse()
            require(reply.getheader("Cache-Control") == "no-store")
            if reply.status == 403:
                raise Refused
            require(reply.status == 200)
            result = json.loads(reply.read())
            require(isinstance(result, dict))
            return result
        finally:
            conn.close()

    def read(self, call, **args):
        if time.monotonic() >= self.renew:
            challenge = self.post(call="challenge")["challenge"]
            proof = sign(self.key, challenge)
            opened = self.post(call="copy-open", challenge=challenge, signature=proof)
            self.token = identifier(opened["pass"])
            self.renew = time.monotonic() + 9 * 60
        return self.post(call=call, **{"pass": self.token}, **args)


def private_file(path):
    info = path.lstat()
    require(info.st_uid == os.getuid() and info.st_nlink == 1 and info.st_mode == stat.S_IFREG | 0o600)


def directory(path):
    path.mkdir(mode=0o700, exist_ok=True)
    info = path.lstat()
    require(info.st_uid == os.getuid() and info.st_mode == stat.S_IFDIR | 0o700)


@contextmanager
def locked(root):
    directory(root)
    fd = os.open(root, os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield
    finally:
        os.close(fd)


def flush(directory):
    fd = os.open(directory, os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def write(path, value):
    with path.open("wb") as f:
        if value is not None:
            f.write(compact(value))
        f.flush()
        os.fsync(f.fileno())


def load(path):
    private_file(path)
    return json.loads(path.read_bytes())


class Mirror:
    """One writer. Readers take the same lock and complete a sealed batch before reading."""

    def __init__(self, root):
        self.root = root
        self.chats = root / "chats"
        self.draft = root / ".draft"
        self.ready = root / ".ready"
        self.cursor = root / "cursor"
        directory(self.chats)
        self.finish()
        if self.draft.exists():
            shutil.rmtree(self.draft)
        directory(self.draft)

    def finish(self):
        if not self.ready.exists():
            return
        # The directory rename is the commit point. After a stop, finish only the
        # remaining replacements and publish the cursor last. No rollback copies.
        for removal in self.ready.glob("*.remove"):
            (self.chats / f"{identifier(removal.stem)}.json").unlink(missing_ok=True)
        for item in self.ready.glob("*.json"):
            identifier(item.stem)
            require(item.stat().st_size)
            item.replace(self.chats / item.name)
        flush(self.chats)
        for removal in self.ready.glob("*.remove"):
            removal.unlink()
        position = self.ready / "cursor"
        if position.exists():
            position.replace(self.cursor)
        self.ready.rmdir()
        flush(self.root)

    def commit(self, position=None):
        if position is not None:
            write(self.draft / "cursor", position)
        flush(self.draft)
        self.draft.rename(self.ready)
        flush(self.root)
        self.finish()
        directory(self.draft)

    def ids(self):
        ids = []
        for path in self.chats.iterdir():
            require(path.suffix == ".json")
            private_file(path)
            ids.append(identifier(path.stem))
        return sorted(ids)

    def apply(self, decisions, previous, withdrawn):
        removed = set()
        for chat, scope in decisions.items():
            path = self.chats / f"{chat}.json"
            if (scope == "keep" and chat not in withdrawn) or not path.exists():
                continue
            record = load(path)
            summary = record.get("summary")
            if chat in withdrawn and summary:
                for field in ("email", "phone", "reply_by"):
                    summary.pop(field, None)
            if scope == "keep":
                write(self.draft / path.name, record)
            elif scope == "summary-only" and summary:
                write(self.draft / path.name, {"id": chat, "summary": summary})
            else:
                write(self.draft / f"{chat}.remove", None)
                removed.add(chat)
        # Keep the old download position on interruption, but retire the ids
        # erased here so the next run does not mistake the erasure for disk loss.
        if any(self.draft.iterdir()):
            if previous is not None:
                previous = {**previous, "ids": sorted(set(previous["ids"]) - removed)}
            self.commit(previous)
        return removed

    def import_page(self, rows, decisions):
        changed = {}
        for row in rows:
            if set(row) == {"n"}:
                continue
            chat = identifier(row["id"])
            scope = decisions.get(chat, "keep")
            require(scope != "remove-all")
            name = f"{chat}.json"
            if name not in changed:
                path = self.draft / name
                if not path.exists():
                    path = self.chats / name
                record = load(path) if path.exists() else {"id": chat}
                require(record["id"] == chat)
                messages = {m["id"]: m for m in record.get("messages", [])}
                changed[name] = record, messages
            record, messages = changed[name]
            if "message" in row:
                message = row["message"]
                require(scope == "keep" and set(row) == {"n", "id", "message"})
                require(
                    number(message["n"]) == row["n"] and message["by"] in ("visitor", "ai-agent", "answerer")
                )
                require(
                    isinstance(message["text"], str) and message["text"] and isinstance(message["id"], str)
                )
                number(message["at"])
                messages[message["id"]] = message
            else:
                require(set(row) == {"n", "id", "summary"})
                summary = row["summary"]
                require(number(summary["version"]) and isinstance(summary["need"], str))
                number(summary["written_at"])
                record["summary"] = summary
        for name, (record, messages) in changed.items():
            if messages:
                record["messages"] = list(messages.values())
            write(self.draft / name, record)


def position(page):
    return {
        "source": identifier(page["source"]),
        "history": identifier(page["history"]),
        "revision": number(page["revision"]),
        "last": number(page["last"]),
        "at": number(page["at"]),
    }


class Download:
    def __init__(self, service):
        self.service = service
        page = service.read("copy-head")
        require(page["call"] == "copy-head")
        self.head = position(page)

    def read(self, call, **args):
        page = self.service.read(call, **args)
        require(page["call"] == call and page["source"] == self.head["source"])
        require(page["history"] == self.head["history"] and number(page["revision"]) == self.head["revision"])
        require(number(page["last"]) >= self.head["last"])
        if call == "copy-check":
            number(page["at"])
        return page

    def pages(self, call, after, **args):
        limit = self.head["revision" if call == "copy-removals" else "last"]
        while after < limit:
            page = self.read(call, after=after, **args)
            require(number(page["after"]) == after)
            if call == "copy-removals":
                if page["reconcile"] is True:
                    yield None
                    return
                require(page["reconcile"] is False)
            else:
                require(number(page["until"]) == limit)
            rows = page["rows"]
            require(isinstance(rows, list) and len(rows) == number(page["count"]) <= 100)
            require(type(page["more"]) is bool and (not page["more"] or len(rows) == 100))
            for row in rows:
                current = number(row["revision" if call == "copy-removals" else "n"])
                require(after < current <= limit)
                after = current
            yield rows
            if not page["more"]:
                return
            require(after < limit)

    def changes(self, previous, ids):
        head = self.head
        if previous is not None:
            saved = previous["ids"]
            require(isinstance(saved, list))
            previous = position(previous)
            require(previous["source"] == head["source"] and previous["revision"] <= head["revision"])
            require(previous["history"] == head["history"] or previous["revision"] < head["revision"])
            if saved != ids:
                # A missing file can be the only copy left after a restore. Ask
                # about it too, even if the event stream can no longer supply it.
                ids = sorted(set(ids) | {identifier(chat) for chat in saved})
            elif previous["history"] == head["history"] and head["at"] - previous["at"] < 60 * DAY:
                require(previous["last"] <= head["last"])
                decisions = {}
                for rows in self.pages("copy-removals", previous["revision"]):
                    if rows is None:
                        break
                    for row in rows:
                        chat = identifier(row["id"])
                        require(row["scope"] in ("summary-only", "remove-all"))
                        require(
                            chat not in decisions
                            or (decisions[chat], row["scope"]) == ("summary-only", "remove-all")
                        )
                        decisions[chat] = row["scope"]
                else:
                    return decisions, previous["last"], set()
        decisions = {}
        withdrawn = set()
        for start in range(0, len(ids), 100):
            batch = ids[start : start + 100]
            rows = self.read("copy-decisions", ids=batch)["rows"]
            require(isinstance(rows, list) and [row["id"] for row in rows] == batch)
            for row in rows:
                require(row["scope"] in ("keep", "summary-only", "remove-all"))
                decisions[row["id"]] = row["scope"]
                if "withdrawn" in row:
                    cutoff = number(row["withdrawn"])
                    require(0 < cutoff <= head["revision"])
                    if previous is None or previous["revision"] < cutoff:
                        withdrawn.add(row["id"])
        return decisions, 0, withdrawn

    def update(self, mirror):
        ids = mirror.ids()
        source = mirror.root / "source"
        if source.exists():
            require(load(source) == self.head["source"])
        else:
            require(not ids and not mirror.cursor.exists())
            write(source, self.head["source"])
        previous = load(mirror.cursor) if mirror.cursor.exists() else None
        decisions, after, withdrawn = self.changes(previous, ids)
        self.read("copy-check")
        removed = mirror.apply(decisions, previous, withdrawn)
        for rows in self.pages("copy-events", after, until=self.head["last"]):
            mirror.import_page(rows, decisions)
        # A deletion can land after the last page, even without a new event.
        self.read("copy-check")
        files = set(mirror.ids()) | {path.stem for path in mirror.draft.glob("*.json")}
        known = set(ids).union(previous["ids"] if previous is not None else ())
        missing = known - removed - files
        require(all(decisions.get(chat) == "remove-all" for chat in missing))
        mirror.commit({**self.head, "ids": sorted(files)})
        require(set(mirror.ids()) == files)
        count = len(files)
        receipt = self.service.read(
            "copy-finished", history=self.head["history"], revision=self.head["revision"], count=count
        )
        require(receipt["recorded"] is True)
        return count


def copy(root, service):
    mirror = Mirror(root)
    try:
        return Download(service).update(mirror)
    finally:
        if mirror.draft.exists():
            shutil.rmtree(mirror.draft)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["setup", "run"])
    parser.add_argument("--folder", type=Path, default=Path.home() / ".local/share/site-chats")
    args = parser.parse_args()
    os.umask(0o077)
    try:
        with locked(args.folder):
            if args.action == "setup":
                print(setup(args.folder))
            else:
                private_file(args.folder / "key")
                count = copy(args.folder, Service(args.folder / "key"))
                print(f"Chat copy complete: {count}.")
    except (
        Incomplete,
        OSError,
        HTTPException,
        ValueError,
        TypeError,
        LookupError,
        subprocess.SubprocessError,
    ):
        print(
            "Chat copy not confirmed. Check storage, the service and pairing before retrying.",
            file=sys.stderr,
        )
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
