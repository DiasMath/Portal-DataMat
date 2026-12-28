"""Read-only, incremental parser for existing DataMat tenant logs.

Only whitelisted event fields are retained. Raw messages never enter snapshots.
"""

from __future__ import annotations

import argparse
import hashlib
import re
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Iterable

from reconcile import _write_atomic


LINE = re.compile(r"^(?P<when>\d{4}-\d\d-\d\d \d\d:\d\d:\d\d,\d+) - (?P<logger>[^ ]+) - (?P<level>[A-Z]+) - (?P<message>.*)$")
JOB = re.compile(r"\[(?P<name>[^\]]+)\]")
FLOAT = r"(\d+(?:\.\d+)?)"
TOTAL = re.compile(r"Tempo total do job: " + FLOAT + r"s")
EXTRACTION = re.compile(r"Extração concluída: (\d+) registros brutos em " + FLOAT + r"s")
ATTEMPT = re.compile(r"(?:Sucesso na|Falhou na|Tentativa) (\d+)ª? tentativa")
RETRY_ATTEMPT = re.compile(r"Tentativa (\d+)/(\d+) falhou \(")
FAILED_SECONDS = re.compile(r"(?:Falhou na \d+ª tentativa|Rollback após \d+ tentativas) \(" + FLOAT + r"s(?: total)?\)")
QUOTED_JOB = re.compile(r"Falha de autenticação no job '([^']+)'")
LOAD = re.compile(r"Carga concluída: (\d+) inseridos, (\d+) atualizados")
STAGE_PATTERNS = (
    ("extraction_started", "Extraindo dados brutos"),
    ("extraction_completed", "Extração concluída:"),
    ("normalization_started", "Normalizando dados..."),
    ("normalization_completed", "Após normalização:"),
    ("mapping_started", "Preparando e mapeando dataframe"),
    ("mapping_completed", "Após mapeamento:"),
    ("validation_started", "Validando qualidade dos dados"),
    ("validation_completed", "Validação concluída com sucesso"),
    ("load_started", "Carregando "),
    ("load_completed", "Carga concluída:"),
)
STAGE_PAIRS = (
    ("extraction", "extraction_started", "extraction_completed"),
    ("normalization", "normalization_started", "normalization_completed"),
    ("mapping", "mapping_started", "mapping_completed"),
    ("validation", "validation_started", "validation_completed"),
    ("load", "load_started", "load_completed"),
)
STAGE_NAMES = frozenset(stage for stage, _, _ in STAGE_PAIRS)


def iso(value: datetime | None) -> str | None:
    return value.isoformat(timespec="milliseconds") if value else None


def seconds(start: datetime, end: datetime) -> float:
    return round(max(0, (end - start).total_seconds()), 3)


@dataclass
class JobState:
    name: str
    started: datetime | None = None
    finished: datetime | None = None
    status: str = "running"
    total_seconds: float | None = None
    total_basis: str | None = None
    extraction_seconds: float | None = None
    raw_rows: int | None = None
    inserted: int | None = None
    updated: int | None = None
    attempts: int | None = None
    markers: dict[str, datetime] = field(default_factory=dict)
    last_stage: str | None = None
    last_stage_started_at: datetime | None = None
    ambiguous: bool = False

    def output(self) -> dict:
        intervals = []
        for stage, start_key, end_key in STAGE_PAIRS:
            start = self.markers.get(start_key)
            end = self.markers.get(end_key)
            if start and end and end >= start:
                measured = stage == "extraction" and self.extraction_seconds is not None
                intervals.append({
                    "stage": stage,
                    "startedAt": iso(start),
                    "finishedAt": iso(end),
                    "durationSeconds": self.extraction_seconds if measured else seconds(start, end),
                    "basis": "measured" if measured else "log_timestamps",
                })
        return {
            "name": self.name,
            "startedAt": iso(self.started),
            "finishedAt": iso(self.finished),
            "status": self.status,
            "durationSeconds": self.total_seconds,
            "durationBasis": self.total_basis,
            "extractionSeconds": self.extraction_seconds,
            "rawRows": self.raw_rows,
            "inserted": self.inserted,
            "updated": self.updated,
            "attempts": self.attempts,
            "confidence": "ambiguous" if self.ambiguous else "log_observed",
            "lastStageStarted": ({"stage": self.last_stage, "startedAt": iso(self.last_stage_started_at)}
                                 if self.status == "running" and not self.ambiguous
                                 and self.last_stage in STAGE_NAMES and self.last_stage_started_at else None),
            "stages": intervals,
        }


