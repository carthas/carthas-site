"""AC-app-101/102 and build-plan format: exercise the committed readers, not a schema interpreter."""

import hashlib
from itertools import product
import json
import os
from pathlib import Path
import subprocess
import sys
from urllib.request import urlopen

import pytest

from checks.messages import CONTACT, GENERATED, LOCK, fields, fingerprints, incompatible
from checks.toolchain import TOOLS

SENDERS = {kind: row["sent_by"] for (group, kind, _), row in fields().items() if group == "kind"}
SAMPLES = json.loads((CONTACT / "message-samples.json").read_text())
MANIFEST = json.loads((GENERATED / "manifest.json").read_text())
EXAMPLES = {}
for sample in SAMPLES:
    if sample["want"] == "ok":
        frame = json.loads(sample["text"])
        EXAMPLES.setdefault(frame["kind"], frame)


def serialization(module):
    pins = TOOLS["kotlin"]
    version = pins["serialization"]
    artifact = f"kotlinx-serialization-{module}-jvm"
    path = Path(".tools") / f"{artifact}-{version}.jar"
    if path.exists():
        data = path.read_bytes()
    else:
        url = f"https://repo.maven.apache.org/maven2/org/jetbrains/kotlinx/{artifact}/{version}/{path.name}"
        with urlopen(url, timeout=30) as response:
            data = response.read()
    if hashlib.sha256(data).hexdigest() != pins[f"{module}-sha256"]:
        raise ValueError(f"Incorrect SHA-256 for {path}")
    if not path.exists():
        path.write_bytes(data)
    return str(path)


@pytest.fixture(scope="module")
def readers(tmp_path_factory):
    version = subprocess.check_output(["kotlinc", "-version"], stderr=subprocess.STDOUT, text=True)
    assert f"kotlinc-jvm {TOOLS['kotlin']['compiler']} " in version, version
    jars = os.pathsep.join(map(serialization, ("core", "json")))
    output = tmp_path_factory.mktemp("kotlin")
    subprocess.run(
        ["kotlinc", "-cp", jars, GENERATED / "MessageFormat.kt", "checks/FormatProbe.kt", "-d", output],
        check=True,
    )
    return [
        ["node", "checks/format-probe.ts"],
        ["kotlin", "-cp", f"{output}{os.pathsep}{jars}", "FormatProbeKt"],
    ]


def check(readers, cases):
    payload = "".join(json.dumps(request) + "\n" for request, _, _ in cases)
    for command in readers:
        output = subprocess.check_output(command, input=payload, text=True)
        for line, (request, want, why) in zip(output.split("\n")[:-1], cases, strict=True):
            result = json.loads(line)
            browser = result.pop("browser", None)
            assert result == {**want, "version": MANIFEST["version"]}, (command[0], why)
            if command[0] == "node" and request.get("direction") in {"visitor", "service-to-visitor"}:
                kind = json.loads(request["text"])["kind"]
                public = SENDERS[kind] in ("visitor", "service-to-visitor", "service")
                expected = want if public else {"verdict": "skip"}
                assert browser == expected, ("browser", why)


def test_AC_app_101_verdicts(readers):
    check(readers, [({"text": s["text"]}, {"verdict": s["want"]}, s["why"]) for s in SAMPLES])


def test_AC_app_101_directions(readers):
    assert EXAMPLES.keys() == SENDERS.keys()
    cases = []
    for kind, frame in EXAMPLES.items():
        for client, incoming in product(("visitor", "phone", "computer"), (False, True)):
            direction = f"service-to-{client}" if incoming else client
            permitted = direction in SENDERS[kind].split("|") or (incoming and SENDERS[kind] == "service")
            want = {"verdict": "ok", "frame": frame} if permitted else {"verdict": "bad"}
            if permitted and kind == "visitor-events":
                want["cursor"] = frame["items"][-1]["n"]
            cases.append(({"text": json.dumps(frame), "direction": direction}, want, (kind, direction)))
        if "v" in frame:
            for v in (0, frame["v"] + 1):
                cases.append(({"text": json.dumps({**frame, "v": v})}, {"verdict": "bad"}, (kind, v)))
    check(readers, cases)


def test_AC_app_101_required(readers):
    rows = fields()
    missing = {key for key, row in rows.items() if row["required"] == "yes"}
    cases = []

    def omit(frame, group, name, obj):
        for field in list(obj):
            key = (group, name, field)
            row = rows.get(key)
            if not row:
                continue
            if key in missing:
                value = obj.pop(field)
                cases.append(({"text": json.dumps(frame)}, {"verdict": "bad"}, key))
                obj[field] = value
                missing.remove(key)
            if row["type"] == "part":
                omit(frame, "part", row["limit"], obj[field])
            if row["type"] == "list":
                for entry in obj[field]:
                    if row["limit"] != "label":
                        omit(frame, "part", row["limit"], entry)
                    elif (label := ("part", "label", "label")) in missing:
                        # A label is the list entry itself, not a record with a removable member.
                        obj[field][0] = None
                        cases.append(({"text": json.dumps(frame)}, {"verdict": "bad"}, label))
                        obj[field][0] = entry
                        missing.remove(label)

    for sample in SAMPLES:
        if sample["want"] == "ok":
            frame = json.loads(sample["text"])
            omit(frame, "kind", frame["kind"], frame)
    assert not missing
    check(readers, cases)


