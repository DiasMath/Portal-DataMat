import { NextRequest, NextResponse } from "next/server";
import { validateMasterAdmin } from "@/lib/auth-helpers";
import { adminDb } from "@/lib/firebase-admin";
import { assertFlowSameOrigin, FlowRequestError, readFlowJson } from "@/lib/pipelines/flow-http";
import { isFlowDraftTenantAllowed, parseFlowTenantId } from "@/lib/pipelines/flow-draft";
import { acquireLocalStgRead, allowedStgTables, localStgSchemaConfig, LocalStgSchemaError, readLocalStgSchema, storeLocalStgSchema } from "@/lib/pipelines/local-stg-schema";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const response = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const localHost = (request: NextRequest) => ["localhost", "127.0.0.1", "[::1]"].includes(request.nextUrl.hostname);
function tenant(value: unknown): string {
  const tenantId = parseFlowTenantId(value);
  if (!isFlowDraftTenantAllowed(tenantId)) throw new LocalStgSchemaError(403, "Cliente não habilitado para rascunhos.");
  return tenantId;
}
function failure(error: unknown) {
  if (error instanceof LocalStgSchemaError || error instanceof FlowRequestError) return response({ error: error.message }, error.status);
  return response({ error: "Não foi possível verificar os metadados STG." }, 503);
}

export async function GET(request: NextRequest) {
  if (!await validateMasterAdmin(request)) return response({ error: "Acesso negado." }, 403);
  try {
    const tenantId = tenant(request.nextUrl.searchParams.get("tenantId"));
    return response({ enabled: localHost(request) && Boolean(localStgSchemaConfig(tenantId)) });
  } catch (error) { return failure(error); }
}

export async function POST(request: NextRequest) {
  if (!await validateMasterAdmin(request)) return response({ error: "Acesso negado." }, 403);
  try {
    if (!localHost(request)) throw new LocalStgSchemaError(403, "Verificação disponível somente no Portal local.");
    assertFlowSameOrigin(request);
    const length = Number(request.headers.get("content-length"));
    if (Number.isFinite(length) && length > 256) throw new LocalStgSchemaError(413, "Pedido muito grande.");
    const raw = await readFlowJson(request);
    if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).sort().join(",") !== "tenantId") {
      throw new LocalStgSchemaError(400, "Pedido inválido.");
    }
    const tenantId = tenant((raw as Record<string, unknown>).tenantId);
    const config = localStgSchemaConfig(tenantId);
    if (!config) throw new LocalStgSchemaError(503, "Verificação STG local desabilitada para este cliente.");
    if (!adminDb) throw new LocalStgSchemaError(503, "Inventário indisponível.");
    const release = acquireLocalStgRead(tenantId);
    try {
      const inventoryDoc = await adminDb.collection("pipelineInventories").doc(tenantId).get();
      if (!inventoryDoc.exists) throw new LocalStgSchemaError(422, "Inventário observado não encontrado para este cliente.");
      const allowed = allowedStgTables(inventoryDoc.data(), config);
      const snapshot = await readLocalStgSchema(config, allowed.names);
      storeLocalStgSchema(tenantId, allowed.identity, snapshot);
      return response({ capturedAt: snapshot.capturedAt, tableCount: snapshot.tables.length, coverage: "stg_metadata_only" });
    } finally { release(); }
  } catch (error) { return failure(error); }
}
