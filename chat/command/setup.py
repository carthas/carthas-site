"""Set up the owner's Mac: build the helper, make its key in the security chip, install the command.

Run it again after a change here. It keeps the key, because a new one would need a deployment.
"""

import os
from pathlib import Path
import subprocess
import sys

from chat.command import carthas_chat

SOURCE = Path(__file__).parent
COMMAND = Path.home() / ".local/bin/carthas-chat"


def build(helper):
    helper.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    fresh = helper.with_name("new")
    subprocess.run(
        ["swiftc", "-O", "-warnings-as-errors", "-o", fresh, SOURCE / "authorize.swift"], check=True
    )
    # macOS kills a signed program whose file was overwritten in place.
    os.replace(fresh, helper)


def install(command):
    """A copy, so that a change in the repository reaches the owner's command only through this setup."""
    python = Path(sys.base_prefix) / f"bin/python{sys.version_info.major}.{sys.version_info.minor}"
    command.parent.mkdir(parents=True, exist_ok=True)
    fresh = command.with_name(command.name + ".new")
    fresh.write_text(f"#!{python} -I\n{(SOURCE / 'carthas_chat.py').read_text()}")
    fresh.chmod(0o755)
    os.replace(fresh, command)


def public_half(helper, key):
    word = "public" if key.exists() else "create"
    return subprocess.run([helper, word, key], check=True, capture_output=True, text=True).stdout.strip()


def main():
    build(carthas_chat.HELPER)
    install(COMMAND)
    print("carthas-chat is installed. The Worker's OWNER_KEY setting is this public half:")
    print(public_half(carthas_chat.HELPER, carthas_chat.KEY))


if __name__ == "__main__":
    main()
