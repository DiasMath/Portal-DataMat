import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { initializeApp, deleteApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

const projectId = "pipeline-http-isolated";
if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8092" ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099" ||
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID !== projectId) {
  throw new Error("Auth e Firestore Emulators isolados são obrigatórios.");
}
await Promise.all([8092, 9099].map((port) =>
  fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(3_000) })));

const app = initializeApp({ projectId }, "pipeline-preview-real-http-test");
const db = getFirestore(app);
const auth = getAuth(app);
const base = "http://localhost:3499";
const tenantId = "DEMO_ISOLADA";
const realKey = "r".repeat(32);
const syntheticKey = "a".repeat(32);
const queue = db.collection("pipelineCommandQueues").doc(tenantId);
const itemRef = (id) => queue.collection("items").doc(id);
const agentPath = `/api/pipelines/agent/commands?tenantId=${tenantId}`;
const commandPath = (id, action) => `/api/pipelines/agent/commands/${id}/${action}?tenantId=${tenantId}`;
const email = `preview-real-${randomUUID()}@example.test`;
const body = (rows) => ({ tenantId, mode: "preview", job: "pedidos", rows });
let uid = null;
let cookie = null;

async function call(path, { method = "GET", key, data, headers = {} } = {}) {
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
      ...(data !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: data === undefined ? undefined : JSON.stringify(data),
    signal: AbortSignal.timeout(30_000),
  });
  return { status: response.status, data: await response.json(), response };
}

const postCommand = (data, key = randomUUID()) => call("/api/pipelines/commands", {
  method: "POST", data,
  headers: { Origin: base, "Sec-Fetch-Site": "same-origin", "Idempotency-Key": key },
});
const agent = (path, options = {}) => call(path, { key: realKey, ...options });
const event = (id, lease, state, outcome) => agent(commandPath(id, "events"), {
  method: "POST", data: outcome ? { state, outcome } : { state },
  headers: { "X-Command-Lease": lease },
});

function seededRecord(id, executionMode, state, expiresAt, leaseToken = null) {
  const now = new Date().toISOString();
  return {
    id, tenantId, mode: "preview", job: "pedidos", rows: 1, executionMode,
    state, fingerprint: "synthetic-test", createdAt: now, expiresAt,
    createdBy: "synthetic-test", claimedAt: state === "claimed" ? now : null,
    startedAt: null, finishedAt: null,
    leaseHash: leaseToken ? createHash("sha256").update(leaseToken).digest("hex") : null,
    outcome: null,
  };
}

async function setActive(record) {
  await itemRef(record.id).set(record);
  await queue.set({ activeCommandId: record.id, updatedAt: new Date().toISOString() });
}

async function runPreview(rows) {
  const created = await postCommand(body(rows));
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.command.executionMode, "preview_real");
  assert.equal(created.data.command.rows, rows);
  const id = created.data.command.id;
  const polled = await agent(agentPath);
  assert.equal(polled.status, 200);
  assert.deepEqual([polled.data.command.id, polled.data.command.executionMode], [id, "preview_real"]);
  const claim = await agent(commandPath(id, "claim"), { method: "POST", data: {} });
  assert.equal(claim.status, 200);
  const lease = claim.data.leaseToken;
  assert.match(lease, /^[A-Za-z0-9_-]{43}$/);
  assert.equal((await event(id, lease, "finished", "preview_exit_0")).status, 409);
  assert.equal((await event(id, lease, "started")).status, 200);
  assert.equal((await event(id, lease, "finished", "synthetic_exit_0")).status, 409);
  assert.equal((await event(id, lease, "finished", "preview_exit_0")).status, 200);
  assert.equal((await itemRef(id).get()).data().state, "finished");
  assert.equal((await queue.get()).data().activeCommandId, null);
}

try {
  assert.ok([401, 403].includes((await call("/api/pipelines/commands?tenantId=DEMO_ISOLADA")).status));
  const signup = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "synthetic-test-only-123456", returnSecureToken: true }),
    signal: AbortSignal.timeout(10_000),
  });
  const account = await signup.json();
  assert.equal(signup.status, 200);
  uid = account.localId;
  await db.collection("users").doc(uid).set({ role: "master_admin", authorized: true });
  const session = await call("/api/auth/session", { method: "POST", data: { idToken: account.idToken } });
  assert.equal(session.status, 200, JSON.stringify(session.data));
  cookie = session.response.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie?.startsWith("session="));

  const list = await call("/api/pipelines/commands?tenantId=DEMO_ISOLADA");
  assert.equal(list.status, 200);
  assert.equal(list.data.mode, "preview_real");
  assert.deepEqual(list.data.allowedJobs, ["pedidos"]);
  const initial = await postCommand(body(1), randomUUID());
  assert.equal(initial.status, 201, JSON.stringify(initial.data));
  // Remove this queued command before testing validation and normal lifecycle.
  const firstId = (await queue.get()).data().activeCommandId;
  await itemRef(firstId).delete();
  await queue.set({ activeCommandId: null, updatedAt: new Date().toISOString() });

  for (const invalid of [
    { ...body(1), rows: 0 }, { ...body(21) }, { ...body(1), job: "outro" },
    { tenantId, mode: "job_stg", job: "pedidos" },
    { tenantId, mode: "flow_full" },
    { tenantId, mode: "export_excel", job: "pedidos", rows: 1 },
    { ...body(1), tenantId: "OUTRO_TENANT" },
  ]) {
    const result = await postCommand(invalid);
    assert.ok([400, 403].includes(result.status), JSON.stringify({ input: invalid, status: result.status }));
  }
  assert.equal((await agent(agentPath, { key: syntheticKey })).status, 401);
  assert.equal((await agent(agentPath.replace(tenantId, "OUTRO_TENANT"))).status, 403);
  await runPreview(1);
  await runPreview(20);

  const future = new Date(Date.now() + 300_000).toISOString();
  const mismatched = seededRecord(`cmd-${"e".repeat(40)}`, "synthetic", "queued", future);
  await setActive(mismatched);
  assert.equal((await agent(agentPath)).status, 409);
  assert.equal((await agent(commandPath(mismatched.id, "claim"), { method: "POST", data: {} })).status, 409);
  const lease = "x".repeat(43);
  await setActive(seededRecord(mismatched.id, "synthetic", "claimed", future, lease));
  assert.equal((await event(mismatched.id, lease, "started")).status, 409);

  const expired = seededRecord(`cmd-${"f".repeat(40)}`, "preview_real", "queued", new Date(Date.now() - 60_000).toISOString());
  await setActive(expired);
  assert.equal((await agent(agentPath)).data.command, null);
  assert.equal((await queue.get()).data().activeCommandId, null);
  assert.equal((await itemRef(expired.id).get()).data().state, "unknown");
  console.log("Prévia real HTTP: auth, allowlist, limites, modo, lease e expiração validados nos Emulators.");
} finally {
  const docs = await queue.collection("items").get();
  const batch = db.batch();
  docs.docs.forEach((doc) => batch.delete(doc.ref));
  batch.delete(queue);
  if (uid) batch.delete(db.collection("users").doc(uid));
  await batch.commit();
  if (uid) await auth.deleteUser(uid).catch(() => {});
  await deleteApp(app);
}
