import assert from "node:assert/strict";
import test from "node:test";
import { createHealthView, healthAllowedTenants } from "../src/lib/pipelines/health.ts";

const tenantId = "LOJAJUNTOS";
const inventory = { schemaVersion: 1, source: "local_inventory_readonly", tenantId, capturedAt: "2026-12-22T10:00:00.000Z", mappings: [], jobs: [
  { id: "job-p", name: "Pedidos", source: "API", stgTable: "stg_pedidos", mappingName: null },
  { id: "job-c", name: "Clientes", source: "API", stgTable: "stg_clientes", mappingName: null },
] };
const now = Date.parse("2026-12-22T12:00:00.000Z");

test("sem snapshot não inventa sucesso, duração ou recência", () => {
  const view = createHealthView(tenantId, inventory, null, now);
  assert.equal(view.status, "no_snapshot");
  assert.equal(view.heartbeat.state, "missing");
  assert.equal(view.runFreshness.state, "missing");
  assert.equal(view.etlStatus, "unknown");
  assert.deepEqual(view.slowestJobs, []);
});

test("heartbeat UTC e run sem fuso têm estados distintos; só catálogo aparece", () => {
  const snapshot = { receivedAt: "2026-12-22T11:59:00.000Z", lastRun: { tenantId, startedAt: "2026-12-22T10:00:00", status: "unknown", jobs: [
    { name: "Pedidos", totalSeconds: 95, extractSeconds: 40, confidence: "measured", stages: [{ stage: "extraction", durationSeconds: 40 }, { stage: "load", durationSeconds: 30 }] },
    { name: "Segredo fora do catálogo", totalSeconds: 9000, extractSeconds: 8000, confidence: "measured", stages: [] },
  ] } };
  const view = createHealthView(tenantId, inventory, snapshot, now);
  assert.equal(view.heartbeat.state, "fresh");
  assert.equal(view.heartbeat.ageSeconds, 60);
  assert.equal(view.runFreshness.state, "unknown");
  assert.equal(view.runFreshness.startedAt, null);
  assert.equal(view.etlStatus, "unknown");
  assert.equal(view.durationCoverage.matchedJobs, 1);
  assert.equal(view.durationCoverage.jobsWithTotal, 1);
  assert.equal(view.durationCoverage.stageCounts.extraction, 1);
  assert.equal(view.slowestJobs[0].name, "Pedidos");
  assert.equal(JSON.stringify(view).includes("Segredo fora do catálogo"), false);
});

test("run com offset e ETL confirmado preserva evidências; status antigo não vira falha", () => {
  const snapshot = { receivedAt: "2026-12-20T12:00:00.000Z", lastRun: { tenantId, startedAt: "2026-12-20T11:00:00-03:00", status: "failed", jobs: [],
    verification: { source: "execution_logger_readonly", etl: { status: "partial" } } } };
  const view = createHealthView(tenantId, inventory, snapshot, now);
  assert.equal(view.heartbeat.state, "stale");
  assert.equal(view.runFreshness.state, "stale");
  assert.equal(view.etlStatus, "partial");
  const unverified = createHealthView(tenantId, inventory, { ...snapshot, lastRun: { ...snapshot.lastRun, verification: undefined } }, now);
  assert.equal(unverified.etlStatus, "unknown");
});

test("tenants precisam estar nas duas allowlists", () => {
  assert.deepEqual(healthAllowedTenants("LOJAJUNTOS,OTHER", "LOJAJUNTOS,THIRD"), ["LOJAJUNTOS"]);
});

test("documentos de outro tenant não entram na saúde", () => {
  const foreignInventory = { ...inventory, tenantId: "OTHER" };
  const foreignSnapshot = { tenantId: "OTHER", receivedAt: "2026-12-22T11:59:00.000Z", lastRun: { tenantId, startedAt: "2026-12-22T11:00:00Z", jobs: [] } };
  const view = createHealthView(tenantId, foreignInventory, foreignSnapshot, now);
  assert.equal(view.status, "unknown");
  assert.equal(view.durationCoverage.catalogJobs, 0);
  assert.equal(view.heartbeat.state, "missing");
});
