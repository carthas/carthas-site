"""Select a checked run on protected main; never execute a PR checkout here."""

from hashlib import sha256
from http.client import HTTPException, HTTPSConnection
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
from urllib.request import Request, urlopen

from hosting.baseline import AGENT, deployment_host
from hosting.package import BUNDLE, configure, verify
from hosting.tools import WRANGLER
from checks.toolchain import TOOLS as PINS

MAIN = "refs/heads/main"
RECOVERY = {"rollback", "undo"}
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
    """Only the owner's checked change may appear at a public address of this account."""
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
    recovery = event == "workflow_dispatch" and payload["inputs"]["operation"] in RECOVERY
    if (
        repo["private"]
        or repo["fork"]
        or repo["default_branch"] != "main"
        or (not recovery and head != current)
    ):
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
            if p["state"] == "open"
            and p["head"]["sha"] == revision
            and p["base"]["ref"] == "main"
            # A stranger's fork can carry the same commit. Its repository is null once deleted.
            and (p["head"]["repo"] or {}).get("id") == repo["id"]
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
    if mode in RECOVERY or (stage, mode) in {
        ("active", "deploy"),
        ("bootstrap", "first"),
        ("bootstrap", "baseline"),
        ("bootstrap", "preview"),
    }:
        return mode, head, {"baseline": "baseline", "preview": "candidate"}.get(mode, "main")
    raise ValueError("Operation not enabled at this stage")


def rollout(mode, sha, history, expected, target, bootstrap):
    """History is newest first, each entry a single 100% deployment (id, tag, message)."""
    active, tag, message = history[0]
    if mode in RECOVERY:
        position = next((i for i, row in enumerate(history) if row[0] == target), None)
        if expected != active or not position:
            raise ValueError("The reviewed deployment pair changed")
        if mode == "undo" and (position != 1 or message != f"rollback {target} {active}"):
            raise ValueError("Not the reversal of the last rollback")
        if any(
            uid != bootstrap and not re.fullmatch(r"main-[a-f0-9]{40}", label)
            for uid, label, _ in history[: position + 1]
        ):
            raise ValueError("Target was not a main deployment")
        return ["rollback", target, "--yes", "--message", f"{mode} {active} {target}"]
    if mode in {"baseline", "preview"}:
        return ["preview", "--json", "--ignore-base-config", "--tag", f"{mode}-{sha}"]
    if mode == "first":
        if not bootstrap or active != bootstrap or expected != active:
            raise ValueError("First deploy needs the original inactive version")
    elif mode != "deploy" or not re.fullmatch(r"main-[a-f0-9]{40}", tag):
        raise ValueError("Unrecognized active release")
    if any(label == f"main-{sha}" for _, label, _ in history):
        raise ValueError("Already deployed; do not replay a deployment or reverse a rollback")
    return ["deploy", "--tag", f"main-{sha}"]


def cloud(*args, cwd=None):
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
        [WRANGLER, *args], capture_output=True, cwd=cwd, stdin=subprocess.DEVNULL, env=env
    )
    if result.returncode:
        raise RuntimeError(f"Wrangler {args[0]} failed; reconcile provider state before another operation")
    return result.stdout


def worker_info():
    connection = HTTPSConnection("api.cloudflare.com", timeout=15)
    try:
        account = os.environ["CLOUDFLARE_ACCOUNT_ID"]
        connection.request(
            "GET",
            f"/client/v4/accounts/{account}/workers/workers/carthas-site",
            headers={"Authorization": "Bearer " + os.environ["CLOUDFLARE_API_TOKEN"]},
        )
        response = connection.getresponse()
        data = json.loads(response.read())
        if response.status != 200 or data["success"] is not True:
            raise RuntimeError("Cannot confirm Worker address settings")
        return data["result"]
    finally:
        connection.close()


def ask(host, method, path):
    connection = HTTPSConnection(host, timeout=15)
    try:
        connection.request(method, path, headers={"Host": host, "User-Agent": AGENT})
        response = connection.getresponse()
        return response.status, response.headers, response.read()
    finally:
        connection.close()


def sealed_policies():
    """The content policy of each page that the package gives one, the front page's first."""
    policies, path = {}, None
    for line in (BUNDLE / "dist/_headers").read_text().splitlines():
        if not line.startswith(" "):
            path = line
        elif match := re.fullmatch(r"  Content-Security-Policy: (.+)", line):
            # The rule for every path is the front page's, and a page's own rule replaces it there.
            policies["/" if path == "/*" else path] = match[1]
    if next(iter(policies), None) != "/" or any("*" in path for path in policies):
        raise ValueError("Cannot tell which page a content policy belongs to")
    return policies


def page_fault(host, revision, runs, recovery):
    """Name what is wrong at a public address, or return None."""
    status, headers, body = ask(host, "GET", "/")
    if status != 200:
        return f"status {status}"
    # Its page is all this version has: no headers of its own and no missing-page file, so a
    # form post gets 404 with or without a program.
    if not revision:
        return None if body == Path("hosting/inactive/index.html").read_bytes() else "another page"
    robots = ",".join(headers.get_all("X-Robots-Tag", []))
    if "noindex" not in {item.strip() for item in robots.split(",")}:
        return "no noindex"
    if headers.get_all("X-Release") != [revision]:
        return "another release"
    if not recovery and revision == json.loads((BUNDLE / "manifest.json").read_bytes())["revision"]:
        for path, policy in sealed_policies().items():
            if path != "/":
                status, headers, body = ask(host, "GET", path)
            if status != 200:
                return f"status {status} at {path}"
            if headers.get_all("X-Release") != [revision]:
                return f"another release at {path}"
            if headers.get_all("Content-Security-Policy") != [policy]:
                return f"another content policy at {path}"
            if body != (BUNDLE / f"dist{path}index.html").read_bytes():
                return f"another page at {path}"
    # Only the file server answers 405. The form answers 403 on every host but carthas.com.
    if not runs and ask(host, "POST", "/api/contact")[0] != 405:
        return "a program answers the form"
    return None


