import { NextRequest, NextResponse } from "next/server";
import { validateMasterAdmin } from "@/lib/auth-helpers";
import { assertCommandSameOrigin, CommandProtocolError, readCommandJson } from "@/lib/pipelines/command-protocol";
import { acquireLocalPreview, parseLocalPreviewTenant, LocalPreviewError } from "@/lib/pipelines/local-api-preview";
import { LocalSheetsPreviewError, localSheetsPreviewConfig, normalizeSheetsPreviewInput, runLocalSheetsPreview } from "@/lib/pipelines/local-sheets-preview";
import { boundSheetsSourceDraft } from "@/lib/pipelines/sheets-draft-binding";
import { forgetSheetsObservation, rememberSheetsObservation } from "@/lib/pipelines/source-observation-memory";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const response = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const loopback = (request: NextRequest) => ["localhost", "127.0.0.1", "[::1]"].includes(request.nextUrl.hostname);
function failure(error: unknown) {
  if (error instanceof LocalSheetsPreviewError) return response({ error: error.message, ...(error.errorCode ? { errorCode: error.errorCode } : {}) }, error.status);
  if (error instanceof LocalPreviewError || error instanceof CommandProtocolError) return response({ error: error.message }, error.status);
  return response({ error: "Prévia Sheets indisponível." }, 503);
}

export async function GET(request: NextRequest) {
  if (!await validateMasterAdmin(request)) return response({ error: "Acesso negado." }, 403);
  try {
    const tenantId = parseLocalPreviewTenant(request.nextUrl.searchParams.get("tenantId"));
    const config = loopback(request) ? localSheetsPreviewConfig(tenantId) : null;
    return response({ enabled: Boolean(config), sourceNames: config?.sourceNames ?? [], localOnly: true, maxRows: 20 });
  } catch (error) { return failure(error); }
}

export async function POST(request: NextRequest) {
  if (!await validateMasterAdmin(request)) return response({ error: "Acesso negado." }, 403);
  try {
    if (!loopback(request)) throw new LocalSheetsPreviewError(403, "Prévia disponível somente no Portal local.");
    assertCommandSameOrigin(request);
    const raw = await readCommandJson(request);
    const tenantId = parseLocalPreviewTenant(raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>).tenantId as string : null);
    const config = localSheetsPreviewConfig(tenantId);
    if (!config) throw new LocalSheetsPreviewError(503, "Prévia local Sheets desabilitada.");
    const input = normalizeSheetsPreviewInput(raw, config);
    const release = acquireLocalPreview(tenantId);
    try {
      const result = await runLocalSheetsPreview(config, input);
      forgetSheetsObservation(input.tenantId, input.sourceName);
      try {
        const draft = await boundSheetsSourceDraft(input.tenantId, input.sourceName);
        if (draft) rememberSheetsObservation({
          schemaVersion: 1, tenantId: input.tenantId, sourceName: input.sourceName,
          sourceType: "google_sheets", evidence: "sheets_header", capturedAt: new Date().toISOString(),
          fields: result.sourcePrevalidation.sourceFields, complete: false,
        }, config, draft);
      } catch { /* A prévia continua disponível se o vínculo do rascunho estiver indisponível. */ }
      return response(result);
    }
    finally { release(); }
  } catch (error) { return failure(error); }
}
