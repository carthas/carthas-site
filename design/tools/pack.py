"""Cross-item checks. The page, copy and token validators also run on their own."""

import csv
from collections import Counter
from pathlib import Path
import re
import subprocess
import sys

from check_items_1_2 import COLUMNS as ROUTES, STATES, check as check_routes
from check_items_4_5_7 import check as check_system
from tokens import load, TokenError

D = Path(__file__).resolve().parents[1]
FILES = """README.md scope.md decisions.md silk.md accessibility.md acceptance.md navigation-map.svg
copy/voice.md copy/profile.toml tokens/base.tokens.json tokens/dark.tokens.json tokens/light.tokens.json
components/components.css components/samples.html mockups/prototype/index.html
contact/message-format.md contact/message-samples.json contact/owner-command.md contact/form.md
contact/mails.md contact/chat-service.md contact/launch.md tools/check_order_rules.ts tools/theme.ts
tools/generate tools/render tools/check tools/measure_flash.py""".split()
COLUMNS = ROUTES | {
    "copy/en.csv": "key,kind,text,plural,max_length,placeholders,longest_example,notes",
    "copy/words-elsewhere.csv": "element,key,why",
    "copy/spoken-keys.csv": "key,plural",
    "components.csv": "component,variant,state,happens,looks,behaves,min_size",
    "components/measured.csv": "cell,theme,layout,size,text,pairs",
    "tokens/contrast.csv": "text_or_shape,background,used_for,needed_ratio",
    "mockups/devices.csv": "device,surface,platform,width,height,scale,safe_top,safe_bottom,largest_text",
    "assets.csv": "asset,kind,file,used_by,color,dark_version,sizes,exports,source,license,label_key",
    "states.csv": "screen,state,happens,trigger,shows,person_can,unsaved_work,leaves_to",
    "interactions.csv": "element,event,result,goes_to,motion,haptic,sound,while_busy,repeated,undo,keyboard,return_key",
    "motion.csv": "motion,used_for,from,to,duration,curve,interruptible,reduced_motion",
    "accessibility.csv": "element,read_with,label_key,role,value,hint_key,heading_level,state_words,announces,actions",
    "criteria.csv": "id,covers,given,when,then,check,fixture,picture,runs",
    "build-plan.csv": "part,kind,title,builds,covers,needs,crew_minutes,owner_step",
    "contact/message-format.csv": "kind,sent_by,field,type,limit,required,meaning",
    "contact/message-parts.csv": "part,field,type,limit,required,meaning",
}
KINDS = "scaffold theme components shell flow whole-app-check release".split()
WORD = r"[a-z][a-z0-9]*(?:-[a-z0-9]+)*"


def files(root):
    errors, tables = [], {}
    for name in FILES:
        if not (root / name).is_file() or not (root / name).stat().st_size:
            errors.append(f"{name}:1: rule 1: missing or empty")
    for name in ["flows", "mockups/screens", "mockups/fixtures"]:
        if not (root / name).is_dir():
            errors.append(f"{name}:1: rule 1: missing folder")
    for name, columns in COLUMNS.items():
        try:
            with (root / name).open(encoding="utf-8", newline="") as stream:
                reader = csv.DictReader(stream, strict=True)
                if reader.fieldnames != columns.split(","):
                    errors.append(f"{name}:1: rule 1: expected {columns}")
                tables[name] = list(reader)
                if not tables[name]:
                    errors.append(f"{name}:2: rule 1: empty table")
                for i, row in enumerate(tables[name], 2):
                    if None in row or None in row.values():
                        errors.append(f"{name}:{i}: rule 1: cell count")
        except (OSError, csv.Error, UnicodeError) as error:
            errors.append(f"{name}:1: rule 1: {error}")
    return tables, errors


def plan_errors(rows, required):
    owners, prior = {}, set()
    for i, row in enumerate(rows, 2):
        part = row["part"]
        where = f"build-plan.csv:{i}: rule 15: {part}"
        if not re.fullmatch(WORD, part) or part in prior or row["kind"] not in KINDS:
            yield f"{where}: invalid part, duplicate or unknown kind"
        if (
            not row["crew_minutes"].isdigit()
            or int(row["crew_minutes"]) < 1
            or not row["title"]
            or not row["builds"]
        ):
            yield f"{where}: missing scope or minutes"
        # A prerequisite must already have appeared. This also rejects cycles and self-dependencies.
        for dep in row["needs"].split():
            if dep not in prior:
                yield f"{where}: {dep} must come first"
        prior.add(part)
        for item in row["covers"].split():
            if item not in required or item in owners:
                yield f"{where}: {item} unknown or already owned by {owners.get(item)}"
            if item == "app" and row["kind"] != "whole-app-check":
                yield f"{where}: wrong whole-site owner"
            owners[item] = part
    for item in sorted(required - owners.keys()):
        yield f"build-plan.csv:1: rule 15: unowned {item}"


