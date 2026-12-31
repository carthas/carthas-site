"""Hosting row: exercise the shipped artifacts in the Workers runtime before upload."""

from base64 import b64encode
from datetime import date, timedelta
from hashlib import sha256
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import shutil
import subprocess
import tomllib
from urllib.parse import parse_qs
from uuid import UUID

import pytest

from checks import build, edge, policy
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
    altered.write_text(checked.replace("/api/*", "/*"))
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
    package.configure(bundle, False, preview=True)
    deployed = json.loads((bundle / "wrangler.json").read_bytes())
    assert deployed["compatibility_date"] == candidate.isoformat()
    assert deployed["assets"]["run_worker_first"] == ["/api/*"]


@pytest.fixture(scope="module")
def server(bundle, tmp_path_factory):
    root = tmp_path_factory.mktemp("worker") / "release"
    shutil.copytree(bundle, root)
    package.configure(root, False)
    with edge.local_worker(root) as (port, _):
        yield port


def test_AC_app_82_84_96_98(server):
    """AC-app-36: check every route and preview host, not only Home's policy."""
    config = tomllib.loads(package.CONFIG.read_text())
    assert not config["workers_dev"] and "preview_urls" not in config
    assert config["previews"] == {}
    assert config["assets"]["run_worker_first"] == ["/api/*"]
    assert "routes" not in config and "route" not in config
    expected = policy.approved_head()
    for name, screen in build.routes():
        path = "/" + name.removesuffix("index.html") if screen != "not-found" else "/not-published/"
        for preview in (True, False):
            host = "pr-1-carthas-site.example.workers.dev" if preview else "carthas.com"
            status, h, body = edge.get(server, path, {"Host": host, "Sec-Fetch-Mode": "navigate"})
            assert status == (404 if screen == "not-found" else 200)
            assert body == (build.DIST / name).read_bytes()
            assert h.get("x-robots-tag") == ("noindex" if preview else None)
            assert "strict-transport-security" not in h and "set-cookie" not in h
            assert h["cache-control"] == "public, max-age=0, must-revalidate"
            policy.validate(body, h["content-security-policy"], expected)
            if status == 200:
                assert edge.get(server, path, {"Host": host, "If-None-Match": h["etag"]})[0] == 304
    assert edge.get(server, "/_headers")[0] == 404
    assert (
        edge.get(server, "/" + build.font_file())[1]["cache-control"] == "public, max-age=31536000, immutable"
    )
    status, h, _ = edge.get(server, "/work")
    assert status == 307 and h["location"] == "/work/"
    types = {".ico": "image/vnd.microsoft.icon", ".svg": "image/svg+xml", ".png": "image/png"}
    for source in build.artwork():
        status, h, body = edge.get(server, "/" + build.asset_file(source))
        assert (status, h["content-type"], body) == (200, types[source.suffix], source.read_bytes())
    for path in ("/apps/", "/design/screens.csv"):
        assert edge.get(server, path)[0] == 404
    for headers in ({}, {"Sec-Fetch-Mode": "navigate"}):
        status, h, _ = edge.get(server, "/api/contact", headers)
        assert status == 404 and h["cache-control"] == "no-store" and "set-cookie" not in h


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


def test_AC_app_100_probe_separation(bundle, server, tmp_path):
    """The same local POST succeeds only on the baseline handler, never on the inactive default."""
    root = tmp_path / "release"
    shutil.copytree(bundle, root)
    package.configure(root, True)
    assert len(parse_qs(baseline.message())[b"message"][0]) == 3900
    config = json.loads((root / "wrangler.json").read_bytes())
    assert "observability" not in config
    logs = config["previews"]["observability"]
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
        assert response.status == 404 and response.getheader("X-Baseline-Cold") is None
        assert response.getheader("Cache-Control") == "no-store" and response.getheader("Set-Cookie") is None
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


