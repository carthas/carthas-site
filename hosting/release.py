"""Select a checked run on protected main; never execute a PR checkout here."""

from base64 import b64decode
from hashlib import sha256
from http.client import HTTPSConnection
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from urllib.request import Request, urlopen

from hosting.baseline import deployment_host
from hosting.limits import require_limits
from hosting.package import BUNDLE, configure, verify
from hosting.tools import WRANGLER
from checks.toolchain import TOOLS as PINS

MAIN = "refs/heads/main"
TOOLS = {"pyproject.toml", "uv.lock", "hosting/wrangler.lock", ".github/dependabot.yml"}


def tools_only(paths):
    changed = set(paths)
    return bool(changed) and changed <= TOOLS


def needs_bundle():
    if os.environ["GITHUB_REF"] == MAIN:
        return True
    files = (
        subprocess.check_output(["git", "diff", "--name-only", "--no-renames", "-z", "origin/main...HEAD"])
        .decode()
        .strip("\0")
        .split("\0")
    )
    return not tools_only(files)


def github(path, data=None):
    url = f"https://api.github.com/repos/{os.environ['GITHUB_REPOSITORY']}/{path}"
    request = Request(
        url,
        None if data is None else json.dumps(data).encode(),
        headers={
            "Authorization": "Bearer " + os.environ["GH_TOKEN"],
            "Content-Type": "application/json",
        },
    )
    with urlopen(request, timeout=20) as response:
        return json.load(response)


def preview(run, pr, repo, files):
    """A fork or a substituted workflow never earns the protected status, even for tools."""
    if not (
        run["path"].split("@")[0] == ".github/workflows/check.yml"
        and run["event"] in {"pull_request", "workflow_dispatch"}
        and run["conclusion"] == "success"
        and run["head_repository"]["id"] == pr["head"]["repo"]["id"] == repo["id"]
        and pr["state"] == "open"
        and pr["base"]["ref"] == "main"
        and pr["head"]["sha"] == run["head_sha"]
        and files
        and len(files) == pr["changed_files"]
    ):
        raise ValueError("Untrusted, stale or incomplete preview")
    paths = [item["filename"] for item in files]
    paths.extend(item["previous_filename"] for item in files if item["status"] == "renamed")
    if tools_only(paths):
        return "local"
    if pr["user"]["id"] != repo["owner"]["id"] or run["actor"]["id"] != repo["owner"]["id"]:
        raise ValueError("Only owner changes receive a remote preview")
    return "preview"


