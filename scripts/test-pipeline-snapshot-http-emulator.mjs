import assert from "node:assert/strict";
import { initializeApp, deleteApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

if (process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8081") throw new Error("Firestore Emulator local na porta 8081 é obrigatório.");
const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
if (!projectId) throw new Error("Projeto sintético obrigatório.");
const base = "http://localhost:3498";
const keyA = "a".repeat(32), keyB = "b".repeat(32), legacy = "l".repeat(32);
const app = initializeApp({ projectId }, "pipeline-snapshot-cross-tenant-http-test");
const db = getFirestore(app);
const collection = db.collection("pipelineAgentSnapshots");

function payload(tenantId) {
  return { schemaVersion: 1, source: "tenant_log", tenantId, linesRead: 1, runs: [{
    startedAt: "2026-01-01T08:00:00.000Z", finishedAt: "2026-01-01T08:00:01.000Z",
    status: "observed", jobCount: 0, jobs: [],
  }] };
}

async function send(key, tenantId) {
  const response = await fetch(`${base}/api/pipelines/agent/snapshot`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify(payload(tenantId)),
    signal: AbortSignal.timeout(20_000),
  });
  return { status: response.status, body: await response.json(), headers: response.headers };
}

try {
  assert.equal((await send("wrong", "CLIENTE_A")).status, 401);
  assert.equal((await send(legacy, "CLIENTE_A")).status, 401);
  assert.equal((await send(keyA, "CLIENTE_B")).status, 401);
  assert.equal((await send(keyB, "CLIENTE_A")).status, 401);
  assert.equal((await collection.doc("CLIENTE_A").get()).exists, false);
  assert.equal((await collection.doc("CLIENTE_B").get()).exists, false);

  const acceptedA = await send(keyA, "CLIENTE_A");
  assert.equal(acceptedA.status, 200, JSON.stringify(acceptedA.body));
  assert.equal(acceptedA.body.tenantId, "CLIENTE_A");
  assert.equal(acceptedA.headers.get("cache-control"), "private, no-store");
  const acceptedB = await send(keyB, "CLIENTE_B");
  assert.equal(acceptedB.status, 200, JSON.stringify(acceptedB.body));
  assert.equal(acceptedB.body.tenantId, "CLIENTE_B");
  assert.equal((await collection.doc("CLIENTE_A").get()).data().tenantId, "CLIENTE_A");
  assert.equal((await collection.doc("CLIENTE_B").get()).data().tenantId, "CLIENTE_B");
  assert.equal((await send(keyA, "CLIENTE_DESCONHECIDO")).status, 403);
  assert.equal((await collection.doc("CLIENTE_DESCONHECIDO").get()).exists, false);
  console.log("Snapshot HTTP: isolamento de chaves A/B, bloqueio da chave legada e gravação por tenant validados no Emulator.");
} finally {
  await deleteApp(app);
}
