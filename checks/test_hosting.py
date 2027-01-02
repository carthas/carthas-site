"""Hosting row: exercise the shipped artifacts in the Workers runtime before upload."""

from datetime import date, timedelta
from http.client import HTTPConnection
from itertools import product
import json
import os
from pathlib import Path
import shutil
import subprocess
import tomllib
from types import SimpleNamespace
from urllib.parse import parse_qs, urlsplit
from uuid import UUID

from playwright.sync_api import expect, sync_playwright
import pytest

from checks import budget, build, edge, policy
from hosting import baseline, package, release


@pytest.fixture(scope="module")
def bundle(tmp_path_factory):
    root = tmp_path_factory.mktemp("sealed") / "payload"
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    if checked := os.environ.get("CHECKED_SITE"):
        root = Path(checked)
    else:
        package.pack(root, revision)
    package.verify(root, revision)
    return root


def test_AC_app_99_payload(bundle, tmp_path, monkeypatch):
    """The checked bytes, not a successful exit or an earlier build, select the upload."""
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    bundle = shutil.copytree(bundle, tmp_path / "damaged")
    with pytest.raises(ValueError, match="mismatch"):
        package.verify(bundle, revision[:-1])
    for name in package.fingerprint(bundle):
        path = bundle / name
        original = path.read_bytes()
        try:
            path.write_bytes(original[:-1])
            with pytest.raises(ValueError, match="mismatch"):
                package.verify(bundle, revision)
        finally:
            path.write_bytes(original)

    altered = tmp_path / "wrangler.toml"
    checked = package.CONFIG.read_text()
    altered.write_text(checked.replace(', "!/*"', ""))
    monkeypatch.setattr(package, "CONFIG", altered)
    with pytest.raises(ValueError, match="runtime"):
        package.verify(bundle, revision, preview=True)
    with pytest.raises(ValueError, match="runtime"):
        package.configure(bundle, False)

    # AC-app-88: preview the already checked date before it lands on main, never branch hooks.
    branch = tomllib.loads(checked)
    candidate = date.fromisoformat(branch["compatibility_date"])
    previous = (candidate - timedelta(days=1)).isoformat()
    altered.write_text(checked.replace(candidate.isoformat(), previous))
    with pytest.raises(ValueError, match="runtime"):
        package.verify(bundle, revision)
    package.verify(bundle, revision, preview=True)
    shutil.copytree(bundle, tmp_path / "later")
    package.configure(bundle, False, preview=True)
    deployed = json.loads((bundle / "wrangler.json").read_bytes())
    assert deployed["compatibility_date"] == candidate.isoformat()
    assert deployed["assets"]["run_worker_first"] == ["/api/*", "!/*"]

    # Production will run the form one day. A public preview of that release must still not.
    altered.write_text(checked.replace(', "!/*"', ""))
    manifest = json.loads((tmp_path / "later/manifest.json").read_bytes())
    manifest["runtime"] = package.runtime(tomllib.loads(altered.read_text()))
    (tmp_path / "later/manifest.json").write_text(json.dumps(manifest))
    package.configure(tmp_path / "later", False, preview=True)
    deployed = json.loads((tmp_path / "later/wrangler.json").read_bytes())
    assert deployed["assets"]["run_worker_first"] == ["/api/*", "!/*"]


@pytest.fixture(scope="module")
def server(bundle, tmp_path_factory):
    root = tmp_path_factory.mktemp("worker") / "release"
    shutil.copytree(bundle, root)
    package.configure(root, False)
    with edge.local_worker(root) as (port, _):
        yield port


HOSTS = {
    "pr-1-carthas-site.example.workers.dev": True,
    "carthas-site.example.workers.dev": True,
    "carthas.com": False,
}


