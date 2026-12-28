import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase-admin";
import {
  SCHEMA_MAX_BYTES, SchemaInventoryError, normalizeSchemaInventory, parseSchemaTenant,
  schemaAgentKey, schemaAllowedTenants, schemaAuthorized, schemaDigest,
} from "@/lib/pipelines/schema-inventory";

export const runtime = "nodejs";
const noStore = { "Cache-Control": "private, no-store" };

async function boundedJson(request: NextRequest): Promise<unknown> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) throw new SchemaInventoryError(415, "Content-Type deve ser application/json.");
  const length = Number(request.headers.get("content-length"));
  if (Number.isFinite(length) && length > SCHEMA_MAX_BYTES) throw new SchemaInventoryError(413, "Snapshot de schema muito grande.");
  const reader = request.body?.getReader();
  if (!reader) throw new SchemaInventoryError(400, "Corpo vazio.");
  const parts: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > SCHEMA_MAX_BYTES) { await reader.cancel(); throw new SchemaInventoryError(413, "Snapshot de schema muito grande."); }
    parts.push(value);
  }
  if (!size) throw new SchemaInventoryError(400, "Corpo vazio.");
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts))); }
  catch { throw new SchemaInventoryError(400, "JSON inválido."); }
}

export async function POST(request: NextRequest) {
  try {
    const tenantId = parseSchemaTenant(request.nextUrl.searchParams.get("tenantId"));
    if (!schemaAllowedTenants().has(tenantId)) throw new SchemaInventoryError(403, "Cliente não permitido.");
    const key = schemaAgentKey(tenantId);
    if (!key) throw new SchemaInventoryError(503, "Ponte de schema não configurada.");
    if (!schemaAuthorized(request.headers.get("authorization"), key)) throw new SchemaInventoryError(401, "Não autorizado.");
    const snapshot = normalizeSchemaInventory(await boundedJson(request));
    if (snapshot.tenantId !== tenantId) throw new SchemaInventoryError(400, "Cliente do corpo não corresponde à URL.");
    if (!adminDb) throw new SchemaInventoryError(503, "Armazenamento indisponível.");
    const ref = adminDb.collection("pipelineSchemas").doc(tenantId);
    const digest = schemaDigest(snapshot);
    const receivedAt = new Date().toISOString();
    const result = await adminDb.runTransaction(async (transaction) => {
      const prior = await transaction.get(ref);
      const old = prior.data();
      if (old && old.tenantId !== tenantId) throw new SchemaInventoryError(503, "Snapshot armazenado em cliente incorreto.");
      if (old?.digest === digest) {
        if (typeof old.receivedAt !== "string" || !Number.isFinite(Date.parse(old.receivedAt))) throw new SchemaInventoryError(503, "Snapshot armazenado inválido.");
        return { replay: true, receivedAt: old.receivedAt };
      }
      if (old && (typeof old.capturedAt !== "string" || !Number.isFinite(Date.parse(old.capturedAt)))) throw new SchemaInventoryError(503, "Snapshot armazenado inválido.");
      if (old && Date.parse(snapshot.capturedAt) <= Date.parse(old.capturedAt)) throw new SchemaInventoryError(409, "Snapshot mais antigo ou conflitante.");
      transaction.set(ref, { ...snapshot, digest, receivedAt });
      transaction.set(adminDb!.collection("auditLogs").doc(), {
        action: "PIPELINE_SCHEMA_UPDATE", actorUid: "agent:" + tenantId,
        targetType: "pipeline_schema", targetId: tenantId,
        details: { tenantId, tableCount: snapshot.tables.length, columnCount: snapshot.tables.reduce((sum, table) => sum + table.columns.length, 0) },
        createdAt: receivedAt,
      });
      return { replay: false, receivedAt };
    });
    return NextResponse.json({ tenantId, receivedAt: result.receivedAt, tableCount: snapshot.tables.length, columnCount: snapshot.tables.reduce((sum, table) => sum + table.columns.length, 0), replay: result.replay }, { headers: noStore });
  } catch (error) {
    if (error instanceof SchemaInventoryError) return NextResponse.json({ error: error.message }, { status: error.status, headers: noStore });
    return NextResponse.json({ error: "Não foi possível receber os metadados de schema." }, { status: 503, headers: noStore });
  }
}
