"""AC-app-100: exercise only the no-mail version and join its receipts to observed CPU."""

import argparse
import http.client
import json
import math
from pathlib import Path
import re
from statistics import median
from urllib.parse import urlencode
from uuid import UUID

COUNT = 50
# Cloudflare refuses requests without a User-Agent on workers.dev.
AGENT = "carthas-site-check/1.0"


def message():
    form = json.loads(Path("design/mockups/fixtures/message.json").read_bytes())
    words = form["message"] + " "
    form.update(message=(words * (3900 // len(words) + 1))[:3900], website="")
    return urlencode(form).encode()


def post(connection):
    connection.request(
        "POST",
        "/api/contact",
        message(),
        {"Content-Type": "application/x-www-form-urlencoded", "User-Agent": AGENT},
    )
    response = connection.getresponse()
    body = response.read()
    cold = response.getheader("X-Baseline-Cold")
    if not (
        response.status == 303
        and response.getheader("Location") == "/contact/sent/"
        and not body
        and cold in ("true", "false")
        and response.getheader("Cache-Control") == "no-store"
        and response.getheader("Set-Cookie") is None
    ):
        raise ValueError("Not a successful baseline response; stop without retrying")
    return {"ray": response.getheader("CF-Ray", "").split("-")[0], "cold": cold == "true"}


def deployment_host(deployment, suffix):
    # The immutable URL label is assigned by Cloudflare, not derived from the deployment UUID.
    if str(UUID(deployment["id"])) != deployment["id"] or not re.fullmatch(
        r"-carthas-site\.[a-z0-9-]+\.workers\.dev", suffix
    ):
        raise ValueError("Unexpected Worker deployment")
    (url,) = deployment["urls"]
    match = re.fullmatch(r"https://([a-z0-9][a-z0-9-]*" + re.escape(suffix) + r")/?", url)
    if not match or len(match[1].split(".")[0]) > 63:
        raise ValueError("Unexpected deployment address")
    return match[1]


def summarize(receipts, readings, deployment):
    if str(UUID(deployment)) != deployment or any(
        row.get("deployment") != deployment for row in receipts + readings
    ):
        raise ValueError("Evidence is not from the checked baseline deployment")
    rays = {item["ray"] for item in receipts}
    if (
        len(receipts) != COUNT
        or len(rays) != COUNT
        or not all(isinstance(ray, str) and re.fullmatch(r"[a-f0-9]{16}", ray) for ray in rays)
        or not any(r["cold"] is True for r in receipts)
        or not any(r["cold"] is False for r in receipts)
        or not all(type(r["cold"]) is bool for r in receipts)
    ):
        raise ValueError("Need 50 distinct receipts including cold and warm invocations")
    if len(readings) != COUNT or {item.get("rayId") for item in readings} != rays:
        raise ValueError("Missing, duplicated or unrelated provider readings")
    values = []
    ambiguous = False
    for item in readings:
        value = item["cpuTimeMs"]
        if type(value) not in (int, float) or not math.isfinite(value) or value < 0:
            raise ValueError("Invalid CPU reading")
        # Workers Logs floors milliseconds. Only a matching finer measurement can settle a 10.
        if "cpuTimeNs" in item:
            precise = item["cpuTimeNs"]
            if type(precise) is not int or precise // 1_000_000 != value:
                raise ValueError("Inconsistent CPU evidence")
            value = precise / 1_000_000
        elif value == 10:
            ambiguous = True
        values.append(value)
    summary = f"{COUNT} POSTs: median {median(values):.10g} ms, peak {max(values):.10g} ms"
    if max(values) > 10:
        raise ValueError(summary + "; hold deployment for form-only Lambda review")
    if ambiguous:
        raise ValueError("Rounded 10 ms; hold for finer evidence, not a confirmed overrun")
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("receipts", type=Path)
    parser.add_argument("--deployment", type=Path, required=True)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--subdomain")
    group.add_argument("--readings", type=Path)
    args = parser.parse_args()
    target = json.loads(args.deployment.read_bytes())
    deployment = target["id"]
    if args.subdomain:
        if not re.fullmatch(r"baseline-[a-f0-9]{40}", target["annotations"]["workers/tag"]):
            parser.error("Use the baseline Preview deployment")
        host = deployment_host(target, f"-carthas-site.{args.subdomain}.workers.dev")
        with args.receipts.open("x") as output:
            for _ in range(COUNT):
                client = http.client.HTTPSConnection(host, timeout=15)
                try:
                    print(json.dumps({**post(client), "deployment": deployment}), file=output, flush=True)
                finally:
                    client.close()
    else:
        print(
            summarize(
                [json.loads(line) for line in args.receipts.read_text().splitlines()],
                json.loads(args.readings.read_bytes()),
                deployment,
            )
        )
