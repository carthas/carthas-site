"""AC-app-87, 91, 93, 96, 99 and 100: check the release decisions without credentials."""

from itertools import product
import json
from pathlib import Path
import re
import subprocess
from uuid import UUID

import pytest
import yaml

from checks import build
from hosting import baseline, limits, release

HEAD, PREVIOUS = subprocess.check_output(["git", "rev-list", "--max-count=2", "HEAD"], text=True).splitlines()


def test_AC_app_87_99_workflows():
    """Match the ruleset to the actual job graph and permissions on the protected branch."""
    ruleset = json.loads(Path("hosting/main.json").read_bytes())
    assert ruleset["enforcement"] == "active" and ruleset["bypass_actors"] == []
    assert ruleset["target"] == "branch"
    assert ruleset["conditions"]["ref_name"] == {
        "include": ["refs/heads/main"],
        "exclude": [],
    }
    signed = json.loads(Path("hosting/signatures.json").read_bytes())
    assert signed["enforcement"] == "active" and signed["bypass_actors"] == []
    assert signed["conditions"]["ref_name"] == {"include": ["~ALL"], "exclude": []}
    assert signed["rules"] == [{"type": "required_signatures"}]
    rules = {row["type"]: row.get("parameters") for row in ruleset["rules"]}
    assert {"non_fast_forward", "deletion", "pull_request"} <= rules.keys()
    required = rules["required_status_checks"]
    assert required["strict_required_status_checks_policy"]
    check, deploy = [
        yaml.load(Path(f".github/workflows/{name}.yml").read_bytes(), Loader=yaml.BaseLoader)
        for name in ("check", "deploy")
    ]
    gate = check["jobs"]["gate"]
    assert {row["context"] for row in required["required_status_checks"]} == {
        gate["name"],
    }
    assert all(row["integration_id"] == 15368 for row in required["required_status_checks"])
    assert check["permissions"] == {"contents": "read"} and "environment" not in gate
    assert deploy["on"]["workflow_run"]["workflows"] == [check["name"]]
    assert deploy["on"]["push"]["branches"] == ["main"]
    assert "workflow_dispatch" in check["on"] and "workflow_dispatch" in deploy["on"]
    jobs = deploy["jobs"]
    concurrency = jobs["publish"]["concurrency"]
    assert concurrency["group"] == "hosting-${{ needs.plan.outputs.destination }}"
    assert concurrency["cancel-in-progress"] == "false"
    # The key reaches one step of one job, and no Access or measurement value is left to set.
    holders = [
        (name, step["env"])
        for name, job in jobs.items()
        for step in job.get("steps", [])
        if any("secrets." in value for value in step.get("env", {}).values())
    ]
    ((holder, publish_env),) = holders
    assert holder == "publish"
    assert publish_env.keys() == {
        "GH_TOKEN",
        "CLOUDFLARE_API_TOKEN",
        "CLOUDFLARE_ACCOUNT_ID",
        "MODE",
        "REVISION",
        "DESTINATION",
        "EXPECTED",
        "TARGET",
        "BOOTSTRAP",
    }
    # Run logs print variables unmasked. Only secrets stay out of them.
    assert publish_env["CLOUDFLARE_ACCOUNT_ID"] == "${{ secrets.CLOUDFLARE_ACCOUNT_ID }}"
    # Only a published pull request preview reports a status, and it links to the page.
    assert "needs.publish.result == 'success'" in jobs["status"]["if"]
    assert "'local'" not in jobs["status"]["if"]
    assert jobs["publish"]["outputs"] == {"address": "${{ steps.publish.outputs.address }}"}
    assert jobs["status"]["steps"][-1]["env"]["ADDRESS"] == "${{ needs.publish.outputs.address }}"
    # AC-app-93/99: while one publish runs, a slow older build can finish after the current one.
    waiting = [HEAD, PREVIOUS]
    if concurrency.get("queue") != "max":
        waiting = waiting[-1:]
    payload = {
        "repository": {"default_branch": "main", "private": False, "fork": False},
        "ref": "refs/heads/main",
    }
    accepted = []
    for revision in waiting:
        try:
            accepted.append(release.select("push", payload, "active", revision, HEAD))
        except ValueError:
            assert revision == PREVIOUS
    assert accepted == [("deploy", HEAD, "main")]
    assert jobs["plan"]["outputs"]["destination"] == "${{ steps.select.outputs.destination }}"
    assert jobs["build"]["uses"] == "./.github/workflows/check.yml"
    assert set(jobs["publish"]["needs"]) == {"plan", "build"}
    assert {name: job["environment"] for name, job in jobs.items() if "environment" in job} == {
        "publish": "production"
    }
    for job in [gate, *jobs.values()]:
        for step in job.get("steps", []):
            if "uses" in step:
                assert re.fullmatch(r"[^@]+@[0-9a-f]{40}", step["uses"])
                if step["uses"].startswith("astral-sh/setup-uv@"):
                    # The runner needs uv's managed CPython 3.14.3, first available in 0.9.30.
                    assert tuple(map(int, step["with"]["version"].split("."))) >= (
                        0,
                        9,
                        30,
                    )


