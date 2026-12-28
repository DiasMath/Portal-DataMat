import assert from "node:assert/strict";
import test from "node:test";
import {
  ambiguousRunCount, ambiguousRunStarts, historicalRuns, historyDigest, historyPageSize, isQuarantinedHistory, MAX_INGEST_HISTORY_RUNS, mergeAmbiguousStarts, parseHistoryCursor,
  parseHistoryTenant, shouldKeepLastRun, shouldReplaceHistoricalRun, summarizeHistoricalRun,
} from "../src/lib/pipelines/run-history.ts";

function run(startedAt, extra = {}) {
  return {
    id: `parser:${startedAt}`, tenantId: "LOJAJUNTOS", source: "observed", status: "unknown",
    startedAt, endedAt: null, jobs: [], evidence: "ambiguous", ...extra,
  };
}

test("gera ID estável de leitura mesmo quando o parser muda posição", () => {
  const target = run("2026-12-22T08:00:00.000");
  const one = historicalRuns("LOJAJUNTOS", [target])[0];
  const moved = historicalRuns("LOJAJUNTOS", [run("2026-12-21T08:00:00.000"), target])[1];
  assert.equal(one.id, moved.id);
  assert.equal(one.run.id, one.id);
  assert.match(one.id, /^log-[a-f0-9]{40}$/);
  assert.equal(summarizeHistoricalRun(one.run).jobCount, 0);
});

test("digest não muda em heartbeat idêntico e muda quando uma run avança", () => {
  const initial = historicalRuns("LOJAJUNTOS", [run("2026-12-22T08:00:00.000")]);
  const repeated = historicalRuns("LOJAJUNTOS", [run("2026-12-22T08:00:00.000")]);
  const advanced = historicalRuns("LOJAJUNTOS", [run("2026-12-22T08:00:00.000", { endedAt: "2026-12-22T08:10:00.000" })]);
  assert.equal(historyDigest(initial), historyDigest(repeated));
  assert.notEqual(historyDigest(initial), historyDigest(advanced));
});

test("limita ingestão por snapshot às runs mais recentes", () => {
  const many = Array.from({ length: 70 }, (_, index) => run(new Date(Date.UTC(2026, 11, 1 + index)).toISOString()));
  const selected = historicalRuns("LOJAJUNTOS", many);
  assert.equal(selected.length, MAX_INGEST_HISTORY_RUNS);
  assert.equal(selected[0].run.startedAt, many[20].startedAt);
  const unsorted = historicalRuns("LOJAJUNTOS", [many[69], many[10], many[30]]);
  assert.equal(unsorted.at(-1).run.startedAt, many[69].startedAt);
});

test("inícios duplicados são omitidos antes do recorte, sem ID dependente da posição", () => {
  const duplicate = run("2026-12-01T08:00:00.000");
  const unique = Array.from({ length: 50 }, (_, index) => run(new Date(Date.UTC(2027, 0, index + 1)).toISOString()));
  const selected = historicalRuns("LOJAJUNTOS", [duplicate, { ...duplicate, id: "outro" }, ...unique]);
  assert.equal(selected.length, 50);
  assert.equal(selected.some((item) => item.run.startedAt === duplicate.startedAt), false);
  assert.equal(new Set(selected.map((item) => item.id)).size, 50);
  assert.equal(ambiguousRunCount([duplicate, { ...duplicate, id: "outro" }, ...unique]), 1);
  assert.equal(ambiguousRunCount(unique), 0);
  assert.deepEqual(ambiguousRunStarts([duplicate, { ...duplicate, id: "outro" }, ...unique]), [Date.parse(duplicate.startedAt)]);
  const sticky = mergeAmbiguousStarts([], ambiguousRunStarts([duplicate, { ...duplicate, id: "outro" }]));
  assert.deepEqual(mergeAmbiguousStarts(sticky, []), sticky);
  assert.equal(isQuarantinedHistory({ ambiguous: true }), true);
  assert.equal(isQuarantinedHistory({ ambiguous: false }), false);
});

test("snapshot antigo não regride run concluída ou falha confirmada", () => {
  const complete = run("2026-12-22T08:00:00.000", { endedAt: "2026-12-22T08:10:00.000" });
  assert.equal(shouldReplaceHistoricalRun(complete, run(complete.startedAt)), false);
  const failed = run(complete.startedAt, { status: "failed" });
  assert.equal(shouldReplaceHistoricalRun(complete, failed), true);
  assert.equal(shouldReplaceHistoricalRun(failed, complete), false);
  assert.equal(shouldKeepLastRun(failed, 100, complete, 100), true);
  assert.equal(shouldKeepLastRun(complete, 100, failed, 100), false);
  assert.equal(shouldKeepLastRun(failed, 100, run("2026-12-23T08:00:00.000"), 100), false);
});

test("parâmetros da página exigem tenant na allowlist e cursor válido", () => {
  assert.equal(parseHistoryTenant("LOJAJUNTOS", "LOJAJUNTOS,OUTRO"), "LOJAJUNTOS");
  assert.throws(() => parseHistoryTenant("OUTRO", "LOJAJUNTOS"), /não permitido/);
  assert.equal(historyPageSize(null), 20);
  assert.equal(historyPageSize("50"), 50);
  assert.throws(() => historyPageSize("51"), /inválido/);
  assert.throws(() => parseHistoryCursor("../../other"), /inválido/);
});
