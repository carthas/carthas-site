"""Build from the repository root; never accept a previous run's output."""

import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from urllib.parse import urlsplit

from checks import toolchain
from checks.inputs import DESIGN, SITE, stale, table
from hosting import tools

DIST = Path("dist")
SITE_BUILD = [*toolchain.ASTRO, "build"]
FONT = DESIGN / "assets/fonts/space-grotesk-latin-wght.woff2"
NOTICE = DESIGN / "assets/fonts/OFL-Space-Grotesk.txt"


def apps():
    return [json.loads(p.read_text()) for p in sorted((DESIGN / "content/apps").glob("*/index.json"))]


def routes():
    """Every public address. A refused POST has no URL."""
    for row in table("navigation.csv"):
        if row["from"] != "deep-link" or row["how"] != "push":
            continue
        screen = row["to"]
        if screen == "not-found":
            yield "404.html", screen
            continue
        route = urlsplit(row["deep_link"].split()[0]).path.lstrip("/")
        if screen == "apps" and not any(app["listed"] for app in apps()):
            continue
        if "<app>" in route:
            for app in apps():
                yield route.replace("<app>", app["slug"]) + "index.html", screen
            continue
        if "<slug>" not in route:
            yield route + "index.html", screen
            continue
        for source in (DESIGN / "content/work").glob("*/index.json"):
            project = json.loads(source.read_text())
            if (project["status"] == "working") == (screen == "case-study"):
                yield route.replace("<slug>", project["slug"]) + "index.html", screen


def asset_file(source):
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    return f"a/{source.parent.name}/{source.stem}.{digest}{source.suffix}"


def font_file():
    return asset_file(FONT)


def artwork():
    for row in table("assets.csv"):
        for name in row["exports"].split():
            if name.startswith("assets/exports/"):
                yield DESIGN / name


def inventory():
    return {path for path, _ in routes()} | {
        "index.html",
        "sitemap.xml",
        "_headers",
        "robots.txt",
        "speculation-rules.json",
        font_file(),
        *(asset_file(source) for source in artwork()),
        f"a/fonts/{NOTICE.name}",
    }


def require_inventory(root):
    if not root.is_dir() or root.is_symlink():
        raise ValueError(f"No build directory: {root}")
    files = set()
    for path in root.rglob("*"):
        if path.is_dir() and not path.is_symlink():
            continue
        if path.is_symlink() or not path.is_file() or not path.stat().st_size:
            raise ValueError(f"Invalid or empty output: {path}")
        files.add(path.relative_to(root).as_posix())
    require_files(files, inventory())


def require_files(files, expected):
    if len(files - {"_headers"}) > 20_000:
        raise ValueError("Too many static assets")
    if files != expected:
        raise ValueError(f"Missing: {sorted(expected - files)}; unexpected: {sorted(files - expected)}")


def main():
    if changes := stale(SITE):
        raise SystemExit(f"Run python -m checks.inputs --write and review: {sorted(changes)}")
    toolchain.install()
    tools.install()
    subprocess.run(SITE_BUILD, check=True)
    require_inventory(DIST)
    print(f"Checked {len(inventory())} nonempty outputs.", flush=True)
    # Exercise the exact bundles uploaded by CI. Rebuilding after pytest would detach
    # the module and its manifest from the runtime checks that accepted them.
    from hosting.package import BUNDLE, pack, verify

    head = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    with tempfile.TemporaryDirectory(dir=".tools") as work:
        sealed = Path(work).absolute() / "checked"
        pack(sealed, head)
        result = subprocess.call(
            [sys.executable, "-m", "pytest"], env={**os.environ, "CHECKED_SITE": str(sealed)}
        )
        if result:
            raise SystemExit(result)
        verify(sealed, head)
        if sys.argv[1:] == ["--release"]:
            sealed.rename(BUNDLE)


if __name__ == "__main__":
    main()