def test_AC_app_91_99_trust():
    """Enumerate the request identity, event, trust, freshness, result and changed-file classes."""
    repo = {"id": 1, "owner": {"id": 1}}
    for (
        same,
        valid,
        passing,
        current,
        open_pr,
        main,
        author,
        actor,
        tools,
        all_files,
        workflow,
    ) in product((True, False), repeat=11):
        run = {
            "event": "pull_request" if valid else "push",
            "path": (".github/workflows/check.yml" if workflow else ".github/workflows/deploy.yml"),
            "head_sha": HEAD,
            "conclusion": "success" if passing else "failure",
            "actor": {"id": 1 if actor else 2},
            "head_repository": {"id": 1 if same else 2},
        }
        pr = {
            "state": "open" if open_pr else "closed",
            "base": {"ref": "main" if main else "next"},
            "head": {
                "sha": HEAD if current else PREVIOUS,
                "repo": run["head_repository"],
            },
            "user": {"id": 1 if author else 2},
            "changed_files": 1 if all_files else 2,
        }
        files = [{"filename": "uv.lock" if tools else "site/layouts/Page.astro", "status": "modified"}]
        if all((same, valid, passing, current, open_pr, main, all_files, workflow)) and (
            tools or (author and actor)
        ):
            assert release.preview(run, pr, repo, files) == ("local" if tools else "preview")
        else:
            with pytest.raises(ValueError):
                release.preview(run, pr, repo, files)


def test_AC_app_93_99_dispatch():
    """Private backups never deploy. Dispatch and push must agree at the same current main."""
    for event, stage, private, fork, current, main in product(
        ("push", "workflow_dispatch"),
        ("", "bootstrap", "active"),
        *([(True, False)] * 4),
    ):
        payload = {
            "repository": {"private": private, "fork": fork, "default_branch": "main"},
            "ref": "refs/heads/main" if main else "refs/heads/next",
            "inputs": {"operation": "deploy"},
        }
        args = (event, payload, stage, HEAD, HEAD if current else PREVIOUS)
        if stage == "active" and not private and not fork and current and main:
            assert release.select(*args) == ("deploy", HEAD, "main")
        else:
            with pytest.raises(ValueError):
                release.select(*args)


def test_AC_app_93_99_rollout():
    """Exercise real command selection over two releases, replay and both directions of recovery."""
    old, new = [str(UUID(rev[:32])) for rev in (PREVIOUS, HEAD)]
    origin = (old, "", "")
    live = (new, f"main-{HEAD}", "")
    for active, expected, bootstrap in product((origin, live), (old, new), (old, new, "", None)):
        args = ("first", HEAD, [active], expected, None, bootstrap)
        if active is origin and expected == bootstrap == old:
            assert release.rollout(*args) == ["deploy", "--tag", f"main-{HEAD}"]
        else:
            with pytest.raises(ValueError):
                release.rollout(*args)
    for mode, expected, target, reversed_once in product(
        ("rollback", "undo"), (old, new), (old, new), (True, False)
    ):
        history = [(old, "", f"rollback {new} {old}"), live] if reversed_once else [live, origin]
        pair = (old, new) if reversed_once else (new, old)
        args = (mode, HEAD, history, expected, target, old)
        if (expected, target) == pair and (mode == "rollback" or reversed_once):
            assert release.rollout(*args) == [
                "rollback",
                target,
                "--yes",
                "--message",
                f"{mode} {expected} {target}",
            ]
        else:
            with pytest.raises(ValueError):
                release.rollout(*args)
    previous = (old, f"main-{PREVIOUS}", "")
    assert release.rollout("deploy", HEAD, [previous], None, None, None)[0] == "deploy"
    for history in ([live, previous], [previous, live]):
        with pytest.raises(ValueError):
            release.rollout("deploy", HEAD, history, None, None, None)
    for mode in ("preview", "baseline"):
        assert release.rollout(mode, HEAD, [origin], None, None, old) == [
            "preview",
            "--json",
            "--ignore-base-config",
            "--tag",
            f"{mode}-{HEAD}",
        ]


