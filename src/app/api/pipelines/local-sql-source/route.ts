import { NextRequest, NextResponse } from "next/server";
import { validateMasterAdmin } from "@/lib/auth-helpers";
import { assertFlowSameOrigin, FlowRequestError, readFlowJson } from "@/lib/pipelines/flow-http";
import { LocalSqlMetadataError, localSqlMetadataConfig, readLocalSqlMetadata } from "@/lib/pipelines/local-sql-metadata";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
function response(body: unknown, status = 200) { return NextResponse.json(body, { status, headers }); }
function localHost(request: NextRequest): boolean { return ["localhost", "127.0.0.1", "[::1]"].includes(request.nextUrl.hostname); }
function failure(error: unknown) {
  if (error instanceof LocalSqlMetadataError || error instanceof FlowRequestError) return response({ error: error.message }, error.status);
  return response({ error: "Não foi possível ler os metadados desta fonte SQL." }, 503);
}

export async function GET(request: NextRequest) {
  if (!await validateMasterAdmin(request)) return response({ error: "Acesso negado." }, 403);
  return response({ enabled: localHost(request) && Boolean(localSqlMetadataConfig()), localOnly: true });
}

export async function POST(request: NextRequest) {
  if (!await validateMasterAdmin(request)) return response({ error: "Acesso negado." }, 403);
  try {
    if (!localHost(request)) throw new LocalSqlMetadataError(403, "Leitura disponível somente no Portal local.");
    assertFlowSameOrigin(request);
    const configured = localSqlMetadataConfig();
    if (!configured) throw new LocalSqlMetadataError(503, "Leitura SQL local não habilitada.");
    const length = Number(request.headers.get("content-length"));
    if (Number.isFinite(length) && length > 4096) throw new LocalSqlMetadataError(413, "Fonte SQL muito grande.");
    const result = await readLocalSqlMetadata(await readFlowJson(request), configured);
    return response({ observation: result.observation, table: result.table, columns: result.columns });
  } catch (error) { return failure(error); }
}
