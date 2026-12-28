import assert from "node:assert/strict";
import { initializeApp, deleteApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080" || process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099") throw new Error("Auth/Firestore Emulators locais obrigatórios.");
const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
if (!projectId) throw new Error("Projeto de teste obrigatório.");
const app = initializeApp({ projectId }, "pipeline-config-draft-http-test");
const db = getFirestore(app), auth = getAuth(app);
const base = "http://localhost:3499";
const tenantId = "DEMO_ISOLADA";
const root = db.collection("pipelineConfigDrafts").doc(tenantId);
const schemaRef = db.collection("pipelineSchemas").doc(tenantId);
const email = `config-draft-${Date.now()}@example.test`;
let uid = null, itemId = null, mappingId = null, cookie = null;
const body = { tenantId, kind: "source", name: "Pedidos", config: { type: "api", connectionRef: "Conexao Demo", objectRef: "Pedidos" } };

async function call(path, { method = "GET", body: data, headers = {} } = {}) {
  const response = await fetch(base + path, { method, headers: {
    ...(cookie ? { Cookie: cookie } : {}),
    ...(data ? { "Content-Type": "application/json" } : {}), ...headers,
  }, body: data ? JSON.stringify(data) : undefined, signal: AbortSignal.timeout(20_000) });
  return { status: response.status, data: await response.json(), response };
}

