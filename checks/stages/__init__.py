"""The whole site before an app is listed and after, built privately from the design's sample app."""

from datetime import datetime
import json
import os
from pathlib import Path
import subprocess

from checks.cases import fit
from checks.inputs import DESIGN, table
from checks.toolchain import ASTRO

ROOT = Path(".tools/stages")
STORES = {
    "app-store": ("app_store_url", "https://apps.apple.com/us/app/example/id1"),
    "google-play": ("google_play_url", "https://play.google.com/store/apps/details?id=example"),
}


def record(name, slug, stores, **changes):
    """The sample app of the drawings as a record of the site."""
    app = json.loads((DESIGN / "mockups/fixtures/app.json").read_text())
    day = datetime.strptime(app["privacy_date"], "%B %d, %Y").date().isoformat()
    questions = [{"question": question, "answer": answer} for question, answer in app["questions"]]
    urls = {STORES[store][0]: STORES[store][1] for store in stores}
    sample = {"name": name, "slug": slug, "listed": bool(stores), "questions": questions, "privacy_date": day}
    return app | sample | urls | changes


def longest_name():
    """The deck's tightest line for an app's name decides how long it may be."""
    return min(
        int(row["max_length"]) - len(row["text"].replace("{app}", ""))
        for row in table("copy/en.csv")
        if "{app}" in row["text"] and row["max_length"].isdecimal() and row["kind"] == "title"
    )


def read():
    """The records of each stage. Once listed, an app that waits for its store stands beside every state."""
    states = {
        state: json.loads((DESIGN / f"mockups/fixtures/apps.{state}.json").read_text())["stores"]
        for state in ("full", "long-data", "missing-data")
    }
    name = json.loads((DESIGN / "mockups/fixtures/app.json").read_text())["name"]
    full = record(name, "full", states["full"])
    long = {key: fit(full[key], 420) for key in ("purpose", "collects", "goes_to", "delete", "devices")}
    long["questions"] = [
        {"question": fit(q["question"], 120), "answer": fit(q["answer"], 420)} for q in full["questions"]
    ]
    waiting = record(name, "waiting", [])
    listed = [
        full,
        record(fit(name, longest_name()), "long-data", states["long-data"], **long),
        record(name, "missing-data", states["missing-data"]),
        record(name, "google-play", ["google-play"]),
        waiting,
    ]
    return {"before": [waiting], "listed": listed}


def build():
    for stage, records in read().items():
        ROOT.parent.mkdir(exist_ok=True)
        ROOT.with_name("stage.json").write_text(json.dumps(records))
        command = [*ASTRO, "build", "--config", "checks/stages/astro.config.ts"]
        subprocess.run(command, check=True, env={**os.environ, "STAGE": stage})
    return ROOT


def pages(stage):
    """Each page of the stage as (file, screen), worked out from the design's addresses and the sample records."""
    records = read()[stage]
    found = {"apps/index.html": "apps"} if any(app["listed"] for app in records) else {}
    for app in records:
        found |= {f"apps/{app['slug']}/{kind}/index.html": f"app-{kind}" for kind in ("privacy", "support")}
    return found