def check_page(host, revision, *, runs=False, recovery=False, wait=120):
    """Wait until visitors get this revision. An empty one means the original inactive version."""
    # A new address or version takes a while to reach every Cloudflare server.
    deadline = time.monotonic() + wait
    while True:
        try:
            fault = page_fault(host, revision, runs, recovery)
        except (OSError, HTTPException) as error:
            fault = type(error).__name__
        if fault is None:
            return
        if time.monotonic() >= deadline:
            raise RuntimeError(
                f"Published address failed its check: {fault}; stop and roll back or delete it"
            )
        time.sleep(5)


def preview_hosts(name, suffix, preview, deployment):
    if preview["name"] != name or preview["slug"] != name:
        raise ValueError("Unexpected Preview destination")
    stable = name + suffix
    immutable = deployment_host(deployment, suffix)
    if preview["urls"] != ["https://" + stable] or stable == immutable:
        raise ValueError("Unexpected Preview address")
    return stable, immutable


def preflight(*, recovery):
    domain = worker_info()["subdomain"]
    suffix = domain["preview_url_suffix"]
    if (not recovery and domain["previews_enabled"] is not True) or not re.fullmatch(
        r"-carthas-site\.[a-z0-9-]+\.workers\.dev", suffix
    ):
        raise ValueError("Unexpected Worker URL settings")
    return suffix


def verify_deployment(deployment, tag, digest):
    annotations = deployment["annotations"]
    if annotations["workers/tag"] != tag or annotations["workers/message"] != digest:
        raise ValueError("Preview does not match the checked revision and package")


def recent(target=None, *, deploying=False):
    deployments = json.loads(cloud("deployments", "list", "--json"))
    result = []
    for item in reversed(deployments):
        (version,) = item["versions"]
        if version["percentage"] != 100:
            raise ValueError("Cannot replace a split deployment")
        uid = version["version_id"]
        label = (
            json.loads(cloud("versions", "view", uid, "--json")).get("annotations", {}).get("workers/tag", "")
        )
        message = item.get("annotations", {}).get("workers/message", "")
        result.append((uid, label, message))
        # A delayed deploy must still see the original release after consecutive recoveries.
        if deploying and not message.startswith(("rollback ", "undo ")):
            deploying = False
        if (target and uid == target) or (not target and not deploying and len(result) >= 2):
            break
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


def publish(mode, revision, alias):
    recovery = mode in RECOVERY
    target = os.getenv("TARGET")
    if not recovery:
        verify(BUNDLE, revision, preview=mode == "preview")
        digest = sha256((BUNDLE / "manifest.json").read_bytes()).hexdigest()
        configure(BUNDLE, mode == "baseline", preview=mode == "preview")
    suffix = preflight(recovery=recovery)
    args = rollout(
        mode,
        revision,
        recent(target if mode == "rollback" else None, deploying=mode in {"deploy", "first"}),
        os.getenv("EXPECTED"),
        target,
        os.getenv("BOOTSTRAP"),
    )
    if plan() != (mode, revision, alias):
        raise ValueError("Revision changed while preparing the upload")
    if mode in {"preview", "baseline"}:
        args.extend(["--name", alias, "--message", digest])
        result = json.loads(cloud(*args, cwd=BUNDLE))
        deployment = result["deployment"]
        verify_deployment(deployment, f"{mode}-{revision}", digest)
        host, immutable = preview_hosts(alias, suffix, result["preview"], deployment)
        for address in (host, immutable):
            check_page(address, revision, runs=mode == "baseline")
    else:
        cloud(*args, cwd=None if recovery else BUNDLE)
        uid, label, _ = recent()[0]
        matched = uid == args[1] if args[0] == "rollback" else label == f"main-{revision}"
        if not matched:
            raise RuntimeError("Unexpected active version; reconcile before retrying")
        host = suffix.removeprefix("-")
        check_page(host, label.removeprefix("main-"), recovery=recovery)
    print(f"Completed {mode} for {revision}")
    return f"https://{host}/"


if __name__ == "__main__":
    if sys.argv[1] == "artifact":
        with Path(os.environ["GITHUB_OUTPUT"]).open("a") as output:
            print(f"bundle={str(needs_bundle()).lower()}", file=output)
        sys.exit(0)
    mode, revision, alias = plan()
    match sys.argv[1]:
        case "plan":
            with Path(os.environ["GITHUB_OUTPUT"]).open("a") as output:
                print(f"recovery={str(mode in RECOVERY).lower()}", file=output)
                print("node=" + PINS["node"], file=output)
                print(f"mode={mode}\nrevision={revision}\ndestination={alias}", file=output)
        case "publish":
            if (mode, revision, alias) != (
                os.environ["MODE"],
                os.environ["REVISION"],
                os.environ["DESTINATION"],
            ):
                raise ValueError("Operation, revision or destination changed while queued")
            address = publish(mode, revision, alias)
            with Path(os.environ["GITHUB_OUTPUT"]).open("a") as output:
                print("address=" + address, file=output)
        case "status" if mode == "preview":
            github(
                f"statuses/{revision}",
                {
                    "state": "success",
                    "context": "Preview",
                    "description": "Public preview of this change",
                    "target_url": os.environ["ADDRESS"],
                },
            )
        case _:
            raise ValueError("Unexpected release command")
