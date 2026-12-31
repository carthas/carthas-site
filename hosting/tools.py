"""Install only the locked deploy CLI. Do not run package install hooks."""

import json
from pathlib import Path
import subprocess

from checks.toolchain import TOOLS, clean_install, require_registry

ROOT = Path(".tools/wrangler")
WRANGLER = ROOT.absolute() / "node_modules/.bin/wrangler"
LOCK = Path("hosting/wrangler.lock")


def install():
    ROOT.mkdir(parents=True, exist_ok=True)
    manifest = {"dependencies": {"wrangler": TOOLS["wrangler"]}}
    lock = LOCK.read_bytes()
    packages = json.loads(lock)["packages"]
    if (
        require_registry(packages) != manifest
        or packages["node_modules/wrangler"]["version"] != TOOLS["wrangler"]
    ):
        raise ValueError("Refresh the deploy tool lock with the project pin")
    (ROOT / "package.json").write_text(json.dumps(manifest))
    (ROOT / "package-lock.json").write_bytes(lock)
    clean_install(ROOT)
    if subprocess.check_output([WRANGLER, "--version"], text=True).strip() != TOOLS["wrangler"]:
        raise RuntimeError("Unexpected Wrangler version")


if __name__ == "__main__":
    install()