def test_AC_app_99_before_write(bundle, tmp_path, monkeypatch):
    """A passed build cannot outlive its Access check or a main change during preflight."""
    revision, previous = subprocess.check_output(
        ["git", "rev-list", "--max-count=2", "HEAD"], text=True
    ).splitlines()
    # Cloudflare’s Get Preview Deployment example has unrelated ID and URL prefixes.
    old = "497f6eca-6276-4993-bfeb-53cbbbba6f08"
    event = tmp_path / "push.json"
    event.write_text(
        json.dumps(
            {
                "repository": {
                    "default_branch": "main",
                    "private": False,
                    "fork": False,
                },
                "ref": "refs/heads/main",
            }
        )
    )
    for name, value in {
        "GITHUB_REF": "refs/heads/main",
        "GITHUB_SHA": revision,
        "GITHUB_EVENT_PATH": str(event),
        "GITHUB_EVENT_NAME": "push",
        "STAGE": "active",
        "ACCESS_TEAM": "example",
    }.items():
        monkeypatch.setenv(name, value)
    suffix = "-carthas-site.example.workers.dev"
    metadata = {
        "": {
            "subdomain": {
                "preview_url_suffix": suffix,
                "enabled": False,
                "previews_enabled": True,
            }
        },
        "/previews/guard": {
            "name": "guard",
            "slug": "guard",
            "urls": ["https://guard" + suffix],
        },
        "/previews/guard/deployments/latest": {
            "id": old,
            "urls": ["https://9387e76d" + suffix],
        },
    }
    deployment = metadata["/previews/guard/deployments/latest"]
    for url in (
        "http://9387e76d" + suffix,
        "https://9387e76d" + suffix + ".example.com",
        "https://other.example.com",
    ):
        with pytest.raises(ValueError, match="deployment address"):
            baseline.deployment_host({**deployment, "urls": [url]}, suffix)
    monkeypatch.setattr(release, "worker_info", lambda path="", **kw: metadata[path])
    monkeypatch.setattr(release, "recent", lambda: [(old, "main-" + previous, "")])
    monkeypatch.setattr(release, "github", lambda path: {"object": {"sha": current}})
    monkeypatch.setattr(release, "cloud", lambda *args: pytest.fail("Unapproved write"))
    for fault in ("public", "wrong-team", "stale"):
        current = revision

        def challenge(host):
            nonlocal current
            if host == "9387e76d" + suffix:
                if fault == "public":
                    return 200, ""
                if fault == "wrong-team":
                    return (
                        302,
                        f"https://other.cloudflareaccess.com/cdn-cgi/access/login/{host}",
                    )
                current = previous
            return (
                302,
                f"https://example.cloudflareaccess.com/cdn-cgi/access/login/{host}?redirect_url=%2F",
            )

        monkeypatch.setattr(release, "anonymous_head", challenge)
        monkeypatch.setattr(release, "BUNDLE", shutil.copytree(bundle, tmp_path / fault))
        planned = release.plan()
        with pytest.raises(
            ValueError if fault == "stale" else RuntimeError,
            match="Cloudflare Access|active public main",
        ):
            release.publish(*planned)


def test_AC_app_100_first_package(bundle, tmp_path, monkeypatch, capsys):
    """First must read evidence for this deployment, not accept a copied peak or a different payload."""
    manifest = (bundle / "manifest.json").read_bytes()
    revision = json.loads(manifest)["revision"]
    digest = sha256(manifest).hexdigest()
    deployment = {
        "id": str(UUID(revision[:32])),
        "annotations": {
            "workers/tag": "baseline-" + revision,
            "workers/message": digest,
        },
    }
    monkeypatch.setattr(
        release,
        "worker_info",
        lambda path: {"/previews/baseline/deployments/latest": deployment}[path],
    )
    monkeypatch.setattr(
        release,
        "recent",
        lambda: pytest.fail("Entered rollout with unverified evidence"),
    )
    monkeypatch.setattr(release, "BUNDLE", shutil.copytree(bundle, tmp_path / "first"))
    summary_only = {
        "revision": revision,
        "peakMs": 1,
        "cold": True,
        "count": 50,
        "dailyRequests": 100_000,
        "dailyWrites": 100_000,
        "storeBytes": 1_000_000_000,
        "startupMs": 1_000,
    }
    for raw in (json.dumps(summary_only).encode(), manifest[:-1]):
        monkeypatch.setenv("FIRST_LIMITS", b64encode(raw).decode())
        with pytest.raises(ValueError, match="^First release held; review the private evidence$") as error:
            release.publish("first", revision, "main")
        assert error.value.__suppress_context__ and capsys.readouterr() == ("", "")
    deployment["annotations"]["workers/message"] = sha256(manifest[:-1]).hexdigest()
    with pytest.raises(ValueError, match="checked revision and package"):
        release.publish("first", revision, "main")