def test_AC_app_93_recovery_dispatch():
    """Recovery follows the active deployment, not a later merge on protected main."""
    for mode, stage, private, fork, main, default, current in product(
        ("rollback", "undo"), ("bootstrap", "active", ""), *([(True, False)] * 5)
    ):
        repo = {"private": private, "fork": fork, "default_branch": "main" if default else "next"}
        payload = {"repository": repo, "ref": "main" if main else "next", "inputs": {"operation": mode}}
        args = ("workflow_dispatch", payload, stage, PREVIOUS, PREVIOUS if current else HEAD)
        if stage and not private and not fork and main and default:
            assert release.select(*args) == (mode, PREVIOUS, "main")
        else:
            with pytest.raises(ValueError):
                release.select(*args)


def test_AC_app_93_recovery_history():
    """Rollback may cross releases, but undo reverses only the immediately preceding pair."""
    revisions = subprocess.check_output(["git", "rev-list", "--max-count=4", "HEAD"], text=True).splitlines()
    ids = [str(UUID(rev[:32])) for rev in revisions]
    active, previous, older, absent = ids
    for mode, expected, target, message_target, labels in product(
        ("rollback", "undo"),
        ids,
        ids,
        (previous, older, None),
        product(("main", "preview", "inactive"), repeat=3),
    ):
        if labels.count("inactive") > 1:
            continue
        bootstrap = ids[labels.index("inactive")] if "inactive" in labels else absent
        message = f"rollback {message_target} {active}" if message_target else ""
        history = [
            (uid, "" if label == "inactive" else f"{label}-{rev}", message if i == 0 else "")
            for i, (uid, rev, label) in enumerate(zip(ids, revisions, labels))
        ]
        args = (mode, HEAD, history, expected, target, bootstrap)
        allowed = expected == active and target in (previous, older) and "preview" not in labels[:2]
        if target == older and labels[2] == "preview":
            allowed = False
        if mode == "undo" and not (target == previous == message_target):
            allowed = False
        if allowed:
            assert release.rollout(*args) == [
                "rollback",
                target,
                "--yes",
                "--message",
                f"{mode} {active} {target}",
            ]
        else:
            with pytest.raises(ValueError):
                release.rollout(*args)


def test_AC_app_91_tool_changes():
    """Both Git diff and the pull request API must include the old path of a rename."""
    repo = {"id": 1, "owner": {"id": 1}}
    run = {
        "path": ".github/workflows/check.yml",
        "event": "workflow_dispatch",
        "head_sha": HEAD,
        "conclusion": "success",
        "actor": {"id": 1},
        "head_repository": repo,
    }
    pr = {
        "state": "open",
        "base": {"ref": "main"},
        "head": {"sha": HEAD, "repo": repo},
        "user": repo["owner"],
        "changed_files": 1,
    }
    for name, status in product(
        (".github/dependabot.yml", "site/layouts/Page.astro"),
        ("added", "removed", "modified", "renamed"),
    ):
        for previous in ("uv.lock", "site/layouts/Page.astro") if status == "renamed" else (None,):
            change = {"filename": name, "status": status}
            if previous:
                change["previous_filename"] = previous
            local = name == ".github/dependabot.yml" and previous != "site/layouts/Page.astro"
            assert release.tools_only([name, previous] if previous else [name]) is local
            assert release.preview(run, pr, repo, [change]) == ("local" if local else "preview")


def test_AC_app_99_foreign_pull(monkeypatch):
    """A fork's pull request of the same commit neither blocks nor replaces the owner's preview."""
    repo = {"id": 1, "owner": {"id": 1}, "private": False, "fork": False, "default_branch": "main"}
    mine = {
        "number": 7,
        "state": "open",
        "base": {"ref": "main"},
        "head": {"sha": HEAD, "repo": repo},
        "user": {"id": 1},
        "changed_files": 1,
    }
    forked = {**mine, "number": 8, "head": {"sha": HEAD, "repo": {"id": 2}}, "user": {"id": 2}}
    deleted = {**forked, "number": 9, "head": {"sha": HEAD, "repo": None}}
    pulls = []
    answers = {
        f"commits/{HEAD}/pulls": pulls,
        "pulls/7": mine,
        "pulls/7/files?per_page=100&page=1": [{"filename": "site/layouts/Page.astro", "status": "modified"}],
    }
    monkeypatch.setattr(release, "github", answers.__getitem__)
    run = {
        "path": ".github/workflows/check.yml",
        "event": "pull_request",
        "head_sha": HEAD,
        "conclusion": "success",
        "actor": {"id": 1},
        "head_repository": repo,
    }
    args = ("workflow_run", {"repository": repo, "workflow_run": run}, "active", PREVIOUS, PREVIOUS)
    pulls[:] = [forked, mine, deleted]
    assert release.select(*args) == ("preview", HEAD, "pr-7")
    pulls[:] = [forked, deleted]
    with pytest.raises(ValueError):
        release.select(*args)


