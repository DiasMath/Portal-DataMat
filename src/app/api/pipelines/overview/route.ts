import { NextRequest, NextResponse } from "next/server";
import { validateMasterAdmin } from "@/lib/auth-helpers";
import { createDemoOverview } from "@/lib/pipelines/demo-data";
import { adminDb } from "@/lib/firebase-admin";
import type { PipelineOverviewResponse, PipelineRun, PipelineTenantOverview } from "@/lib/pipelines/types";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const actor = await validateMasterAdmin(request);
  if (!actor) {
    return NextResponse.json({ error: "Acesso negado" }, { status: 403 });
  }
  const allowed = (process.env.PIPELINE_AGENT_TENANTS ?? "")
    .split(",").map((tenant) => tenant.trim()).filter(Boolean);
  const db = adminDb;
  if (!process.env.PIPELINE_AGENT_KEY || process.env.PIPELINE_AGENT_KEY.length < 32 || allowed.length === 0) {
    return NextResponse.json(createDemoOverview(), {
      headers: { "Cache-Control": "private, no-store" },
    });
  }
  if (!db) {
    return NextResponse.json({ error: "Armazenamento dos pipelines indisponível" }, { status: 503 });
  }
  try {
    const snapshots = await Promise.all(allowed.map((tenant) =>
      db.collection("pipelineAgentSnapshots").doc(tenant).get(),
    ));
    const now = Date.now();
    const tenants: PipelineTenantOverview[] = snapshots.map((doc, index) => {
      const data = doc.data();
      const receivedAt = typeof data?.receivedAt === "string" ? data.receivedAt : null;
      const fresh = receivedAt !== null
        && Number.isFinite(Date.parse(receivedAt))
        && now - Date.parse(receivedAt) >= 0
        && now - Date.parse(receivedAt) < 5 * 60 * 1000;
      return {
        id: allowed[index],
        name: allowed[index],
        agentStatus: fresh ? "online" : "offline",
        nextScheduledAt: null,
        lastRun: data?.tenantId === allowed[index]
          && data.lastRun && typeof data.lastRun === "object"
          && (data.lastRun as PipelineRun).tenantId === allowed[index]
          ? data.lastRun as PipelineRun : null,
        ambiguousRunCount: typeof data?.ambiguousRunCount === "number" ? data.ambiguousRunCount : 0,
      };
    });
    const response: PipelineOverviewResponse = {
      mode: tenants.some((tenant) => tenant.agentStatus === "online") ? "live" : "unavailable",
      simulated: false,
      updatedAt: new Date().toISOString(),
      tenants,
    };
    return NextResponse.json(response, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch {
    return NextResponse.json({ error: "Não foi possível ler os pipelines" }, { status: 503 });
  }
}
