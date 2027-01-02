"""Checks design/copy/en.csv, and the project files beside it, against the approved plans.

    python3 check_copy.py

Prints each failure and ends with an error on any. Uses only Python's standard library.
Use the assembled element list and accessibility keys."""

import csv
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from assemble import elements, rows

DESIGN = Path(__file__).resolve().parents[1]
COLUMNS = "key kind text plural max_length placeholders longest_example notes".split()
KINDS = set(
    "label title body button hint error empty confirm notification permission screen-reader store".split()
)
SPOKEN = "none: spoken only"
SUFFIX = " - Carthas"
WITH_CHAT = "-with-chat"
# From the glossary in scope.md, column "Do not say", for the words a visitor sees.
AVOID = (
    r"solutions?|bots?|chatbots?|assistants?|clients?|leads?|tickets?|metrics|KPIs?|stats|coming soon|beta|success stor\w+|"
    r"portfolio|agency|studio|methodology|offerings?|offline[- ](?:mode|first)|prospects?|users?|transcripts?|unavailable|disconnected"
)
# Product examples must not introduce an unlisted project.
NEVER = r"carthas mail"
# "No page names a cause for a failure."
CAUSE = r"limit|budget|server|time(?:d)? ?out|network|internet|connection|busy|too many messages|maintenance|provider|model|because"
NEGATIVE = r"\b(?:is|are|was|were|do|does|did|ca|wo|could|would|should|has|have|had)n[’']t\b"
SAME = [
    ("home.service-first", "services.service-first-heading"),
    ("home.service-second", "services.service-second-heading"),
    ("home.closing-question", "case-study.closing-question", "project-preview.closing-question"),
    (
        "home.get-started",
        "home.closing-get-started",
        "case-study.get-started",
        "project-preview.get-started",
        "services.get-started",
        "about.get-started",
        "contact.title",
    ),
    ("contact.send-problem", "contact-failed.reason.sending"),
    ("contact.name", "contact-failed.name"),
    ("contact.email", "contact-failed.email"),
    ("contact.message", "contact-failed.message"),
]
APPROVED = {
    "home.headline": "Take the busywork out of work.",
    "home.intro": "Carthas builds custom software that replaces spreadsheets, paper and retyping.",
    "home.service-first": "One reference.",
    "services.service-first-heading": "One reference.",
    "home.service-second": "Focus on what matters.",
    "home.see-our-work": "See our work",
    "home.closing-question": "What slows your team down?",
    "contact.lead": "Tell us what slows your team down.",
    "contact.send": "Send",
    "contact.joined.joined": "{person} has joined.",
    "contact.joined.left": "{person} has left.",
    "common.theme-switch": "Dark theme",
}
NUMBERS_ALLOWED = {
    "privacy.statement.deleting": {"30", "60"},  # the approved deletion rules
}


def sentences(text):
    return [s for s in re.split(r"(?<=[.?:])\s+|\n+", text) if s]


def holders(text):
    return set(re.findall(r"\{(\w+)\}", text))


def fits(text, example):
    """The example is the text with something in each placeholder."""
    parts = re.split(r"\{\w+\}", text)
    return re.fullmatch("(?s)" + ".+".join(map(re.escape, parts)), example) is not None


