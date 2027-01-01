"""The owner command: its scenarios on the local service, and its parts on this Mac without a key."""

import os
from pathlib import Path
import re
import subprocess
import sys

import pytest

from chat.command import carthas_chat, setup
from checks.runtime import isolated

SCENARIOS = {
    "AC-app-129": ("command.ts", "approval"),
    "AC-app-125-126": ("command.ts", "phones"),
    "last-phone-of-a-joined-chat": ("command.ts", "waiting"),
    "AC-app-104": ("command.ts", "restore"),
    "AC-app-104-twice": ("command.ts", "twice"),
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


def test_the_installed_command_runs_against_the_local_service(tmp_path):
    """README.md, Owner command: the way to try the chip, here with the stand-in where setup puts the helper."""
    folder = tmp_path / "Library/Application Support/carthas-chat"
    folder.mkdir(parents=True)
    helper, key = folder / "carthas-chat", folder / "key"
    stand_in = Path("checks/authorize.ts").resolve()
    helper.write_text(
        f"#!/usr/bin/env python3\nimport os, sys\nos.execvp('node', ['node', {str(stand_in)!r}, *sys.argv[1:]])\n"
    )
    helper.chmod(0o755)
    subprocess.run([helper, "create", key], check=True)
    setup.install(tmp_path / ".local/bin/carthas-chat")
    (folder / "key.refuse").touch()
    done = subprocess.run(
        [sys.executable, "-m", "checks.on_this_mac"],
        env={**os.environ, "HOME": str(tmp_path)},
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert done.returncode == 0, done.stderr
    cancelled = "$ carthas-chat phones\nNot approved. Nothing was done.\nExit 1\n"
    approved = r"\$ carthas-chat phones\nTest phone: paired on .+, not connected yet\nExit 0\n"
    calls = "The service answered:\nchallenge 200\nchallenge 200\nopen 200\nphones 200\n"
    assert re.fullmatch(re.escape(cancelled) + approved + calls, done.stdout), done.stdout
    assert len((folder / "key.asked").read_text().splitlines()) == 2
