import assert from "node:assert/strict";
import test from "node:test";
import { historicalRunId, shouldKeepLastRun, shouldReplaceHistoricalRun } from "../src/lib/pipelines/run-history.ts";
import { allowedReconciliationTenant, authorizedReconciliationAgent, normalizeReconciliation, reconciliationAgentKey, reconciliationTimeZone, withVerification } from "../src/lib/pipelines/reconciliation.ts";

const tenantId = "DEMO_ISOLADA";
const key = "r".repeat(32);
const env = {
  PIPELINE_RECONCILE_TENANTS: tenantId,
  PIPELINE_RECONCILE_AGENT_KEYS: JSON.stringify({ [tenantId]: key }),
  PIPELINE_RECONCILE_TIMEZONES: JSON.stringify({ [tenantId]: "America/Sao_Paulo" }),
};
const payload = {
  schemaVersion: 1, source: "execution_logger_readonly", tenantId,
  runStartedAt: "2026-12-22T19:00:00.000", match: "matched", reason: null,
  executionId: 41, dbStartedAt: "2026-12-22T19:00:30", dbFinishedAt: "2026-12-22T20:00:00",
  etl: { status: "success", evidence: "execution_logger" },
  gateway: { status: "failed", evidence: "execution_logger" },
  inconsistent: false, timeZone: "America/Sao_Paulo", windowSeconds: 180,
};

test("chave de reconciliação é própria e tenant/fuso são allowlists", () => {
  assert.equal(allowedReconciliationTenant(tenantId, env), true);
  assert.equal(allowedReconciliationTenant("CLIENTE_REAL", env), false);
  assert.equal(reconciliationTimeZone(tenantId, env), "America/Sao_Paulo");
  assert.equal(reconciliationTimeZone(tenantId, { ...env, PIPELINE_RECONCILE_TIMEZONES: JSON.stringify({ [tenantId]: "UTC" }) }), "UTC");
  assert.equal(reconciliationAgentKey(tenantId, env), key);
  const request = new Request("https://portal.example", { headers: { authorization: `Bearer ${key}` } });
  assert.equal(authorizedReconciliationAgent(request, tenantId, env), true);
  assert.equal(authorizedReconciliationAgent(request, "CLIENTE_REAL", env), false);
  assert.equal(authorizedReconciliationAgent(new Request(request.url, { headers: { authorization: `Bearer ${"x".repeat(32)}` } }), tenantId, env), false);
  assert.equal(reconciliationAgentKey(tenantId, { ...env, PIPELINE_RECONCILE_AGENT_KEYS: JSON.stringify({ [tenantId]: key, OUTRO: key }) }), null);
  assert.equal(reconciliationAgentKey(tenantId, { ...env, PIPELINE_AGENT_KEY: key }), null);
  assert.equal(reconciliationAgentKey(tenantId, { ...env, PIPELINE_AGENT_TENANTS: tenantId, PIPELINE_AGENT_KEYS: JSON.stringify({ [tenantId]: key }) }), null);
});

test("fonte real e vínculo temporal único são obrigatórios", () => {
  const valid = normalizeReconciliation(payload, "America/Sao_Paulo");
  assert.equal(valid.verification.executionId, 41);
  assert.equal(valid.verification.gateway.status, "failed");
  for (const invalid of [
    { ...payload, source: "sqlite_fixture" }, { ...payload, match: "unknown", executionId: null },
    { ...payload, executionId: 0 }, { ...payload, timeZone: "UTC" },
    { ...payload, windowSeconds: 900 }, { ...payload, dbStartedAt: "2026-12-22T19:03:01" },
    { ...payload, dbStartedAt: "2026-12-22T19:00:30-03:00" },
    { ...payload, dbFinishedAt: "2026-12-22T18:00:00" },
    { ...payload, accessToken: "secret" },
    { ...payload, dbFinishedAt: null },
  ]) assert.throws(() => normalizeReconciliation(invalid, "America/Sao_Paulo"));
});

test("ETL e gateway confirmados ficam separados e snapshot posterior não regride", () => {
  const id = historicalRunId(tenantId, payload.runStartedAt);
  const run = { id, tenantId, source: "observed", status: "unknown", startedAt: payload.runStartedAt, endedAt: null, jobs: [], evidence: "log_observed" };
  const verified = withVerification(run, { ...normalizeReconciliation(payload, "America/Sao_Paulo").verification, verifiedAt: "2026-12-22T20:01:00Z" });
  assert.equal(verified.status, "success");
  assert.equal(verified.verification.gateway.status, "failed");
  assert.equal(shouldReplaceHistoricalRun(verified, run), false);
  assert.equal(shouldKeepLastRun(verified, 100, run, 100), true);
  const regressed = { ...verified.verification, etl: { status: "unknown", evidence: "execution_not_terminal" } };
  assert.throws(() => withVerification(verified, regressed));
  const conflicting = { ...verified.verification, executionId: 42 };
  assert.throws(() => withVerification(verified, conflicting));
  assert.throws(() => withVerification({ ...run, status: "failed" }, verified.verification));
});
