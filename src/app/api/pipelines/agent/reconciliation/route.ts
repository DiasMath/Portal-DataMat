import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase-admin";
import { historicalRunId, isQuarantinedHistory } from "@/lib/pipelines/run-history";
import { allowedReconciliationTenant, authorizedReconciliationAgent, normalizeReconciliation, readReconciliationJson, ReconciliationError, reconciliationAgentKey, reconciliationTimeZone, withVerification } from "@/lib/pipelines/reconciliation";
import type { PipelineRun, PipelineRunVerification } from "@/lib/pipelines/types";

export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: noStore });

export async function POST(request: NextRequest) {
  try {
    const tenantId = request.nextUrl.searchParams.get("tenantId");
    if (!tenantId || !allowedReconciliationTenant(tenantId)) throw new ReconciliationError(403, "Tenant não permitido.");
    const zone = reconciliationTimeZone(tenantId);
    if (!zone || !reconciliationAgentKey(tenantId)) throw new ReconciliationError(503, "Reconciliação não configurada.");
    if (!authorizedReconciliationAgent(request, tenantId)) throw new ReconciliationError(401, "Agente não autorizado.");
    const result = normalizeReconciliation(await readReconciliationJson(request), zone);
    if (result.tenantId !== tenantId) throw new ReconciliationError(403, "Tenant divergente.");
    if (!adminDb) throw new ReconciliationError(503, "Armazenamento indisponível.");
    const runId = historicalRunId(tenantId, result.runStartedAt);
    const root = adminDb.collection("pipelineAgentSnapshots").doc(tenantId);
    const history = root.collection("runs").doc(runId);
    const identity = adminDb.collection("pipelineReconciliationIds").doc(tenantId).collection("executions").doc(String(result.verification.executionId));
    const response = await adminDb.runTransaction(async (transaction) => {
      const [runDoc, rootDoc, identityDoc] = await Promise.all([transaction.get(history), transaction.get(root), transaction.get(identity)]);
      const run = runDoc.data()?.run as PipelineRun | undefined;
      if (!run || run.id !== runId || run.tenantId !== tenantId || run.source !== "observed" || run.startedAt !== result.runStartedAt) throw new ReconciliationError(404, "Run observada única não encontrada.");
      if (isQuarantinedHistory(runDoc.data())) throw new ReconciliationError(409, "Run com início ambíguo.");
      if (Array.isArray(rootDoc.data()?.ambiguousStartedAtMillis) && rootDoc.data()!.ambiguousStartedAtMillis.includes(Date.parse(result.runStartedAt))) throw new ReconciliationError(409, "Run com início ambíguo.");
      if (identityDoc.exists && identityDoc.data()?.runId !== runId) throw new ReconciliationError(409, "ID de execução já vinculado a outra run.");
      const previous = run.verification;
      const same = previous && JSON.stringify({ ...previous, verifiedAt: null }) === JSON.stringify({ ...result.verification, verifiedAt: null });
      if (same) return { runId, verification: previous, replay: true };
      const now = new Date().toISOString();
      const verification: PipelineRunVerification = { ...result.verification, verifiedAt: now };
      const verifiedRun = withVerification(run, verification);
      transaction.update(history, { run: verifiedRun, reconciledAt: now });
      if (!identityDoc.exists) transaction.set(identity, { tenantId, runId, executionId: verification.executionId, createdAt: now });
      const lastRun = rootDoc.data()?.lastRun as PipelineRun | undefined;
      if (lastRun?.id === runId || (lastRun && Date.parse(lastRun.startedAt) < Date.parse(run.startedAt))) {
        transaction.set(root, { lastRun: verifiedRun }, { merge: true });
      }
      transaction.set(adminDb!.collection("auditLogs").doc(), {
        action: "PIPELINE_RUN_RECONCILED", actorUid: "agent:" + tenantId, targetType: "pipeline_run", targetId: runId,
        details: { tenantId, executionId: verification.executionId, etl: verification.etl.status, gateway: verification.gateway.status }, createdAt: now,
      });
      return { runId, verification, replay: false };
    });
    return reply({ accepted: true, runId: response.runId, verification: response.verification, replay: response.replay });
  } catch (error) {
    if (error instanceof ReconciliationError) return reply({ error: error.message }, error.status);
    return reply({ error: "Não foi possível reconciliar a execução." }, 503);
  }
}
