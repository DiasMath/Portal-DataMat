"""Read-only comparison of sanitized catalog jobs with observed log jobs.

This projection describes evidence availability, never ETL success/failure.
"""

from __future__ import annotations

import hashlib
import re
from collections import Counter
from datetime import datetime, timedelta
from typing import Mapping

from reconcile import _time

TENANT_ID = re.compile(r"[A-Za-z0-9_-]{1,64}\Z")

def _job_id(name: str) -> str:
    return "job-" + hashlib.sha256(name.encode("utf-8")).hexdigest()[:24]


def compare_catalog_observation(inventory: Mapping, snapshot: Mapping, *, now_local: datetime,
                                recent_hours: int = 36) -> dict:
    """Compare only the latest run; no absence is interpreted as a failed load."""
    tenant = inventory.get("tenantId")
    if (inventory.get("schemaVersion") != 1 or snapshot.get("schemaVersion") != 1
            or not isinstance(tenant, str) or not TENANT_ID.fullmatch(tenant) or tenant != snapshot.get("tenantId")
            or not isinstance(inventory.get("jobs"), list) or not isinstance(snapshot.get("runs"), list)
            or len(inventory["jobs"]) > 500 or len(snapshot["runs"]) > 10
            or not isinstance(now_local, datetime) or now_local.tzinfo is not None
            or not 1 <= recent_hours <= 168):
        raise ValueError("Invalid catalog observation input")
    catalog_names = []
    for job in inventory["jobs"]:
        if not isinstance(job, Mapping) or not job.get("available") or not isinstance(job.get("name"), str):
            raise ValueError("Catalog has unavailable job identity")
        catalog_names.append(job["name"])
    runs = snapshot["runs"]
    last = runs[-1] if runs else None
    if last is not None and (not isinstance(last, Mapping) or not isinstance(last.get("jobs"), list)
                             or len(last["jobs"]) > 1000):
        raise ValueError("Invalid latest log run")
    run_start_raw = last.get("startedAt") if last is not None else None
    run_start = _time(run_start_raw)
    duplicate_run_start = bool(run_start and any(isinstance(run, Mapping) and _time(run.get("startedAt")) == run_start for run in runs[:-1]))
    if run_start is None or duplicate_run_start or run_start > now_local + timedelta(minutes=5):
        recency = "unknown"
    elif now_local - run_start > timedelta(hours=recent_hours):
        recency = "stale"
    else:
        recency = "current"
    observed_names = []
    if last is not None:
        for job in last["jobs"]:
            if isinstance(job, Mapping) and isinstance(job.get("name"), str) and job["name"]:
                observed_names.append(job["name"])
    catalog_count = Counter(catalog_names)
    observed_count = Counter(observed_names)
    ambiguous_names = {name for name in catalog_count.keys() | observed_count.keys()
                       if catalog_count[name] > 1 or observed_count[name] > 1}
    matched = {name for name in catalog_count.keys() & observed_count.keys() if name not in ambiguous_names}
    missing = {name for name in catalog_count if name not in observed_count and name not in ambiguous_names}
    outside = {name for name in observed_count if name not in catalog_count}
    not_recent = None if recency == "unknown" else catalog_count.keys() if recency == "stale" else missing
    return {
        "schemaVersion": 1, "tenantId": tenant, "evidence": "inventory_vs_latest_log_snapshot",
        "lastRunStartedAt": run_start.isoformat() if run_start is not None else None,
        "recency": {"state": recency, "thresholdHours": recent_hours},
        "counts": {"catalogJobs": len(catalog_names), "observedJobs": len(observed_names),
                   "matchedJobs": len(matched), "notObservedInLastRun": len(missing),
                   "notRecentlyObserved": len(not_recent) if not_recent is not None else None,
                   "observedOutsideCatalog": len(outside), "ambiguousNames": len(ambiguous_names),
                   "invalidObservedNames": len(last["jobs"]) - len(observed_names) if last is not None else 0},
        "catalogNotRecentlyObservedIds": sorted(_job_id(name) for name in not_recent) if not_recent is not None else [],
        "warnings": (["no_log_run"] if last is None else [])
                    + (["duplicate_log_run_start"] if duplicate_run_start else [])
                    + (["ambiguous_job_identity"] if ambiguous_names else [])
                    + (["invalid_observed_job_name"] if last is not None and len(last["jobs"]) != len(observed_names) else []),
    }
