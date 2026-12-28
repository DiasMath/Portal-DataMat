import { NextRequest, NextResponse } from "next/server";
import { validateMasterAdmin } from "@/lib/auth-helpers";
import { adminDb } from "@/lib/firebase-admin";
import { CONFIG_DRAFT_MAX_ITEMS, ConfigDraftError, storedConfigDraft, type ConfigDraft } from "@/lib/pipelines/config-draft";
import { configDraftImportDigest, configDraftImportId, normalizeConfigDraftImport } from "@/lib/pipelines/config-draft-import";
import { isFlowDraftTenantAllowed } from "@/lib/pipelines/flow-draft";
import { assertFlowSameOrigin, FlowRequestError, readFlowJson } from "@/lib/pipelines/flow-http";

export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
function failure(error: unknown) {
  if (error instanceof ConfigDraftError || error instanceof FlowRequestError) return NextResponse.json({ error: error.message }, { status: error.status, headers: noStore });
  return NextResponse.json({ error: "Não foi possível importar os rascunhos." }, { status: 503, headers: noStore });
}

export async function POST(request: NextRequest) {
  const actor = await validateMasterAdmin(request);
  if (!actor) return NextResponse.json({ error: "Acesso negado" }, { status: 403, headers: noStore });
  try {
    assertFlowSameOrigin(request);
    const input = normalizeConfigDraftImport(await readFlowJson(request));
    if (!isFlowDraftTenantAllowed(input.tenantId)) throw new ConfigDraftError(403, "Tenant não habilitado para rascunhos.");
    if (!adminDb) throw new ConfigDraftError(503, "Armazenamento indisponível.");
    const db = adminDb;
    const now = new Date().toISOString();
    const root = db.collection("pipelineConfigDrafts").doc(input.tenantId);
    const result = await db.runTransaction(async (transaction) => {
      const parent = await transaction.get(root);
      const existing = await transaction.get(root.collection("items").limit(CONFIG_DRAFT_MAX_ITEMS + 1));
      if (existing.size > CONFIG_DRAFT_MAX_ITEMS) throw new ConfigDraftError(409, "Limite de rascunhos do tenant excedido.");
      const byIdentity = new Map<string, { id: string; digest?: string; currentDigest: string }>();
      for (const doc of existing.docs) {
        const stored = storedConfigDraft(doc.id, doc.data());
        if (stored.tenantId !== input.tenantId) throw new ConfigDraftError(503, "Rascunho armazenado em tenant incorreto.");
        const key = `${stored.kind}\u0000${stored.name.normalize("NFKC").toLocaleLowerCase("pt-BR")}`;
        if (byIdentity.has(key)) throw new ConfigDraftError(409, "Há rascunhos duplicados no tenant; revise antes de importar.");
        const { tenantId, kind, name, config } = stored;
        byIdentity.set(key, { id: doc.id, digest: doc.get("importDigest"), currentDigest: configDraftImportDigest({ tenantId, kind, name, config }) });
      }
      const actions = input.items.map((item) => {
        const id = configDraftImportId(item), digest = configDraftImportDigest(item);
        const key = `${item.kind}\u0000${item.name.normalize("NFKC").toLocaleLowerCase("pt-BR")}`;
        const found = byIdentity.get(key);
        if (found && (found.id !== id || found.digest !== digest || found.currentDigest !== digest)) throw new ConfigDraftError(409, `Rascunho ${item.kind}/${item.name} já existe com conteúdo diferente ou edição manual.`);
        return { id, kind: item.kind, name: item.name, action: found ? "skipped" : "created", digest, item } as const;
      });
      const created = actions.filter((action) => action.action === "created").length;
      if (existing.size + created > CONFIG_DRAFT_MAX_ITEMS) throw new ConfigDraftError(409, "Limite de rascunhos do tenant atingido.");
      const count = parent.get("itemCount") ?? existing.size;
      if (!Number.isSafeInteger(count) || count < 0 || count !== existing.size) throw new ConfigDraftError(409, "Contagem de rascunhos inconsistente; revise antes de importar.");
      if (!input.dryRun && created) {
        for (const action of actions) {
          if (action.action !== "created") continue;
          const document: ConfigDraft = { ...action.item, id: action.id, revision: 1, createdAt: now, updatedAt: now, origin: "imported" };
          transaction.create(root.collection("items").doc(action.id), { ...document, importDigest: action.digest, createdBy: actor.uid, updatedBy: actor.uid });
        }
        transaction.set(root, { itemCount: existing.size + created, updatedAt: now }, { merge: true });
        transaction.set(db.collection("auditLogs").doc(), { action: "PIPELINE_CONFIG_DRAFT_IMPORT", actorUid: actor.uid, targetType: "pipeline_config_draft_import", targetId: input.tenantId, details: { tenantId: input.tenantId, created, skipped: actions.length - created }, createdAt: now });
      }
      return { created, skipped: actions.length - created, items: actions.map(({ id, kind, name, action }) => ({ id, kind, name, action })) };
    });
    return NextResponse.json({ ...result, dryRun: input.dryRun }, { status: input.dryRun ? 200 : 201, headers: noStore });
  } catch (error) { return failure(error); }
}
