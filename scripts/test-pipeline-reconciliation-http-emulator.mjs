import assert from "node:assert/strict";
import { initializeApp, deleteApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { historicalRunId } from "../src/lib/pipelines/run-history.ts";

if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8092") throw new Error("Firestore Emulator local 8092 obrigatório.");
await fetch("http://127.0.0.1:8092/", { signal: AbortSignal.timeout(3000) });
const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
if (!projectId) throw new Error("NEXT_PUBLIC_FIREBASE_PROJECT_ID obrigatório para o teste isolado.");
const app = initializeApp({ projectId }, "reconciliation-http-test");
const db = getFirestore(app);
const tenantId = "DEMO_ISOLADA";
const startedAt = "2026-12-22T19:00:00.000";
const runId = historicalRunId(tenantId, startedAt);
const root = db.collection("pipelineAgentSnapshots").doc(tenantId);
const history = root.collection("runs").doc(runId);
const endpoint = `http://127.0.0.1:3499/api/pipelines/agent/reconciliation?tenantId=${tenantId}`;
const reconcileKey = "r".repeat(32);
const snapshotKey = "s".repeat(32);
const run = { id: runId, tenantId, source: "observed", status: "unknown", startedAt, endedAt: null, jobs: [], evidence: "log_observed" };
const payload = {
  schemaVersion: 1, source: "execution_logger_readonly", tenantId, runStartedAt: startedAt,
  match: "matched", reason: null, executionId: 41,
  dbStartedAt: "2026-12-22T19:00:30", dbFinishedAt: "2026-12-22T20:00:00",
  etl: { status: "success", evidence: "execution_logger" },
  gateway: { status: "failed", evidence: "execution_logger" },
  inconsistent: false, timeZone: "America/Sao_Paulo", windowSeconds: 180,
};
async function post(url, key, body) {
  const response = await fetch(url, {
    method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
  });
  return { status: response.status, data: await response.json() };
}

try {
  await root.set({ tenantId, lastRun: run, receivedAt: new Date().toISOString(), linesRead: 1, historyDigest: "seed" });
  await history.set({ schemaVersion: 1, tenantId, run, startedAtMillis: Date.parse(startedAt), receivedAt: new Date().toISOString() });
  await root.update({ ambiguousStartedAtMillis: [Date.parse(startedAt)] });
  assert.equal((await post(endpoint, reconcileKey, payload)).status, 409);
  await root.update({ ambiguousStartedAtMillis: [] });
  assert.equal((await post(endpoint, "wrong", payload)).status, 401);
  assert.equal((await post(endpoint.replace(`tenantId=${tenantId}`, "tenantId=CLIENTE_REAL"), reconcileKey, payload)).status, 403);
  assert.equal((await post(endpoint, reconcileKey, { ...payload, source: "sqlite_fixture" })).status, 400);
  assert.equal((await post(endpoint, reconcileKey, { ...payload, match: "unknown", executionId: null })).status, 400);
  assert.equal((await post(endpoint, reconcileKey, { ...payload, dbStartedAt: "2026-12-22T19:04:00" })).status, 400);
  const accepted = await post(endpoint, reconcileKey, payload);
  assert.equal(accepted.status, 200);
  assert.equal(accepted.data.runId, runId);
  assert.equal(accepted.data.verification.etl.status, "success");
  assert.equal(accepted.data.verification.gateway.status, "failed");
  assert.equal((await post(endpoint, reconcileKey, payload)).data.replay, true);
  assert.equal((await history.get()).data().run.status, "success");
  assert.equal((await root.get()).data().lastRun.verification.executionId, 41);

  const snapshot = { schemaVersion: 1, source: "tenant_log", tenantId, linesRead: 2,
    runs: [{ startedAt, finishedAt: null, status: "observed", jobCount: 0, jobs: [] }] };
  const heartbeat = await post("http://127.0.0.1:3499/api/pipelines/agent/snapshot", snapshotKey, snapshot);
  assert.equal(heartbeat.status, 200);
  assert.equal((await history.get()).data().run.verification.executionId, 41);
  assert.equal((await root.get()).data().lastRun.verification.executionId, 41);
  const duplicateSnapshot = { schemaVersion: 1, source: "tenant_log", tenantId, linesRead: 3,
    runs: [
      { startedAt, finishedAt: null, status: "observed", jobCount: 0, jobs: [] },
      { startedAt, finishedAt: null, status: "observed", jobCount: 0, jobs: [] },
    ] };
  const ambiguous = await post("http://127.0.0.1:3499/api/pipelines/agent/snapshot", snapshotKey, duplicateSnapshot);
  assert.equal(ambiguous.status, 200);
  assert.equal((await history.get()).data().ambiguous, true);
  assert.equal((await history.get()).data().run.verification.executionId, 41);
  assert.equal((await root.get()).data().lastRun, null);
  assert.equal((await post(endpoint, reconcileKey, payload)).status, 409);
  console.log("Reconciliação HTTP: fonte real, auth, replay, snapshot sem regressão e quarentena único→ambíguo validados no Emulator.");
} finally {
  await history.delete();
  await root.delete();
  await db.collection("pipelineReconciliationIds").doc(tenantId).collection("executions").doc("41").delete();
  await deleteApp(app);
}