def select(event, payload, stage, head, current):
    repo = payload["repository"]
    if repo["private"] or repo["fork"] or repo["default_branch"] != "main" or head != current:
        raise ValueError("Not the active public main revision")
    if stage not in {"bootstrap", "active"}:
        raise ValueError("Hosting not enabled")
    if event == "workflow_run":
        run = payload["workflow_run"]
        revision = run["head_sha"]
        pulls = github(f"commits/{revision}/pulls")
        (pr,) = [
            p
            for p in pulls
            if p["state"] == "open" and p["head"]["sha"] == revision and p["base"]["ref"] == "main"
        ]
        number = pr["number"]
        pr = github(f"pulls/{number}")
        files = []
        for page in range(1, (pr["changed_files"] + 99) // 100 + 1):
            files.extend(github(f"pulls/{number}/files?per_page=100&page={page}"))
        mode = preview(run, pr, repo, files)
        return mode, revision, f"pr-{number}"
    if event not in {"push", "workflow_dispatch"} or payload["ref"] not in {MAIN, "main"}:
        raise ValueError("Not a main event")
    mode = "deploy" if event == "push" else payload["inputs"]["operation"]
    if mode in {"rollback", "undo"} or (stage, mode) in {
        ("active", "deploy"),
        ("bootstrap", "first"),
        ("bootstrap", "baseline"),
        ("bootstrap", "preview"),
    }:
        return mode, head, {"baseline": "baseline", "preview": "candidate"}.get(mode, "main")
    raise ValueError("Operation not enabled at this stage")


def rollout(mode, sha, history, expected, target, bootstrap, approved):
    """History is newest first, each entry a single 100% deployment (id, tag, message)."""
    active, tag, message = history[0]
    if mode in {"rollback", "undo"}:
        if expected != active or target == active or len(history) < 2 or target != history[1][0]:
            raise ValueError("The reviewed deployment pair changed")
        if mode == "undo" and message != f"rollback {target} {active}":
            raise ValueError("Not the reversal of the last rollback")
        if any(
            uid != bootstrap and not re.fullmatch(r"main-[a-f0-9]{40}", label)
            for uid, label, _ in history[:2]
        ):
            raise ValueError("Target was not a main deployment")
        return ["rollback", target, "--yes", "--message", f"{mode} {active} {target}"]
    if mode in {"baseline", "preview"}:
        return ["preview", "--json", "--ignore-base-config", "--tag", f"{mode}-{sha}"]
    if mode == "first":
        if not bootstrap or active != bootstrap or sha != approved or expected != active:
            raise ValueError("First deploy needs the approved revision and original inactive version")
    elif mode != "deploy" or not re.fullmatch(r"main-[a-f0-9]{40}", tag):
        raise ValueError("Unrecognized active release")
    if any(label == f"main-{sha}" for _, label, _ in history):
        raise ValueError("Already deployed; do not replay a deployment or reverse a rollback")
    return ["deploy", "--tag", f"main-{sha}"]


def cloud(*args):
    # Wrangler output can include account details and private URLs. Never copy it to the public run log.
    env = {
        k: v
        for k, v in os.environ.items()
        if k
        in {
            "HOME",
            "PATH",
            "TMPDIR",
            "CI",
            "CLOUDFLARE_API_TOKEN",
            "CLOUDFLARE_ACCOUNT_ID",
            "WRANGLER_SEND_METRICS",
        }
    }
    result = subprocess.run(
        [WRANGLER, *args], capture_output=True, cwd=BUNDLE, stdin=subprocess.DEVNULL, env=env
    )
    if result.returncode:
        raise RuntimeError(f"Wrangler {args[0]} failed; reconcile provider state before another operation")
    return result.stdout


def worker_info(path="", *, optional=False):
    connection = HTTPSConnection("api.cloudflare.com", timeout=15)
    try:
        account = os.environ["CLOUDFLARE_ACCOUNT_ID"]
        connection.request(
            "GET",
            f"/client/v4/accounts/{account}/workers/workers/carthas-site{path}",
            headers={"Authorization": "Bearer " + os.environ["CLOUDFLARE_API_TOKEN"]},
        )
        response = connection.getresponse()
        data = json.loads(response.read())
        if optional and response.status == 404 and any(e["code"] == 10025 for e in data["errors"]):
            return None
        if response.status != 200 or data["success"] is not True:
            raise RuntimeError("Cannot confirm Worker Preview settings")
        return data["result"]
    finally:
        connection.close()


def anonymous_head(host):
    conn = HTTPSConnection(host, timeout=15)
    try:
        conn.request("HEAD", "/")
        response = conn.getresponse()
        return response.status, response.getheader("Location", "")
    finally:
        conn.close()


def check_urls(name, suffix, preview, deployment):
    if preview["name"] != name or preview["slug"] != name:
        raise ValueError("Unexpected Preview destination")
    team = os.environ["ACCESS_TEAM"]
    if not re.fullmatch(r"[a-z0-9-]+", team):
        raise ValueError("Missing Access team")
    stable = name + suffix
    immutable = deployment_host(deployment, suffix)
    if preview["urls"] != ["https://" + stable] or stable == immutable:
        raise ValueError("Unexpected Preview address")
    for host in (stable, immutable):
        status, location = anonymous_head(host)
        login = f"https://{team}.cloudflareaccess.com/cdn-cgi/access/login/{host}"
        if status != 302 or location.split("?")[0] != login:
            raise RuntimeError("Missing Cloudflare Access challenge; stop the rollout")


def preflight(destination):
    domain = worker_info()["subdomain"]
    suffix = domain["preview_url_suffix"]
    if (
        domain["enabled"] is not False
        or domain["previews_enabled"] is not True
        or not re.fullmatch(r"-carthas-site\.[a-z0-9-]+\.workers\.dev", suffix)
    ):
        raise ValueError("Unexpected Worker URL settings")
    # New names have no URL yet. Check the Worker-wide Access policy on a permanent,
    # inert Preview and its immutable URL, then any existing destination as well.
    for name in ["guard"] if destination == "main" else ["guard", destination]:
        preview = worker_info(f"/previews/{name}", optional=name != "guard")
        if preview is not None:
            deployment = worker_info(f"/previews/{name}/deployments/latest")
            check_urls(name, suffix, preview, deployment)
    return suffix


def verify_deployment(deployment, tag, digest):
    annotations = deployment["annotations"]
    if annotations["workers/tag"] != tag or annotations["workers/message"] != digest:
        raise ValueError("Preview does not match the checked revision and package")


def recent():
    deployments = json.loads(cloud("deployments", "list", "--json"))
    result = []
    for item in reversed(deployments[-2:]):
        (version,) = item["versions"]
        if version["percentage"] != 100:
            raise ValueError("Cannot replace a split deployment")
        uid = version["version_id"]
        label = (
            json.loads(cloud("versions", "view", uid, "--json")).get("annotations", {}).get("workers/tag", "")
        )
        result.append((uid, label, item.get("annotations", {}).get("workers/message", "")))
    return result


def plan():
    if os.environ["GITHUB_REF"] != MAIN:
        raise ValueError("Only protected main may schedule a publish job")
    payload = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_bytes())
    return select(
        os.environ["GITHUB_EVENT_NAME"],
        payload,
        os.environ["STAGE"],
        os.environ["GITHUB_SHA"],
        github("git/ref/heads/main")["object"]["sha"],
    )


