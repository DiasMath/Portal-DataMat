import { NextRequest, NextResponse } from "next/server";
import { validateMasterAdmin } from "@/lib/auth-helpers";
import { adminDb } from "@/lib/firebase-admin";
import { createHealthView, healthAllowedTenants } from "@/lib/pipelines/health";
import { InventoryError, parseInventoryTenant, type PipelineInventory } from "@/lib/pipelines/inventory";
import { snapshotAgentKeys } from "@/lib/pipelines/snapshot-agent";

export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest) {
  if (!await validateMasterAdmin(request)) return NextResponse.json({ error: "Acesso negado" }, { status: 403, headers: noStore });
  try {
    const allowed = healthAllowedTenants(process.env.PIPELINE_INVENTORY_TENANTS, [...snapshotAgentKeys().keys()].join(","));
    const raw = request.nextUrl.searchParams.get("tenantId");
    if (raw === null) return NextResponse.json({ tenants: allowed }, { headers: noStore });
    const tenantId = parseInventoryTenant(raw);
    if (!allowed.includes(tenantId)) throw new InventoryError(403, "Tenant não habilitado para saúde operacional.");
    if (!adminDb) throw new InventoryError(503, "Armazenamento indisponível.");
    const [inventoryDoc, snapshotDoc] = await Promise.all([
      adminDb.collection("pipelineInventories").doc(tenantId).get(),
      adminDb.collection("pipelineAgentSnapshots").doc(tenantId).get(),
    ]);
    const inventory = inventoryDoc.exists ? inventoryDoc.data() as PipelineInventory : null;
    const snapshot = snapshotDoc.exists ? snapshotDoc.data() ?? null : null;
    return NextResponse.json(createHealthView(tenantId, inventory, snapshot), { headers: noStore });
  } catch (error) {
    if (error instanceof InventoryError) return NextResponse.json({ error: error.message }, { status: error.status, headers: noStore });
    return NextResponse.json({ error: "Não foi possível carregar a saúde operacional." }, { status: 503, headers: noStore });
  }
}
