import { NextRequest, NextResponse } from "next/server";
import { validateMasterAdmin } from "@/lib/auth-helpers";
import { adminDb } from "@/lib/firebase-admin";
import { createCoverageView } from "@/lib/pipelines/coverage";
import { InventoryError, inventoryAllowedTenants, parseInventoryTenant, type PipelineInventory } from "@/lib/pipelines/inventory";

export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest) {
  if (!await validateMasterAdmin(request)) return NextResponse.json({ error: "Acesso negado" }, { status: 403, headers: noStore });
  try {
    const tenantId = parseInventoryTenant(request.nextUrl.searchParams.get("tenantId"));
    const snapshotTenants = new Set((process.env.PIPELINE_AGENT_TENANTS ?? "").split(",").map((item) => item.trim()).filter(Boolean));
    if (!inventoryAllowedTenants().has(tenantId) || !snapshotTenants.has(tenantId)) throw new InventoryError(403, "Tenant não habilitado para cobertura.");
    if (!adminDb) throw new InventoryError(503, "Armazenamento indisponível.");
    const [inventoryDoc, snapshotDoc] = await Promise.all([
      adminDb.collection("pipelineInventories").doc(tenantId).get(),
      adminDb.collection("pipelineAgentSnapshots").doc(tenantId).get(),
    ]);
    const inventory = inventoryDoc.exists ? inventoryDoc.data() as PipelineInventory : null;
    const snapshot = snapshotDoc.exists ? snapshotDoc.data() ?? null : null;
    return NextResponse.json(createCoverageView(tenantId, inventory, snapshot), { headers: noStore });
  } catch (error) {
    if (error instanceof InventoryError) return NextResponse.json({ error: error.message }, { status: error.status, headers: noStore });
    return NextResponse.json({ error: "Não foi possível calcular a cobertura." }, { status: 503, headers: noStore });
  }
}
