"""Seal the checked files, not a checkout, for a separate publish runner."""

from datetime import date
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import tempfile
import tomllib

from checks.build import DIST, require_inventory
from hosting.tools import WRANGLER

BUNDLE = Path(".tools/release")
CONFIG = Path("wrangler.toml")
# An excluded path is matched before an included one, so no request reaches the program.
FILES_ONLY = ["/api/*", "!/*"]


def fingerprint(root):
    result = {}
    for item in sorted(root.rglob("*")):
        name = item.relative_to(root).as_posix()
        if item.is_symlink() or not re.fullmatch(r"[a-zA-Z0-9_./-]+", name):
            raise ValueError("Invalid release path")
        if item.is_file() and name != "manifest.json":
            result[name] = sha256(item.read_bytes()).hexdigest()
    return result


def runtime(config):
    return {
        "compatibility_date": config["compatibility_date"],
        "digest": sha256(json.dumps(config, sort_keys=True).encode()).hexdigest(),
    }


def checked_config(checked, preview):
    # Only a reviewed compatibility date may travel ahead of main. Never import a branch's
    # hooks, credentials, bindings, routing or other settings in the privileged job.
    config = tomllib.loads(CONFIG.read_text())
    if preview:
        value = checked["compatibility_date"]
        if not isinstance(value, str) or date.fromisoformat(value).isoformat() != value:
            raise ValueError("Invalid compatibility date")
        config["compatibility_date"] = value
    if checked != runtime(config):
        raise ValueError("Release runtime mismatch")
    return config


def pack(destination, revision):
    require_inventory(DIST)
    destination.mkdir()
    with tempfile.TemporaryDirectory() as tmp:
        for name in ("index", "baseline"):
            out = Path(tmp) / name
            subprocess.run(
                [WRANGLER, "deploy", f"worker/{name}.ts", "--dry-run", "--outdir", out], check=True
            )
            (destination / f"{name}.mjs").write_bytes((out / f"{name}.js").read_bytes())
    for source in DIST.rglob("*"):
        if source.is_file():
            target = destination / source
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(source.read_bytes())
    manifest = {
        "revision": revision,
        "runtime": runtime(tomllib.loads(CONFIG.read_text())),
        "files": fingerprint(destination),
    }
    (destination / "manifest.json").write_text(json.dumps(manifest, sort_keys=True))


def verify(root, revision, preview=False):
    manifest = json.loads((root / "manifest.json").read_bytes())
    checked_config(manifest["runtime"], preview)
    files = fingerprint(root)
    if manifest != {"revision": revision, "runtime": manifest["runtime"], "files": files}:
        raise ValueError("Release revision or digest mismatch")
    if {key for key in files if not key.startswith("dist/")} != {"index.mjs", "baseline.mjs"}:
        raise ValueError("Unexpected release payload")
    if preview:
        # A checked change may itself add a page. Main cannot predict its exact inventory.
        if not all(
            files.get("dist/" + key) and (root / DIST / key).stat().st_size
            for key in ("index.html", "_headers")
        ):
            raise ValueError("Incomplete preview")
    else:
        require_inventory(root / DIST)
    for name in ("index.mjs", "baseline.mjs"):
        if not (root / name).stat().st_size:
            raise ValueError("Empty Worker module")


def configure(root, baseline, *, preview=False):
    manifest = json.loads((root / "manifest.json").read_bytes())
    config = checked_config(manifest["runtime"], preview)
    # With no bundling Wrangler discovers extra text modules beneath the entry point.
    # Keep static HTML, the other handler and the manifest out of that directory.
    entry = root / "module/worker.mjs"
    entry.parent.mkdir()
    (root / ("baseline.mjs" if baseline else "index.mjs")).rename(entry)
    # An older release can look right at every address, so each answer names its own revision.
    headers = root / DIST / "_headers"
    rules = headers.read_text()
    if not rules.startswith("/*\n"):
        raise ValueError("The first header rule must cover every path")
    headers.write_text(rules.replace("/*\n", f"/*\n  X-Release: {manifest['revision']}\n", 1))
    config["main"] = "module/worker.mjs"
    config["no_bundle"] = True
    # Previews are public. Once production runs the form, they must still serve files only.
    if preview:
        config["assets"]["run_worker_first"] = FILES_ONLY
    if baseline:
        config["assets"]["run_worker_first"] = ["/api/*"]
        config["previews"]["observability"] = {
            "enabled": True,
            "head_sampling_rate": 1,
            "logs": {"enabled": True, "invocation_logs": True, "persist": True},
        }
    (root / "wrangler.json").write_text(json.dumps(config))
