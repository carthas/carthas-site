"""The owner command: its scenarios on the local service, and its parts on this Mac without a key."""

import re
import subprocess
import sys

import pytest

from chat.command import carthas_chat, setup
from checks.runtime import isolated

SCENARIOS = {
    "AC-app-129": ("command.ts", "approval"),
    "AC-app-125-126": ("command.ts", "phones"),
    "AC-app-104": ("command.ts", "restore"),
    "chats-site-copies": ("command.ts", "manage"),
    "long-chat": ("command.ts", "pages"),
    "AC-app-129-every-order": ("owner.ts", "approvals"),
    "AC-app-104-every-stop": ("owner.ts", "restores"),
}


@pytest.mark.parametrize("script, scenario", SCENARIOS.values(), ids=SCENARIOS)
def test_command(script, scenario):
    done = subprocess.run(
        ["node", f"checks/{script}", scenario],
        env={**isolated(), "PYTHON": sys.executable},
        capture_output=True,
        text=True,
        timeout=180,
    )
    print(done.stdout)
    assert done.returncode == 0, done.stderr


def test_a_camera_reads_the_pairing_code(tmp_path):
    """owner-command.md: `phones pair` prints a code for the camera."""
    helper, scan = tmp_path / "helper/carthas-chat", tmp_path / "scan"
    setup.build(helper)
    subprocess.run(["swiftc", "-o", scan, "checks/scan.swift"], check=True)
    link = f"{carthas_chat.SITE}/pair/#{'a-_9' * 10}xyz"
    printed = carthas_chat.camera(carthas_chat.Mac([helper], None).run("draw", text=link).splitlines())
    rows = []
    for row in printed.splitlines():
        cells = re.findall(r"\x1b\[38;5;(\d+);48;5;(\d+)m▀", row)
        rows += ["".join("1" if color == "16" else "0" for color in half) for half in zip(*cells)]
    read = subprocess.run([scan], input="\n".join(rows), capture_output=True, text=True, check=True)
    assert read.stdout.strip() == link


def test_the_installed_command_refuses_a_mac_without_a_key(tmp_path):
    command = tmp_path / "bin/carthas-chat"
    setup.install(command)
    done = subprocess.run([command, "phones"], env={"HOME": str(tmp_path)}, capture_output=True, text=True)
    assert (done.returncode, done.stdout) == (
        1,
        "This Mac is not set up for carthas-chat. Nothing was done.\n",
    )
    assert not (tmp_path / "Library/Application Support/carthas-chat").exists()
