"""The words row of the build plan, before the screen and mail owners render their outputs."""

import hashlib
import json
import re
import subprocess

import pytest

from checks import build, inputs, wording


def example(row):
    # Recover the inserted values from the approved example, not the generated site data.
    literals = re.split(r"\{(\w+)\}", row["text"])
    fields = literals[1::2]
    pattern = "(.+?)".join(map(re.escape, literals[::2]))
    match = re.fullmatch(pattern, row["longest_example"], re.S)
    assert match, row["key"]
    values = dict(zip(fields, match.groups(), strict=True))
    if row["plural"]:
        values["count"] = int(values["count"].replace(",", ""))
        assert (values["count"] == 1) == (row["plural"] == "one")
    return dict(
        key=row["key"],
        values=values,
        template=row["text"],
        expected=row["longest_example"],
        maximum=int(row["max_length"]) if row["kind"] != "screen-reader" else None,
    )


def test_AC_app_01_words():
    cases = [example(row) for row in inputs.table("copy/en.csv")]
    shared = {row["element"]: row["key"] for row in inputs.table("copy/words-elsewhere.csv") if row["key"]}
    aliases = [
        dict(case, key=element) for element, key in shared.items() for case in cases if case["key"] == key
    ]
    assert len(aliases) == len(shared)
    result = subprocess.run(
        ["node", "checks/words.test.ts"], input=json.dumps(cases + aliases), capture_output=True, text=True
    )
    assert result.returncode == 0, result.stdout + result.stderr


def test_AC_app_01_reject_ambiguous_sources():
    rows = list(inputs.table("copy/en.csv"))
    labels = {row["element"]: row["label_key"] for row in inputs.table("accessibility.csv")}
    plural = next(r for r in rows if r["plural"] == "one")
    for damage in ({"text": "{" + plural["text"]}, {"placeholders": ""}, {"plural": "other"}):
        with pytest.raises(ValueError, match=plural["key"]):
            inputs.english([r if r != plural else r | damage for r in rows], [], labels)
    alias = next(r for r in inputs.table("copy/words-elsewhere.csv") if r["element"] == "home.menu-work")
    with pytest.raises(ValueError, match=alias["element"]):
        inputs.english(rows, [dict(alias, key=labels["home.menu-services"])], labels)


def test_AC_app_08_voice():
    deck = {}
    for row in inputs.table("copy/en.csv"):
        key = row["key"]
        deck[key] = row["text"]
        wording.check_voice(key, row["text"], row["kind"])
    for path in (inputs.DESIGN / "content/work").glob("*/index.json"):
        for value in wording.strings(json.loads(path.read_text())):
            wording.check_voice(path, value)
    for path in (inputs.DESIGN / "content/apps").glob("*/index.json"):
        app = json.loads(path.read_text())
        # The person using the app asks the questions, so they alone may say I.
        answers = [entry["answer"] for entry in app.pop("questions")]
        for value in wording.strings([app, answers]):
            wording.check_voice(path, value)
    with pytest.raises(ValueError, match="guide"):
        wording.check_voice("contact.lead", deck["contact.messages.greeting"])
    with pytest.raises(ValueError, match="action"):
        wording.check_voice("contact.send", "Submit", "button")


def test_AC_app_03_publication(staged, tmp_path):
    wording.check_publication(build.DIST, staged)
    # Exercise each window length with approved words. The withdrawn lines must stay out of Git.
    extra = tmp_path / "unlinked"
    extra.mkdir()
    deck = {r["key"]: r["text"] for r in inputs.table("copy/en.csv")}
    for width, _ in wording.fingerprints():
        words = re.findall(r"[a-z]+", deck["home.screen.description"].lower())[:width]
        digest = hashlib.sha256(" ".join(words).encode()).hexdigest()
        altered = "’".join(words).upper().replace("CARTHAS", "ＣARTHAS")
        for markup in (
            f'<meta content="{altered}">',
            f'<img alt="{altered}">',
            f'<a aria-label="{altered}"></a>',
            f"<h1>Work</h1><p>{altered.replace('THAS', '<span>THAS</span>')}</p><p>Services</p>",
            f"<svg><text>{altered.replace('’', '&#x20;')}</text></svg>",
        ):
            (extra / "index.html").write_text(markup)
            with pytest.raises(ValueError, match="retired wording"):
                wording.check_files(extra, {(width, digest): "window"})
