import { NextRequest, NextResponse } from "next/server";
import { validateMasterAdmin } from "@/lib/auth-helpers";
import { adminDb } from "@/lib/firebase-admin";
import { FlowDraftValidationError, normalizeFlowDraft, type FlowDraft } from "@/lib/pipelines/flow-draft";
import { assertFlowSameOrigin, FlowRequestError } from "@/lib/pipelines/flow-http";
import {
  DEMO_RUN_PAGE_SIZE, DEMO_RUN_RETENTION, DEMO_TENANT_ID, DemoSimulationError,
  demoRequestFingerprint, demoRunIdentity, parseDemoFlowId, parseDemoIdempotencyKey, parseDemoRunInput,
  readDemoRunJson, simulateDemoFlow, summarizeDemoRun, type DemoRun,
} from "@/lib/pipelines/demo-simulation";

export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

function failure(error: unknown) {
  if (error instanceof DemoSimulationError || error instanceof FlowRequestError) {
    return NextResponse.json({ error: error.message }, { status: error.status, headers: noStore });
  }
  if (error instanceof FlowDraftValidationError) return NextResponse.json({ error: "O flow salvo é inválido. Revise e salve novamente." }, { status: 422, headers: noStore });
  return NextResponse.json({ error: "Não foi possível simular o flow." }, { status: 503, headers: noStore });
}

function savedFlow(flowId: string, data: Record<string, unknown>): FlowDraft {
  const input = normalizeFlowDraft({ tenantId: data.tenantId, name: data.name, nodes: data.nodes, edges: data.edges });
  if (input.tenantId !== DEMO_TENANT_ID || !Number.isSafeInteger(data.revision) || (data.revision as number) < 1 || typeof data.createdAt !== "string" || typeof data.updatedAt !== "string") {
    throw new DemoSimulationError(422, "O flow salvo não pode ser simulado.");
  }
  return { schemaVersion: 1, id: flowId, ...input, revision: data.revision as number, createdAt: data.createdAt, updatedAt: data.updatedAt };
}

async function pruneOldRuns() {
  if (!adminDb) return;
  const collection = adminDb.collection("pipelineDemoRuns").doc(DEMO_TENANT_ID).collection("runs");
  const oldest = await collection.orderBy("startedAt", "desc").offset(DEMO_RUN_RETENTION).limit(300).get();
  if (oldest.empty) return;
  const batch = adminDb.batch();
  oldest.docs.forEach((doc) => batch.delete(doc.ref));
  await batch.commit();
}

export async function GET(request: NextRequest) {
  if (!await validateMasterAdmin(request)) return NextResponse.json({ error: "Acesso negado" }, { status: 403, headers: noStore });
  try {
    if (request.nextUrl.searchParams.get("tenantId") !== DEMO_TENANT_ID) throw new DemoSimulationError(403, "Tenant de demonstração obrigatório.");
    const rawLimit = request.nextUrl.searchParams.get("limit");
    const rawFlowId = request.nextUrl.searchParams.get("flowId");
    const flowId = rawFlowId === null ? null : parseDemoFlowId(rawFlowId);
    const limit = rawLimit === null ? DEMO_RUN_PAGE_SIZE : Number(rawLimit);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new DemoSimulationError(400, "Limite inválido.");
    if (!adminDb) return NextResponse.json({ error: "Armazenamento indisponível" }, { status: 503, headers: noStore });
    const runsRef = adminDb.collection("pipelineDemoRuns").doc(DEMO_TENANT_ID).collection("runs");
    const query = flowId ? runsRef.where("flowId", "==", flowId) : runsRef;
    const result = await query.orderBy("startedAt", "desc").limit(limit).get();
    const runs = result.docs.map((doc) => summarizeDemoRun(doc.get("run") as DemoRun));
    return NextResponse.json({ runs }, { headers: noStore });
  } catch (error) { return failure(error); }
}

export async function POST(request: NextRequest) {
  const actor = await validateMasterAdmin(request);
  if (!actor) return NextResponse.json({ error: "Acesso negado" }, { status: 403, headers: noStore });
  try {
    assertFlowSameOrigin(request);
    const key = parseDemoIdempotencyKey(request.headers.get("idempotency-key"));
    const input = parseDemoRunInput(await readDemoRunJson(request));
    if (!adminDb) return NextResponse.json({ error: "Armazenamento indisponível" }, { status: 503, headers: noStore });
    const id = demoRunIdentity(actor.uid, key);
    const fingerprint = demoRequestFingerprint(input);
    const runRef = adminDb.collection("pipelineDemoRuns").doc(DEMO_TENANT_ID).collection("runs").doc(id);
    const flowRef = adminDb.collection("pipelineFlowDrafts").doc(DEMO_TENANT_ID).collection("flows").doc(input.flowId);
    const outcome = await adminDb.runTransaction(async (transaction) => {
      const previous = await transaction.get(runRef);
      if (previous.exists) {
        if (previous.get("requestFingerprint") !== fingerprint) throw new DemoSimulationError(409, "Idempotency-Key já usado para outro pedido.");
        return { run: previous.get("run") as DemoRun, replay: true };
      }
      const saved = await transaction.get(flowRef);
      if (!saved.exists) throw new DemoSimulationError(404, "Flow de demonstração não encontrado. Salve o flow antes de simular.");
      const flow = savedFlow(input.flowId, saved.data() ?? {});
      const now = new Date().toISOString();
      const run = simulateDemoFlow(flow, input.scenario, id, now);
      transaction.set(runRef, { schemaVersion: 1, tenantId: DEMO_TENANT_ID, startedAt: run.startedAt, flowId: run.flowId, actorUid: actor.uid, requestFingerprint: fingerprint, run });
      transaction.set(adminDb!.collection("auditLogs").doc(), {
        action: "PIPELINE_DEMO_RUN", actorUid: actor.uid, targetType: "pipeline_demo_run", targetId: id,
        details: { tenantId: DEMO_TENANT_ID, flowId: run.flowId, flowRevision: run.flowRevision, scenario: run.scenario, status: run.status },
        createdAt: now,
      });
      return { run, replay: false };
    });
    if (!outcome.replay) await pruneOldRuns().catch(() => { /* Retenção é retomada na próxima simulação. */ });
    return NextResponse.json({ run: outcome.run }, { status: outcome.replay ? 200 : 201, headers: noStore });
  } catch (error) { return failure(error); }
}