def test_AC_app_82_84_96_98(server):
    """AC-app-36: check every route and preview host, not only Home's policy."""
    config = tomllib.loads(package.CONFIG.read_text())
    # One address until carthas.com moves here. "preview_urls" stays with the provider.
    assert config["workers_dev"] is True and "preview_urls" not in config
    assert config["previews"] == {}
    assert config["assets"]["run_worker_first"] == ["/api/*", "!/*"]
    assert "routes" not in config and "route" not in config
    for name, screen in build.routes():
        expected = policy.approved_head(screen)
        path = "/" + name.removesuffix("index.html") if screen != "not-found" else "/not-published/"
        for host, preview in HOSTS.items():
            status, h, body = edge.get(server, path, {"Host": host, "Sec-Fetch-Mode": "navigate"})
            assert status == (404 if screen == "not-found" else 200)
            assert body == (build.DIST / name).read_bytes()
            assert h.get("x-robots-tag") == ("noindex" if preview else None)
            assert "strict-transport-security" not in h and "set-cookie" not in h
            assert h["cache-control"] == "public, max-age=0, must-revalidate"
            assert h["speculation-rules"] == '"/speculation-rules.json"'
            budget.require("served", budget.weight(body))
            # Wrangler's local proxy turns the https address of the host it is asked for into http.
            policy.validate(
                body,
                h["content-security-policy"].replace("http://carthas.com/", "https://carthas.com/"),
                expected,
            )
            if status == 200:
                assert edge.get(server, path, {"Host": host, "If-None-Match": h["etag"]})[0] == 304
    assert edge.get(server, "/_headers")[0] == 404
    assert (
        edge.get(server, "/" + build.font_file())[1]["cache-control"] == "public, max-age=31536000, immutable"
    )
    status, h, body = edge.get(server, "/speculation-rules.json")
    assert (status, h["content-type"]) == (200, "application/speculationrules+json")
    (rule,) = json.loads(body).pop("prerender")
    assert rule == {"where": {"href_matches": "/*"}, "eagerness": "moderate"}
    status, h, body = edge.get(server, "/robots.txt")
    assert status == 200 and body.decode().splitlines() == [
        "User-agent: *",
        "Content-Signal: search=yes, ai-input=yes, ai-train=yes",
        "Allow: /",
        "",
        "Sitemap: https://carthas.com/sitemap.xml",
    ]
    status, h, _ = edge.get(server, "/work")
    assert status == 307 and h["location"] == "/work/"
    types = {".ico": "image/vnd.microsoft.icon", ".svg": "image/svg+xml", ".png": "image/png"}
    for source in build.artwork():
        status, h, body = edge.get(server, "/" + build.asset_file(source))
        assert (status, h["content-type"], body) == (200, types[source.suffix], source.read_bytes())
    hidden = () if any(app["listed"] for app in build.apps()) else ("/apps/",)
    for path in (*hidden, "/apps/none/privacy/", "/apps/lesswrong-reader/", "/design/screens.csv"):
        assert edge.get(server, path)[0] == 404
    for headers in ({}, {"Sec-Fetch-Mode": "navigate"}):
        status, h, _ = edge.get(server, "/api/contact", headers)
        # The missing page comes from the files, so it answers without the program's no-store.
        assert status == 404 and "no-store" not in h["cache-control"] and "set-cookie" not in h


def test_AC_app_38(server):
    """Reject added, moved or changed executable bytes even when markup still renders."""
    _, h, body = edge.get(server, "/")
    expected = policy.approved_head()
    actual = h["content-security-policy"]
    policy.validate(body, actual, expected)
    theme = expected["script"][0].encode()
    with pytest.raises(ValueError, match="compiled bytes"):
        policy.validate(body.replace(theme, theme[:-1]), actual, expected)
    for markup in (
        b"<script>" + theme + b"</script>",
        b'<script src="/a/theme.js"></script>',
        b'<button onclick="">',
        b"<style></style>",
        b'<a href="javascript:void(0)"></a>',
        b'<a href="//carthas.com/"></a>',
        b'<meta property="og:image" content="/work/ x">',
        b'<meta property="og:url" content="/work/ x">',
        b'<img src="/a/exports/share.png" alt=" ">',
    ):
        with pytest.raises(ValueError):
            policy.validate(body.replace(b"</head>", markup + b"</head>"), actual, expected)
    for packet in (
        body.replace(b"</style>", b" </style>"),
        body.replace(b"<style>", b"<style onload=''>"),
    ):
        with pytest.raises(ValueError):
            policy.validate(packet, actual, expected)
    for permission in (
        "'unsafe-inline'",
        "'unsafe-eval'",
        "'self'",
        "https://static.cloudflareinsights.com",
    ):
        with pytest.raises(ValueError):
            policy.validate(
                body,
                actual.replace("script-src ", "script-src " + permission + " "),
                expected,
            )
    with pytest.raises(ValueError):
        policy.validate(body, actual.replace("sha256-", "sha256-X"), expected)


