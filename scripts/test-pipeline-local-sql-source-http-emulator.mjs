import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { initializeApp, deleteApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080"
    || process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099") {
  throw new Error("Auth/Firestore Emulators locais obrigatórios.");
}
if (process.env.PIPELINE_SQL_SOURCE_METADATA_ENABLED !== "yes"
    || process.env.PIPELINE_SQL_SOURCE_RO_HOST !== "localhost"
    || process.env.PIPELINE_SQL_SOURCE_RO_USER !== "fixture_ro"
    || process.env.PIPELINE_SQL_SOURCE_RO_PASSWORD !== "synthetic-fixture-only") {
  throw new Error("Somente o driver MySQL sintético é permitido neste teste.");
}
const root = process.env.PIPELINE_LOCAL_PREVIEW_ROOT;
if (!root || !existsSync(join(root, ".venv")) || !existsSync(join(root, "fixture.marker"))) {
  throw new Error("Venv MySQL falso obrigatório; não use o checkout _PY neste teste.");
}
const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
if (!projectId) throw new Error("Projeto sintético obrigatório.");

const app = initializeApp({ projectId }, "pipeline-local-sql-source-http-test");
const db = getFirestore(app), auth = getAuth(app);
const base = "http://localhost:3499";
const tenantId = "DEMO_ISOLADA";
const route = "/api/pipelines/local-sql-source";
const draftRoute = "/api/pipelines/config-drafts";
const validationPath = `${draftRoute}/validation?tenantId=${tenantId}`;
const rootRef = db.collection("pipelineConfigDrafts").doc(tenantId);
const created = [];
let uid = null, cookie = null;

const source = (name, table) => ({ tenantId, kind: "source", name,
  config: { type: "database", connectionRef: "OLTP_RO", objectRef: `crm.${table}` } });
const pedidos = source("Pedidos SQL", "Pedidos");
const falha = source("Fonte Falha", "Falha");
const lenta = source("Fonte Lenta", "Lenta");

async function call(path, { method = "GET", body, headers = {} } = {}) {
  const response = await fetch(base + path, {
    method, headers: { ...(cookie ? { Cookie: cookie } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(90_000),
  });
  return { status: response.status, data: await response.json(), response };
}
const sameOrigin = { Origin: base, "Sec-Fetch-Site": "same-origin" };
async function createDraft(body) {
  const result = await call(draftRoute, { method: "POST", body, headers: sameOrigin });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  created.push(result.data.item.id);
  return result.data.item;
}
async function prevalidation(jobId) {
  const result = await call(validationPath);
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data.items.find((item) => item.id === jobId)?.prevalidation;
}

try {
  assert.ok([401, 403].includes((await call(route)).status));
  const signup = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: `sql-source-${Date.now()}@example.test`,
      password: "synthetic-test-only-123456", returnSecureToken: true }),
    signal: AbortSignal.timeout(10_000),
  });
  const account = await signup.json();
  assert.equal(signup.status, 200);
  uid = account.localId;
  await db.collection("users").doc(uid).set({ role: "master_admin", authorized: true });
  const session = await call("/api/auth/session", { method: "POST", body: { idToken: account.idToken } });
  assert.equal(session.status, 200, JSON.stringify(session.data));
  cookie = session.response.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie?.startsWith("session="));

  const capability = await call(route);
  assert.equal(capability.status, 200);
  assert.deepEqual(capability.data, { enabled: true, localOnly: true });
  assert.equal((await call(route, { method: "POST", body: pedidos,
    headers: { Origin: "https://other.example", "Sec-Fetch-Site": "cross-site" } })).status, 403);
  assert.equal((await call(route, { method: "POST", body: { ...pedidos, tenantId: "OUTRO" }, headers: sameOrigin })).status, 502);
  assert.equal((await call(route, { method: "POST", body: source("Pedidos SQL", "Outra"), headers: sameOrigin })).status, 502);
  assert.equal((await call(route, { method: "POST", body: { ...pedidos,
    config: { ...pedidos.config, queryRef: "Consulta" } }, headers: sameOrigin })).status, 422);
  assert.equal((await call(route, { method: "POST", body: { ...pedidos,
    config: { ...pedidos.config, queryRef: "SELECT *" } }, headers: sameOrigin })).status, 400);

  await createDraft(pedidos);
  await createDraft({ tenantId, kind: "mapping", name: "Mapa Pedidos SQL",
    config: { fields: [{ source: "id", target: "id" }, { source: "valor", target: "valor" }] } });
  const job = await createDraft({ tenantId, kind: "job", name: "Carga Pedidos SQL",
    config: { mode: "full", sourceRef: pedidos.name, mappingRef: "Mapa Pedidos SQL", stgTable: "stg_pedidos" } });
  assert.equal((await prevalidation(job.id)).source, "unverified");
  const success = await call(route, { method: "POST", body: pedidos, headers: sameOrigin });
  assert.equal(success.status, 200, JSON.stringify(success.data));
  assert.deepEqual(Object.keys(success.data).sort(), ["columns", "observation", "table"]);
  assert.deepEqual(success.data.columns.map((column) => column.name), ["id", "valor"]);
  assert.equal(success.data.observation.complete, false);
  assert.equal(success.data.observation.evidence, "sql_table_metadata");
  assert.equal(success.response.headers.get("cache-control"), "private, no-store");
  assert.equal(JSON.stringify(success.data).includes("rows"), false);
  assert.equal(JSON.stringify(success.data).includes("synthetic-fixture-only"), false);
  assert.equal((await prevalidation(job.id)).source, "observed");

  await createDraft(falha);
  await createDraft({ tenantId, kind: "mapping", name: "Mapa Falha",
    config: { fields: [{ source: "id", target: "id" }] } });
  const failedJob = await createDraft({ tenantId, kind: "job", name: "Carga Falha",
    config: { mode: "full", sourceRef: falha.name, mappingRef: "Mapa Falha", stgTable: "stg_falha" } });
  assert.equal((await prevalidation(failedJob.id)).source, "unverified");
  const failure = await call(route, { method: "POST", body: falha, headers: sameOrigin });
  assert.equal(failure.status, 502);
  assert.equal((await prevalidation(failedJob.id)).source, "unverified");
  assert.equal((await prevalidation(job.id)).source, "observed");

  const pending = call(route, { method: "POST", body: lenta, headers: sameOrigin });
  const started = join(root, "slow.started");
  for (let attempt = 0; attempt < 100 && !existsSync(started); attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(existsSync(started), true, "worker lento não iniciou");
  assert.equal((await call(route, { method: "POST", body: pedidos, headers: sameOrigin })).status, 409);
  assert.equal((await pending).status, 200);

  await db.collection("users").doc(uid).update({ role: "user" });
  assert.equal((await call(route)).status, 403);
  assert.equal((await call(route, { method: "POST", body: pedidos, headers: sameOrigin })).status, 403);
  console.log("SQL source HTTP: auth, origem, allowlist, vínculo de rascunho, resposta sem linhas, falha sem evidência, concorrência e revogação validados com MySQL falso.");
} finally {
  for (const id of created) await rootRef.collection("items").doc(id).delete();
  await rootRef.delete();
  if (uid) { await db.collection("users").doc(uid).delete(); await auth.deleteUser(uid).catch(() => {}); }
  await deleteApp(app);
}
