import assert from "node:assert/strict";
import { initializeApp, deleteApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8092") throw new Error("Emulator 8092 obrigatório.");
await fetch("http://127.0.0.1:8092/", { signal: AbortSignal.timeout(3000) });
const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
if (!projectId) throw new Error("NEXT_PUBLIC_FIREBASE_PROJECT_ID obrigatório para o teste isolado.");
const app = initializeApp({ projectId }, "pipeline-command-http-test");
const db = getFirestore(app);
const base = "http://127.0.0.1:3499";
const tenant = "DEMO_ISOLADA";
const key = "a".repeat(32);
const queue = db.collection("pipelineCommandQueues").doc(tenant);
const headers = { Authorization: `Bearer ${key}` };

function item(id, state = "queued", expiresAt = new Date(Date.now() + 300_000).toISOString()) {
  return { id, tenantId: tenant, mode: "preview", job: "pedidos", rows: 10, state, fingerprint: "test", createdAt: new Date().toISOString(), expiresAt, createdBy: "test", claimedAt: null, startedAt: null, finishedAt: null, leaseHash: null, outcome: null };
}
async function setActive(record) {
  await queue.collection("items").doc(record.id).set(record);
  await queue.set({ activeCommandId: record.id, updatedAt: new Date().toISOString() });
}
async function call(path, method = "GET", extraHeaders = {}, body) {
  const res = await fetch(base + path, { method, headers: { ...headers, ...extraHeaders }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
  const data = await res.json();
  return { status: res.status, data };
}
const id = (character) => `cmd-${character.repeat(40)}`;
const poll = "/api/pipelines/agent/commands?tenantId=DEMO_ISOLADA";
const commandPath = (commandId, suffix) => `/api/pipelines/agent/commands/${commandId}/${suffix}?tenantId=DEMO_ISOLADA`;

try {
  const first = item(id("a"));
  await setActive(first);
  assert.equal((await call(poll, "GET", { Authorization: "Bearer wrong" })).status, 401);
  assert.equal((await call(poll.replace("DEMO_ISOLADA", "CLIENTE_REAL"))).status, 403);
  assert.equal((await call(poll)).data.command.id, first.id);
  const claim = await call(commandPath(first.id, "claim"), "POST", { "Content-Type": "application/json" }, {});
  assert.equal(claim.status, 200);
  assert.match(claim.data.leaseToken, /^[A-Za-z0-9_-]{43}$/);
  const events = commandPath(first.id, "events");
  assert.equal((await call(events, "POST", { "Content-Type": "application/json", "X-Command-Lease": "x".repeat(43) }, { state: "started" })).status, 403);
  assert.equal((await call(events, "POST", { "Content-Type": "application/json", "X-Command-Lease": claim.data.leaseToken }, { state: "finished", outcome: "synthetic_exit_0" })).status, 409);
  assert.equal((await call(events, "POST", { "Content-Type": "application/json", "X-Command-Lease": claim.data.leaseToken }, { state: "started" })).status, 200);
  assert.equal((await call(events, "POST", { "Content-Type": "application/json", "X-Command-Lease": claim.data.leaseToken }, { state: "finished", outcome: "synthetic_exit_0" })).status, 200);
  assert.equal((await queue.get()).data().activeCommandId, null);
  assert.equal((await queue.collection("items").doc(first.id).get()).data().state, "finished");

  const rejected = item(id("b"));
  await setActive(rejected);
  const claim2 = await call(commandPath(rejected.id, "claim"), "POST", { "Content-Type": "application/json" }, {});
  assert.equal(claim2.status, 200);
  assert.equal((await call(commandPath(rejected.id, "events"), "POST", { "Content-Type": "application/json", "X-Command-Lease": claim2.data.leaseToken }, { state: "rejected", outcome: "gate_closed" })).status, 200);
  assert.equal((await queue.get()).data().activeCommandId, null);

  const expired = item(id("c"), "queued", new Date(Date.now() - 60_000).toISOString());
  await setActive(expired);
  assert.equal((await call(poll)).data.command, null);
  assert.equal((await queue.get()).data().activeCommandId, null);
  assert.equal((await queue.collection("items").doc(expired.id).get()).data().state, "unknown");

  const uncertain = item(id("d"), "claimed", new Date(Date.now() - 60_000).toISOString());
  await setActive(uncertain);
  assert.equal((await call(poll)).data.command, null);
  assert.equal((await queue.get()).data().activeCommandId, uncertain.id);
  assert.equal((await queue.collection("items").doc(uncertain.id).get()).data().state, "unknown");
  const foreign = { ...item(id("e")), tenantId: "OUTRO" };
  await setActive(foreign);
  assert.equal((await call(poll)).status, 503);
  assert.equal((await call(commandPath(foreign.id, "claim"), "POST", { "Content-Type": "application/json" }, {})).status, 503);
  assert.equal((await queue.collection("items").doc(foreign.id).get()).data().state, "queued");
  console.log("Fila HTTP: auth por tenant, claim, lease, transições e expiração validados no Firestore Emulator.");
} finally {
  const docs = await queue.collection("items").get();
  const batch = db.batch();
  docs.docs.forEach((doc) => batch.delete(doc.ref));
  batch.delete(queue);
  await batch.commit();
  await deleteApp(app);
}
