import assert from "node:assert/strict";
import { initializeApp, deleteApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080" || process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099") throw new Error("Auth/Firestore Emulators locais obrigatórios.");
const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
if (!projectId) throw new Error("Projeto de teste obrigatório.");
const app = initializeApp({ projectId }, "pipeline-schema-http-test");
const db = getFirestore(app);
const auth = getAuth(app);
const base = "http://localhost:3499";
const tenantId = "LOJAJUNTOS";
const key = "z".repeat(32);
const ref = db.collection("pipelineSchemas").doc(tenantId);
const email = `schema-${Date.now()}@example.test`;
let uid = null;
let cookie = null;

async function call(path, method = "GET", body = null, headers = {}) {
  const response = await fetch(base + path, { method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { "Content-Type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20_000) });
  return { status: response.status, data: await response.json(), response };
}

try {
  const path = `/api/pipelines/agent/schema?tenantId=${tenantId}`;
  const view = `/api/pipelines/schema?tenantId=${tenantId}`;
  const payload = { schemaVersion: 1, source: "mysql_information_schema_readonly", tenantId, capturedAt: new Date().toISOString(),
    tables: [{ schema: "stg_lojajuntos", name: "pedidos", columns: [
      { name: "id", type: "bigint", nullable: false, ordinal: 1 },
      { name: "valor", type: "decimal", nullable: true, ordinal: 2 },
    ] }],
  };
  assert.equal((await call(view)).status, 401);
  assert.equal((await call(path, "POST", payload, { Authorization: "Bearer wrong" })).status, 401);
  assert.equal((await call(path.replace(tenantId, "UNKNOWN"), "POST", payload, { Authorization: `Bearer ${key}` })).status, 403);
  assert.equal((await call(path, "POST", { ...payload, tenantId: "OTHER" }, { Authorization: `Bearer ${key}` })).status, 400);
  assert.equal((await call(path, "POST", { ...payload, password: "secret" }, { Authorization: `Bearer ${key}` })).status, 400);
  assert.equal((await call(path, "POST", { ...payload, tables: [{ ...payload.tables[0], rows: [{ id: 1 }] }] }, { Authorization: `Bearer ${key}` })).status, 400);
  const first = await call(path, "POST", payload, { Authorization: `Bearer ${key}` });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.tableCount, 1);
  assert.equal(first.data.columnCount, 2);
  assert.equal(first.data.replay, false);
  assert.equal((await call(path, "POST", payload, { Authorization: `Bearer ${key}` })).data.replay, true);
  assert.equal((await call(path, "POST", { ...payload, tables: [] }, { Authorization: `Bearer ${key}` })).status, 400);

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
  const listed = await call(view);
  assert.equal(listed.status, 200);
  assert.deepEqual(Object.keys(listed.data), ["tenantId", "status", "observedAt", "tables"]);
  assert.equal(listed.data.status, "available");
  assert.equal(listed.data.observedAt, payload.capturedAt);
  assert.deepEqual(listed.data.tables, payload.tables);
  assert.equal(listed.response.headers.get("cache-control"), "private, no-store");
  assert.equal((await call("/api/pipelines/schema?tenantId=DRAFT_ONLY")).data.status, "unavailable");
  assert.equal((await call("/api/pipelines/schema?tenantId=UNKNOWN")).status, 403);
  const original = (await ref.get()).data();
  await ref.set({ ...original, tenantId: "OTHER" });
  assert.equal((await call(view)).data.status, "unavailable");
  await ref.set(original);
  await db.collection("users").doc(uid).update({ role: "user" });
  assert.equal((await call(view)).status, 403);
  console.log("Schema HTTP: chave dedicada, tenant, validação, replay, conflito, GET privado, draft sem snapshot e revogação validados nos Emulators.");
} finally {
  await ref.delete();
  if (uid) { await db.collection("users").doc(uid).delete(); await auth.deleteUser(uid).catch(() => {}); }
  await deleteApp(app);
}
