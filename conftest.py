"""The hand-off's browser probes also invoke tsc by name."""

import hashlib
import json
import os
from pathlib import Path
import platform

import playwright
import pytest

from checks import build, inputs
from checks.toolchain import TOOLS, chrome, compiler


def pytest_report_header():
    """AC-app-140: what this run measures with, so that two runs that differ can be compared."""
    browsers = json.loads((Path(playwright.__file__).parent / "driver/package/browsers.json").read_text())
    engines = {
        b["name"]: f"{b['browserVersion']} ({b['revision']})"
        for b in browsers["browsers"]
        if b["name"] in ("firefox", "webkit")
    }
    content = hashlib.sha256()
    for name, data in inputs.inputs():
        content.update(f"{name} {hashlib.sha256(data).hexdigest()}\n".encode())
    return [
        f"image: {platform.platform()}, Node {TOOLS['node']}",
        f"browsers: Chrome {TOOLS['chrome']['version']}, Firefox {engines['firefox']}, WebKit {engines['webkit']}",
        f"font: {hashlib.sha256(build.FONT.read_bytes()).hexdigest()}",
        f"inputs: {content.hexdigest()}",
    ]


@pytest.fixture(scope="session", autouse=True)
def pinned_compiler():
    with pytest.MonkeyPatch.context() as patch:
        patch.setenv("PATH", str(compiler()), prepend=os.pathsep)
        yield


@pytest.fixture(scope="session")
def chrome_options():
    """AC-app-78: check the browser bytes on both local and clean hosted runners."""
    return chrome()
