import { NextRequest, NextResponse } from "next/server";
import { validateMasterAdmin } from "@/lib/auth-helpers";
import { adminDb } from "@/lib/firebase-admin";
import { flowDraftTenants } from "@/lib/pipelines/flow-draft";
import {
  SchemaInventoryError, normalizeSchemaInventory, parseSchemaTenant, schemaAllowedTenants,
  schemaStatus, schemaUnavailable, type PipelineSchemaInventory,
} from "@/lib/pipelines/schema-inventory";

export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest) {
  if (!await validateMasterAdmin(request)) return NextResponse.json({ error: "Acesso negado" }, { status: 403, headers: noStore });
  try {
    const tenantId = parseSchemaTenant(request.nextUrl.searchParams.get("tenantId"));
    if (!schemaAllowedTenants().has(tenantId) && !flowDraftTenants().includes(tenantId)) throw new SchemaInventoryError(403, "Cliente não permitido.");
    if (!adminDb) throw new SchemaInventoryError(503, "Armazenamento indisponível.");
    const doc = await adminDb.collection("pipelineSchemas").doc(tenantId).get();
    const data = doc.data() as (PipelineSchemaInventory & { receivedAt?: string }) | undefined;
    if (!data || data.tenantId !== tenantId) return NextResponse.json(schemaUnavailable(tenantId), { headers: noStore });
    let snapshot: PipelineSchemaInventory;
    try {
      snapshot = normalizeSchemaInventory({
        schemaVersion: data.schemaVersion, source: data.source, tenantId: data.tenantId,
        capturedAt: data.capturedAt, tables: data.tables,
      }, Date.now(), false);
    } catch { throw new SchemaInventoryError(503, "Snapshot de schema armazenado inválido."); }
    return NextResponse.json({ tenantId, status: schemaStatus(snapshot.capturedAt), observedAt: snapshot.capturedAt, tables: snapshot.tables }, { headers: noStore });
  } catch (error) {
    if (error instanceof SchemaInventoryError) return NextResponse.json({ error: error.message }, { status: error.status, headers: noStore });
    return NextResponse.json({ error: "Não foi possível carregar os metadados de schema." }, { status: 503, headers: noStore });
  }
}
