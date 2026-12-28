/** Build and optionally save an observational flow from reviewed draft metadata. */
import fs from "node:fs";
import { createHash } from "node:crypto";
import nextEnv from "@next/env";
import { cert, deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { normalizeFlowDraft } from "../src/lib/pipelines/flow-draft.ts";

const args = process.argv.slice(2);
const file = args.find((arg) => arg.endsWith(".json") && !arg.startsWith("--"));
const apply = args.includes("--apply");
const projectArg = args.find((arg) => arg.startsWith("--project="))?.slice(10);
if (!file || args.some((arg) => arg !== file && arg !== "--apply" && !arg.startsWith("--project="))) throw new Error("Usage: node --experimental-strip-types scripts/bootstrap-lojajuntos-flow.mjs manifest.json [--apply --project=PROJECT_ID]");
if (apply && !projectArg) throw new Error("--apply requires --project=PROJECT_ID");
if (fs.statSync(file).size > 256 * 1024) throw new Error("Manifest exceeds 256 KiB");
const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
if (manifest.tenantId !== "LOJAJUNTOS" || manifest.counts?.job !== 26 || manifest.counts?.source !== 26) throw new Error("Unexpected tenant manifest");
const jobs = manifest.items.filter((item) => item.kind === "job");
const sourceByName = new Map(manifest.items.filter((item) => item.kind === "source").map((item) => [item.name, item]));
if (jobs.length !== 26 || jobs.some((job) => !sourceByName.has(job.config.sourceRef))) throw new Error("Job/source mismatch");

const groups = new Map();
for (const job of jobs) {
  const source = sourceByName.get(job.config.sourceRef);
  const key = `${source.config.type}\u0000${source.config.connectionRef}`;
  if (!groups.has(key)) groups.set(key, { type: source.config.type, connection: source.config.connectionRef, jobs: [] });
  groups.get(key).jobs.push(job);
}
if (groups.size !== 2 || ![...groups.values()].some((group) => group.type === "api") || ![...groups.values()].some((group) => group.type === "google_sheets")) throw new Error("Observed source groups changed");
const nodes = [], edges = [];
const addNode = (id, kind, label, x, y, config) => nodes.push({ id, kind, label, position: { x, y }, config, mappings: [] });
const addEdge = (source, target) => edges.push({ id: `edge_${source}_${target}`, source, target });
for (const [index, group] of [...groups.values()].entries()) {
  const id = `source_${index + 1}`;
  const label = group.type === "api" ? "Bling API" : "Google Sheets";
  group.id = id; group.label = label;
  addNode(id, "source", label, 20, group.type === "api" ? 370 : 810, { type: group.type, connection: group.connection, object: label });
}
jobs.forEach((job, index) => {
  const source = sourceByName.get(job.config.sourceRef);
  const group = groups.get(`${source.config.type}\u0000${source.config.connectionRef}`);
  const id = `job_${String(index + 1).padStart(2, "0")}`;
  addNode(id, "job", job.name, 280 + (index % 4) * 240, 70 + Math.floor(index / 4) * 125, { mode: "extract_load", source: group.label });
  addEdge(group.id, id);
  addEdge(id, "dw_general");
});
addNode("dw_general", "dw", "Procedures DW", 1280, 390, { table: "", procedure: "PROC_GRP_GERAL" });
addNode("gateway_pbi", "gateway", "Refresh Power BI", 1540, 390, { dataset: "DATASET_PBI_LOJAJUNTOS", refreshMode: "after_flow" });
addNode("alert_telegram", "alert", "Aviso Telegram", 1800, 390, { channel: "telegram", recipient: "CANAL_TELEGRAM_LOJAJUNTOS" });
addEdge("dw_general", "gateway_pbi");
addEdge("gateway_pbi", "alert_telegram");
const flow = normalizeFlowDraft({ tenantId: "LOJAJUNTOS", name: "LOJAJUNTOS - fluxo observado (rascunho)", nodes, edges });
const digest = createHash("sha256").update(JSON.stringify(flow)).digest("hex");
if (!apply) {
  console.log(JSON.stringify({ tenantId: flow.tenantId, name: flow.name, nodes: flow.nodes.length, edges: flow.edges.length, sourceGroups: groups.size, digest, dryRun: true }));
  process.exit(0);
}
nextEnv.loadEnvConfig(process.cwd());
const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
if (!projectId || projectId !== projectArg || process.env.FIRESTORE_EMULATOR_HOST) throw new Error("Project mismatch or emulator environment");
const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_KEY ?? "null");
if (!serviceAccount || serviceAccount.project_id !== projectId) throw new Error("Service account mismatch");
const app = initializeApp({ credential: cert(serviceAccount), projectId }, "lojajuntos-flow-bootstrap");
try {
  const db = getFirestore(app);
  const id = "bootstrap_lojajuntos_observed_v1";
  const ref = db.collection("pipelineFlowDrafts").doc(flow.tenantId).collection("flows").doc(id);
  const now = new Date().toISOString();
  const result = await db.runTransaction(async (transaction) => {
    const prior = await transaction.get(ref);
    if (prior.exists) {
      const stored = prior.data();
      const current = normalizeFlowDraft({ tenantId: stored.tenantId, name: stored.name, nodes: stored.nodes, edges: stored.edges });
      const currentDigest = createHash("sha256").update(JSON.stringify(current)).digest("hex");
      if (stored.bootstrapDigest === digest && currentDigest === digest && stored.createdBy === "codex-local-bootstrap" && stored.updatedBy === "codex-local-bootstrap" && stored.revision === 1) return "skipped";
      throw new Error("Flow ID already exists with different or manual content");
    }
    transaction.create(ref, { schemaVersion: 1, id, ...flow, revision: 1, createdAt: now, updatedAt: now, bootstrapDigest: digest, createdBy: "codex-local-bootstrap", updatedBy: "codex-local-bootstrap" });
    transaction.set(db.collection("auditLogs").doc(), { action: "PIPELINE_FLOW_OBSERVATIONAL_BOOTSTRAP", actorUid: "codex-local-bootstrap", targetType: "pipeline_flow", targetId: id, details: { tenantId: flow.tenantId, nodes: flow.nodes.length, edges: flow.edges.length }, createdAt: now });
    return "created";
  });
  console.log(JSON.stringify({ projectId, tenantId: flow.tenantId, id, action: result, nodes: flow.nodes.length, edges: flow.edges.length }));
} finally {
  await deleteApp(app);
}
