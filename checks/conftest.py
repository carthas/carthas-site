import json
import subprocess
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright
import pytest

from checks import build, components, inputs
from checks.runtime import runtime


@pytest.fixture(scope="session", autouse=True)
def worker_runtime(pinned_compiler):
    """AC-app-78: generate types before Worker compilation; keep Node out of the Worker."""
    runtime()
    subprocess.run(["tsc", "-p", "checks/store.tsconfig.json"], check=True)


@pytest.fixture(scope="session")
def staged(pinned_compiler):
    """Later pages and component examples from the current components, never an earlier run."""
    return components.stage()


@pytest.fixture(scope="session")
def history_probe(pinned_compiler, tmp_path_factory):
    folder = tmp_path_factory.mktemp("history")
    subprocess.run(
        ["tsc", "--strict", "--target", "es2022", "--outDir", folder, "checks/browser/history.ts"], check=True
    )
    return folder / "history.js"


@pytest.fixture(scope="module", params=["chromium", "firefox", "webkit"])
def engine(request, chrome_options):
    with sync_playwright() as play:
        name = request.param
        options = chrome_options if name == "chromium" else {}
        browser = getattr(play, name).launch(**options)
        try:
            yield browser
        finally:
            browser.close()


@pytest.fixture(scope="session")
def slots(staged):
    files = {build.DIST / path: name for path, name in build.routes()}
    # The test-only root stands for the refused POST body, never a public GET.
    files[staged / "index.html"] = "contact-failed"
    app = json.loads((inputs.DESIGN / "mockups/fixtures/app.json").read_text())
    slug = app["name"].lower().replace(" ", "-")
    for row in inputs.table("navigation.csv"):
        if row["id"].startswith("address-app"):
            route = urlsplit(row["deep_link"]).path.lstrip("/").replace("<app>", slug)
            files[staged / route / "index.html"] = row["to"]
    return files