@dataclass
class RunState:
    started: datetime
    jobs: list[JobState] = field(default_factory=list)
    finished: datetime | None = None
    superseded: bool = False

    def output(self) -> dict:
        jobs = [job.output() for job in self.jobs]
        return {
            "startedAt": iso(self.started),
            "finishedAt": iso(self.finished),
            "status": ("unconfirmed" if self.superseded else "running") if self.finished is None else (
                "failed" if any(job.status == "failed" for job in self.jobs) else "observed"
            ),
            "jobCount": len(jobs),
            "jobs": jobs,
        }


class TenantLogParser:
    def __init__(self, tenant: str):
        self.tenant = tenant
        self.runs: list[RunState] = []
        self.current: RunState | None = None
        self.lines_read = 0

    def _new_run(self, when: datetime) -> RunState:
        if self.current is not None and self.current.finished is None:
            self.current.superseded = True
        self.current = RunState(started=when)
        self.runs.append(self.current)
        return self.current

    def _job(self, name: str, when: datetime, starts: bool) -> JobState:
        run = self.current or self._new_run(when)
        active = [job for job in run.jobs if job.name == name and job.status == "running"]
        if starts:
            if active:
                active[-1].ambiguous = True
            job = JobState(name=name, started=when, ambiguous=bool(active))
            run.jobs.append(job)
            return job
        if active:
            return active[-1]
        prior = next((job for job in reversed(run.jobs) if job.name == name), None)
        if prior is not None:
            return prior
        job = JobState(name=name, ambiguous=True)
        run.jobs.append(job)
        return job

    def feed_line(self, text: str) -> None:
        self.lines_read += 1
        found = LINE.match(text.rstrip("\r\n"))
        if not found:
            return
        when = datetime.strptime(found["when"], "%Y-%m-%d %H:%M:%S,%f")
        message = found["message"]
        coordinator = found["logger"] == "DataMat.Main" and found["level"] == "INFO"
        if coordinator and "Iniciando execução dos jobs de STG" in message:
            self._new_run(when)
            return
        if coordinator and "Flag '--procs-only' ativa. Pulando a execução dos jobs de STG." in message:
            self._new_run(when)
            return
        summary = (found["logger"] == "core.datamat" and found["level"] == "INFO"
                   and "RESUMO FINAL DA CARGA" in message
                   and message.strip().endswith(f"CLIENTE: {self.tenant}"))
        if summary and self.current is not None:
            self.current.finished = when
            # Extract-only preview/export does not emit the normal job duration
            # marker. A closed run cannot leave its jobs labelled as running;
            # their individual outcome remains unknown without a terminal event.
            for job in self.current.jobs:
                if job.status == "running":
                    job.status = "unknown"
            return
        starts = "Iniciando job..." in message or "Iniciando job em modo" in message
        relevant = starts or any(phrase in message for _, phrase in STAGE_PATTERNS) or any(
            phrase in message for phrase in ("Tempo total do job:", "Sucesso na", "Falhou na", "Rollback após", "Falha de autenticação no job")
        )
        if not relevant:
            return
        match = JOB.search(message)
        quoted = QUOTED_JOB.search(message)
        if not match and not quoted:
            return
        name = match["name"] if match else quoted[1]
        # Only parse logger events that belong to the selected tenant or the
        # pipeline coordinator. Adapter messages without a job tag are ignored.
        if self.tenant not in found["logger"] and found["logger"] not in ("DataMat.Main", "core.datamat"):
            return
        job = self._job(name, when, starts)
        if starts:
            job.started = when
        for stage, phrase in STAGE_PATTERNS:
            if phrase in message:
                job.markers.setdefault(stage, when)
                if stage.endswith("_started"):
                    job.last_stage = stage.removesuffix("_started")
                    job.last_stage_started_at = when
        extraction = EXTRACTION.search(message)
        if extraction:
            job.raw_rows = int(extraction[1])
            job.extraction_seconds = float(extraction[2])
        loaded = LOAD.search(message)
        if loaded:
            job.inserted = int(loaded[1])
            job.updated = int(loaded[2])
        total = TOTAL.search(message)
        if total:
            job.total_seconds = float(total[1])
            job.total_basis = "measured"
            job.finished = when
            job.status = "succeeded"
        if ("Falhou na" in message or "Rollback após" in message or "Falha de autenticação no job" in message) and found["level"] in ("ERROR", "CRITICAL"):
            job.status = "failed"
            job.finished = when
            failure_duration = FAILED_SECONDS.search(message)
            if failure_duration:
                job.total_seconds = float(failure_duration[1])
                job.total_basis = "failure_logged"
        attempt = ATTEMPT.search(message)
        if attempt:
            job.attempts = int(attempt[1])
        retry = RETRY_ATTEMPT.search(message)
        if retry:
            job.attempts = int(retry[1])

    def feed_lines(self, lines: Iterable[str]) -> None:
        for line in lines:
            self.feed_line(line)

    def snapshot(self, last: int = 1) -> dict:
        return {
            "schemaVersion": 1,
            "tenantId": self.tenant,
            "source": "tenant_log",
            "linesRead": self.lines_read,
            "runs": [run.output() for run in self.runs[-last:]],
        }


