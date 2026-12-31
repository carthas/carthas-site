import subprocess

import pytest

from checks import components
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
