import { NextRequest, NextResponse } from "next/server";
import { validateMasterAdmin } from "@/lib/auth-helpers";
import { adminDb } from "@/lib/firebase-admin";
import { DEMO_TENANT_ID, DemoSimulationError, parseDemoRunId, type DemoRun } from "@/lib/pipelines/demo-simulation";

export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };
type Context = { params: Promise<{ runId: string }> };

export async function GET(request: NextRequest, context: Context) {
  if (!await validateMasterAdmin(request)) return NextResponse.json({ error: "Acesso negado" }, { status: 403, headers: noStore });
  try {
    if (request.nextUrl.searchParams.get("tenantId") !== DEMO_TENANT_ID) throw new DemoSimulationError(403, "Tenant de demonstração obrigatório.");
    const runId = parseDemoRunId((await context.params).runId);
    if (!adminDb) return NextResponse.json({ error: "Armazenamento indisponível" }, { status: 503, headers: noStore });
    const doc = await adminDb.collection("pipelineDemoRuns").doc(DEMO_TENANT_ID).collection("runs").doc(runId).get();
    if (!doc.exists) return NextResponse.json({ error: "Simulação não encontrada." }, { status: 404, headers: noStore });
    const run = doc.get("run") as DemoRun;
    if (run?.source !== "demo_simulation" || run.tenantId !== DEMO_TENANT_ID || run.id !== runId) {
      return NextResponse.json({ error: "Simulação armazenada inválida." }, { status: 503, headers: noStore });
    }
    return NextResponse.json({ run }, { headers: noStore });
  } catch (error) {
    if (error instanceof DemoSimulationError) return NextResponse.json({ error: error.message }, { status: error.status, headers: noStore });
    return NextResponse.json({ error: "Não foi possível carregar a simulação." }, { status: 503, headers: noStore });
  }
}