def admit_first(revision, measured):
    # GitHub masks the encoded secret, not individual fields or decoded error details.
    try:
        record = json.loads(b64decode(os.environ.pop("FIRST_LIMITS"), validate=True))
        require_limits(record, revision, measured)
    except (KeyError, TypeError, ValueError, ArithmeticError, AttributeError, RecursionError):
        raise ValueError("First release held; review the private evidence") from None


def publish(mode, revision, alias):
    verify(BUNDLE, revision, preview=mode == "preview")
    digest = sha256((BUNDLE / "manifest.json").read_bytes()).hexdigest()
    if mode == "first":
        measured = worker_info("/previews/baseline/deployments/latest")
        verify_deployment(measured, f"baseline-{revision}", digest)
        admit_first(revision, measured)
    configure(BUNDLE, mode == "baseline", preview=mode == "preview")
    args = rollout(
        mode,
        revision,
        recent(),
        os.getenv("EXPECTED"),
        os.getenv("TARGET"),
        os.getenv("BOOTSTRAP"),
        os.getenv("APPROVED"),
    )
    if mode in {"preview", "baseline"}:
        args.extend(["--name", alias, "--message", digest])
    suffix = preflight(alias)
    if plan() != (mode, revision, alias):
        raise ValueError("Revision changed while preparing the upload")
    if mode in {"preview", "baseline"}:
        result = json.loads(cloud(*args))
        deployment = result["deployment"]
        verify_deployment(deployment, f"{mode}-{revision}", digest)
        check_urls(alias, suffix, result["preview"], deployment)
    else:
        cloud(*args)
        uid, label, _ = recent()[0]
        matched = uid == args[1] if args[0] == "rollback" else label == f"main-{revision}"
        if not matched:
            raise RuntimeError("Unexpected active version; reconcile before retrying")
    print(f"Completed {mode} for {revision}")


if __name__ == "__main__":
    if sys.argv[1] == "artifact":
        with Path(os.environ["GITHUB_OUTPUT"]).open("a") as output:
            print(f"bundle={str(needs_bundle()).lower()}", file=output)
        sys.exit(0)
    mode, revision, alias = plan()
    match sys.argv[1]:
        case "plan":
            with Path(os.environ["GITHUB_OUTPUT"]).open("a") as output:
                print("node=" + PINS["node"], file=output)
                print(f"mode={mode}\nrevision={revision}\ndestination={alias}", file=output)
        case "publish":
            if (mode, revision, alias) != (
                os.environ["MODE"],
                os.environ["REVISION"],
                os.environ["DESTINATION"],
            ):
                raise ValueError("Operation, revision or destination changed while queued")
            publish(mode, revision, alias)
        case "status" if mode in {"local", "preview"}:
            github(
                f"statuses/{revision}",
                {
                    "state": "success",
                    "context": "Protected preview",
                    "description": (
                        "Checked locally without credentials"
                        if mode == "local"
                        else f"Private Preview: {alias}"
                    ),
                },
            )
        case _:
            raise ValueError("Unexpected release command")
