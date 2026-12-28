import { NextRequest, NextResponse } from "next/server";
import { validateMasterAdmin } from "@/lib/auth-helpers";
import { adminDb } from "@/lib/firebase-admin";
import { assertCommandSameOrigin, CommandProtocolError, readCommandJson } from "@/lib/pipelines/command-protocol";
import { acquireLocalPreview, parseLocalPreviewTenant, LocalPreviewError } from "@/lib/pipelines/local-api-preview";
import { LocalDriveError, localDriveConfig, matchingSavedDriveDraft, normalizeLocalDriveInput, readLocalDriveHeader } from "@/lib/pipelines/local-drive-source";
import { CONFIG_DRAFT_MAX_ITEMS, storedConfigDraft, type ConfigDraft } from "@/lib/pipelines/config-draft";
import { forgetDriveObservation, rememberDriveObservation } from "@/lib/pipelines/source-observation-memory";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const response = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const loopback = (request: NextRequest) => ["localhost", "127.0.0.1", "[::1]"].includes(request.nextUrl.hostname);

async function savedDraft(tenantId: string, sourceName: string,
  config: NonNullable<ReturnType<typeof localDriveConfig>>): Promise<ConfigDraft | null> {
  if (!adminDb) return null;
  const docs = await adminDb.collection("pipelineConfigDrafts").doc(tenantId).collection("items")
    .limit(CONFIG_DRAFT_MAX_ITEMS + 1).get();
  if (docs.size > CONFIG_DRAFT_MAX_ITEMS) return null;
  const drafts = docs.docs.flatMap((doc) => {
    try { return [storedConfigDraft(doc.id, doc.data())]; }
    catch { return []; }
  });
  return matchingSavedDriveDraft({ tenantId, sourceName }, config, drafts);
}

function failure(error: unknown) {
  if (error instanceof LocalDriveError) return response({ error: error.message, ...(error.errorCode ? { errorCode: error.errorCode } : {}) }, error.status);
  if (error instanceof LocalPreviewError || error instanceof CommandProtocolError) return response({ error: error.message }, error.status);
  return response({ error: "Não foi possível ler o cabeçalho do Drive." }, 503);
}

export async function GET(request: NextRequest) {
  if (!await validateMasterAdmin(request)) return response({ error: "Acesso negado." }, 403);
  try {
    const tenantId = parseLocalPreviewTenant(request.nextUrl.searchParams.get("tenantId"));
    const config = loopback(request) ? localDriveConfig(tenantId) : null;
    return response({ enabled: Boolean(config), sourceNames: config ? Object.keys(config.entries) : [], localOnly: true });
  } catch (error) { return failure(error); }
}

export async function POST(request: NextRequest) {
  if (!await validateMasterAdmin(request)) return response({ error: "Acesso negado." }, 403);
  try {
    if (!loopback(request)) throw new LocalDriveError(403, "Cabeçalho disponível somente no Portal local.");
    assertCommandSameOrigin(request);
    const raw = await readCommandJson(request);
    const tenantId = parseLocalPreviewTenant(raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>).tenantId as string : null);
    const config = localDriveConfig(tenantId);
    if (!config) throw new LocalDriveError(503, "Leitura local do Drive desabilitada.");
    const input = normalizeLocalDriveInput(raw, config);
    const release = acquireLocalPreview(tenantId);
    try {
      const draft = await savedDraft(input.tenantId, input.sourceName, config);
      // A releitura explícita deve revogar evidência antiga mesmo após share revogado/arquivo removido.
      if (draft) forgetDriveObservation(input.tenantId, input.sourceName);
      const observed = await readLocalDriveHeader(config, input);
      if (draft) rememberDriveObservation(observed, config, draft);
      return response(observed);
    } finally { release(); }
  } catch (error) { return failure(error); }
}