def behavior(t, root):
    screens = {r["screen"] for r in t["screens.csv"]}
    elements = {r["element"]: r for r in t["elements.csv"]}
    states = {(r["screen"], r["state"]) for r in t["states.csv"] if r["happens"] == "yes"}
    for screen in screens:
        for base in STATES:
            if not any(
                r["screen"] == screen and (r["state"] == base or r["state"].startswith(base + "-"))
                for r in t["states.csv"]
            ):
                yield f"states.csv:1: rule 5: {screen} lacks {base}"
    for i, r in enumerate(t["states.csv"], 2):
        screen, state = r["screen"], r["state"]
        if screen not in screens or not any(state == x or state.startswith(x + "-") for x in STATES):
            yield f"states.csv:{i}: rule 2: invalid {screen}.{state}"
        fields = [r[k] for k in ("shows", "person_can", "unsaved_work", "leaves_to")]
        if (
            not r["trigger"]
            or r["happens"] not in ("yes", "no")
            or (not all(fields) if r["happens"] == "yes" else any(fields))
        ):
            yield f"states.csv:{i}: rule 5: incomplete state or missing reason"
        if (screen, state) in states and not (root / f"mockups/fixtures/{screen}.{state}.json").is_file():
            yield f"states.csv:{i}: rule 5: missing fixture"
    motions = {r["motion"] for r in t["motion.csv"]}
    try:
        tokens, _ = load(root)
    except (TokenError, KeyError, ValueError):
        # The token validator reports the unresolved alias or invalid type with its file.
        return
    for i, r in enumerate(t["motion.csv"], 2):
        for column, kind in [("duration", "duration"), ("curve", "cubicBezier")]:
            if tokens.get(r[column], {}).get("type") != kind or not all(r.values()):
                yield f'motion.csv:{i}: rule 11: {r["motion"]} missing {kind} or reduced form'
    nav = {r["id"]: r["element"] for r in t["navigation.csv"]}
    events = {}
    for i, r in enumerate(t["interactions.csv"], 2):
        element, event = r["element"], r["event"]
        events[element, event] = r
        if element not in elements and element not in {s + ".screen" for s in screens}:
            yield f"interactions.csv:{i}: rule 2: unknown {element}"
        if set(r["motion"].split()) - motions or any(nav.get(k) != element for k in r["goes_to"].split()):
            yield f"interactions.csv:{i}: rule 2: unknown motion or destination"
        if not all(r[k] for k in ("result", "haptic", "sound", "undo")) or event not in EVENT_TYPES:
            yield f"interactions.csv:{i}: rule 11: incomplete event or undocumented gesture"
    for s in screens:
        for e in SYSTEM:
            if (s + ".screen", e) not in events:
                yield f"interactions.csv:1: rule 11: {s} lacks {e}"
    spoken = {r["element"]: r for r in t["accessibility.csv"]}
    for i, r in enumerate(t["elements.csv"], 2):
        name, kind = r["element"], r["kind"]
        if kind == "control":
            tap = events.get((name, "tap"), {})
            if (
                not tap.get("repeated")
                or not tap.get("while_busy")
                or set(tap["goes_to"].split()) != {n for n, k in nav.items() if k == name}
            ):
                yield f"elements.csv:{i}: rule 11: missing tap, repeat, busy or exit for {name}"
        if kind == "field":
            act = events.get((name, "typing"), {})
            if not act.get("keyboard") or not act.get("return_key"):
                yield f"elements.csv:{i}: rule 11: missing keyboard or return key for {name}"
        if name not in spoken:
            yield f"elements.csv:{i}: rule 12: {name} lacks a spoken row"
    for i, r in enumerate(t["accessibility.csv"], 2):
        name, role = r["element"], r["role"]
        kind = elements.get(name, {}).get("kind")
        if role not in ROLES.get(kind, set()) or (r["read_with"] and r["read_with"] not in elements):
            yield f"accessibility.csv:{i}: rule 12: invalid role or grouping for {name}"
        if role == "hidden":
            valid = not r["label_key"] and r["state_words"].startswith("no: ")
        else:
            valid = r["label_key"] or (kind == "text" and r["state_words"].startswith("none: "))
        if not valid or role == "heading" and r["heading_level"] not in {"1", "2", "3"}:
            yield f"accessibility.csv:{i}: rule 12: missing label, explanation or heading level for {name}"
    for s in screens:
        levels = [
            r["heading_level"]
            for r in t["accessibility.csv"]
            if r["element"].startswith(s + ".") and r["heading_level"]
        ]
        if (
            levels[:1] != ["1"]
            or levels.count("1") != 1
            or any(a == "1" and b == "3" for a, b in zip(levels, levels[1:]))
        ):
            yield f"accessibility.csv:1: rule 12: heading order for {s}"


