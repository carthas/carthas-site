"""What the project and service parts show in each state of their pages, from the design's own records."""

from datetime import date
import json
import re
import tomllib

from checks.inputs import DESIGN, table

SCREENS = ("work", "project-preview", "case-study", "services", "about", "privacy", "app-support")
PICTURES = "content/work/lesswrong-reader/pictures-later.toml"


def limits():
    """The longest each project field may be, from the table in scope.md."""
    found = {}
    for line in (DESIGN / "scope.md").read_text().splitlines():
        cells = [cell.strip() for cell in line.strip("|").split("|")]
        if len(cells) != 4:
            continue
        for names, most in (cells[:2], cells[2:]):
            for name in names.split(", "):
                if number := re.search(r"(\d+)$", most):
                    found[name] = int(number[1])
    return found


def fit(text, length):
    """The same words again and again, up to the longest the field may be."""
    return (f"{text} " * length)[:length].rstrip().ljust(length, ".")


def longest(project):
    """The project with every field that these parts show at its limit."""
    most = limits()
    name = next(int(r["max_length"]) for r in table("copy/en.csv") if r["key"] == "work.project-preview")
    out = project | {"name": fit(project["name"], name), "problem": fit(project["problem"], most["problem"])}
    for field in ("title", "ownership", "availability", "problem_text", "limits", "result", "meaning"):
        if field in project:
            out[field] = fit(project[field], most[field])
    if "planned" in project:
        text = " ".join(project["planned"])
        # The table gives one limit for the count and the length: "2 to 4, each 100".
        out["planned"] = [fit(text[i:], most["planned[]"]) for i in range(4)]
    if "numbers" in project:
        out["numbers"] = [
            n | {"value": "9" * most["numbers[].value"], "label": fit(n["label"], most["numbers[].label"])}
            for n in project["numbers"]
        ]
        limit = next(
            int(r["max_length"]) for r in table("copy/en.csv") if r["key"] == "case-study.numbers-measured"
        )
        day = date.fromisoformat(project["measured_on"])
        line = next(r["text"] for r in table("copy/en.csv") if r["key"] == "case-study.numbers-measured")
        fixed = line.format(date=f"{day:%B} {day.day}, {day.year}", note="")
        out["measured_note"] = fit(project["measured_note"], limit - len(fixed))
        out["decisions"] = [
            {key: fit(d[key], most[f"decisions[].{key}"]) for key in ("heading", "reason")}
            for d in (project["decisions"] * 2)[: most["decisions[]"]]
        ]
    return out


def read():
    projects = [json.loads(p.read_text()) for p in (DESIGN / "content/work").glob("*/index.json")]
    projects.sort(key=lambda project: project["order"])
    pictures = tomllib.loads((DESIGN / PICTURES).read_text())["pictures"]
    fixtures = DESIGN / "mockups/fixtures"
    app = json.loads((fixtures / "app.json").read_text())
    person = next(r["text"] for r in table("copy/en.csv") if r["key"] == "about.name")
    cases = {}
    for row in table("states.csv"):
        screen, state = row["screen"], row["state"]
        if screen not in SCREENS or row["happens"] != "yes":
            continue
        name = f"{screen}.{state}"
        flags = json.loads((fixtures / f"{name}.json").read_text())
        shown = [longest(p) for p in projects] if state == "long-data" else projects
        if not flags.get("numbers", True):
            shown = [
                {k: v for k, v in p.items() if k not in ("numbers", "measured_on", "measured_note")}
                for p in shown
            ]
        case = {"screen": screen}
        if screen == "work":
            case["projects"] = shown[:1] if state == "missing-data" else shown
        elif "project" in flags:
            case["project"] = next(p for p in shown if p["slug"] == flags["project"])
            if state == "long-data":
                # Exercise the public-link slots only in the isolated layout examples.
                profile = tomllib.loads((DESIGN / "copy/profile.toml").read_text())
                case["project"] = case["project"] | {"source_url": profile["github_url"]}
                if screen == "case-study":
                    case["next"] = shown[-1]
            if flags.get("pictures"):
                case["project"] = case["project"] | {"pictures": pictures}
            elif name == "case-study.long-data":
                # The state's row adds the later pictures, with the longest captions.
                most = limits()
                long = [
                    p
                    | {
                        "alt": fit(p["alt"], most["pictures[].alt"]),
                        "caption": fit(p["caption"], most["pictures[].caption"]),
                    }
                    for p in pictures
                ]
                case["project"] = case["project"] | {"pictures": long}
        elif screen == "about":
            profile = tomllib.loads((DESIGN / "copy/profile.toml").read_text())
            case["profile"] = {"email": profile["email"]} | {
                f"{site}_url": profile[f"{site}_url"] for site in flags["profiles"]
            }
            case["studies"] = [p for p in projects if p["status"] == "working"]
            if flags["portrait"]:
                case["portrait"] = person
        elif screen == "privacy":
            # The hand-off's state has the chat open. The published build, without it, is in the frame's walk.
            case["chat"] = True
        elif screen == "app-support":
            case["questions"] = [{"heading": q, "reason": a} for q, a in app["questions"]]
        cases[name] = case
    return cases
