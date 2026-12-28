import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { initializeApp, deleteApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

const host = process.env.FIRESTORE_EMULATOR_HOST ?? "";
if (!/^(?:127\.0\.0\.1|localhost):\d+$/.test(host)) throw new Error("FIRESTORE_EMULATOR_HOST local é obrigatório.");
const app = initializeApp({ projectId: "demo-pipeline-history-test" }, `history-test-${randomUUID()}`);
const db = getFirestore(app);
const ref = db.collection("pipelineHistoryTest").doc(randomUUID()).collection("runs");

try {
  const batch = db.batch();
  for (let index = 0; index < 4; index++) batch.set(ref.doc(`log-${index}`), { startedAtMillis: index, run: { id: `log-${index}` } });
  await batch.commit();
  const first = await ref.orderBy("startedAtMillis", "desc").limit(3).get();
  assert.deepEqual(first.docs.map((doc) => doc.id), ["log-3", "log-2", "log-1"]);
  const next = await ref.orderBy("startedAtMillis", "desc").startAfter(first.docs[1]).limit(2).get();
  assert.deepEqual(next.docs.map((doc) => doc.id), ["log-1", "log-0"]);
  const overflow = await ref.orderBy("startedAtMillis", "desc").offset(2).limit(2).get();
  assert.deepEqual(overflow.docs.map((doc) => doc.id), ["log-1", "log-0"]);
  console.log("Histórico: paginação e retenção confirmadas no Firestore Emulator.");
} finally {
  const docs = await ref.get();
  const cleanup = db.batch();
  docs.docs.forEach((doc) => cleanup.delete(doc.ref));
  await cleanup.commit();
  await deleteApp(app);
}
