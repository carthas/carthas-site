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
        ("agent-order.ts", "two chats on the agent, rules and ledger"),
        ("agent-paid.test.ts", "# fail 0"),
    ],
    ids=[
        "AC-app-103",
        "AC-app-107-137-contracts",
        "AC-app-107-137-worker",
        "AC-app-110-138-agent",
        "AC-app-114-138-agent-worker",
        "AC-app-108-134-orders",
        "AC-app-109-136-judge",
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


@pytest.mark.parametrize(
    "fault, path, finding",
    [
        ("free-retry", "send-a > day > write-a > restart > write-a", "a request without its own reservation"),
        ("forget-charge", "send-a > day > write-a > delete", "held money differs from open requests"),
        ("keep-provision", "send-a > delete", "held money differs from open requests"),
        ("ignore-stop", "send-a > day > write-a > refused-0", "a stop about money did not persist"),
        ("last-tenth", "send-a > send-b", "a new chat took the last tenth"),
        (
            "lose-cancelled",
            "send-a > day > slowwrite-a > send-a > grant",
            "held money differs from open requests",
        ),
        ("late-summary", "send-a > day > write-a > send-a > receipt-0", "a late summary was stored"),
    ],
)
def test_AC_app_123_finds_planted_money_faults(fault, path, finding):
    result = subprocess.run(
        ["node", "checks/agent-order.ts", fault],
        env=isolated(),
        capture_output=True,
        text=True,
        timeout=120,
    )
    assert result.returncode == 1, result.stdout
    assert f"counterexample: {path}\n" in result.stderr
    assert finding in result.stderr