class LogResetError(RuntimeError):
    """The observed file changed; caller must reconcile rotation explicitly."""


def _digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _digest_prefix(handle, count: int) -> str:
    handle.seek(0)
    digest = hashlib.sha256()
    remaining = count
    while remaining:
        block = handle.read(min(65536, remaining))
        if not block:
            raise LogResetError("Log shortened during verification")
        digest.update(block)
        remaining -= len(block)
    return digest.hexdigest()


def read_incremental(path: Path, parser: TenantLogParser, cursor: dict | None = None) -> dict:
    """Read appended complete lines; stop on replacement/truncation.

    The caller must retain the parser and cursor together. On LogResetError it
    must reconcile rotated segments before supplying a fresh cursor.
    """
    cursor = cursor or {}
    stat = path.stat()
    identity = [stat.st_dev, stat.st_ino]
    if cursor and cursor.get("identity") != identity:
        raise LogResetError("Log identity changed; rotated segment must be reconciled")
    offset = cursor.get("offset", 0)
    if stat.st_size < offset:
        raise LogResetError("Log truncated; rotated segment must be reconciled")
    with path.open("rb") as handle:
        if cursor:
            if _digest_prefix(handle, offset) != cursor.get("consumedHash"):
                raise LogResetError("Consumed log content changed; possible rotation or rewrite")
            prefix_length = cursor.get("prefixLength", 0)
            if prefix_length:
                handle.seek(0)
                if _digest(handle.read(prefix_length)) != cursor.get("prefixHash"):
                    raise LogResetError("Log prefix changed; possible replacement")
            tail_length = cursor.get("tailLength", 0)
            if tail_length:
                handle.seek(offset - tail_length)
                if _digest(handle.read(tail_length)) != cursor.get("tailHash"):
                    raise LogResetError("Log tail changed; possible replacement")
        handle.seek(offset)
        data = handle.read()
        offset = handle.tell()
    # Decode only complete lines. The returned offset points before an unfinished
    # trailing line so that a later poll can parse it once completed.
    if data and not data.endswith(b"\n"):
        split = data.rfind(b"\n")
        if split < 0:
            offset -= len(data)
            data = b""
        else:
            offset -= len(data) - split - 1
            data = data[: split + 1]
    parser.feed_lines(data.decode("utf-8-sig", errors="replace").splitlines())
    with path.open("rb") as handle:
        consumed_hash = _digest_prefix(handle, offset)
        prefix_length = min(128, offset)
        handle.seek(0)
        prefix_hash = _digest(handle.read(prefix_length)) if prefix_length else None
        tail_length = min(128, offset)
        handle.seek(offset - tail_length)
        tail_hash = _digest(handle.read(tail_length)) if tail_length else None
    return {
        "identity": identity, "offset": offset,
        "consumedHash": consumed_hash,
        "prefixLength": prefix_length, "prefixHash": prefix_hash,
        "tailLength": tail_length, "tailHash": tail_hash,
    }


def main() -> None:
    cli = argparse.ArgumentParser(description="Produce a sanitized job timeline from a tenant log")
    cli.add_argument("--log", type=Path, required=True)
    cli.add_argument("--tenant", required=True)
    cli.add_argument("--out", type=Path, required=True)
    cli.add_argument("--last", type=int, default=1)
    args = cli.parse_args()
    parser = TenantLogParser(args.tenant)
    read_incremental(args.log, parser)
    _write_atomic(args.out, parser.snapshot(max(1, args.last)))
    print(f"{len(parser.runs)} run(s) parsed; wrote sanitized snapshot to {args.out}")


if __name__ == "__main__":
    main()
