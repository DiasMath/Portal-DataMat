import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { validateMasterAdmin } from "@/lib/auth-helpers";
import { adminDb } from "@/lib/firebase-admin";
import { FLOW_DRAFT_MAX_FLOWS, FlowDraftValidationError, isFlowDraftTenantAllowed, normalizeFlowDraft, parseFlowTenantId, type FlowDraft } from "@/lib/pipelines/flow-draft";
import { FlowRequestError, assertFlowSameOrigin, flowEtag, readFlowJson } from "@/lib/pipelines/flow-http";

export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

function failure(error: unknown) {
  if (error instanceof FlowRequestError) return NextResponse.json({ error: error.message, ...(error.currentRevision ? { currentRevision: error.currentRevision } : {}) }, { status: error.status, headers: noStore });
  if (error instanceof FlowDraftValidationError) return NextResponse.json({ error: error.message }, { status: 400, headers: noStore });
  return NextResponse.json({ error: "Não foi possível acessar os flows." }, { status: 503, headers: noStore });
}

export async function GET(request: NextRequest) {
  const actor = await validateMasterAdmin(request);
  if (!actor) return NextResponse.json({ error: "Acesso negado" }, { status: 403, headers: noStore });
  try {
    const tenantId = parseFlowTenantId(request.nextUrl.searchParams.get("tenantId"));
    if (!isFlowDraftTenantAllowed(tenantId)) return NextResponse.json({ error: "Tenant não habilitado para rascunhos" }, { status: 403, headers: noStore });
    if (!adminDb) return NextResponse.json({ error: "Armazenamento indisponível" }, { status: 503, headers: noStore });
    const snapshot = await adminDb.collection("pipelineFlowDrafts").doc(tenantId).collection("flows")
      .orderBy("updatedAt", "desc").limit(FLOW_DRAFT_MAX_FLOWS).get();
    const flows = snapshot.docs.map((doc) => {
      const data = doc.data();
      return { id: doc.id, tenantId, name: data.name, revision: data.revision, updatedAt: data.updatedAt };
    });
    return NextResponse.json({ flows }, { headers: noStore });
  } catch (error) { return failure(error); }
}

export async function POST(request: NextRequest) {
  const actor = await validateMasterAdmin(request);
  if (!actor) return NextResponse.json({ error: "Acesso negado" }, { status: 403, headers: noStore });
  try {
    assertFlowSameOrigin(request);
    const input = normalizeFlowDraft(await readFlowJson(request));
    if (!isFlowDraftTenantAllowed(input.tenantId)) return NextResponse.json({ error: "Tenant não habilitado para rascunhos" }, { status: 403, headers: noStore });
    if (!adminDb) return NextResponse.json({ error: "Armazenamento indisponível" }, { status: 503, headers: noStore });
    const id = randomUUID();
    const now = new Date().toISOString();
    const flow: FlowDraft = { schemaVersion: 1, id, ...input, revision: 1, createdAt: now, updatedAt: now };
    const root = adminDb.collection("pipelineFlowDrafts").doc(input.tenantId);
    const ref = root.collection("flows").doc(id);
    await adminDb.runTransaction(async (transaction) => {
      // Read and write the tenant root in the same transaction so concurrent
      // creates cannot each observe one free slot and exceed the list limit.
      await transaction.get(root);
      const existing = await transaction.get(root.collection("flows").limit(FLOW_DRAFT_MAX_FLOWS));
      if (existing.size >= FLOW_DRAFT_MAX_FLOWS) throw new FlowRequestError(409, `Limite de ${FLOW_DRAFT_MAX_FLOWS} flows por cliente atingido.`);
      transaction.create(ref, { ...flow, createdBy: actor.uid, updatedBy: actor.uid });
      transaction.set(root, { flowCount: existing.size + 1, updatedAt: now }, { merge: true });
      transaction.set(adminDb!.collection("auditLogs").doc(), {
        action: "PIPELINE_FLOW_CREATE", actorUid: actor.uid, targetType: "pipeline_flow", targetId: id,
        details: { tenantId: input.tenantId, revision: 1 }, createdAt: now,
      });
    });
    return NextResponse.json({ flow }, { status: 201, headers: { ...noStore, ETag: flowEtag(1) } });
  } catch (error) { return failure(error); }
}
