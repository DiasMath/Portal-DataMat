import assert from "node:assert/strict";
import { initializeApp, deleteApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { normalizeFlowDraft } from "../src/lib/pipelines/flow-draft.ts";

if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080" || process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099") {
  throw new Error("Emulators locais Firestore 8080 e Auth 9099 são obrigatórios.");
}
await Promise.all([
  fetch("http://127.0.0.1:8080/", { signal: AbortSignal.timeout(3000) }),
  fetch("http://127.0.0.1:9099/", { signal: AbortSignal.timeout(3000) }),
]);
const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
if (!projectId) throw new Error("NEXT_PUBLIC_FIREBASE_PROJECT_ID é obrigatório.");
const app = initializeApp({ projectId }, "pipeline-demo-http-test");
const db = getFirestore(app);
const auth = getAuth(app);
const base = "http://localhost:3499";
const tenantId = "DEMO_ISOLADA";
const flowId = "flow-demo-http";
const flowRoot = db.collection("pipelineFlowDrafts").doc(tenantId);
const flowsRef = flowRoot.collection("flows");
const flowRef = flowsRef.doc(flowId);
const runsRef = db.collection("pipelineDemoRuns").doc(tenantId).collection("runs");
const email = `pipeline-demo-${Date.now()}@example.test`;
const password = "synthetic-test-only-123456";
let uid = null;
const input = normalizeFlowDraft({
  tenantId, name: "Flow HTTP isolado",
  nodes: [
    { id: "source", kind: "source", label: "Fonte", position: { x: 0, y: 0 }, config: { type: "api", connection: "demo", object: "/pedidos" }, mappings: [] },
    { id: "job", kind: "job", label: "Job", position: { x: 200, y: 0 }, config: { mode: "extract_load", source: "Fonte" }, mappings: [] },
    { id: "mapping", kind: "mapping", label: "Mapping", position: { x: 400, y: 0 }, config: {}, mappings: [{ source: "id", target: "pedido_id" }] },
    { id: "stg", kind: "stg", label: "STG", position: { x: 600, y: 0 }, config: { table: "stg_demo", writeMode: "upsert" }, mappings: [] },
  ],
  edges: [
    { id: "e1", source: "source", target: "job" }, { id: "e2", source: "job", target: "mapping" }, { id: "e3", source: "mapping", target: "stg" },
  ],
});

