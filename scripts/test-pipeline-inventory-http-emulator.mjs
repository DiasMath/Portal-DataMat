import assert from "node:assert/strict";
import { initializeApp, deleteApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080" || process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099") throw new Error("Auth/Firestore Emulators locais obrigatórios.");
const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
if (!projectId) throw new Error("Projeto de teste obrigatório.");
const app = initializeApp({ projectId }, "pipeline-inventory-http-test");
const db = getFirestore(app);
const auth = getAuth(app);
const tenantId = "LOJAJUNTOS";
const key = "i".repeat(32);
const base = "http://localhost:3499";
const ref = db.collection("pipelineInventories").doc(tenantId);
const snapshotRef = db.collection("pipelineAgentSnapshots").doc(tenantId);
const email = `inventory-${Date.now()}@example.test`;
let uid = null;
let cookie = null;
const payload = () => ({ schemaVersion: 1, source: "local_inventory_readonly", tenantId, capturedAt: new Date().toISOString(),
  jobs: [{ id: "job-test", name: "Pedidos", source: "API", stgTable: "stg_pedidos", mappingName: "PedidosMap" }],
  mappings: [{ id: "mapping-test", name: "PedidosMap", fieldCount: 1, sourceFields: [], targetFields: ["pedido_id"] }] });

