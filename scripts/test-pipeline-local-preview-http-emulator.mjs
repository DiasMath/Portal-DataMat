import assert from "node:assert/strict";
import { initializeApp, deleteApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080" || process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099") throw new Error("Auth/Firestore Emulators locais obrigatórios.");
if (process.env.PIPELINE_LOCAL_PREVIEW_ENABLED !== "yes") throw new Error("Prévia local precisa estar habilitada apenas no serviço de QA.");
if (process.env.PIPELINE_REAL_API_TEST !== "yes") throw new Error("Este teste faz GET real no Bling; exige opt-in PIPELINE_REAL_API_TEST=yes.");
const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
if (!projectId) throw new Error("Projeto sintético obrigatório.");
const app = initializeApp({ projectId }, "pipeline-local-preview-http-test");
const db = getFirestore(app), auth = getAuth(app);
const base = "http://localhost:3499";
const path = "/api/pipelines/local-preview";
const tenantId = "LOJAJUNTOS", jobName = "Carga STG Bling Tipo Contato";
let uid, cookie;

async function call(suffix = "", { method = "GET", body, headers = {} } = {}) {
  const response = await fetch(base + path + suffix, {
    method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { "Content-Type": "application/json" } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(90_000),
  });
  return { status: response.status, data: await response.json(), response };
}

try {
  assert.ok([401, 403].includes((await call(`?tenantId=${tenantId}`)).status));
  const signup = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: `preview-${Date.now()}@example.test`, password: "synthetic-test-only-123456", returnSecureToken: true }),
    signal: AbortSignal.timeout(10_000),
  });
  const account = await signup.json();
  assert.equal(signup.status, 200);
  uid = account.localId;
  await db.collection("users").doc(uid).set({ role: "master_admin", authorized: true });
  const session = await fetch(base + "/api/auth/session", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken: account.idToken }), signal: AbortSignal.timeout(30_000),
  });
  assert.equal(session.status, 200, (await session.text()).slice(0, 300));
  cookie = session.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie?.startsWith("session="));
  const config = await call(`?tenantId=${tenantId}`);
  assert.equal(config.status, 200);
  assert.equal(config.data.enabled, true);
  assert.ok(config.data.allowedJobs.includes(jobName));
  const body = { tenantId, jobName, mode: "probe", rows: 5 };
  assert.equal((await call("", { method: "POST", body, headers: { Origin: "https://other.example", "Sec-Fetch-Site": "cross-site" } })).status, 403);
  assert.equal((await call("", { method: "POST", body: { ...body, jobName: "Outro" }, headers: { Origin: base, "Sec-Fetch-Site": "same-origin" } })).status, 403);
  const probe = await call("", { method: "POST", body, headers: { Origin: base, "Sec-Fetch-Site": "same-origin" } });
  assert.equal(probe.status, 200, JSON.stringify({ error: probe.data.error, errorCode: probe.data.errorCode }));
  assert.equal(probe.data.status, "ok");
  assert.deepEqual(probe.data.rows, []);
  assert.deepEqual(probe.data.columns, []);
  const preview = await call("", { method: "POST", body: { ...body, mode: "preview" }, headers: { Origin: base, "Sec-Fetch-Site": "same-origin" } });
  assert.equal(preview.status, 200, JSON.stringify({ error: preview.data.error, errorCode: preview.data.errorCode }));
  assert.equal(preview.data.status, "ok");
  assert.ok(preview.data.rowCount > 0 && preview.data.rowCount <= 5);
  assert.equal(preview.data.rowCount, preview.data.rows.length);
  assert.ok(preview.data.columns.length > 0);
  assert.equal(preview.response.headers.get("cache-control"), "private, no-store");
  const draftPath = "/api/pipelines/local-draft-preview";
  const draftConfig = { jobName: "Teste Bling Tipo Contato", baseUrl: "https://api.bling.com.br/Api/v3/", endpointPath: "contatos/tipos", authKind: "oauth2_generic", dataPath: "data", fields: [{ source: "id", target: "CodigoTipoContato" }, { source: "descricao", target: "Descricao" }] };
  async function draftCall(method = "GET", data, origin = base) {
    const suffix = method === "GET" ? `?tenantId=${tenantId}` : "";
    const response = await fetch(base + draftPath + suffix, { method, headers: { Cookie: cookie, ...(data ? { "Content-Type": "application/json", Origin: origin, "Sec-Fetch-Site": origin === base ? "same-origin" : "cross-site" } : {}) }, body: data ? JSON.stringify(data) : undefined, signal: AbortSignal.timeout(90_000) });
    return { status: response.status, data: await response.json() };
  }
  assert.equal((await draftCall()).data.enabled, true);
  const draftBody = { tenantId, mode: "probe", rows: 5, config: draftConfig };
  assert.equal((await draftCall("POST", draftBody, "https://other.example")).status, 403);
  assert.equal((await draftCall("POST", { ...draftBody, config: { ...draftConfig, baseUrl: "https://127.0.0.1/" } })).status, 403);
  assert.equal((await draftCall("POST", { ...draftBody, config: { ...draftConfig, headers: { Authorization: "Bearer synthetic" } } })).status, 400);
  assert.equal((await draftCall("POST", { ...draftBody, config: { ...draftConfig, endpointPath: "../admin" } })).status, 400);
  const draftProbe = await draftCall("POST", draftBody);
  assert.equal(draftProbe.status, 200, JSON.stringify({ error: draftProbe.data.error, errorCode: draftProbe.data.errorCode }));
  assert.deepEqual(draftProbe.data.rows, []);
  const draftPreview = await draftCall("POST", { ...draftBody, mode: "preview" });
  assert.equal(draftPreview.status, 200, JSON.stringify({ error: draftPreview.data.error, errorCode: draftPreview.data.errorCode }));
  assert.ok(draftPreview.data.rowCount > 0 && draftPreview.data.rowCount <= 5);
  assert.equal(draftPreview.data.columns.length, 2);
  await db.collection("users").doc(uid).update({ role: "user" });
  assert.equal((await call(`?tenantId=${tenantId}`)).status, 403);
  assert.equal((await draftCall()).status, 403);
  console.log(`Local preview HTTP: auth, origem, allowlist, dois probes e DataFrames ${preview.data.rowCount}x${preview.data.columns.length} e ${draftPreview.data.rowCount}x${draftPreview.data.columns.length} validados; nenhuma célula exibida.`);
} finally {
  if (uid) { await db.collection("users").doc(uid).delete(); await auth.deleteUser(uid).catch(() => {}); }
  await deleteApp(app);
}
