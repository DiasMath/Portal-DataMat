import { NextRequest, NextResponse } from "next/server";
import { validateMasterAdmin } from "@/lib/auth-helpers";
import { adminDb } from "@/lib/firebase-admin";
import { ConfigDraftError, normalizeConfigDraft, parseConfigDraftId, storedConfigDraft, type ConfigDraft } from "@/lib/pipelines/config-draft";
import { isFlowDraftTenantAllowed, parseFlowTenantId } from "@/lib/pipelines/flow-draft";
import { assertFlowRevision, assertFlowSameOrigin, expectedFlowRevision, FlowRequestError, flowEtag, readFlowJson } from "@/lib/pipelines/flow-http";

export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
type Context = { params: Promise<{ id: string }> };
function failure(error: unknown) {
  if (error instanceof ConfigDraftError || error instanceof FlowRequestError) return NextResponse.json({ error: error.message }, { status: error.status, headers: noStore });
  return NextResponse.json({ error: "Não foi possível acessar o rascunho." }, { status: 503, headers: noStore });
}
async function ids(request: NextRequest, context: Context) {
  const tenantId = parseFlowTenantId(request.nextUrl.searchParams.get("tenantId"));
  const id = parseConfigDraftId((await context.params).id);
  if (!isFlowDraftTenantAllowed(tenantId)) throw new ConfigDraftError(403, "Tenant não habilitado para rascunhos.");
  return { tenantId, id };
}

export async function GET(request: NextRequest, context: Context) {
  if (!await validateMasterAdmin(request)) return NextResponse.json({ error: "Acesso negado" }, { status: 403, headers: noStore });
  try {
    const { tenantId, id } = await ids(request, context);
    if (!adminDb) throw new ConfigDraftError(503, "Armazenamento indisponível.");
    const doc = await adminDb.collection("pipelineConfigDrafts").doc(tenantId).collection("items").doc(id).get();
    if (!doc.exists) throw new ConfigDraftError(404, "Rascunho não encontrado.");
    const item = storedConfigDraft(id, doc.data() ?? {});
    if (item.tenantId !== tenantId) throw new ConfigDraftError(503, "Rascunho armazenado em tenant incorreto.");
    return NextResponse.json({ item }, { headers: { ...noStore, ETag: flowEtag(item.revision) } });
  } catch (error) { return failure(error); }
}

export async function PUT(request: NextRequest, context: Context) {
  const actor = await validateMasterAdmin(request);
  if (!actor) return NextResponse.json({ error: "Acesso negado" }, { status: 403, headers: noStore });
  try {
    assertFlowSameOrigin(request);
    const { tenantId, id } = await ids(request, context);
    const revision = expectedFlowRevision(request.headers.get("if-match"));
    const input = normalizeConfigDraft(await readFlowJson(request));
    if (input.tenantId !== tenantId) throw new ConfigDraftError(400, "Tenant do corpo não corresponde à URL.");
    if (!adminDb) throw new ConfigDraftError(503, "Armazenamento indisponível.");
    const ref = adminDb.collection("pipelineConfigDrafts").doc(tenantId).collection("items").doc(id);
    const item = await adminDb.runTransaction(async (transaction): Promise<ConfigDraft> => {
      const old = await transaction.get(ref);
      if (!old.exists) throw new ConfigDraftError(404, "Rascunho não encontrado.");
      const prior = storedConfigDraft(id, old.data() ?? {});
      if (prior.tenantId !== tenantId) throw new ConfigDraftError(503, "Rascunho armazenado em tenant incorreto.");
      assertFlowRevision(revision, prior.revision);
      if (prior.kind !== input.kind) throw new ConfigDraftError(409, "Tipo do rascunho não pode ser alterado.");
      const now = new Date().toISOString();
      const updated = { ...input, id, revision: prior.revision + 1, createdAt: prior.createdAt, updatedAt: now, origin: "manual" as const };
      transaction.set(ref, { ...updated, createdBy: old.get("createdBy") ?? actor.uid, updatedBy: actor.uid });
      transaction.set(adminDb!.collection("auditLogs").doc(), { action: "PIPELINE_CONFIG_DRAFT_UPDATE", actorUid: actor.uid, targetType: "pipeline_config_draft", targetId: id, details: { tenantId, kind: input.kind, revision: updated.revision }, createdAt: now });
      return updated;
    });
    return NextResponse.json({ item }, { headers: { ...noStore, ETag: flowEtag(item.revision) } });
  } catch (error) { return failure(error); }
}

export async function DELETE(request: NextRequest, context: Context) {
  const actor = await validateMasterAdmin(request);
  if (!actor) return NextResponse.json({ error: "Acesso negado" }, { status: 403, headers: noStore });
  try {
    assertFlowSameOrigin(request);
    const { tenantId, id } = await ids(request, context);
    const revision = expectedFlowRevision(request.headers.get("if-match"));
    if (!adminDb) throw new ConfigDraftError(503, "Armazenamento indisponível.");
    const root = adminDb.collection("pipelineConfigDrafts").doc(tenantId), ref = root.collection("items").doc(id);
    await adminDb.runTransaction(async (transaction) => {
      const [old, parent] = await Promise.all([transaction.get(ref), transaction.get(root)]);
      if (!old.exists) throw new ConfigDraftError(404, "Rascunho não encontrado.");
      const prior = storedConfigDraft(id, old.data() ?? {});
      if (prior.tenantId !== tenantId) throw new ConfigDraftError(503, "Rascunho armazenado em tenant incorreto.");
      assertFlowRevision(revision, prior.revision);
      const count = parent.get("itemCount");
      if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 1) throw new ConfigDraftError(409, "Contagem de rascunhos inconsistente.");
      const now = new Date().toISOString();
      transaction.delete(ref);
      transaction.set(root, { itemCount: count - 1, updatedAt: now }, { merge: true });
      transaction.set(adminDb!.collection("auditLogs").doc(), { action: "PIPELINE_CONFIG_DRAFT_DELETE", actorUid: actor.uid, targetType: "pipeline_config_draft", targetId: id, details: { tenantId, kind: prior.kind, revision: prior.revision }, createdAt: now });
    });
    return NextResponse.json({ deleted: true }, { headers: noStore });
  } catch (error) { return failure(error); }
}
