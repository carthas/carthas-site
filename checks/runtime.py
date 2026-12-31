"""The pinned local Worker toolchain. Never pick up cloud configuration from a developer account."""

import os
from pathlib import Path
import subprocess
import sys

from hosting.tools import WRANGLER

HOME = Path(".tools/worker").resolve()


def isolated():
    return {"PATH": os.environ["PATH"], "HOME": str(HOME), "WRANGLER_SEND_METRICS": "false", "CI": "true"}


def runtime():
    HOME.mkdir(parents=True, exist_ok=True)
    # checks.build installs this exact tree before sealing the runtime. A
    # direct pytest run needs the same npm ci, even on a warm cache.
    if not os.environ.get("CHECKED_SITE"):
        subprocess.run([sys.executable, "-m", "hosting.tools"], env=isolated(), check=True)
    subprocess.run(
        [
            WRANGLER,
            "types",
            ".tools/runtime.d.ts",
            "--config",
            "worker/chat.jsonc",
            "--include-env=false",
            "--include-main-module=false",
        ],
        env=isolated(),
        check=True,
    )


if __name__ == "__main__":
    runtime()
