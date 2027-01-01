"""Run the store contract and its local Worker from the normal every-change gate."""

import subprocess

import pytest

from checks.runtime import isolated


@pytest.mark.parametrize(
    "script, signal",
    [
        ("order.ts", "through six actions on Store and Inventory"),
        ("store.test.ts", "# fail 0"),
        ("live.ts", "empty snapshot and no replayed content"),
        ("agent.test.ts", "# fail 0"),
        ("agent-live.ts", "the unsent mail left after the sender worked"),
    ],
    ids=[
        "AC-app-103",
        "AC-app-107-137-contracts",
        "AC-app-107-137-worker",
        "AC-app-110-138-agent",
        "AC-app-114-138-agent-worker",
    ],
)
def test_store(script, signal):
    run = subprocess.run(
        ["node", "--test-reporter=tap", f"checks/{script}"],
        env=isolated(),
        capture_output=True,
        text=True,
        timeout=120,
    )
    print(run.stdout)
    assert run.returncode == 0, run.stderr
    assert signal in run.stdout


def test_AC_app_103_detects_refused_owner_deletion():
    result = subprocess.run(
        ["node", "checks/order.ts", "refuse-delete"],
        env=isolated(),
        capture_output=True,
        text=True,
        timeout=120,
    )
    assert result.returncode == 1, result.stdout
    assert "m1 > end > summary > visitor-delete > owner-delete" in result.stderr
    assert "wrong event or refused transition" in result.stderr
