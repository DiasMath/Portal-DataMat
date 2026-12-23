import { NextRequest, NextResponse } from "next/server";
import { validateMasterAdmin } from "@/lib/auth-helpers";
import { adminDb } from "@/lib/firebase-admin";
import { FlowDraftValidationError, isFlowDraftTenantAllowed, normalizeFlowDraft, parseFlowTenantId, type FlowDraft } from "@/lib/pipelines/flow-draft";
import { FlowRequestError, assertFlowRevision, assertFlowSameOrigin, expectedFlowRevision, flowEtag, readFlowJson } from "@/lib/pipelines/flow-http";

export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
type Context = { params: Promise<{ flowId: string }> };

function failure(error: unknown) {
  if (error instanceof FlowRequestError) return NextResponse.json({ error: error.message, ...(error.currentRevision ? { currentRevision: error.currentRevision } : {}) }, { status: error.status, headers: noStore });
  if (error instanceof FlowDraftValidationError) return NextResponse.json({ error: error.message }, { status: 400, headers: noStore });
  return NextResponse.json({ error: "Não foi possível acessar o flow." }, { status: 503, headers: noStore });
}

function storedFlow(id: string, data: Record<string, unknown>): FlowDraft {
  const input = normalizeFlowDraft({
    tenantId: data.tenantId, name: data.name, nodes: data.nodes, edges: data.edges,
  });
  const revision = data.revision;
  if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 1 || typeof data.createdAt !== "string" || typeof data.updatedAt !== "string") {
    throw new Error("Flow persistido inválido");
  }
  return { schemaVersion: 1, id, ...input, revision, createdAt: data.createdAt, updatedAt: data.updatedAt };
}

async function routeIds(request: NextRequest, context: Context) {
  const tenantId = parseFlowTenantId(request.nextUrl.searchParams.get("tenantId"));
  const flowId = parseFlowTenantId((await context.params).flowId);
  if (!isFlowDraftTenantAllowed(tenantId)) throw new FlowRequestError(403, "Tenant não habilitado para rascunhos.");
  return { tenantId, flowId };
}

export async function GET(request: NextRequest, context: Context) {
  if (!await validateMasterAdmin(request)) return NextResponse.json({ error: "Acesso negado" }, { status: 403, headers: noStore });
  try {
    const { tenantId, flowId } = await routeIds(request, context);
    if (!adminDb) return NextResponse.json({ error: "Armazenamento indisponível" }, { status: 503, headers: noStore });
    const doc = await adminDb.collection("pipelineFlowDrafts").doc(tenantId).collection("flows").doc(flowId).get();
    if (!doc.exists) return NextResponse.json({ error: "Flow não encontrado" }, { status: 404, headers: noStore });
    const flow = storedFlow(flowId, doc.data() ?? {});
    return NextResponse.json({ flow }, { headers: { ...noStore, ETag: flowEtag(flow.revision) } });
  } catch (error) { return failure(error); }
}

export async function PUT(request: NextRequest, context: Context) {
  const actor = await validateMasterAdmin(request);
  if (!actor) return NextResponse.json({ error: "Acesso negado" }, { status: 403, headers: noStore });
  try {
    assertFlowSameOrigin(request);
    const { tenantId, flowId } = await routeIds(request, context);
    const expectedRevision = expectedFlowRevision(request.headers.get("if-match"));
    const input = normalizeFlowDraft(await readFlowJson(request));
    if (input.tenantId !== tenantId) throw new FlowRequestError(400, "Tenant do flow não corresponde à URL.");
    if (!adminDb) return NextResponse.json({ error: "Armazenamento indisponível" }, { status: 503, headers: noStore });
    const ref = adminDb.collection("pipelineFlowDrafts").doc(tenantId).collection("flows").doc(flowId);
    const flow = await adminDb.runTransaction(async (transaction): Promise<FlowDraft> => {
      const previous = await transaction.get(ref);
      if (!previous.exists) throw new FlowRequestError(404, "Flow não encontrado.");
      const original = storedFlow(flowId, previous.data() ?? {});
      assertFlowRevision(expectedRevision, original.revision);
      const now = new Date().toISOString();
      const next: FlowDraft = { schemaVersion: 1, id: flowId, ...input, revision: original.revision + 1, createdAt: original.createdAt, updatedAt: now };
      transaction.set(ref, { ...next, createdBy: previous.get("createdBy") ?? actor.uid, updatedBy: actor.uid });
      transaction.set(adminDb!.collection("auditLogs").doc(), {
        action: "PIPELINE_FLOW_UPDATE", actorUid: actor.uid, targetType: "pipeline_flow", targetId: flowId,
        details: { tenantId, revision: next.revision }, createdAt: now,
      });
      return next;
    });
    return NextResponse.json({ flow }, { headers: { ...noStore, ETag: flowEtag(flow.revision) } });
  } catch (error) { return failure(error); }
}
