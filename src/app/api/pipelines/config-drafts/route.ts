import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { validateMasterAdmin } from "@/lib/auth-helpers";
import { adminDb } from "@/lib/firebase-admin";
import { CONFIG_DRAFT_MAX_ITEMS, ConfigDraftError, normalizeConfigDraft, parseConfigDraftKind, storedConfigDraft, type ConfigDraft } from "@/lib/pipelines/config-draft";
import { isFlowDraftTenantAllowed, parseFlowTenantId } from "@/lib/pipelines/flow-draft";
import { assertFlowSameOrigin, FlowRequestError, flowEtag, readFlowJson } from "@/lib/pipelines/flow-http";

export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
function failure(error: unknown) {
  if (error instanceof ConfigDraftError || error instanceof FlowRequestError) return NextResponse.json({ error: error.message }, { status: error.status, headers: noStore });
  return NextResponse.json({ error: "Não foi possível acessar os rascunhos." }, { status: 503, headers: noStore });
}

export async function GET(request: NextRequest) {
  if (!await validateMasterAdmin(request)) return NextResponse.json({ error: "Acesso negado" }, { status: 403, headers: noStore });
  try {
    const tenantId = parseFlowTenantId(request.nextUrl.searchParams.get("tenantId"));
    if (!isFlowDraftTenantAllowed(tenantId)) throw new ConfigDraftError(403, "Tenant não habilitado para rascunhos.");
    const rawKind = request.nextUrl.searchParams.get("kind");
    const kind = rawKind === null ? null : parseConfigDraftKind(rawKind);
    if (!adminDb) throw new ConfigDraftError(503, "Armazenamento indisponível.");
    const docs = await adminDb.collection("pipelineConfigDrafts").doc(tenantId).collection("items")
      .orderBy("updatedAt", "desc").limit(CONFIG_DRAFT_MAX_ITEMS).get();
    const items = docs.docs.map((doc) => {
      const item = storedConfigDraft(doc.id, doc.data());
      if (item.tenantId !== tenantId) throw new ConfigDraftError(503, "Rascunho armazenado em tenant incorreto.");
      return item;
    }).filter((item) => !kind || item.kind === kind)
      .map(({ id, kind, name, revision, updatedAt, origin }) => ({ id, kind, name, revision, updatedAt, origin }));
    return NextResponse.json({ items }, { headers: noStore });
  } catch (error) { return failure(error); }
}

export async function POST(request: NextRequest) {
  const actor = await validateMasterAdmin(request);
  if (!actor) return NextResponse.json({ error: "Acesso negado" }, { status: 403, headers: noStore });
  try {
    assertFlowSameOrigin(request);
    const input = normalizeConfigDraft(await readFlowJson(request));
    if (!isFlowDraftTenantAllowed(input.tenantId)) throw new ConfigDraftError(403, "Tenant não habilitado para rascunhos.");
    if (!adminDb) throw new ConfigDraftError(503, "Armazenamento indisponível.");
    const id = randomUUID(), now = new Date().toISOString();
    const root = adminDb.collection("pipelineConfigDrafts").doc(input.tenantId);
    const ref = root.collection("items").doc(id);
    const item: ConfigDraft = { ...input, id, revision: 1, createdAt: now, updatedAt: now, origin: "manual" };
    await adminDb.runTransaction(async (transaction) => {
      const parent = await transaction.get(root);
      const count = parent.get("itemCount") ?? 0;
      if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0 || count >= CONFIG_DRAFT_MAX_ITEMS) throw new ConfigDraftError(409, "Limite de rascunhos do tenant atingido.");
      transaction.set(root, { itemCount: count + 1, updatedAt: now }, { merge: true });
      transaction.set(ref, { ...item, createdBy: actor.uid, updatedBy: actor.uid });
      transaction.set(adminDb!.collection("auditLogs").doc(), { action: "PIPELINE_CONFIG_DRAFT_CREATE", actorUid: actor.uid, targetType: "pipeline_config_draft", targetId: id, details: { tenantId: input.tenantId, kind: input.kind, revision: 1 }, createdAt: now });
    });
    return NextResponse.json({ item }, { status: 201, headers: { ...noStore, ETag: flowEtag(1) } });
  } catch (error) { return failure(error); }
}
