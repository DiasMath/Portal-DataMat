import assert from "node:assert/strict";
import { initializeApp, deleteApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080" || process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099") throw new Error("Auth/Firestore Emulators locais obrigatórios.");
const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
if (!projectId) throw new Error("Projeto de teste obrigatório.");
const app = initializeApp({ projectId }, "pipeline-config-import-http-test");
const db = getFirestore(app), auth = getAuth(app);
const base = "http://localhost:3499", path = "/api/pipelines/config-drafts/import", tenantId = "DEMO_ISOLADA";
const root = db.collection("pipelineConfigDrafts").doc(tenantId);
const email = `config-import-${Date.now()}@example.test`;
let uid = null, cookie = null;
const items = [
  { kind: "source", name: "Fonte Importada", config: { type: "api", connectionRef: "Conexao Local", objectRef: "Pedidos" } },
  { kind: "mapping", name: "Mapa Importado", config: { fields: [{ source: "id", target: "pedido_id" }], keyCols: ["pedido_id"] } },
];
const payload = { tenantId, dryRun: false, items };
async function call(body, headers = {}) {
  const response = await fetch(base + path, { method: "POST", headers: { ...(cookie ? { Cookie: cookie } : {}), "Content-Type": "application/json", Origin: base, "Sec-Fetch-Site": "same-origin", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  return { status: response.status, data: await response.json(), response };
}
try {
  assert.ok([401, 403].includes((await call(payload)).status));
  const signup = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: "synthetic-test-only-123456", returnSecureToken: true }), signal: AbortSignal.timeout(10000) });
  const account = await signup.json(); assert.equal(signup.status, 200); uid = account.localId;
  await db.collection("users").doc(uid).set({ role: "master_admin", authorized: true });
  const session = await fetch(base + "/api/auth/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken: account.idToken }), signal: AbortSignal.timeout(20000) });
  assert.equal(session.status, 200); cookie = session.headers.get("set-cookie")?.split(";")[0]; assert.ok(cookie);
  assert.equal((await call(payload, { Origin: "https://other.example", "Sec-Fetch-Site": "cross-site" })).status, 403);
  assert.equal((await call({ ...payload, tenantId: "NOT_ALLOWED" })).status, 403);
  const dry = await call({ ...payload, dryRun: true }); assert.equal(dry.status, 200, JSON.stringify(dry.data)); assert.equal(dry.data.created, 2);
  assert.equal((await root.collection("items").get()).size, 0);
  const created = await call(payload); assert.equal(created.status, 201, JSON.stringify(created.data)); assert.equal(created.data.created, 2);
  assert.equal(created.response.headers.get("cache-control"), "private, no-store");
  assert.equal((await root.collection("items").get()).size, 2);
  const reviewResponse = await fetch(base + `/api/pipelines/config-drafts/validation?tenantId=${tenantId}`, { headers: { Cookie: cookie }, signal: AbortSignal.timeout(20000) });
  const review = await reviewResponse.json();
  assert.equal(reviewResponse.status, 200, JSON.stringify(review));
  const importedSource = review.items.find((item) => item.kind === "source" && item.name === "Fonte Importada");
  assert.equal(importedSource.review.state, "needs_runtime_review");
  assert.ok(importedSource.review.issues.some((issue) => issue.field === "connectionRef"));
  assert.ok(!JSON.stringify(importedSource.review).includes("Conexao Local"));
  const replay = await call(payload); assert.equal(replay.status, 201, JSON.stringify(replay.data)); assert.equal(replay.data.created, 0); assert.equal(replay.data.skipped, 2);
  assert.equal((await call({ ...payload, items: [{ ...items[0], config: { ...items[0].config, objectRef: "Outro Objeto" } }, items[1]] })).status, 409);
  assert.equal((await root.collection("items").get()).size, 2);
  await db.collection("users").doc(uid).update({ role: "user" });
  assert.ok([401, 403].includes((await call(payload)).status));
  console.log("Importação HTTP: auth, origem, allowlist, dry-run, atomicidade, replay e conflito validados.");
} finally {
  const docs = await root.collection("items").get();
  await Promise.all(docs.docs.map((doc) => doc.ref.delete())); await root.delete();
  if (uid) { await db.collection("users").doc(uid).delete(); await auth.deleteUser(uid).catch(() => {}); }
  await deleteApp(app);
}
