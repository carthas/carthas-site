"""AC-app-87: edit the site's sources as the README says, on the local development server."""

from contextlib import contextmanager
import csv
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
from urllib.request import urlopen

from playwright.sync_api import sync_playwright
import pytest

from checks import build
from checks.toolchain import ASTRO

EXPORT = ["-m", "checks.inputs", "--write"]


@contextmanager
def dev_server(root):
    """Astro reuses a server already recorded for its folder and detaches under a coding agent, unless told not to."""
    with subprocess.Popen(
        [*ASTRO, "dev", "--port", "0", "--ignore-lock"],
        cwd=root,
        start_new_session=True,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        env={**os.environ, "NO_COLOR": "1"},
    ) as process:
        try:
            for line in process.stdout:
                if match := re.search(r"Local\s+(http://\S+?)/?(?=[\s\"\\])", line):
                    yield match[1].rstrip("/"), process.pid
                    return
                print(line, end="")
            raise RuntimeError("Astro stopped before readiness")
        finally:
            if process.poll() is None:
                os.killpg(process.pid, signal.SIGTERM)
            process.wait(timeout=10)


@pytest.fixture(scope="module")
def copy(tmp_path_factory):
    """The edits never touch the working copy."""
    root = tmp_path_factory.mktemp("editing") / "site"
    for folder in ("site", "design", "checks"):
        shutil.copytree(folder, root / folder, ignore=shutil.ignore_patterns("__pycache__", "mockups"))
    for file in ("astro.config.ts", "package.json", "tsconfig.base.json"):
        shutil.copyfile(file, root / file)
    (root / "node_modules").symlink_to(Path("node_modules").absolute())
    return root


@pytest.fixture(scope="module")
def dev(copy):
    with dev_server(copy) as server:
        yield server


@pytest.fixture(scope="module")
def browser(chrome_options):
    with sync_playwright() as play:
        chrome = play.chromium.launch(**chrome_options)
        try:
            yield chrome
        finally:
            chrome.close()


def replace(path, old, new):
    text = path.read_text()
    assert text.count(old) == 1, path
    path.write_text(text.replace(old, new))


def edit_deck(root):
    path = root / "design/copy/en.csv"
    with path.open(encoding="utf-8", newline="") as stream:
        rows = list(csv.DictReader(stream))
    next(row for row in rows if row["key"] == "common.share-picture")["text"] = "The mark and one line."
    with path.open("w", encoding="utf-8", newline="") as stream:
        table = csv.DictWriter(stream, rows[0])
        table.writeheader()
        table.writerows(rows)


def edit_record(root):
    replace(
        root / "design/content/work/home-inspection-app/index.json",
        '"title": "Enter the inspection once"',
        '"title": "Write each finding once"',
    )


def edit_template(root):
    replace(root / "site/layouts/Page.astro", "data-screen={screen}", 'data-screen="edited"')


def edit_style(root):
    replace(root / "design/tokens/base.tokens.json", '"value": 44,', '"value": 52,')


@pytest.mark.parametrize(
    "edit, commands, path, shown, before, after",
    [
        (
            edit_deck,
            [EXPORT],
            "/",
            "document.querySelector('meta[property=\"og:image:alt\"]')?.content",
            "The Carthas diamond with the words: Take the busywork out of work.",
            "The mark and one line.",
        ),
        (
            edit_record,
            [],
            "/work/home-inspection-app/",
            "document.querySelector('h1')?.textContent.trim()",
            "Enter the inspection once",
            "Write each finding once",
        ),
        (edit_template, [], "/", "document.querySelector('main')?.dataset.screen", "home", "edited"),
        (
            edit_style,
            [["design/tools/generate.py"], EXPORT],
            "/",
            "document.querySelector('[data-theme-switch]')?.offsetHeight",
            44,
            52,
        ),
    ],
    ids=["deck", "record", "template", "style"],
)
def test_AC_app_87_reload(copy, dev, browser, edit, commands, path, shown, before, after):
    """The open page shows the edit without anyone reloading it or restarting the server."""
    origin, _ = dev
    page = browser.new_page()
    try:
        # A write that lands before the page joins the server's update channel is never announced to it.
        with page.expect_console_message(lambda message: message.text == "[vite] connected."):
            page.goto(origin + path)
        assert page.evaluate(shown) == before
        edit(copy)
        for command in commands:
            subprocess.run([sys.executable, *command], cwd=copy, check=True)
        page.wait_for_function(f"after => {shown} === after", arg=after, timeout=15_000)
    finally:
        page.close()


def test_AC_app_87_loopback(dev):
    """Nobody else on the network can open the unfinished pages."""
    origin, group = dev
    listing = subprocess.check_output(
        ["lsof", "-nP", "-a", "-g", str(group), "-iTCP", "-sTCP:LISTEN", "-Fn"], text=True
    )
    assert {line[1:] for line in listing.splitlines() if line.startswith("n")} == {
        origin.removeprefix("http://")
    }
    assert origin.startswith("http://127.0.0.1:")


def test_AC_app_87_release_has_no_preview_code(dev):
    """The reload client that the development server adds to a page stays out of every released file."""
    origin, _ = dev
    with urlopen(origin, timeout=10) as response:
        assert b"/@vite/client" in response.read()
    files = [path for path in build.DIST.rglob("*") if path.is_file()]
    assert files
    for path in files:
        content = path.read_bytes()
        assert not [
            mark for mark in (b"/@vite", b"/@id/", b"/@fs/", b"import.meta.hot") if mark in content
        ], path
