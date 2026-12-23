import assert from "node:assert/strict";
import test from "node:test";
import { createCoverageView } from "../src/lib/pipelines/coverage.ts";

const tenantId = "LOJAJUNTOS";
const inventory = { schemaVersion: 1, source: "local_inventory_readonly", tenantId, capturedAt: "2026-12-22T10:00:00.000Z",
  jobs: [
    { id: "job-a", name: "Pedidos", source: "API", stgTable: "stg_pedidos", mappingName: null },
    { id: "job-b", name: "Clientes", source: "API", stgTable: "stg_clientes", mappingName: null },
  ], mappings: [] };
const run = { tenantId, jobs: [{ name: "Pedidos" }, { name: "Segredo fora do catálogo" }] };

test("sem inventário ou snapshot não inventa falha nem nomes", () => {
  const unknown = createCoverageView(tenantId, null, { receivedAt: "2026-12-22T11:00:00.000Z", lastRun: run });
  assert.equal(unknown.status, "unknown");
  assert.deepEqual(unknown.jobs, []);
  const otherTenant = createCoverageView(tenantId, { ...inventory, tenantId: "OUTRO", jobs: [{ ...inventory.jobs[0], name: "Nome de outro tenant" }] }, { lastRun: run });
  assert.equal(otherTenant.status, "unknown");
  assert.deepEqual(otherTenant.jobs, []);
  assert.equal(JSON.stringify(otherTenant).includes("Nome de outro tenant"), false);
  const missing = createCoverageView(tenantId, inventory, null);
  assert.equal(missing.status, "no_snapshot");
  assert.equal(missing.jobs[0].observation, "unknown");
  assert.equal(missing.counts.notObserved, 0);
  const ambiguous = createCoverageView(tenantId, inventory, { receivedAt: "2026-12-22T11:00:00.000Z", lastRun: null, ambiguousRunCount: 2 });
  assert.equal(ambiguous.status, "ambiguous");
  assert.equal(ambiguous.jobs[0].observation, "unknown");
});

test("cruza somente nomes do catálogo e conta externos sem expô-los", () => {
  const view = createCoverageView(tenantId, inventory, { receivedAt: "2026-12-22T11:00:00.000Z", lastRun: run });
  assert.equal(view.status, "available");
  assert.deepEqual(view.counts, { catalogJobs: 2, matched: 1, notObserved: 1, ambiguous: 0, unlistedObserved: 1 });
  assert.deepEqual(view.jobs.map((job) => job.observation), ["observed", "not_observed"]);
  assert.equal(JSON.stringify(view).includes("Segredo fora do catálogo"), false);
  assert.equal("startedAt" in view, false);
});

test("nomes repetidos nunca geram associação inequívoca", () => {
  const duplicateLog = createCoverageView(tenantId, inventory, { lastRun: { tenantId, jobs: [{ name: "Pedidos" }, { name: "pedidos" }] } });
  assert.equal(duplicateLog.status, "ambiguous");
  assert.equal(duplicateLog.jobs[0].observation, "ambiguous");
  const duplicateCatalog = createCoverageView(tenantId, { ...inventory, jobs: [...inventory.jobs, { ...inventory.jobs[0], id: "job-c", name: "PEDIDOS" }] }, { lastRun: run });
  assert.equal(duplicateCatalog.status, "ambiguous");
  assert.equal(duplicateCatalog.counts.ambiguous, 2);
});
