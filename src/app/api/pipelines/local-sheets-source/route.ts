import { NextRequest, NextResponse } from "next/server";
import { validateMasterAdmin } from "@/lib/auth-helpers";
import { assertCommandSameOrigin, CommandProtocolError, readCommandJson } from "@/lib/pipelines/command-protocol";
import { acquireLocalPreview, parseLocalPreviewTenant, LocalPreviewError } from "@/lib/pipelines/local-api-preview";
import { LocalSheetsError, localSheetsConfig, normalizeLocalSheetsInput, readLocalSheetsHeader } from "@/lib/pipelines/local-sheets-source";
import { forgetSheetsObservation, rememberSheetsObservation } from "@/lib/pipelines/source-observation-memory";
import { boundSheetsSourceDraft } from "@/lib/pipelines/sheets-draft-binding";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const response = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const loopback = (request: NextRequest) => ["localhost", "127.0.0.1", "[::1]"].includes(request.nextUrl.hostname);
function failure(error: unknown) {
  if (error instanceof LocalSheetsError || error instanceof LocalPreviewError || error instanceof CommandProtocolError) return response({ error: error.message }, error.status);
  return response({ error: "Não foi possível ler o cabeçalho da planilha." }, 503);
}

export async function GET(request: NextRequest) {
  if (!await validateMasterAdmin(request)) return response({ error: "Acesso negado." }, 403);
  try {
    const tenantId = parseLocalPreviewTenant(request.nextUrl.searchParams.get("tenantId"));
    const config = loopback(request) ? localSheetsConfig(tenantId) : null;
    return response({ enabled: Boolean(config), sourceNames: config?.sourceNames ?? [], localOnly: true });
  } catch (error) { return failure(error); }
}

export async function POST(request: NextRequest) {
  if (!await validateMasterAdmin(request)) return response({ error: "Acesso negado." }, 403);
  try {
    if (!loopback(request)) throw new LocalSheetsError(403, "Cabeçalho disponível somente no Portal local.");
    assertCommandSameOrigin(request);
    const raw = await readCommandJson(request);
    const tenantId = parseLocalPreviewTenant(raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>).tenantId as string : null);
    const config = localSheetsConfig(tenantId);
    if (!config) throw new LocalSheetsError(503, "Leitura local da planilha desabilitada.");
    const input = normalizeLocalSheetsInput(raw, config);
    const release = acquireLocalPreview(tenantId);
    try {
      forgetSheetsObservation(input.tenantId, input.sourceName);
      const draft = await boundSheetsSourceDraft(input.tenantId, input.sourceName);
      const observed = await readLocalSheetsHeader(config, input);
      if (draft) rememberSheetsObservation(observed, config, draft);
      return response(observed);
    }
    finally { release(); }
  } catch (error) { return failure(error); }
}
