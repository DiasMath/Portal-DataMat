import { NextRequest, NextResponse } from "next/server";
import { validateMasterAdmin } from "@/lib/auth-helpers";
import { adminDb } from "@/lib/firebase-admin";
import { isQuarantinedHistory, parseHistoryCursor, parseHistoryTenant } from "@/lib/pipelines/run-history";
import type { PipelineRun } from "@/lib/pipelines/types";

export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
type Context = { params: Promise<{ runId: string }> };

export async function GET(request: NextRequest, context: Context) {
  if (!await validateMasterAdmin(request)) return NextResponse.json({ error: "Acesso negado" }, { status: 403, headers: noStore });
  let tenantId: string;
  let runId: string | null;
  try {
    tenantId = parseHistoryTenant(request.nextUrl.searchParams.get("tenantId"));
    runId = parseHistoryCursor((await context.params).runId);
    if (!runId) throw new Error("ID da run inválido.");
  } catch (error) {
    const message = error instanceof Error ? error.message : "Parâmetro inválido.";
    return NextResponse.json({ error: message }, { status: message === "Tenant não permitido." ? 403 : 400, headers: noStore });
  }
  if (!adminDb) return NextResponse.json({ error: "Armazenamento indisponível" }, { status: 503, headers: noStore });
  try {
    const doc = await adminDb.collection("pipelineAgentSnapshots").doc(tenantId).collection("runs").doc(runId).get();
    if (!doc.exists) return NextResponse.json({ error: "Run não encontrada." }, { status: 404, headers: noStore });
    if (isQuarantinedHistory(doc.data())) return NextResponse.json({ error: "Run com início ambíguo; consulte o log de origem." }, { status: 409, headers: noStore });
    const run = doc.data()?.run as PipelineRun | undefined;
    if (!run || run.id !== runId || run.tenantId !== tenantId) throw new Error("Histórico inválido");
    return NextResponse.json({ run }, { headers: noStore });
  } catch {
    return NextResponse.json({ error: "Não foi possível carregar a run." }, { status: 503, headers: noStore });
  }
}