SYSTEM = "back resize background reopened interrupted settings-changed".split()
EVENT_TYPES = set(
    SYSTEM
    + """agent-writes announced chat-deleted connect-late connect-refused connected connection-back
connection-lost connection-lost-long focus hover-link joined key left less-motion message-arrives motion-failed
motion-ready no-answer opened paste script-failed scripts-off scroll tap typing""".split()
)
ROLES = {
    "control": {"link", "button"},
    "field": {"text field", "hidden"},
    "heading": {"heading"},
    "picture": {"image", "hidden"},
    "text": {"text", "list", "log", "group", "heading"},
}
INPUTS = {"built site", "deployment inventory", "built site and budget.json", "maintenance workflows"}


def acceptance(t, root):
    flows = {f.stem[:5]: f.read_text() for f in (root / "flows").glob("*.md")}
    paths = {uc + ".main" for uc in flows}
    for source in flows.values():
        paths.update(re.findall(r"^\| (UC-\d+\.[a-z]\d*) \|", source, re.M))
    states = {r["screen"] + "." + r["state"] for r in t["states.csv"] if r["happens"] == "yes"}
    wanted = paths | states | {"app"}
    sheets = {
        r["component"]
        for r in t["components.csv"]
        if r["happens"] == "yes" and not r["looks"].startswith("Nothing: ")
    }
    pages = {
        f"{state}.{r['device']}.{theme}.default"
        for state in states
        for r in t["mockups/devices.csv"]
        if r["platform"] == "chromium"
        for theme in ("light", "dark")
    }
    covered, pictured = set(), Counter()
    for i, r in enumerate(t["criteria.csv"], 2):
        key = r["covers"]
        if key not in wanted or not re.fullmatch("AC-" + re.escape(key.replace(".", "-")) + r"-\d+", r["id"]):
            yield f"criteria.csv:{i}: rule 13: invalid target or id for {key}"
        covered.add(key)
        if (
            not all(r[k] for k in ("given", "when", "then", "fixture"))
            or r["runs"] not in {"every-change", "before-release"}
            or r["check"] not in {"screen", "unit", "device", "by-eye"}
        ):
            yield f"criteria.csv:{i}: rule 13: incomplete check or run stage"
        if re.search(
            r"\b(properly|correctly|quickly|nicely|as expected|looks right)\b", " ".join(r.values()), re.I
        ):
            yield f"criteria.csv:{i}: rule 13: unspecified outcome"
        f = r["fixture"]
        if (
            f not in INPUTS
            and not (root / f).exists()
            and not (root / "contact" / f).is_file()
            and not (f.split() and set(f.split()) <= states)
        ):
            yield f"criteria.csv:{i}: rule 13: unresolved fixture {f}"
        pics = r["picture"].split()
        if (
            (pics and r["check"] != "by-eye")
            or set(pics) - sheets - pages
            or (key in states and any(not p.startswith(key + ".") for p in pics))
        ):
            yield f"criteria.csv:{i}: rule 13: missing or misassigned picture"
        pictured.update(pics)
    for key in sorted(wanted - covered):
        yield f"criteria.csv:1: rule 13: uncovered {key}"
    for screen in sorted({r["screen"] for r in t["screens.csv"]}):
        if not any(name.startswith(screen + ".") for name in pictured):
            yield f"criteria.csv:1: rule 13: {screen} names no guide drawing"
    for key in sorted(sheets | set(pictured)):
        if pictured[key] != 1:
            yield f"criteria.csv:1: rule 13: {key} has {pictured[key]} picture checks"
    if len(t["criteria.csv"]) != 737 or len(paths) != 129 or len(states) != 57:
        yield "criteria.csv:1: rule 13: incomplete approved path, state or target inventory"
    required = (
        set(flows)
        | {r["screen"] for r in t["screens.csv"]}
        | {r["component"] for r in t["components.csv"]}
        | {"app"}
    )
    yield from plan_errors(t["build-plan.csv"], required)


def validate(root):
    t, errors = files(root)
    if errors:
        return errors
    for name, fields in [
        ("states.csv", "screen state"),
        ("motion.csv", "motion"),
        ("interactions.csv", "element event"),
        ("criteria.csv", "id"),
        ("accessibility.csv", "element"),
        ("contact/message-format.csv", "kind field"),
        ("contact/message-parts.csv", "part field"),
    ]:
        seen = set()
        for i, row in enumerate(t[name], 2):
            key = tuple(row[c] for c in fields.split())
            if key in seen or not all(key):
                errors.append(f"{name}:{i}: rule 2: blank or duplicate {key}")
            seen.add(key)
    errors.extend(check_routes(root))
    errors.extend(check_system(root))
    errors.extend(behavior(t, root))
    errors.extend(acceptance(t, root))
    return errors


def main():
    errors = validate(D)
    for rule, prog in [
        (4, ["make_navigation_map.py", "--check"]),
        (6, ["check_copy.py"]),
        (9, ["check_screens.py"]),
    ]:
        result = subprocess.run([sys.executable, *prog], cwd=D / "tools", capture_output=True, text=True)
        if result.returncode:
            errors.append(f"{prog[0]}:1: rule {rule}: {result.stdout}{result.stderr}")
    for error in errors:
        print(error)
    if not errors:
        print("Rules 1–13 and 15 passed. Design targets only; no implementation results.")
    return bool(errors)