def test_AC_app_101_extensions(readers):
    """message-format.md: a skipped entry advances the cursor but cannot reach dispatch."""
    cases = []
    for kind, key, recipient in [("visitor-events", "items", "visitor"), ("events", "events", "phone")]:
        source = next(
            json.loads(s["text"])
            for s in SAMPLES
            if s["why"] == ("a chat begins" if recipient == "phone" else "confirmed departure")
        )
        original = source[key][0]
        for size in range(1, 4):
            for names in product((original["event"], "wave", "", "two words", None, 1), repeat=size):
                page = []
                known = []
                for n, name in enumerate(names, 1):
                    if name == original["event"]:
                        known.append({**original, "n": n})
                        page.append({**known[-1], "color": "blue"})
                    else:
                        page.append({"n": n, **({"event": name} if name is not None else {})})
                request = {
                    "text": json.dumps({**source, key: page, "color": "blue"}),
                    "direction": f"service-to-{recipient}",
                }
                want = {"verdict": "bad"}
                if all(name in (original["event"], "wave") for name in names):
                    want = {"verdict": "ok", "frame": {**source, key: known}, "cursor": size}
                cases.append((request, want, (kind, names)))
        for entry in [
            {"event": "wave"},
            {"event": "wave", "n": 1.5},
            {"event": original["event"]},
            {"event": "wave", "n": 1},
            {"event": "wave", "n": 0},
        ]:
            page = [{"event": "wave", "n": 1}, entry]
            cases.append(({"text": json.dumps({**source, key: page})}, {"verdict": "bad"}, (kind, entry)))
        for length in (100, 101):
            page = [{"event": "wave", "n": n + 1} for n in range(length)]
            want = (
                {"verdict": "bad"}
                if length > 100
                else {"verdict": "ok", "frame": {**source, key: []}, "cursor": length}
            )
            cases.append(
                (
                    {"text": json.dumps({**source, key: page}), "direction": f"service-to-{recipient}"},
                    want,
                    (kind, length),
                )
            )
    check(readers, cases)


def test_AC_app_102_regenerate(tmp_path):
    subprocess.run([sys.executable, "design/tools/make_message_code.py", CONTACT, tmp_path], check=True)
    assert {f.name: f.read_bytes() for f in tmp_path.iterdir()} == {
        f.name: f.read_bytes() for f in GENERATED.iterdir()
    }
    inputs = [CONTACT / name for name in ("message-format.csv", "message-parts.csv", "message-samples.json")]
    assert MANIFEST == {
        "version": EXAMPLES["hello"]["v"],
        "sha256": {
            p.name: hashlib.sha256(p.read_bytes()).hexdigest()
            for p in [*inputs, GENERATED / "MessageFormat.kt"]
        },
    }


def test_AC_app_102_revision():
    """The format row permits only new kinds, optional fields and event names within v1."""
    baseline = LOCK.read_bytes()
    assert (
        hashlib.sha256(baseline).hexdigest()
        == "20c762edae6cd3679de64c10f4e1283d8586b396d05fffb4b2ec29c98ebb5a82"
    )
    current = fields()
    assert not list(incompatible(json.loads(baseline), current))
    original = fingerprints(current)
    for key, row in current.items():
        name = ".".join(key)
        without = current.copy()
        del without[key]
        assert list(incompatible(original, without)) == [name]
        for column in row:
            replacement = {"required": "yes", "type": "text", "sent_by": "phone", "limit": "1"}[column]
            if row[column] == replacement:
                replacement = {"required": "no", "type": "id", "sent_by": "visitor", "limit": "2"}[column]
            altered = {**current, key: {**row, column: replacement}}
            assert list(incompatible(original, altered)) == [name]
        if key[2] == "event":
            extended = {**current, key: {**row, "limit": row["limit"] + "|wave"}}
            assert not list(incompatible(original, extended))
    for group in {key[:2] for key in current}:
        extension = (*group, "color")
        for required in ("yes", "no"):
            added = {**current, extension: {**current["kind", "say", "text"], "required": required}}
            assert list(incompatible(original, added)) == ([".".join(extension)] if required == "yes" else [])
    new = {**current, ("kind", "wave", "id"): current["kind", "say", "id"]}
    assert not list(incompatible(original, new))
