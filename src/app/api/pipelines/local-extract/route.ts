import { NextRequest, NextResponse } from "next/server";
import { validateMasterAdmin } from "@/lib/auth-helpers";
import { adminDb } from "@/lib/firebase-admin";
import { assertCommandSameOrigin, CommandProtocolError, readCommandJson } from "@/lib/pipelines/command-protocol";
import { normalizeFlowDraft, type FlowDraft } from "@/lib/pipelines/flow-draft";
import { inspectExtractPlan, normalizeExtractInput, planExtractJobs, startExtract } from "@/lib/pipelines/local-extract";
import { LocalPreviewError, localPreviewConfig, parseLocalPreviewTenant } from "@/lib/pipelines/local-api-preview";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const response = (value: unknown, status = 200) => NextResponse.json(value, { status, headers });
const loopback = (request: NextRequest) => ["localhost", "127.0.0.1", "[::1]"].includes(request.nextUrl.hostname);
function failure(error: unknown) {
  if (error instanceof LocalPreviewError || error instanceof CommandProtocolError) return response({ error: error.message }, error.status);
  return response({ error: "Leitura local indisponível." }, 503);
}

export async function GET(request: NextRequest) {
  if (!await validateMasterAdmin(request)) return response({ error: "Acesso negado." }, 403);
  try {
    const tenantId = parseLocalPreviewTenant(request.nextUrl.searchParams.get("tenantId"));
    const config = loopback(request) ? localPreviewConfig(tenantId) : null;
    return response({ enabled: Boolean(config), allowedJobs: config?.allowedJobs ?? [], localOnly: true, maxRows: 20, coverage: "api_sample_only" });
  } catch (error) { return failure(error); }
}

export async function POST(request: NextRequest) {
  if (!await validateMasterAdmin(request)) return response({ error: "Acesso negado." }, 403);
  try {
    if (!loopback(request)) throw new LocalPreviewError(403, "Leitura disponível somente no Portal local.");
    assertCommandSameOrigin(request);
    const raw = await readCommandJson(request);
    const tenantId = parseLocalPreviewTenant(raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>).tenantId as string : null);
    const config = localPreviewConfig(tenantId);
    if (!config) throw new LocalPreviewError(503, "Leitura local desabilitada para este cliente.");
    const input = normalizeExtractInput(raw, config);
    let flow: FlowDraft | undefined;
    if (input.target.type === "flow") {
      if (!adminDb) throw new LocalPreviewError(503, "Armazenamento de flows indisponível.");
      const snapshot = await adminDb.collection("pipelineFlowDrafts").doc(tenantId).collection("flows").doc(input.target.flowId).get();
      if (!snapshot.exists) throw new LocalPreviewError(404, "Flow não encontrado.");
      const data = snapshot.data() ?? {};
      const normalized = normalizeFlowDraft({ tenantId: data.tenantId, name: data.name, nodes: data.nodes, edges: data.edges });
      flow = { ...normalized, schemaVersion: 1, id: input.target.flowId, revision: Number(data.revision), createdAt: String(data.createdAt), updatedAt: String(data.updatedAt) };
    }
    const plan = planExtractJobs(input, config, flow);
    await inspectExtractPlan(input, config, plan);
    const run = startExtract(input, config, plan);
    return response({ runId: run.id, state: run.state, coverage: "api_sample_only" }, 202);
  } catch (error) { return failure(error); }
}