async function api(path, { method = "GET", cookie, origin, key, ifMatch, body } = {}) {
  const response = await fetch(base + path, {
    method, headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(origin ? { Origin: origin, "Sec-Fetch-Site": origin === base ? "same-origin" : "cross-site" } : {}),
      ...(key ? { "Idempotency-Key": key } : {}),
      ...(ifMatch ? { "If-Match": ifMatch } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  return { status: response.status, data: await response.json(), response };
}

try {
  await flowRef.set({ ...input, schemaVersion: 1, id: flowId, revision: 1, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
  const url = "/api/pipelines/demo/runs?tenantId=DEMO_ISOLADA&limit=50";
  assert.equal((await api(url)).status, 401);
  assert.ok([401, 403].includes((await api("/api/pipelines/flows/tenants")).status));
  const signUp = await fetch(`http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password, returnSecureToken: true }), signal: AbortSignal.timeout(10_000),
  });
  const authData = await signUp.json();
  assert.equal(signUp.status, 200);
  uid = authData.localId;
  await db.collection("users").doc(uid).set({ role: "master_admin", authorized: true });
  const session = await api("/api/auth/session", { method: "POST", body: { idToken: authData.idToken } });
  assert.equal(session.status, 200);
  const cookie = session.response.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie?.startsWith("session="));
  const tenants = await api("/api/pipelines/flows/tenants", { cookie });
  assert.equal(tenants.status, 200);
  assert.ok(tenants.data.tenants.includes("DEMO_ISOLADA"));
  if (process.env.PIPELINE_DRAFT_TENANTS?.includes("LOJAJUNTOS")) assert.ok(tenants.data.tenants.includes("LOJAJUNTOS"));
  assert.equal(tenants.response.headers.get("cache-control"), "private, no-store");
  const moved = { ...input, nodes: input.nodes.map((node) => node.id === "job" ? { ...node, position: { x: 240, y: 35 } } : node) };
  const saved = await api(`/api/pipelines/flows/${flowId}?tenantId=${tenantId}`, { method: "PUT", cookie, origin: base, ifMatch: '"rev-1"', body: moved });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.flow.revision, 2);
  const reopened = await api(`/api/pipelines/flows/${flowId}?tenantId=${tenantId}`, { cookie });
  assert.equal(reopened.status, 200);
  assert.deepEqual(reopened.data.flow.nodes.find((node) => node.id === "job").position, { x: 240, y: 35 });
  const flowUrl = `/api/pipelines/flows/${flowId}?tenantId=${tenantId}`;
  assert.equal((await api(flowUrl, { method: "PUT", cookie, origin: base, body: moved })).status, 428);
  assert.equal((await api(flowUrl, { method: "PUT", cookie, origin: base, ifMatch: '"rev-1"', body: moved })).status, 409);
  assert.equal((await api(flowUrl, { method: "PUT", cookie, origin: "https://other.example", ifMatch: '"rev-2"', body: moved })).status, 403);
  assert.equal((await flowRef.get()).get("revision"), 2);
  const body = { tenantId, flowId, scenario: "success" };
  const key = "babb1000-7c0a-4c0a-8c0a-123456789abc";
  assert.equal((await api("/api/pipelines/demo/runs", { method: "POST", cookie, origin: "https://other.example", key, body })).status, 403);
  const missingKey = await api("/api/pipelines/demo/runs", { method: "POST", cookie, origin: base, body });
  assert.equal(missingKey.status, 428, JSON.stringify(missingKey.data));
  assert.equal((await api("/api/pipelines/demo/runs", { method: "POST", cookie, origin: base, key, body: { ...body, tenantId: "LOJAJUNTOS" } })).status, 403);
  assert.equal((await api("/api/pipelines/demo/runs", { method: "POST", cookie, origin: base, key, body: { ...body, flowId: "missing-flow" } })).status, 404);
  assert.equal((await api("/api/pipelines/demo/runs", { method: "POST", cookie, origin: base, key, body: { ...body, scenario: "procedure_error" } })).status, 422);
  const first = await api("/api/pipelines/demo/runs", { method: "POST", cookie, origin: base, key, body });
  assert.equal(first.status, 201);
  assert.equal(first.data.run.source, "demo_simulation");
  assert.equal(first.data.run.status, "success");
  const replay = await api("/api/pipelines/demo/runs", { method: "POST", cookie, origin: base, key, body });
  assert.equal(replay.status, 200);
  assert.equal(replay.data.run.id, first.data.run.id);
  assert.equal((await api("/api/pipelines/demo/runs", { method: "POST", cookie, origin: base, key, body: { ...body, scenario: "mapping_error" } })).status, 409);
  const failed = await api("/api/pipelines/demo/runs", { method: "POST", cookie, origin: base, key: "babb1001-7c0a-4c0a-8c0a-123456789abc", body: { ...body, scenario: "mapping_error" } });
  assert.equal(failed.status, 201);
  assert.equal(failed.data.run.nodes.find((node) => node.kind === "mapping").status, "failed");
  assert.equal(failed.data.run.nodes.find((node) => node.kind === "stg").status, "skipped");
  const unrelated = db.batch();
  for (let index = 0; index < 60; index++) {
    const otherId = `demo-${(1000 + index).toString(16).padStart(40, "0")}`;
    const otherRun = { ...first.data.run, id: otherId, flowId: "other-flow", startedAt: new Date(Date.UTC(2030, 0, 1) + index * 1000).toISOString() };
    unrelated.set(runsRef.doc(otherId), { schemaVersion: 1, tenantId, startedAt: otherRun.startedAt, flowId: "other-flow", run: otherRun });
  }
  await unrelated.commit();
  const list = await api(url + `&flowId=${flowId}`, { cookie });
  assert.equal(list.status, 200);
  assert.equal(list.data.runs.length, 2);
  assert.equal((await api(url, { cookie })).data.runs.length, 50);
  assert.equal((await api(url + "&flowId=bad%2Fid", { cookie })).status, 400);
  assert.equal((await api(`/api/pipelines/demo/runs/${first.data.run.id}?tenantId=DEMO_ISOLADA`, { cookie })).data.run.id, first.data.run.id);
  assert.equal((await api(`/api/pipelines/demo/runs/${first.data.run.id}?tenantId=LOJAJUNTOS`, { cookie })).status, 403);
  const older = db.batch();
  for (let index = 0; index < 201; index++) {
    const oldId = `demo-${index.toString(16).padStart(40, "0")}`;
    const oldRun = { ...first.data.run, id: oldId, startedAt: new Date(Date.UTC(2020, 0, 1) + index * 1000).toISOString() };
    older.set(runsRef.doc(oldId), { schemaVersion: 1, tenantId, startedAt: oldRun.startedAt, flowId, run: oldRun });
  }
  await older.commit();
  const pruned = await api("/api/pipelines/demo/runs", { method: "POST", cookie, origin: base, key: "babb1002-7c0a-4c0a-8c0a-123456789abc", body });
  assert.equal(pruned.status, 201);
  assert.equal((await runsRef.get()).size, 200);
  const flowBatch = db.batch();
  for (let index = 0; index < 48; index++) {
    const id = `flow-quota-${index}`;
    flowBatch.set(flowsRef.doc(id), { ...input, id, revision: 1, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
  }
  await flowBatch.commit();
  const attempts = await Promise.all([
    api("/api/pipelines/flows", { method: "POST", cookie, origin: base, body: input }),
    api("/api/pipelines/flows", { method: "POST", cookie, origin: base, body: input }),
  ]);
  assert.deepEqual(attempts.map((result) => result.status).sort(), [201, 409], JSON.stringify(attempts.map((result) => result.data)));
  assert.equal((await flowsRef.get()).size, 50);
  assert.equal((await api("/api/pipelines/flows", { method: "POST", cookie, origin: base, body: input })).status, 409);
  await db.collection("users").doc(uid).update({ role: "user" });
  assert.equal((await api(url, { cookie })).status, 403);
  assert.ok([401, 403].includes((await api("/api/pipelines/flows/tenants", { cookie })).status));
  assert.equal((await api(flowUrl, { cookie })).status, 403);
  assert.equal((await api(flowUrl, { method: "PUT", cookie, origin: base, ifMatch: '"rev-2"', body: moved })).status, 403);
  console.log("Flow e simulação HTTP: posição persistida, revisão, quota concorrente, origem, sessão, tenant demo, idempotência, histórico, retenção e revogação validados nos Emulators.");
} finally {
  const docs = await runsRef.get();
  const flowDocs = await flowsRef.get();
  const batch = db.batch();
  docs.docs.forEach((doc) => batch.delete(doc.ref));
  flowDocs.docs.forEach((doc) => batch.delete(doc.ref));
  batch.delete(flowRoot);
  if (uid) batch.delete(db.collection("users").doc(uid));
  await batch.commit();
  if (uid) await auth.deleteUser(uid).catch(() => {});
  await deleteApp(app);
}
