"""Pin the build runtime and the packages. No install script ever runs."""

import json
from pathlib import Path
import subprocess
import tomllib

TOOLS = tomllib.loads(Path("pyproject.toml").read_text())["tool"]["carthas"]
PACKAGES = json.loads(Path("package.json").read_text())
BIN = Path("node_modules/.bin")
ASTRO = ["env", "ASTRO_TELEMETRY_DISABLED=1", BIN / "astro"]


def require_node():
    node = subprocess.check_output(["node", "--version"], text=True).strip()
    if node != "v" + TOOLS["node"] or PACKAGES["engines"]["node"] != TOOLS["node"]:
        raise RuntimeError(f"Expected Node {TOOLS['node']}, got {node}")


def require_registry(packages):
    """Every locked package names one registry archive and its digest. Return the root entry."""
    for key, package in packages.items():
        if key and not (
            package["resolved"].startswith("https://registry.npmjs.org/")
            and package["integrity"].startswith("sha512-")
        ):
            raise ValueError(f"Unpinned package: {key}")
    return packages[""]


def clean_install(directory):
    subprocess.run(["npm", "ci", "--ignore-scripts", "--no-fund", "--no-audit"], cwd=directory, check=True)


def install():
    require_node()
    root = require_registry(json.loads(Path("package-lock.json").read_text())["packages"])
    for group in ("dependencies", "devDependencies"):
        if root[group] != PACKAGES[group]:
            raise ValueError("Refresh package-lock.json with package.json")
    clean_install(".")


def compiler():
    require_node()
    version = subprocess.check_output([BIN / "tsc", "--version"], text=True).strip()
    if version != "Version " + PACKAGES["devDependencies"]["typescript"]:
        raise RuntimeError(f"Run npm ci: {version}")
    return BIN.absolute()
