"""Pure planning for the existing _PY CLI. This module never starts a process."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal, Sequence


Mode = Literal["validate", "preview", "export_excel", "job_stg", "procedures_only", "flow_full"]
TENANT_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}\Z")


@dataclass(frozen=True)
class CommandPlan:
    mode: Mode
    tenant: str
    argv: tuple[str, ...]
    writes_database: bool
    may_write_operational_log: bool
    writes_excel: bool
    refreshes_power_bi: bool


def plan_command(
    mode: Mode,
    tenant: str,
    *,
    allowed_tenants: Sequence[str],
    allowed_jobs: Sequence[str],
    job: str | None = None,
    rows: int | None = None,
) -> CommandPlan:
    """Build fixed argv values from an explicit trusted allowlist.

    The caller owns process execution, trusted interpreter/cwd selection and
    final approval. No path, shell command or arbitrary CLI flag is accepted.
    """
    if mode not in {"validate", "preview", "export_excel", "job_stg", "procedures_only", "flow_full"}:
        raise ValueError("Unsupported execution mode")
    if not TENANT_ID.fullmatch(tenant) or tenant not in allowed_tenants:
        raise ValueError("Tenant is not in the trusted allowlist")
    if len(set(allowed_tenants)) != len(allowed_tenants) or len(set(allowed_jobs)) != len(allowed_jobs):
        raise ValueError("Allowlist contains duplicates")
    requires_job = mode in {"preview", "export_excel", "job_stg"}
    if requires_job:
        if not job or not job.strip() or job.startswith("-") or job not in allowed_jobs or any(character in job for character in "\r\n\0/\\"):
            raise ValueError("Job is not in the trusted allowlist")
    elif job is not None:
        raise ValueError("This mode does not accept a job")
    accepts_rows = mode in {"preview", "export_excel"}
    if accepts_rows:
        if type(rows) is not int or not 1 <= rows <= 100_000:
            raise ValueError("Preview/export requires a row limit from 1 to 100000")
    elif rows is not None:
        raise ValueError("This mode does not accept a row limit")

    argv = ["core/main.py", tenant]
    if mode == "validate":
        argv.append("--validate")
    elif mode == "preview":
        argv.extend(["-j", job, "-p", "-l", str(rows)])
    elif mode == "export_excel":
        argv.extend(["-j", job, "-e", "-l", str(rows)])
    elif mode == "job_stg":
        argv.extend(["-j", job])
    elif mode == "procedures_only":
        argv.append("-po")

    return CommandPlan(
        mode=mode,
        tenant=tenant,
        argv=tuple(argv),
        writes_database=mode in {"job_stg", "procedures_only", "flow_full"},
        may_write_operational_log=mode != "validate",
        writes_excel=mode == "export_excel",
        refreshes_power_bi=mode == "flow_full",
    )