def program_runs(root):
    """Replace the packaged program by one that says it ran, then try every request shape."""
    (root / "module/worker.mjs").write_text(
        'export default { fetch: () => new Response("ran", { status: 299, headers: { "x-ran": "1" } }) };'
    )
    pages = ["/" + name.removesuffix("index.html") for name, _ in build.routes()]
    paths = [
        *pages,
        "/api",
        "/api/",
        "/api/contact",
        "/api/contact/",
        "/api/contact?a=1",
        "/api/chat/live",
        "/API/contact",
        "/%61pi/contact",
        "//api/contact",
        "/./api/contact",
        "/a/../api/contact",
        "/work/api/contact",
        "/_image?href=//carthas.com/a.png",
        "/_next/image?url=x",
        "/index.html",
        "/work",
        "/not-published/",
        "/%0a",
        "/a%2fb",
    ]
    methods = ("GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "PROPFIND")
    extras = ({}, {"Sec-Fetch-Mode": "navigate"}, {"Upgrade": "websocket", "Connection": "Upgrade"})
    ran = set()
    with edge.local_worker(root) as (port, _):
        for host, method, path, extra in product(HOSTS, methods, paths, extras):
            client = HTTPConnection("127.0.0.1", port, timeout=10)
            try:
                client.request(method, path, headers={"Host": host, **extra})
                response = client.getresponse()
                if response.getheader("x-ran") or response.status == 299:
                    ran.add((method, path))
            finally:
                client.close()
    return ran


def test_AC_app_96_files_only(bundle, tmp_path):
    """No request to a preview or the first deployment starts a program, the baseline apart."""
    for preview in (True, False):
        root = shutil.copytree(bundle, tmp_path / f"files-{preview}")
        package.configure(root, False, preview=preview)
        assert program_runs(root) == set()
    # The same requests do start it on the baseline, so an empty result above is not blindness.
    root = shutil.copytree(bundle, tmp_path / "baseline")
    package.configure(root, True)
    assert ("POST", "/api/contact") in program_runs(root)


def test_AC_app_100_probe_separation(bundle, server, tmp_path):
    """The same local POST succeeds only on the baseline handler. Elsewhere the files refuse it."""
    root = tmp_path / "release"
    shutil.copytree(bundle, root)
    package.configure(root, True)
    assert len(parse_qs(baseline.message())[b"message"][0]) == 3900
    config = json.loads((root / "wrangler.json").read_bytes())
    assert config["observability"]["enabled"] is False
    logs = config["previews"]["observability"]
    assert config["assets"]["run_worker_first"] == ["/api/*"]
    assert logs["enabled"] and logs["head_sampling_rate"] == 1 and logs["logs"]["invocation_logs"]
    client = HTTPConnection("127.0.0.1", server, timeout=10)
    try:
        client.request(
            "POST",
            "/api/contact",
            baseline.message(),
            {"Content-Type": "application/x-www-form-urlencoded"},
        )
        response = client.getresponse()
        assert response.status == 405 and response.getheader("X-Baseline-Cold") is None
        assert response.getheader("Set-Cookie") is None
    finally:
        client.close()
    with edge.local_worker(root) as (port, _):
        client = HTTPConnection("127.0.0.1", port, timeout=10)
        try:
            assert baseline.post(client)["cold"]
            assert not baseline.post(client)["cold"]
            client.request("POST", "/api/contact", baseline.message().split(b"&website=")[0][:-1])
            response = client.getresponse()
            assert response.status == 422
        finally:
            client.close()


@pytest.fixture
def published(bundle, monkeypatch):
    """Answer the release's own HTTPS requests from local servers, by host name."""
    served = {}

    def connect(host, timeout):
        if host not in served:
            raise OSError("No such address")
        return HTTPConnection("127.0.0.1", served[host], timeout=timeout)

    monkeypatch.setattr(release, "HTTPSConnection", connect)
    monkeypatch.setattr(release, "BUNDLE", bundle)
    monkeypatch.setattr(release.time, "sleep", lambda seconds: None)
    return served


def test_AC_app_84_public_address(bundle, server, published, tmp_path, monkeypatch):
    """Accept only the sealed page, its policy, noindex and a form post that reaches no program."""
    host = "carthas-site.example.workers.dev"
    revision = json.loads((bundle / "manifest.json").read_bytes())["revision"]
    published[host] = server
    release.check_page(host, revision, wait=0)
    with pytest.raises(RuntimeError, match="OSError"):
        release.check_page("missing.example.workers.dev", revision, wait=0)
    # carthas.com serves the same files without noindex.
    published["carthas.com"] = server
    with pytest.raises(RuntimeError, match="no noindex"):
        release.check_page("carthas.com", revision, wait=0)

    # Home and Contact each have their own page and policy, and a fault in either one counts.
    policies = release.sealed_policies()
    assert list(policies) == ["/", "/contact/"] and len(set(policies.values())) == 2
    faults = {
        "another page at /": ("dist/index.html", b"</body>", b"<!-- --></body>"),
        "another page at /contact/": ("dist/contact/index.html", b"</body>", b"<!-- --></body>"),
    }
    for path, sealed in policies.items():
        looser = sealed.replace("form-action 'self'", "form-action *")
        faults[f"another content policy at {path}"] = ("dist/_headers", sealed.encode(), looser.encode())
    for fault, (name, old, new) in faults.items():
        root = shutil.copytree(bundle, tmp_path / fault.replace("/", "-"))
        package.configure(root, False)
        content = (root / name).read_bytes()
        assert old in content and old != new
        (root / name).write_bytes(content.replace(old, new))
        with edge.local_worker(root) as (port, _):
            published[host] = port
            with pytest.raises(RuntimeError, match=f"{fault};"):
                release.check_page(host, revision, wait=0)

    # An older release may have another page and policy, or the same ones. Only its revision counts.
    older = "0" * 40
    root = shutil.copytree(bundle, tmp_path / "older")
    manifest = json.loads((root / "manifest.json").read_bytes())
    (root / "manifest.json").write_text(json.dumps({**manifest, "revision": older}))
    package.configure(root, False)
    for name, old, new in faults.values():
        (root / name).write_bytes((root / name).read_bytes().replace(old, new))
    with edge.local_worker(root) as (port, _):
        published[host] = port
        release.check_page(host, older, wait=0)
        with pytest.raises(RuntimeError, match="another release"):
            release.check_page(host, revision, wait=0)
    published[host] = server
    with pytest.raises(RuntimeError, match="another release"):
        release.check_page(host, older, wait=0)

    with monkeypatch.context() as patch:
        patch.setattr(release, "BUNDLE", tmp_path / "missing")
        release.check_page(host, revision, recovery=True, wait=0)
        with pytest.raises(RuntimeError, match="another release"):
            release.check_page(host, older, recovery=True, wait=0)

    root = shutil.copytree(bundle, tmp_path / "runs")
    package.configure(root, True)
    with edge.local_worker(root) as (port, _):
        published[host] = port
        for wanted, fault in ((revision, "a program answers"), ("", "another page")):
            with pytest.raises(RuntimeError, match=fault):
                release.check_page(host, wanted, wait=0)
        release.check_page(host, revision, runs=True, wait=0)


def test_AC_app_93_inactive(published, tmp_path):
    """The address check accepts the original version's own page, which asks search engines to stay out."""
    root = tmp_path / "inactive"
    shutil.copytree("hosting/inactive", root / "dist")
    (root / "wrangler.json").write_text(
        json.dumps(
            {"name": "carthas-site", "compatibility_date": "2026-12-17", "assets": {"directory": "dist"}}
        )
    )
    host = "carthas-site.example.workers.dev"
    with edge.local_worker(root) as (port, _):
        published[host] = port
        release.check_page(host, "", wait=0)
        assert b'<meta name="robots" content="noindex">' in edge.get(port, "/")[2]


@pytest.fixture
def remote(bundle, tmp_path, monkeypatch):
    """A publish run with Cloudflare and GitHub replaced by recorded answers."""
    revision, previous = subprocess.check_output(
        ["git", "rev-list", "--max-count=2", "HEAD"], text=True
    ).splitlines()
    # Cloudflare’s Get Preview Deployment example has unrelated ID and URL prefixes.
    old, new = "497f6eca-6276-4993-bfeb-53cbbbba6f08", str(UUID(revision[:32]))
    suffix = "-carthas-site.example.workers.dev"
    state = SimpleNamespace(
        revision=revision,
        previous=previous,
        old=old,
        new=new,
        suffix=suffix,
        main=revision,
        subdomain={
            "preview_url_suffix": suffix,
            "enabled": True,
            "previews_enabled": True,
        },
        history=[(old, "main-" + previous, "")],
        writes=[],
        checked=[],
    )
    payload = {
        "repository": {"default_branch": "main", "private": False, "fork": False},
        "ref": "refs/heads/main",
        "inputs": {},
    }

    def start(event, stage, operation=None, **env):
        payload["inputs"]["operation"] = operation
        path = tmp_path / "event.json"
        path.write_text(json.dumps(payload))
        for name, value in {
            "GITHUB_REF": "refs/heads/main",
            "GITHUB_SHA": revision,
            "GITHUB_EVENT_PATH": str(path),
            "GITHUB_EVENT_NAME": event,
            "STAGE": stage,
            **env,
        }.items():
            monkeypatch.setenv(name, value)
        root = tmp_path / f"run-{len(list(tmp_path.iterdir()))}"
        if operation not in {"rollback", "undo"}:
            shutil.copytree(bundle, root)
        monkeypatch.setattr(release, "BUNDLE", root)
        return release.publish(*release.plan())

    def info():
        answer = {"subdomain": dict(state.subdomain)}
        state.main = state.after_info
        return answer

    def cloud(*args, cwd=None):
        if args[0] == "deployments":
            return json.dumps(
                [
                    {
                        "versions": [{"version_id": uid, "percentage": 100}],
                        "annotations": {"workers/message": message},
                    }
                    for uid, _, message in reversed(state.history)
                ]
            )
        if args[0] == "versions":
            tag = next(label for uid, label, _ in state.history if uid == args[2])
            return json.dumps({"annotations": {"workers/tag": tag}})
        state.writes.append(args)
        if args[0] == "preview":
            name, digest = args[args.index("--name") + 1], args[args.index("--message") + 1]
            tag = args[args.index("--tag") + 1]
            return json.dumps(
                {
                    "preview": {"name": name, "slug": name, "urls": [f"https://{name}{suffix}"]},
                    "deployment": {
                        "id": old,
                        "urls": ["https://9387e76d" + suffix],
                        "annotations": {"workers/tag": tag, "workers/message": digest},
                    },
                }
            )
        if args[0] == "rollback":
            restored = next(item for item in state.history if item[0] == args[1])
            state.history.insert(0, (restored[0], restored[1], args[-1]))
        else:
            state.history.insert(0, (new, args[args.index("--tag") + 1], ""))

    state.start, state.after_info = start, revision
    monkeypatch.setattr(release, "worker_info", info)
    monkeypatch.setattr(release, "github", lambda path: {"object": {"sha": state.main}})
    monkeypatch.setattr(release, "cloud", cloud)
    monkeypatch.setattr(
        release,
        "check_page",
        lambda host, wanted, *, runs=False, recovery=False: state.checked.append(
            (host, wanted, runs, recovery)
        ),
    )
    return state


def test_AC_app_99_before_write(remote):
    """A passed build cannot outlive wrong address settings or a main change during preflight."""
    for url in (
        "http://9387e76d" + remote.suffix,
        "https://9387e76d" + remote.suffix + ".example.com",
        "https://other.example.com",
    ):
        with pytest.raises(ValueError, match="deployment address"):
            baseline.deployment_host({"id": remote.old, "urls": [url]}, remote.suffix)
    good = dict(remote.subdomain)
    for change in ({"previews_enabled": False}, {"preview_url_suffix": "-other.example.workers.dev"}):
        remote.subdomain = {**good, **change}
        with pytest.raises(ValueError, match="URL settings"):
            remote.start("push", "active")
    remote.subdomain, remote.after_info = good, remote.previous
    with pytest.raises(ValueError, match="active public main"):
        remote.start("push", "active")
    assert remote.writes == [] and remote.checked == []


def test_AC_app_100_first_package(remote):
    """Every write is followed by a look at the address it changed, with the right expectation."""
    host = remote.suffix.removeprefix("-")
    boot = {"BOOTSTRAP": remote.old, "EXPECTED": remote.old}
    remote.history = [(remote.new, "main-" + remote.previous, "")]
    with pytest.raises(ValueError, match="original inactive version"):
        remote.start("workflow_dispatch", "bootstrap", "first", **boot)
    assert remote.writes == []

    remote.history = [(remote.old, "", "")]
    for operation, name, runs in (("baseline", "baseline", True), ("preview", "candidate", False)):
        remote.checked.clear()
        address = remote.start("workflow_dispatch", "bootstrap", operation, **boot)
        assert address == f"https://{name}{remote.suffix}/"
        assert remote.checked == [
            (name + remote.suffix, remote.revision, runs, False),
            ("9387e76d" + remote.suffix, remote.revision, runs, False),
        ]
    remote.checked.clear()
    assert remote.start("workflow_dispatch", "bootstrap", "first", **boot) == f"https://{host}/"
    pair = {"BOOTSTRAP": remote.old, "EXPECTED": remote.new, "TARGET": remote.old}
    # Recovery must work after a merge, without Preview addresses or a downloaded artifact.
    remote.after_info = remote.previous
    remote.subdomain["previews_enabled"] = False
    remote.start("workflow_dispatch", "bootstrap", "rollback", **pair)
    remote.start(
        "workflow_dispatch", "bootstrap", "undo", **{**pair, "EXPECTED": remote.old, "TARGET": remote.new}
    )
    assert remote.checked == [
        (host, remote.revision, False, False),
        (host, "", False, True),
        (host, remote.revision, False, True),
    ]
    assert [args[0] for args in remote.writes] == ["preview", "preview", "deploy", "rollback", "rollback"]

    # Restoring an older release waits for that release, not for this package.
    inactive = str(UUID(remote.previous[:32]))
    remote.history = [
        (remote.new, "main-" + remote.revision, ""),
        (inactive, "", ""),
        (remote.old, "main-" + remote.previous, ""),
    ]
    remote.checked.clear()
    remote.start("workflow_dispatch", "active", "rollback", **{**pair, "BOOTSTRAP": inactive})
    assert remote.checked == [(host, remote.previous, False, True)]


def test_AC_app_93_replay_after_recovery(remote):
    """A delayed deploy cannot undo two consecutive rollbacks of bad releases."""
    oldest = subprocess.check_output(["git", "rev-parse", "HEAD~2"], text=True).strip()
    first = str(UUID(oldest[:32]))
    remote.history = [
        (remote.new, "main-" + remote.revision, ""),
        (remote.old, "main-" + remote.previous, ""),
        (first, "main-" + oldest, ""),
    ]
    for active, target in ((remote.new, remote.old), (remote.old, first)):
        remote.start("workflow_dispatch", "active", "rollback", EXPECTED=active, TARGET=target)
    with pytest.raises(ValueError, match="do not replay"):
        remote.start("push", "active")
    assert [args[:2] for args in remote.writes] == [("rollback", remote.old), ("rollback", first)]


def paint(browser, address, *, change=None):
    """Hold every request but the document until the words are on the screen. Return what was asked for before that."""
    with browser.new_context(viewport={"width": 390, "height": 844}) as context:
        page = context.new_page()
        held, free = [], []

        def hold(route):
            if free:
                return route.continue_()
            if route.request.resource_type != "document":
                return held.append(route)
            answer = route.fetch()
            body = answer.text()
            return route.fulfill(response=answer, body=change(body) if change else body)

        page.route("**/*", hold)
        page.goto(address, wait_until="commit")
        painted = page.evaluate(
            """() => new Promise((done, late) => {
              setTimeout(() => late(new Error("No words while the other files wait")), 5_000);
              new PerformanceObserver(list => {
                for (const { name, startTime } of list.getEntries()) if (name === "first-contentful-paint") done(startTime);
              }).observe({ type: "paint", buffered: true });
            })"""
        )
        expect(page.get_by_role("heading", level=1)).to_be_visible()
        assert page.get_by_role("main").get_by_role("link").count()
        free.append(True)
        for route in held:
            route.continue_()
        page.wait_for_load_state("load")
        page.evaluate("document.fonts.ready")
        entries = page.evaluate(
            """() => performance.getEntriesByType("resource").map(e => [e.startTime, e.name])"""
        )
    return [urlsplit(name).path.lstrip("/") for start, name in entries if start < painted]


def test_AC_app_33_39_first_paint(server, chrome_options):
    """AC-app-33, 37 and 39: with every other file held back, each page shows its words, and nothing else was asked for."""
    with sync_playwright() as play:
        browser = play.chromium.launch(**chrome_options)
        address = f"http://127.0.0.1:{server}/"
        for name, _ in build.routes():
            path = "not-published/" if name == "404.html" else name.removesuffix("index.html")
            assert set(early := paint(browser, address + path)) == budget.EARLY, path
            budget.require_early(early)
        picture = "/" + build.asset_file(next(s for s in build.artwork() if s.name == "share.png"))
        for extra in (
            f'<link rel="preload" as="image" href="{picture}">',
            f'<link rel="preload" as="font" type="font/woff2" href="/{build.font_file()}">',
        ):
            early = paint(browser, address, change=lambda body: body.replace("<title>", extra + "<title>"))
            with pytest.raises(ValueError, match="before the first paint"):
                budget.require_early(early)
        browser.close()


def test_AC_app_37_82_webkit_rules(server):
    """AC-app-37 and 82: at the site's own address WebKit loads the rules on every page, with no policy error."""
    with sync_playwright() as play:
        browser = play.webkit.launch()
        page = browser.new_page()
        refused = []
        page.on("console", lambda line: refused.append(line.text) if "Security Policy" in line.text else None)

        def answer(route):
            path = urlsplit(route.request.url).path
            status, headers, body = edge.get(server, path)
            route.fulfill(status=status, headers=headers, body=body)

        page.route("**/*", answer)
        for name, _ in build.routes():
            path = "not-published/" if name == "404.html" else name.removesuffix("index.html")
            with page.expect_request(policy.RULES, timeout=5_000):
                page.goto("https://carthas.com/" + path)
            assert not refused, path
        browser.close()


def test_AC_app_82_83_hover(server, chrome_options):
    """AC-app-82 and 83: the rules pass the page's own policy, and only the link under the pointer is fetched ahead."""
    with sync_playwright() as play:
        browser = play.chromium.launch(**chrome_options)
        page = browser.new_page()
        session = page.context.new_cdp_session(page)
        rules, ahead = [], []
        session.on("Preload.ruleSetUpdated", lambda event: rules.append(event["ruleSet"]))
        session.on("Preload.prefetchStatusUpdated", lambda event: ahead.append(event))
        session.send("Preload.enable")
        page.goto(f"http://127.0.0.1:{server}/")
        page.evaluate("document.fonts.ready")
        link = page.locator('[data-element="home.menu-work"]')
        before = list(ahead)
        link.hover()
        for _ in range(50):
            if any(event["status"] == "Ready" for event in ahead):
                break
            page.wait_for_timeout(100)
        browser.close()
    (rule,) = rules
    assert "errorType" not in rule and rule["url"].endswith("/speculation-rules.json")
    assert not before and {urlsplit(event["prefetchUrl"]).path for event in ahead} == {"/work/"}
    assert ahead[-1]["status"] == "Ready"
