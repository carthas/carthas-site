import subprocess

from playwright.sync_api import sync_playwright
import pytest

from checks import build, components, inputs, stages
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
def staged_site(pinned_compiler):
    """The whole site before its first listing and after it, never an earlier run."""
    return stages.build()


@pytest.fixture(scope="session")
def history_probe(pinned_compiler, tmp_path_factory):
    folder = tmp_path_factory.mktemp("history")
    subprocess.run(
        ["tsc", "--strict", "--target", "es2022", "--outDir", folder, "checks/browser/history.ts"], check=True
    )
    return folder / "history.js"


@pytest.fixture(scope="session")
def swap_probe(pinned_compiler, tmp_path_factory):
    folder = tmp_path_factory.mktemp("swap")
    subprocess.run(
        ["tsc", "--strict", "--target", "es2022", "--outDir", folder, "checks/browser/swap.ts"], check=True
    )
    return folder / "swap.js"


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
def slots(staged, staged_site):
    files = {build.DIST / path: name for path, name in build.routes()}
    # The test-only root stands for the refused POST body, never a public GET.
    files[staged / "index.html"] = "contact-failed"
    # The list holds every state of an app. One short and one long app stand for the pages of the others.
    files[staged_site / "listed/index.html"] = "home"
    for path, screen in stages.pages("listed").items():
        if screen == "apps" or path.startswith(("apps/full/", "apps/long-data/")):
            files[staged_site / "listed" / path] = screen
    return files
