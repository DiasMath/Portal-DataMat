"""Read-only operational evidence projection; never confirms ETL success."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import unicodedata
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Mapping
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from mysql_reconcile import _unambiguous_local
from reconcile import _time
from command_plan import TENANT_ID


STAGES = ("extraction", "normalization", "mapping", "validation", "load")
MAX_INPUT_BYTES = 2 * 1024 * 1024


def _job_id(name: str) -> str:
    return "job-" + hashlib.sha256(name.encode("utf-8")).hexdigest()[:24]


def _name_key(name: str) -> str:
    return unicodedata.normalize("NFKC", name.strip()).lower()


def _duration(value: object) -> float | None:
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and 0 <= value <= 7 * 86400:
        return round(float(value), 3)
    return None


def project_operational_health(inventory: Mapping, snapshot: Mapping, monitor_state: Mapping, *,
                               now_utc: datetime, time_zone: str, run_fresh_hours: int = 36,
                               heartbeat_fresh_seconds: int = 300) -> dict:
    """Summarize freshness, duration coverage and bottlenecks from log evidence."""
    tenant = inventory.get("tenantId")
    if (inventory.get("schemaVersion") != 1 or snapshot.get("schemaVersion") != 1
            or not isinstance(tenant, str) or not TENANT_ID.fullmatch(tenant) or tenant != snapshot.get("tenantId")
            or monitor_state.get("tenantId") != tenant or not isinstance(inventory.get("jobs"), list)
            or not isinstance(snapshot.get("runs"), list) or len(inventory["jobs"]) > 500
            or len(snapshot["runs"]) > 10 or not 1 <= run_fresh_hours <= 168
            or not 30 <= heartbeat_fresh_seconds <= 3600 or not isinstance(now_utc, datetime)
            or now_utc.tzinfo is None):
        raise ValueError("Invalid operational health input")
    try:
        zone = ZoneInfo(time_zone)
    except (ZoneInfoNotFoundError, ValueError) as exc:
        raise ValueError("Invalid IANA time zone") from exc
    now_utc = now_utc.astimezone(timezone.utc)
    sent = monitor_state.get("lastSentAt")
    if isinstance(sent, (int, float)) and not isinstance(sent, bool) and math.isfinite(sent) and sent > 0:
        heartbeat_age = round(now_utc.timestamp() - sent)
        heartbeat_state = "fresh" if -300 <= heartbeat_age <= heartbeat_fresh_seconds else "stale" if heartbeat_age > heartbeat_fresh_seconds else "unknown"
        if heartbeat_age < -300:
            heartbeat_age = None
    else:
        heartbeat_age, heartbeat_state = None, "unknown"
    runs = snapshot["runs"]
    last = runs[-1] if runs else None
    if last is not None and (not isinstance(last, Mapping) or not isinstance(last.get("jobs"), list) or len(last["jobs"]) > 1000):
        raise ValueError("Invalid latest run")
    started_raw = last.get("startedAt") if last is not None else None
    started = _time(started_raw)
    if started is not None and _unambiguous_local(started, zone):
        run_age = round((now_utc - started.replace(tzinfo=zone).astimezone(timezone.utc)).total_seconds())
        run_state = "fresh" if -300 <= run_age <= run_fresh_hours * 3600 else "stale" if run_age > run_fresh_hours * 3600 else "unknown"
        if run_age < -300:
            run_age = None
    else:
        run_age, run_state = None, "unknown"
    catalog = [job["name"] for job in inventory["jobs"] if isinstance(job, Mapping) and job.get("available") and isinstance(job.get("name"), str)]
    if len(catalog) != len(inventory["jobs"]):
        raise ValueError("Catalog contains unavailable job identity")
    observed = [job for job in last["jobs"] if isinstance(job, Mapping) and isinstance(job.get("name"), str)] if last else []
    catalog_count = Counter(_name_key(name) for name in catalog)
    catalog_name = {_name_key(name): name for name in catalog}
    observed_count = Counter(_name_key(job["name"]) for job in observed)
    ambiguous = {name for name in catalog_count.keys() | observed_count.keys() if catalog_count[name] > 1 or observed_count[name] > 1}
    matched = [(job, catalog_name[_name_key(job["name"])]) for job in observed
               if _name_key(job["name"]) in catalog_count and _name_key(job["name"]) not in ambiguous]
    stage_coverage = {stage: 0 for stage in STAGES}
    summaries = []
    for job, catalog_job_name in matched:
        stages = []
        seen = set()
        for stage in job.get("stages", []) if isinstance(job.get("stages"), list) else []:
            if not isinstance(stage, Mapping) or stage.get("stage") not in STAGES or stage["stage"] in seen:
                continue
            seen.add(stage["stage"])
            seconds = _duration(stage.get("durationSeconds"))
            if seconds is not None:
                stage_coverage[stage["stage"]] += 1
                stages.append({"stage": stage["stage"], "durationSeconds": seconds,
                               "basis": stage.get("basis") if stage.get("basis") in {"measured", "log_timestamps"} else "unknown"})
        total = _duration(job.get("durationSeconds"))
        summaries.append({"jobId": _job_id(catalog_job_name), "totalSeconds": total,
                          "totalBasis": job.get("durationBasis") if job.get("durationBasis") in {"measured", "log_timestamps", "failure_logged"} else "unknown",
                          "stages": sorted(stages, key=lambda stage: stage["durationSeconds"], reverse=True),
                          "missingStageCount": len(STAGES) - len(stages)})
    summaries.sort(key=lambda job: job["totalSeconds"] if job["totalSeconds"] is not None else -1, reverse=True)
    return {"schemaVersion": 1, "tenantId": tenant, "evidence": "log_observation_only",
            "bridge": {"state": heartbeat_state, "ageSeconds": heartbeat_age},
            "lastRun": {"state": run_state, "ageSeconds": run_age,
                        "startedAt": started.isoformat(timespec="milliseconds") if started and run_state != "unknown" else None},
            "coverage": {"catalogJobs": len(catalog), "observedCatalogJobs": len(matched),
                         "catalogWithoutObservation": len(catalog_count.keys() - observed_count.keys()),
                         "observedOutsideCatalog": sum(count for name, count in observed_count.items() if name not in catalog_count),
                         "ambiguousJobNames": len(ambiguous),
                         "jobsWithTotalDuration": sum(job["totalSeconds"] is not None for job in summaries),
                         "stageDurations": stage_coverage},
            "slowestObservedJobs": summaries[:5],
            "warnings": (["heartbeat_unconfirmed"] if heartbeat_state == "unknown" else [])
                        + (["run_time_unconfirmed"] if run_state == "unknown" else [])
                        + (["ambiguous_job_identity"] if ambiguous else [])}


def _read_local_json(path: Path) -> dict:
    if not path.is_absolute() or path.is_symlink() or not path.is_file() or path.stat().st_size > MAX_INPUT_BYTES:
        raise ValueError("Health input must be a bounded, local regular file")
    result = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(result, dict):
        raise ValueError("Health input must be a JSON object")
    return result


def main() -> None:
    cli = argparse.ArgumentParser(description="Offline read-only pipeline observation health")
    cli.add_argument("--inventory", required=True, type=Path)
    cli.add_argument("--snapshot", required=True, type=Path)
    cli.add_argument("--state", required=True, type=Path)
    cli.add_argument("--tenant", required=True)
    cli.add_argument("--time-zone", required=True)
    cli.add_argument("--run-hours", type=int, default=36)
    cli.add_argument("--heartbeat-seconds", type=int, default=300)
    args = cli.parse_args()
    try:
        inventory = _read_local_json(args.inventory)
        snapshot = _read_local_json(args.snapshot)
        state = _read_local_json(args.state)
        if any(item.get("tenantId") != args.tenant for item in (inventory, snapshot, state)):
            raise ValueError("Tenant mismatch")
        result = project_operational_health(inventory, snapshot, state, now_utc=datetime.now(timezone.utc),
                                            time_zone=args.time_zone, run_fresh_hours=args.run_hours,
                                            heartbeat_fresh_seconds=args.heartbeat_seconds)
    except (OSError, ValueError, TypeError, KeyError):
        cli.exit(2, "Operational observation health is unavailable; inspect local inputs.\n")
    print(json.dumps(result, ensure_ascii=False, separators=(",", ":")))
    raise SystemExit(0 if result["bridge"]["state"] == "fresh" and result["lastRun"]["state"] == "fresh" else 1)


if __name__ == "__main__":
    main()