try {
  const collection = "/api/pipelines/config-drafts";
  const listPath = `${collection}?tenantId=${tenantId}&kind=source`;
  const validationPath = `${collection}/validation?tenantId=${tenantId}`;
  assert.ok([401, 403].includes((await call(listPath)).status));
  assert.ok([401, 403].includes((await call(validationPath)).status));
  assert.ok([401, 403].includes((await call(validationPath, { method: "POST", body, headers: { Origin: base, "Sec-Fetch-Site": "same-origin" } })).status));
  const signup = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: "synthetic-test-only-123456", returnSecureToken: true }), signal: AbortSignal.timeout(10_000),
  });
  const account = await signup.json();
  assert.equal(signup.status, 200);
  uid = account.localId;
  await db.collection("users").doc(uid).set({ role: "master_admin", authorized: true });
  const session = await call("/api/auth/session", { method: "POST", body: { idToken: account.idToken } });
  assert.equal(session.status, 200);
  cookie = session.response.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie?.startsWith("session="));
  assert.equal((await call(collection, { method: "POST", body, headers: { Origin: "https://other.example", "Sec-Fetch-Site": "cross-site" } })).status, 403);
  assert.equal((await call(collection, { method: "POST", body: { ...body, tenantId: "NOT_ALLOWED" }, headers: { Origin: base, "Sec-Fetch-Site": "same-origin" } })).status, 403);
  const created = await call(collection, { method: "POST", body, headers: { Origin: base, "Sec-Fetch-Site": "same-origin" } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  itemId = created.data.item.id;
  assert.equal(created.response.headers.get("etag"), '"rev-1"');
  const detailPath = `${collection}/${itemId}?tenantId=${tenantId}`;
  assert.equal((await call(listPath)).data.items.length, 1);
  assert.equal((await call(detailPath)).data.item.config.connectionRef, "Conexao Demo");
  assert.equal((await call(detailPath, { method: "PUT", body, headers: { Origin: base, "Sec-Fetch-Site": "same-origin" } })).status, 428);
  const updated = await call(detailPath, { method: "PUT", body: { ...body, name: "Pedidos Atualizados" }, headers: { Origin: base, "Sec-Fetch-Site": "same-origin", "If-Match": '"rev-1"' } });
  assert.equal(updated.status, 200);
  assert.equal(updated.response.headers.get("etag"), '"rev-2"');
  const validation = await call(validationPath);
  assert.equal(validation.status, 200);
  assert.equal(validation.response.headers.get("cache-control"), "private, no-store");
  assert.equal(validation.data.items.find((item) => item.id === itemId).status, "unverified_database");
  assert.equal((await call(validationPath.replace(tenantId, "NOT_ALLOWED"))).status, 403);
  assert.equal((await call(validationPath, { method: "POST", body, headers: { Origin: "https://other.example", "Sec-Fetch-Site": "cross-site" } })).status, 403);
  assert.equal((await call(validationPath, { method: "POST", body: { ...body, tenantId: "NOT_ALLOWED" }, headers: { Origin: base, "Sec-Fetch-Site": "same-origin" } })).status, 403);
  const proposedSource = await call(validationPath, { method: "POST", body: { ...body, name: "Fonte Proposta" }, headers: { Origin: base, "Sec-Fetch-Site": "same-origin" } });
  assert.equal(proposedSource.status, 200, JSON.stringify(proposedSource.data));
  assert.equal(proposedSource.data.item.name, "Fonte Proposta");
  assert.equal((await call(listPath)).data.items.length, 1, "Pré-validação não pode salvar a proposta");
  const badJobBody = { tenantId, kind: "job", name: "Job Orfao", config: { mode: "full", sourceRef: "Inexistente", mappingRef: "Inexistente", stgTable: "stg_orfa" } };
  const badJob = await call(collection, { method: "POST", body: badJobBody, headers: { Origin: base, "Sec-Fetch-Site": "same-origin" } });
  assert.equal(badJob.status, 201);
  const missing = await call(validationPath);
  assert.equal(missing.data.items.find((item) => item.id === badJob.data.item.id).status, "missing_reference");
  const capturedAt = new Date().toISOString();
  await schemaRef.set({ schemaVersion: 1, source: "mysql_information_schema_readonly", tenantId, capturedAt,
    tables: [{ schema: "stg_demo", name: "stg_orfa", columns: [{ name: "id", type: "bigint", nullable: false, ordinal: 1 }] }],
  });
  const observedTable = await call(validationPath);
  const observedJob = observedTable.data.items.find((item) => item.id === badJob.data.item.id);
  assert.equal(observedTable.status, 200);
  assert.deepEqual(observedJob.stgTableObserved, { schema: "stg_demo", name: "stg_orfa", capturedAt });
  assert.equal(observedJob.databaseVerified, false);
  assert.equal(observedJob.status, "missing_reference");
  const mappingBody = { tenantId, kind: "mapping", name: "Inexistente", config: { fields: [{ source: "id", target: "id_ausente" }] } };
  const createdMapping = await call(collection, { method: "POST", body: mappingBody, headers: { Origin: base, "Sec-Fetch-Site": "same-origin" } });
  assert.equal(createdMapping.status, 201);
  mappingId = createdMapping.data.item.id;
  const observedMapping = (await call(validationPath)).data.items.find((item) => item.id === mappingId);
  assert.deepEqual(observedMapping.stgColumnsObserved, { schema: "stg_demo", table: "stg_orfa", capturedAt, matched: 0, missing: 1, total: 1, missingTargets: ["id_ausente"] });
  assert.ok(observedMapping.issues.some((entry) => entry.code === "mapping_targets_not_in_stg"));
  assert.equal(observedMapping.databaseVerified, false);
  const proposedMapping = await call(validationPath, { method: "POST", body: { ...mappingBody, id: mappingId, revision: 1, config: { fields: [{ source: "id", target: "id" }] } }, headers: { Origin: base, "Sec-Fetch-Site": "same-origin" } });
  assert.equal(proposedMapping.status, 200, JSON.stringify(proposedMapping.data));
  assert.equal(proposedMapping.data.item.stgColumnsObserved.matched, 1);
  assert.equal(proposedMapping.data.item.stgColumnsObserved.missing, 0);
  assert.equal((await call(`${collection}/${mappingId}?tenantId=${tenantId}`)).data.item.config.fields[0].target, "id_ausente", "Pré-validação não pode alterar o mapping salvo");
  assert.equal((await call(validationPath, { method: "POST", body: { ...mappingBody, id: mappingId }, headers: { Origin: base, "Sec-Fetch-Site": "same-origin" } })).status, 428);
  assert.equal((await call(validationPath, { method: "POST", body: { ...mappingBody, id: mappingId, revision: 99 }, headers: { Origin: base, "Sec-Fetch-Site": "same-origin" } })).status, 409);
  assert.equal((await call(validationPath, { method: "POST", body: { ...mappingBody, id: "nao_existe", revision: 1 }, headers: { Origin: base, "Sec-Fetch-Site": "same-origin" } })).status, 404);
  assert.equal((await call(`${collection}/${mappingId}?tenantId=${tenantId}`, { method: "DELETE", headers: { Origin: base, "Sec-Fetch-Site": "same-origin", "If-Match": '"rev-1"' } })).status, 200);
  mappingId = null;
  assert.equal((await call(`${collection}/${badJob.data.item.id}?tenantId=${tenantId}`, { method: "DELETE", headers: { Origin: base, "Sec-Fetch-Site": "same-origin", "If-Match": '"rev-1"' } })).status, 200);
  const itemRef = root.collection("items").doc(itemId);
  const stored = (await itemRef.get()).data();
  await itemRef.set({ ...stored, tenantId: "OUTRO_TENANT" });
  assert.equal((await call(detailPath)).status, 503);
  assert.equal((await call(listPath)).status, 503);
  assert.equal((await call(validationPath)).status, 503);
  await itemRef.set(stored);
  assert.equal((await call(detailPath, { method: "PUT", body, headers: { Origin: base, "Sec-Fetch-Site": "same-origin", "If-Match": '"rev-1"' } })).status, 409);
  assert.equal((await call(detailPath, { method: "DELETE", headers: { Origin: base, "Sec-Fetch-Site": "same-origin", "If-Match": '"rev-1"' } })).status, 409);
  assert.equal((await call(detailPath, { method: "DELETE", headers: { Origin: base, "Sec-Fetch-Site": "same-origin", "If-Match": '"rev-2"' } })).status, 200);
  assert.equal((await call(detailPath)).status, 404);
  assert.equal((await root.get()).data().itemCount, 0);
  await db.collection("users").doc(uid).update({ role: "user" });
  assert.ok([401, 403].includes((await call(listPath)).status));
  assert.ok([401, 403].includes((await call(validationPath)).status));
  console.log("Config drafts HTTP: auth, tenant, origem, CRUD, ETag, conflito e revogação validados nos Emulators.");
} finally {
  await schemaRef.delete();
  if (mappingId) await root.collection("items").doc(mappingId).delete();
  if (itemId) await root.collection("items").doc(itemId).delete();
  await root.delete();
  if (uid) {
    await db.collection("users").doc(uid).delete();
    await auth.deleteUser(uid).catch(() => {});
  }
  await deleteApp(app);
}
