import { NextRequest, NextResponse } from "next/server";
import { validateMasterAdmin } from "@/lib/auth-helpers";
import { assertCommandSameOrigin, CommandProtocolError, readCommandJson } from "@/lib/pipelines/command-protocol";
import { cancelExtract, getExtract } from "@/lib/pipelines/local-extract";
import { LocalPreviewError, localPreviewConfig, parseLocalPreviewTenant } from "@/lib/pipelines/local-api-preview";

export const runtime = "nodejs";
type Context = { params: Promise<{ runId: string }> };
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const response = (value: unknown, status = 200) => NextResponse.json(value, { status, headers });
const loopback = (request: NextRequest) => ["localhost", "127.0.0.1", "[::1]"].includes(request.nextUrl.hostname);
function failure(error: unknown) {
  if (error instanceof LocalPreviewError || error instanceof CommandProtocolError) return response({ error: error.message }, error.status);
  return response({ error: "Leitura local indisponível." }, 503);
}
export async function GET(request: NextRequest, context: Context) {
  if (!await validateMasterAdmin(request)) return response({ error: "Acesso negado." }, 403);
  try {
    if (!loopback(request)) throw new LocalPreviewError(403, "Leitura disponível somente no Portal local.");
    const tenantId = parseLocalPreviewTenant(request.nextUrl.searchParams.get("tenantId"));
    if (!localPreviewConfig(tenantId)) throw new LocalPreviewError(503, "Leitura local desabilitada.");
    return response({ run: getExtract(tenantId, (await context.params).runId), coverage: "api_sample_only" });
  } catch (error) { return failure(error); }
}
export async function POST(request: NextRequest, context: Context) {
  if (!await validateMasterAdmin(request)) return response({ error: "Acesso negado." }, 403);
  try {
    if (!loopback(request)) throw new LocalPreviewError(403, "Leitura disponível somente no Portal local.");
    assertCommandSameOrigin(request);
    const raw = await readCommandJson(request);
    if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).sort().join(",") !== "tenantId") throw new LocalPreviewError(400, "Pedido de cancelamento inválido.");
    const tenantId = parseLocalPreviewTenant((raw as Record<string, unknown>).tenantId as string);
    if (!localPreviewConfig(tenantId)) throw new LocalPreviewError(503, "Leitura local desabilitada.");
    return response({ run: cancelExtract(tenantId, (await context.params).runId) });
  } catch (error) { return failure(error); }
}
