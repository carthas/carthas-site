"""Check a baseline CPU measurement and the account's Free plan use before the real form ships."""

import math

from hosting.baseline import summarize


def require_limits(record, revision, deployment):
    if record["revision"] != revision or deployment["annotations"]["workers/tag"] != f"baseline-{revision}":
        raise ValueError("Baseline revision mismatch")
    for field, limit in {
        "dailyRequests": 100_000,
        "dailyWrites": 100_000,
        "storeBytes": 1_000_000_000,
        "startupMs": 1_000,
    }.items():
        value = record[field]
        if type(value) not in (int, float) or not math.isfinite(value) or not 0 <= value <= limit:
            raise ValueError(f"Invalid or over-budget {field}; do not deploy")
    if not isinstance(record.get("receipts"), list) or not isinstance(record.get("readings"), list):
        raise ValueError("Require matched receipts and readings")
    return summarize(record["receipts"], record["readings"], deployment["id"])
