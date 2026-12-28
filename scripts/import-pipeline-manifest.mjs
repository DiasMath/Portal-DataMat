/** Import a reviewed, non-executable tenant manifest without changing _PY. */
import fs from "node:fs";
import nextEnv from "@next/env";
import { cert, deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { configDraftImportDigest, configDraftImportId, normalizeConfigDraftImport } from "../src/lib/pipelines/config-draft-import.ts";

const args = process.argv.slice(2);
const file = args.find((arg) => arg.endsWith(".json"));
const apply = args.includes("--apply");
const projectArg = args.find((arg) => arg.startsWith("--project="))?.slice(10);
const replaceFile = args.find((arg) => arg.startsWith("--replace-from="))?.slice(15);
if (!file || args.some((arg) => arg !== file && arg !== "--apply" && !arg.startsWith("--project=") && !arg.startsWith("--replace-from="))) {
  throw new Error("Usage: node --experimental-strip-types scripts/import-pipeline-manifest.mjs path.json [--apply --project=PROJECT_ID]");
}
if (apply && !projectArg) throw new Error("--apply requires --project=PROJECT_ID");
const stat = fs.statSync(file);
if (stat.size > 256 * 1024) throw new Error("Manifest exceeds 256 KiB");
const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
const { tenantId, items } = manifest;
if (tenantId !== "LOJAJUNTOS") throw new Error("Only the reviewed LOJAJUNTOS manifest can be imported");
const input = normalizeConfigDraftImport({ tenantId, dryRun: !apply, items });
const oldInput = replaceFile ? (() => {
  if (fs.statSync(replaceFile).size > 256 * 1024) throw new Error("Old manifest exceeds 256 KiB");
  const old = JSON.parse(fs.readFileSync(replaceFile, "utf8"));
  if (old.tenantId !== tenantId) throw new Error("Replacement tenant mismatch");
  return normalizeConfigDraftImport({ tenantId, dryRun: true, items: old.items });
})() : null;
const oldByIdentity = new Map(oldInput?.items.map((item) => [`${item.kind}\u0000${item.name.normalize("NFKC").toLocaleLowerCase("pt-BR")}`, item]) ?? []);
if (oldInput && (oldInput.items.length !== input.items.length || input.items.some((item) => !oldByIdentity.has(`${item.kind}\u0000${item.name.normalize("NFKC").toLocaleLowerCase("pt-BR")}`)))) throw new Error("Replacement identities changed");
if (items.length !== 80 || manifest.counts?.tenant !== 1 || manifest.counts?.source !== 26 || manifest.counts?.job !== 26 || manifest.counts?.mapping !== 27) {
  throw new Error("Manifest counts changed; review before import");
}
nextEnv.loadEnvConfig(process.cwd());
const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
if (!projectId || apply && projectArg !== projectId) throw new Error("Project ID mismatch");
if (process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST) throw new Error("Emulator environment set; use the HTTP emulator test instead");
const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_KEY ?? "null");
if (!serviceAccount || serviceAccount.project_id !== projectId) throw new Error("Service account project mismatch");
const app = initializeApp({ credential: cert(serviceAccount), projectId }, "pipeline-manifest-import");
try {
  const db = getFirestore(app);
  const root = db.collection("pipelineConfigDrafts").doc(tenantId);
  const now = new Date().toISOString();
  const result = await db.runTransaction(async (transaction) => {
    const parent = await transaction.get(root);
    const existing = await transaction.get(root.collection("items").limit(201));
    if (existing.size > 200) throw new Error("Tenant draft limit exceeded");
    const byIdentity = new Map();
    for (const doc of existing.docs) {
      const data = doc.data();
      const key = `${data.kind}\u0000${String(data.name).normalize("NFKC").toLocaleLowerCase("pt-BR")}`;
      if (byIdentity.has(key)) throw new Error("Duplicate existing identity");
      const current = normalizeConfigDraftImport({ tenantId, dryRun: true, items: [{ kind: data.kind, name: data.name, config: data.config }] }).items[0];
      byIdentity.set(key, { id: doc.id, digest: data.importDigest, currentDigest: configDraftImportDigest(current), createdBy: data.createdBy, updatedBy: data.updatedBy, revision: data.revision });
    }
    const actions = input.items.map((item) => {
      const id = configDraftImportId(item), digest = configDraftImportDigest(item);
      const key = `${item.kind}\u0000${item.name.normalize("NFKC").toLocaleLowerCase("pt-BR")}`;
      const found = byIdentity.get(key);
      if (found?.id !== undefined && found.id !== id) throw new Error(`Existing manual or changed draft: ${item.kind}/${item.name}`);
      if (found && found.digest === digest && found.currentDigest === digest) return { item, id, digest, action: "skipped" };
      if (found && oldInput) {
        const old = oldByIdentity.get(key), oldDigest = old && configDraftImportDigest(old);
        if (found.digest === oldDigest && found.currentDigest === oldDigest && found.createdBy === "codex-local-bootstrap" && found.updatedBy === "codex-local-bootstrap" && Number.isSafeInteger(found.revision) && found.revision >= 1) return { item, id, digest, action: "updated", revision: found.revision };
      }
      if (found || oldInput) throw new Error(`Existing manual or changed draft: ${item.kind}/${item.name}`);
      return { item, id, digest, action: "created" };
    });
    const created = actions.filter((action) => action.action === "created").length;
    const updated = actions.filter((action) => action.action === "updated").length;
    const parentCount = parent.get("itemCount") ?? existing.size;
    if (parentCount !== existing.size || existing.size + created > 200) throw new Error("Tenant draft count mismatch");
    if (apply && (created || updated)) {
      for (const action of actions) {
        if (action.action === "created") transaction.create(root.collection("items").doc(action.id), {
            ...action.item, id: action.id, revision: 1, createdAt: now, updatedAt: now,
            importDigest: action.digest, createdBy: "codex-local-bootstrap", updatedBy: "codex-local-bootstrap",
          });
        if (action.action === "updated") transaction.update(root.collection("items").doc(action.id), {
          config: action.item.config, revision: action.revision + 1, updatedAt: now, importDigest: action.digest, updatedBy: "codex-local-bootstrap",
        });
      }
      transaction.set(root, { itemCount: existing.size + created, updatedAt: now }, { merge: true });
      transaction.set(db.collection("auditLogs").doc(), {
        action: "PIPELINE_CONFIG_DRAFT_BOOTSTRAP", actorUid: "codex-local-bootstrap",
        targetType: "pipeline_config_draft_import", targetId: tenantId,
        details: { tenantId, created, updated, skipped: actions.length - created - updated, sourceDigest: manifest.sourceDigest }, createdAt: now,
      });
    }
    return { projectId, tenantId, dryRun: !apply, created, updated, skipped: actions.length - created - updated };
  });
  console.log(JSON.stringify(result));
} finally {
  await deleteApp(app);
}
