"""Try the installed command: this Mac's own key and prompt, twice, against the real service run locally.

Run chat.command.setup first. Approve the first prompt and cancel the second.
"""

import subprocess

from chat.command import carthas_chat, setup
from checks.runtime import isolated

# The installed command knows one address only, so its main is called with another.
START = "import runpy, sys; sys.exit(runpy.run_path(sys.argv[1])['main'](sys.argv[3:], sys.argv[2]))"


def main():
    owner = setup.public_half(carthas_chat.HELPER, carthas_chat.KEY)
    python = setup.COMMAND.read_text().partition("\n")[0].removeprefix("#!").removesuffix(" -I")
    service = subprocess.Popen(
        ["node", "checks/serve.ts", owner],
        env=isolated(),
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    )
    try:
        address = service.stdout.readline().strip()
        for _ in range(2):
            print("$ carthas-chat phones", flush=True)
            done = subprocess.run([python, "-I", "-c", START, setup.COMMAND, address, "phones"])
            print(f"Exit {done.returncode}", flush=True)
    finally:
        calls, _ = service.communicate()
    print(f"The service answered:\n{calls}", end="")


if __name__ == "__main__":
    if not carthas_chat.KEY.exists():
        raise SystemExit("This Mac has no key. Run chat.command.setup first.")
    main()