async function call(path, method = "GET", body = null, headers = {}) {
  const response = await fetch(base + path, { method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { "Content-Type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20_000) });
  return { status: response.status, data: await response.json(), response };
}

try {
  const path = `/api/pipelines/agent/inventory?tenantId=${tenantId}`;
  const view = `/api/pipelines/inventory?tenantId=${tenantId}`;
  assert.equal((await call(view)).status, 401);
  assert.equal((await call("/api/pipelines/inventory")).status, 401);
  assert.equal((await call(path, "POST", payload(), { Authorization: "Bearer wrong" })).status, 401);
  assert.equal((await call(path.replace(tenantId, "UNKNOWN"), "POST", payload(), { Authorization: `Bearer ${key}` })).status, 403);
  assert.equal((await call(path, "POST", { ...payload(), tenantId: "UNKNOWN" }, { Authorization: `Bearer ${key}` })).status, 400);
  const bad = payload(); bad.jobs[0].source = "https://secret.example";
  assert.equal((await call(path, "POST", bad, { Authorization: `Bearer ${key}` })).status, 400);
  const firstPayload = payload();
  const first = await call(path, "POST", firstPayload, { Authorization: `Bearer ${key}` });
  assert.equal(first.status, 200, first.data?.error ?? "Primeira ingestão recusada");
  assert.equal(first.data.replay, false);
  const replay = await call(path, "POST", firstPayload, { Authorization: `Bearer ${key}` });
  assert.equal(replay.status, 200);
  assert.equal(replay.data.replay, true);
  assert.equal((await call(path, "POST", { ...firstPayload, jobs: [] }, { Authorization: `Bearer ${key}` })).status, 409);
  assert.equal((await ref.get()).data().jobs[0].name, "Pedidos");

  const signUp = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: "synthetic-test-only-123456", returnSecureToken: true }), signal: AbortSignal.timeout(10_000),
  });
  const account = await signUp.json();
  assert.equal(signUp.status, 200);
  uid = account.localId;
  await db.collection("users").doc(uid).set({ role: "master_admin", authorized: true });
  const session = await call("/api/auth/session", "POST", { idToken: account.idToken });
  assert.equal(session.status, 200);
  cookie = session.response.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie?.startsWith("session="));
  const catalog = await call("/api/pipelines/inventory");
  assert.equal(catalog.status, 200);
  assert.deepEqual(catalog.data.tenants, [tenantId]);
  const listed = await call(view);
  assert.equal(listed.status, 200);
  assert.equal(listed.data.status, "available");
  assert.equal(listed.data.jobs[0].source, "API");
  assert.equal((await call(view.replace(tenantId, "UNKNOWN"))).status, 403);
  if ((process.env.PIPELINE_AGENT_TENANTS ?? "").split(",").includes(tenantId)) {
    const coveragePath = `/api/pipelines/coverage?tenantId=${tenantId}`;
    const healthPath = `/api/pipelines/health?tenantId=${tenantId}`;
    const healthTenants = await call("/api/pipelines/health");
    assert.deepEqual(healthTenants.data.tenants, [tenantId]);
    assert.equal(healthTenants.response.headers.get("cache-control"), "private, no-store");
    assert.equal((await call("/api/pipelines/health?tenantId=UNKNOWN")).status, 403);
    const noSnapshot = await call(coveragePath);
    assert.equal(noSnapshot.status, 200);
    assert.equal(noSnapshot.data.status, "no_snapshot");
    assert.equal((await call(healthPath)).data.runFreshness.state, "missing");
    await snapshotRef.set({ tenantId, receivedAt: new Date().toISOString(), lastRun: { tenantId, startedAt: "2026-12-22T10:00:00", jobs: [
      { name: "Pedidos", totalSeconds: 95, extractSeconds: 40, confidence: "measured", stages: [{ stage: "extraction", durationSeconds: 40 }] },
      { name: "Nome externo sensível", totalSeconds: 9000, extractSeconds: 8000, confidence: "measured", stages: [] },
    ] } });
    const coverage = await call(coveragePath);
    assert.equal(coverage.status, 200);
    assert.equal(coverage.data.status, "available");
    assert.equal(coverage.data.counts.matched, 1);
    assert.equal(coverage.data.counts.unlistedObserved, 1);
    assert.equal(JSON.stringify(coverage.data).includes("Nome externo sensível"), false);
    const health = await call(healthPath);
    assert.equal(health.status, 200);
    assert.equal(health.response.headers.get("cache-control"), "private, no-store");
    assert.equal(health.data.heartbeat.state, "fresh");
    assert.equal(health.data.runFreshness.state, "unknown");
    assert.equal(health.data.etlStatus, "unknown");
    assert.equal(health.data.durationCoverage.jobsWithTotal, 1);
    assert.equal(health.data.slowestJobs[0].name, "Pedidos");
    assert.equal(JSON.stringify(health.data).includes("Nome externo sensível"), false);
    const originalSnapshot = (await snapshotRef.get()).data();
    await snapshotRef.set({ ...originalSnapshot, tenantId: "OUTRO_TENANT", lastRun: { tenantId: "OUTRO_TENANT", jobs: [{ name: "Nome externo sensível" }] } });
    const overview = await call("/api/pipelines/overview");
    assert.equal(overview.status, 200);
    assert.equal(overview.data.tenants[0].lastRun, null);
    const draftOnly = overview.data.tenants.find((tenant) => tenant.id === "DRAFT_ONLY");
    assert.equal(draftOnly?.agentStatus, "offline");
    assert.equal(draftOnly?.monitoringEnabled, false);
    assert.equal(JSON.stringify(overview.data).includes("Nome externo sensível"), false);
    const mismatchedHealth = await call(healthPath);
    assert.equal(mismatchedHealth.data.heartbeat.state, "missing");
    await snapshotRef.set(originalSnapshot);
  }
  const originalInventory = (await ref.get()).data();
  await ref.set({ ...originalInventory, tenantId: "OUTRO_TENANT" });
  const mismatched = await call(view);
  assert.equal(mismatched.status, 200);
  assert.equal(mismatched.data.status, "unavailable");
  assert.deepEqual(mismatched.data.jobs, []);
  await ref.set(originalInventory);
  await db.collection("users").doc(uid).update({ role: "user" });
  assert.equal((await call(view)).status, 403);
  assert.ok([401, 403].includes((await call(`/api/pipelines/coverage?tenantId=${tenantId}`)).status));
  assert.ok([401, 403].includes((await call(`/api/pipelines/health?tenantId=${tenantId}`)).status));
  console.log("Inventário HTTP: chave/tenant, validação, replay, GET privado e revogação validados nos Emulators.");
} finally {
  await ref.delete();
  await snapshotRef.delete();
  if (uid) {
    await db.collection("users").doc(uid).delete();
    await auth.deleteUser(uid).catch(() => {});
  }
  await deleteApp(app);
}
