"""The design gate must reject a broken example of each rule, before any implementation."""

import csv
from itertools import product
import json
from pathlib import Path
import subprocess
import sys

import pytest

from draw_hall import tick_at, first_strike, lightning, pulse
from measure_flash import gate
from pack import D, acceptance, files, validate, plan_errors


def test_real_pack():
    subprocess.run([sys.executable, D / "tools/check"], check=True)


@pytest.mark.parametrize("program", ["check_screens_samples.py", "check_items_4_5_7_samples.py"])
def test_drawing_failures(program):
    # The screen samples damage rules 1, 5 and 6 and the system samples 2, 7, 8 and 10.
    subprocess.run([sys.executable, D / "tools" / program], check=True)


@pytest.mark.parametrize(
    "rule,filename,column,damage,diagnostic",
    [
        (1, "screens.csv", "screen", None, "expected screen,name"),
        (2, "motion.csv", "motion", "", "blank or duplicate"),
        (3, "flows/UC-01-owner-decides.md", "UC-01.d", "", "has no cancel path"),
        (4, "navigation.csv", "if_target_missing", "", "launch does not say what a missing target shows"),
        (5, "states.csv", "person_can", "", "incomplete state"),
        (8, "components.csv", "looks", "", "skip-link.page says no to default without a reason"),
        (11, "interactions.csv", "repeated", "", "missing tap, repeat, busy or exit for home.skip-link"),
        (12, "accessibility.csv", "role", "", "invalid role or grouping for home.skip-link"),
        (13, "criteria.csv", "then", "looks right", "unspecified outcome"),
        (13, "criteria.csv", "picture", "home.full.web-1440.dark.default", "2 picture checks"),
        (15, "build-plan.csv", "needs", "scaffold", "scaffold must come first"),
    ],
)
def test_reject_damage(tmp_path, rule, filename, column, damage, diagnostic):
    # Write only to the copied file: the other paths link to shared inputs.
    folder = D
    for name in Path(filename).parts:
        location = tmp_path / folder.relative_to(D)
        location.mkdir(exist_ok=True)
        for item in folder.iterdir():
            if item.name != name:
                (location / item.name).symlink_to(item)
        folder /= name
    broken = tmp_path / filename
    if filename.endswith(".md"):
        lines = folder.read_text().splitlines(keepends=True)
        broken.write_text("".join(line for line in lines if not line.startswith("| " + column + " |")))
    else:
        with folder.open(newline="") as source:
            rows = list(csv.reader(source))
        index = rows[0].index(column)
        rows[0 if damage is None else 1][index] = damage or ""
        with broken.open("w", newline="") as out:
            csv.writer(out).writerows(rows)
    errors = validate(tmp_path)
    assert any(f"rule {rule}:" in message and diagnostic in message for message in errors), errors[:5]


@pytest.mark.parametrize(
    "criterion,picture,diagnostic",
    [
        ("AC-app-144", "", "skip-link has 0 picture checks"),
        ("AC-home-full-45", "", "home names no guide drawing"),
        ("AC-home-full-45", "home.full.web-1440.dark.huge", "missing or misassigned picture"),
    ],
)
def test_every_guide_is_named(criterion, picture, diagnostic):
    """Visual comparisons: every page and visible component is looked at beside a guide that can be drawn."""
    tables, _ = files(D)
    next(row for row in tables["criteria.csv"] if row["id"] == criterion)["picture"] = picture
    (error,) = acceptance(tables, D)
    assert "rule 13:" in error and diagnostic in error


def test_ownership_and_dependency_order():
    """Rule 15: every item exactly once, every dependency strictly earlier."""
    with (D / "build-plan.csv").open(newline="") as source:
        parts = list(csv.DictReader(source))
    items = {item for p in parts for item in p["covers"].split()}
    assert not list(plan_errors(parts, items))
    for i, part in enumerate(parts):
        for j, other in enumerate(parts):
            changed = parts.copy()
            changed[i] = dict(part, needs=other["part"])
            assert bool(list(plan_errors(changed, items))) == (j >= i), (i, j)
        for item in items:
            changed = parts.copy()
            changed[i] = dict(part, covers=part["covers"] + " " + item)
            assert list(plan_errors(changed, items)), (i, item)
        for item in part["covers"].split():
            changed = parts.copy()
            changed[i] = dict(part, covers=" ".join(x for x in part["covers"].split() if x != item))
            assert list(plan_errors(changed, items)), item


def test_delayed_strikes():
    """AC-home-full-36: lower ticks lag, and the still cannot borrow a future pulse."""
    for side, tick in product(range(2), range(263)):
        assert tick_at(side, tick) == 110 * tick + 61 * side
    for clock in range(110):
        lower = first_strike(1, clock)
        assert (lower is None) == (clock < 61)
        assert lightning(clock)[2] == pulse(clock) + (pulse(clock - 61) if clock >= 61 else "")


def test_flash_boundary():
    """AC-app-59 and 60: area is inclusive; stroke width is exclusive."""
    assert gate(10912, 3.39)
    assert not gate(10913, 3.39)
    assert not gate(10912, 3.4)


def test_phone_samples(tmp_path):
    """AC-app-101: the shared tables must still read all staged message examples."""
    subprocess.run(
        [sys.executable, D / "tools/make_message_code.py", D / "contact", tmp_path, "python", "typescript"],
        check=True,
    )
    samples = json.loads((D / "contact/message-samples.json").read_text())
    probe = tmp_path / "probe.ts"
    probe.write_text(
        'import {read} from "./message_format.ts";\n'
        'import {readFileSync} from "node:fs";\n'
        'const texts: string[] = JSON.parse(readFileSync(0, "utf8"));\n'
        "console.log(JSON.stringify(texts.map(read)));\n"
    )
    verdicts = subprocess.run(
        ["node", probe],
        input=json.dumps([s["text"] for s in samples]),
        text=True,
        capture_output=True,
        check=True,
    )
    sys.path.insert(0, str(tmp_path))
    try:
        from message_format import read

        for sample, typescript in zip(samples, json.loads(verdicts.stdout), strict=True):
            assert typescript == sample["want"], sample["why"]
            assert read(sample["text"]) == sample["want"], sample["why"]
    finally:
        sys.path.pop(0)
        sys.modules.pop("message_format", None)


def test_explicit_leave_order():
    """AC-app-103: all six-action model traces, including changes of ownership."""
    run = subprocess.run(
        ["node", D / "tools/check_order_rules.ts", "", "60", "6"], check=True, text=True, capture_output=True
    )
    assert "every order of up to 6 happenings" in run.stdout


def test_refused_summary_delete():
    """AC-app-103: the order check must expose a refused removal of the remaining summary."""
    result = subprocess.run(
        ["node", D / "tools/check_order_rules.ts", "refuse-delete", "60", "5"], text=True, capture_output=True
    )
    assert result.returncode == 1, result.stdout
    assert "visitor m1 > ends > summary > delete visitor > delete answerer" in result.stdout
