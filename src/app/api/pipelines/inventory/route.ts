import { NextRequest, NextResponse } from "next/server";
import { validateMasterAdmin } from "@/lib/auth-helpers";
import { adminDb } from "@/lib/firebase-admin";
import { InventoryError, inventoryAllowedTenants, inventoryStatus, parseInventoryTenant, type PipelineInventory } from "@/lib/pipelines/inventory";

export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest) {
  if (!await validateMasterAdmin(request)) return NextResponse.json({ error: "Acesso negado" }, { status: 403, headers: noStore });
  try {
    if (!request.nextUrl.searchParams.has("tenantId")) {
      return NextResponse.json({ tenants: [...inventoryAllowedTenants()].sort() }, { headers: noStore });
    }
    const tenantId = parseInventoryTenant(request.nextUrl.searchParams.get("tenantId"));
    if (!inventoryAllowedTenants().has(tenantId)) throw new InventoryError(403, "Tenant não permitido.");
    if (!adminDb) throw new InventoryError(503, "Armazenamento indisponível.");
    const doc = await adminDb.collection("pipelineInventories").doc(tenantId).get();
    const data = doc.data() as (PipelineInventory & { receivedAt: string }) | undefined;
    if (!data || data.tenantId !== tenantId) return NextResponse.json({ tenantId, status: "unavailable", capturedAt: null, receivedAt: null, jobs: [], mappings: [] }, { headers: noStore });
    return NextResponse.json({ tenantId, status: inventoryStatus(data.capturedAt), capturedAt: data.capturedAt, receivedAt: data.receivedAt, jobs: data.jobs, mappings: data.mappings }, { headers: noStore });
  } catch (error) {
    if (error instanceof InventoryError) return NextResponse.json({ error: error.message }, { status: error.status, headers: noStore });
    return NextResponse.json({ error: "Não foi possível carregar o inventário." }, { status: 503, headers: noStore });
  }
}
