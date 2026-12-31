"""The hand-off's browser probes also invoke tsc by name."""

import hashlib
import os
from pathlib import Path

import pytest

from checks.toolchain import TOOLS, compiler


@pytest.fixture(scope="session", autouse=True)
def pinned_compiler():
    with pytest.MonkeyPatch.context() as patch:
        patch.setenv("PATH", str(compiler()), prepend=os.pathsep)
        yield


@pytest.fixture(scope="session")
def chrome_options():
    """AC-app-78: check the browser bytes on both local and clean hosted runners."""
    pin = TOOLS["chrome"]
    testing = os.environ.get("TEST_CHROME")
    name = "Google Chrome for Testing" if testing else "Google Chrome"
    contents = Path(testing or "/Applications/Google Chrome.app") / "Contents"
    framework = (
        contents / f"Frameworks/{name} Framework.framework/Versions" / pin["version"] / f"{name} Framework"
    )
    with framework.open("rb") as stream:
        expected = pin["testing-framework-sha256" if testing else "mac-framework-sha256"]
        assert hashlib.file_digest(stream, "sha256").hexdigest() == expected
    return {"channel": "chrome", "executable_path": contents / "MacOS" / name, "args": ["--disable-gpu"]}
