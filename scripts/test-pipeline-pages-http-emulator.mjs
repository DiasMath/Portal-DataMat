import assert from "node:assert/strict";
import { initializeApp, deleteApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080" || process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099") throw new Error("Auth/Firestore Emulators locais obrigatórios.");
const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
if (!projectId) throw new Error("Projeto sintético obrigatório.");
const app = initializeApp({ projectId }, "pipeline-pages-http-test");
const db = getFirestore(app), auth = getAuth(app);
const base = "http://localhost:3499";
const pages = ["/pipelines/flows", "/pipelines/overview", "/pipelines/jobs", "/pipelines/catalog", "/pipelines/manual", "/pipelines/runs", "/pipelines/demo"];
let uid;
try {
  const signup = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: `pages-${Date.now()}@example.test`, password: "synthetic-test-only-123456", returnSecureToken: true }), signal: AbortSignal.timeout(10_000),
  });
  const account = await signup.json();
  assert.equal(signup.status, 200);
  uid = account.localId;
  await db.collection("users").doc(uid).set({ role: "master_admin", authorized: true });
  const session = await fetch(base + "/api/auth/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken: account.idToken }), signal: AbortSignal.timeout(30_000) });
  assert.equal(session.status, 200);
  const cookie = session.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie?.startsWith("session="));
  for (const page of pages) {
    const response = await fetch(base + page, { headers: { Cookie: cookie }, signal: AbortSignal.timeout(60_000) });
    assert.equal(response.status, 200, `${page} respondeu HTTP ${response.status}`);
    assert.match(response.headers.get("content-type") ?? "", /text\/html/);
    const html = await response.text();
    assert.ok(html.includes("Pipelines") || html.includes("pipelines"), `${page} não renderizou o módulo`);
  }
  console.log(`Páginas Pipelines HTTP: ${pages.length} rotas autenticadas renderizaram HTML no Next isolado.`);
} finally {
  if (uid) { await db.collection("users").doc(uid).delete(); await auth.deleteUser(uid).catch(() => {}); }
  await deleteApp(app);
}
