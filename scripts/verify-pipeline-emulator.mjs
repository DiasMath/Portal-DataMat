import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

const host = process.env.FIRESTORE_EMULATOR_HOST;
const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
const tenantId = process.argv[2];
if (!host || !/^(?:localhost|127\.0\.0\.1):\d+$/.test(host)) {
  throw new Error("A loopback Firestore emulator is required");
}
if (!projectId || !tenantId || !/^[A-Za-z0-9_-]+$/.test(tenantId)) {
  throw new Error("Project ID and tenant ID are required");
}

initializeApp({ projectId });
const document = await getFirestore().collection("pipelineAgentSnapshots").doc(tenantId).get();
const snapshot = document.data();
const jobs = snapshot?.lastRun?.jobs;
if (!document.exists || snapshot?.tenantId !== tenantId || !Array.isArray(jobs) || jobs.length < 1) {
  throw new Error("Expected an ingested run with jobs in the Firestore emulator");
}
process.stdout.write(`PASS: Firestore emulator contains ${jobs.length} sanitized jobs for ${tenantId}\n`);