def evidence():
    deployment = {
        "id": str(UUID(HEAD[:32])),
        "annotations": {"workers/tag": f"baseline-{HEAD}"},
    }
    receipts = [{"ray": f"{i:016x}", "cold": i == 0, "deployment": deployment["id"]} for i in range(50)]
    readings = [
        {
            "rayId": r["ray"],
            "requestId": str(UUID(int=i + 1)),
            "cpuTimeMs": 10 if i < 25 else 0,
            **({"cpuTimeNs": 10_000_000} if i < 25 else {}),
            "deployment": deployment["id"],
        }
        for i, r in enumerate(receipts)
    ]
    return deployment, receipts, readings


def test_AC_app_96_limits():
    """Check the published Free limits independently, including exact and one over."""
    deployment, receipts, readings = evidence()
    record = {
        "revision": HEAD,
        "dailyRequests": 100_000,
        "dailyWrites": 100_000,
        "storeBytes": 1_000_000_000,
        "startupMs": 1_000,
    }
    data = {**record, "receipts": receipts, "readings": readings}
    assert limits.require_limits(data, HEAD, deployment) == "50 POSTs: median 5 ms, peak 10 ms"
    for key, value in record.items():
        with pytest.raises(ValueError):
            limits.require_limits(
                {**data, key: value + 1 if type(value) is int else None},
                HEAD,
                deployment,
            )
    with pytest.raises(ValueError):
        limits.require_limits({**record, "count": 50, "peakMs": 1, "cold": True}, HEAD, deployment)
    with pytest.raises(ValueError):
        limits.require_limits(
            data,
            HEAD,
            {**deployment, "annotations": {"workers/tag": f"baseline-{PREVIOUS}"}},
        )
    with pytest.raises(ValueError):
        limits.require_limits(data, HEAD, {**deployment, "id": str(UUID(PREVIOUS[:32]))})
    assets = {f"a/{i}.woff2" for i in range(20_000)}
    build.require_files(assets, assets)
    assets.add("index.html")
    with pytest.raises(ValueError):
        build.require_files(assets, assets)


def test_AC_app_100_evidence():
    """Boundary cases for the evidence join are not estimates of Cloudflare CPU."""
    deployment, receipts, readings = evidence()
    uid = deployment["id"]
    assert baseline.summarize(receipts, readings[::-1], uid) == "50 POSTs: median 5 ms, peak 10 ms"
    rounded = {k: v for k, v in readings[0].items() if k != "cpuTimeNs"}
    with pytest.raises(ValueError, match="hold for finer evidence"):
        baseline.summarize(receipts, [rounded, *readings[1:]], uid)
    with pytest.raises(ValueError, match="form-only Lambda"):
        baseline.summarize(receipts, [{**rounded, "cpuTimeNs": 10_000_001}, *readings[1:]], uid)
    with pytest.raises(ValueError, match="Inconsistent"):
        baseline.summarize(receipts, [{**rounded, "cpuTimeNs": 9_999_999}, *readings[1:]], uid)
    with pytest.raises(ValueError, match="unrelated"):
        baseline.summarize(receipts, [{**row, "rayId": row["requestId"]} for row in readings], uid)
    for cold in (False, True):
        with pytest.raises(ValueError):
            baseline.summarize([{**item, "cold": cold} for item in receipts], readings, uid)
    for i, row in enumerate(readings):
        for changed in (None, -1, True, float("nan"), 10.001):
            with pytest.raises(ValueError):
                baseline.summarize(
                    receipts,
                    readings[:i] + [{**row, "cpuTimeMs": changed}] + readings[i + 1 :],
                    uid,
                )
        with pytest.raises(ValueError):
            baseline.summarize(receipts, readings[:i] + readings[i + 1 :], uid)
        with pytest.raises(ValueError):
            baseline.summarize(receipts, readings[:i] + [readings[i - 1]] + readings[i + 1 :], uid)
