import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase-admin";
import { INVENTORY_MAX_BYTES, InventoryError, inventoryAllowedTenants, inventoryAuthorized, inventoryDigest, inventoryKey, normalizeInventory, parseInventoryTenant } from "@/lib/pipelines/inventory";

export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

async function boundedJson(request: NextRequest): Promise<unknown> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) throw new InventoryError(415, "Content-Type deve ser application/json.");
  const length = Number(request.headers.get("content-length"));
  if (Number.isFinite(length) && length > INVENTORY_MAX_BYTES) throw new InventoryError(413, "Inventário muito grande.");
  const reader = request.body?.getReader();
  if (!reader) throw new InventoryError(400, "Corpo vazio.");
  const parts: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > INVENTORY_MAX_BYTES) { await reader.cancel(); throw new InventoryError(413, "Inventário muito grande."); }
    parts.push(value);
  }
  if (!size) throw new InventoryError(400, "Corpo vazio.");
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts))); }
  catch { throw new InventoryError(400, "JSON inválido."); }
}

export async function POST(request: NextRequest) {
  try {
    const tenantId = parseInventoryTenant(request.nextUrl.searchParams.get("tenantId"));
    if (!inventoryAllowedTenants().has(tenantId)) throw new InventoryError(403, "Tenant não permitido.");
    const key = inventoryKey(tenantId);
    if (!key) throw new InventoryError(503, "Ponte de inventário não configurada.");
    if (!inventoryAuthorized(request.headers.get("authorization"), key)) throw new InventoryError(401, "Não autorizado.");
    const inventory = normalizeInventory(await boundedJson(request));
    if (inventory.tenantId !== tenantId) throw new InventoryError(400, "Tenant do corpo não corresponde à URL.");
    if (!adminDb) throw new InventoryError(503, "Armazenamento indisponível.");
    const ref = adminDb.collection("pipelineInventories").doc(tenantId);
    const digest = inventoryDigest(inventory);
    const receivedAt = new Date().toISOString();
    const result = await adminDb.runTransaction(async (transaction) => {
      const prior = await transaction.get(ref);
      const old = prior.data();
      if (old?.digest === digest) return { replay: true, receivedAt: old.receivedAt as string };
      if (typeof old?.capturedAt === "string" && Date.parse(inventory.capturedAt) <= Date.parse(old.capturedAt)) throw new InventoryError(409, "Inventário mais antigo ou conflitante.");
      transaction.set(ref, { ...inventory, digest, receivedAt });
      transaction.set(adminDb!.collection("auditLogs").doc(), {
        action: "PIPELINE_INVENTORY_UPDATE", actorUid: "agent:" + tenantId,
        targetType: "pipeline_inventory", targetId: tenantId,
        details: { tenantId, jobCount: inventory.jobs.length, mappingCount: inventory.mappings.length }, createdAt: receivedAt,
      });
      return { replay: false, receivedAt };
    });
    return NextResponse.json({ tenantId, receivedAt: result.receivedAt, jobCount: inventory.jobs.length, mappingCount: inventory.mappings.length, replay: result.replay }, { headers: noStore });
  } catch (error) {
    if (error instanceof InventoryError) return NextResponse.json({ error: error.message }, { status: error.status, headers: noStore });
    return NextResponse.json({ error: "Não foi possível receber o inventário." }, { status: 503, headers: noStore });
  }
}