def check(copy, elsewhere, element_rows, access_rows, old_copy, projects):
    fails = []
    fail = fails.append
    keys = {}
    for r in copy:
        keys.setdefault(r["key"], {})[r["plural"]] = r

    for r in copy:
        k = r["key"]
        if not r["text"].strip():
            fail(f"1 {k}: no text")
        if r["kind"] not in KINDS:
            fail(f"1 {k}: unknown kind {r['kind']}")
        if holders(r["text"]) != set(re.findall(r"\w+", r["placeholders"])):
            fail(f"1 {k}: placeholders differ from the text")
        if not fits(r["text"], r["longest_example"]):
            fail(f"1 {k}: the longest example is not this text with its values")
    if len({(r["key"], r["plural"]) for r in copy}) != len(copy):
        fail("1 a key stands twice")
    for k, forms in keys.items():
        if set(forms) not in ({""}, {"one", "other"}):
            fail(f"1 {k}: plural forms {sorted(forms)}")
        if "{count}" in next(iter(forms.values()))["text"] and set(forms) != {"one", "other"}:
            fail(f"1 {k}: counts without both plural forms")

    used = set()

    def resolve(name):
        found = {k for k in keys if k == name or k.startswith(name + ".")}
        used.update(found)
        return found

    other = {r["element"]: r for r in elsewhere}
    for name in element_rows:
        own, row = resolve(name), other.get(name)
        if row and row["key"]:
            if own:
                fail(f"2 {name}: has words of its own and shared ones")
            if not resolve(row["key"]):
                fail(f"2 {name}: its shared key {row['key']} is missing")
        elif row and not own and not row["why"]:
            fail(f"2 {name}: has no words, and no reason why")
        elif not row and not own:
            fail(f"2 {name}: has no words")
    for name in other:
        if name not in element_rows:
            fail(f"2 {name}: is not an element")
    screens = {name.split(".")[0] for name in element_rows}
    for s in screens:
        for part in ("title", "description"):
            if not resolve(f"{s}.screen.{part}"):
                fail(f"2 {s}: has no page {part}")
    for k in keys.keys() - used:
        launch = k.removesuffix(WITH_CHAT)
        if launch != k and launch.endswith(".screen.description") and resolve(launch):
            continue
        if not k.startswith("mail.") and k != "common.share-picture":
            fail(f"2 {k}: no element uses it")

    for r in access_rows:
        for k in (r["label_key"] + " " + r["hint_key"]).split():
            if not any(x == k or x.startswith(k + ".") for x in keys):
                fail(f"3 {r['element']}: {k} is missing")
    for r in old_copy:
        if r["plural"] not in keys.get(r["key"], {}):
            fail(f"3 {r['key']}: the accessibility plan's key is gone")

    for r in copy:
        if r["kind"] == "screen-reader":
            if r["max_length"] != SPOKEN:
                fail(f"4 {r['key']}: spoken words have no length limit")
        elif not r["max_length"].isdigit():
            fail(f"4 {r['key']}: no limit")
        elif max(len(r["text"]), len(r["longest_example"])) > int(r["max_length"]):
            fail(f"4 {r['key']}: longer than {r['max_length']}")

    seen = {}
    for s in screens:
        if s in ("case-study", "project-preview"):
            continue
        for part in ("title", "description", "description" + WITH_CHAT):
            for r in keys.get(f"{s}.screen.{part}", {}).values():
                seen.setdefault(r["text"], []).append(s)
    for p in projects.values():
        seen.setdefault(p["title"] + SUFFIX, []).append(p["slug"])
        seen.setdefault(p["description"], []).append(p["slug"])
        if len(p["title"] + SUFFIX) > 60:
            fail(f"5 {p['slug']}: its page title is over 60 characters")
        if not 70 <= len(p["description"]) <= 160:
            fail(f"5 {p['slug']}: its description is not 70 to 160 characters")
    for text, where in seen.items():
        if len(where) > 1:
            fail(f"5 {where}: the same title or description")
    for k, forms in keys.items():
        r = next(iter(forms.values()))
        if k.endswith(".screen.title") and not r["text"].endswith(SUFFIX):
            fail(f"5 {k}: does not end with Carthas")
        if (
            k.removesuffix(WITH_CHAT).endswith(".screen.description")
            and not 70 <= len(r["longest_example"]) <= 160
        ):
            fail(f"5 {k}: {len(r['longest_example'])} characters, not 70 to 160")

    def voice(name, text):
        if "!" in text:
            fail(f"6 {name}: an exclamation mark")
        if "'" in text or '"' in text:
            fail(f"6 {name}: a straight quotation mark")
        if found := re.findall(rf"\b(?:{AVOID})\b", text, re.I):
            if not (name.startswith("mail.summary") or found == ["users"]):
                fail(f"6 {name}: avoided word {found}")
        if found := re.findall(rf"\b(?:{NEVER})\b", text, re.I):
            fail(f"6 {name}: a name that stays out: {found}")
        if found := re.findall(NEGATIVE, text, re.I):
            fail(f"6 {name}: write the negative out: {found}")
        for s in sentences(text):
            if len(s.split()) > 25:
                fail(f"6 {name}: {len(s.split())} words in one sentence: {s}")

    for r in copy:
        voice(r["key"], r["text"])
        voice(r["key"], r["longest_example"])
    for p in projects.values():
        for k, v in p.items():
            for text in [v] if isinstance(v, str) else v if isinstance(v, list) else []:
                for t in text.values() if isinstance(text, dict) else [text]:
                    # The project's own screens may say You’re; how is a note that no page shows.
                    if not (isinstance(text, dict) and t == text.get("how")):
                        voice(f"{p['slug']}.{k}", t)

    for r in copy:
        k = r["key"]
        if k.startswith("mail."):
            continue
        extra = set(re.findall(r"\d[\d,.%]*(?<![.,])", r["text"])) - NUMBERS_ALLOWED.get(k, set())
        if extra:
            fail(f"7 {k}: a number: {sorted(extra)}")
        if r["kind"] == "error" and (found := re.findall(rf"\b(?:{CAUSE})\b", r["text"], re.I)):
            fail(f"7 {k}: names a cause: {found}")
        if k.startswith("home."):
            for p in projects.values():
                if p["name"].lower() in r["text"].lower():
                    fail(f"7 {k}: Home names a project")

    text = {k: next(iter(forms.values()))["text"] for k, forms in keys.items()}
    for group in SAME:
        if len({text.get(k) for k in group}) != 1:
            fail(f"8 {group}: not the same words")
    for k, words in APPROVED.items():
        if text.get(k) != words:
            fail(f"8 {k}: differs from the approved words")
    return fails


def load():
    projects = {}
    for f in sorted((DESIGN / "content/work").glob("*/index.json")):
        projects[f.parent.name] = json.loads(f.read_text(encoding="utf-8"))
    return dict(
        copy=rows(DESIGN / "copy/en.csv"),
        elsewhere=rows(DESIGN / "copy/words-elsewhere.csv"),
        element_rows=elements(),
        access_rows=rows(DESIGN / "accessibility.csv"),
        old_copy=rows(DESIGN / "copy/spoken-keys.csv"),
        projects=projects,
    )


if __name__ == "__main__":
    data = load()
    assert list(data["copy"][0]) == COLUMNS, "the columns differ"
    found = check(**data)
    print("\n".join(found))
    print(
        f"{len(data['copy'])} rows, {len({r['key'] for r in data['copy']})} keys, {len(data['element_rows'])} elements, {len(found)} failures"
    )
    sys.exit(bool(found))
