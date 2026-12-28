import { NextRequest, NextResponse } from "next/server";
import { validateMasterAdmin } from "@/lib/auth-helpers";
import { adminDb } from "@/lib/firebase-admin";
import { assertFlowSameOrigin, FlowRequestError, readFlowJson } from "@/lib/pipelines/flow-http";
import { CONFIG_DRAFT_MAX_ITEMS, ConfigDraftError, storedConfigDraft, type ConfigDraft, type ConfigDraftInput } from "@/lib/pipelines/config-draft";
import { LocalSqlMetadataError, localSqlMetadataConfig, parseSqlSourceDraft, readLocalSqlMetadata } from "@/lib/pipelines/local-sql-metadata";
import { runSqlSourceRead, SqlSourceReadBusyError } from "@/lib/pipelines/source-observation-memory";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
function response(body: unknown, status = 200) { return NextResponse.json(body, { status, headers }); }
function localHost(request: NextRequest): boolean { return ["localhost", "127.0.0.1", "[::1]"].includes(request.nextUrl.hostname); }
const nameKey = (value: string) => value.trim().normalize("NFKC").toLocaleLowerCase("pt-BR");
async function boundSqlDraft(input: ConfigDraftInput): Promise<ConfigDraft | null> {
  if (!adminDb) return null;
  const docs = await adminDb.collection("pipelineConfigDrafts").doc(input.tenantId).collection("items")
    .limit(CONFIG_DRAFT_MAX_ITEMS + 1).get();
  if (docs.size > CONFIG_DRAFT_MAX_ITEMS) return null;
  const matches = docs.docs.flatMap((doc) => {
    try {
      const draft = storedConfigDraft(doc.id, doc.data());
      return draft.tenantId === input.tenantId && draft.kind === "source" && draft.config.type === "database"
        && nameKey(draft.name) === nameKey(input.name) && JSON.stringify(draft.config) === JSON.stringify(input.config)
        ? [draft] : [];
    } catch { return []; }
  });
  return matches.length === 1 ? matches[0] : null;
}
function failure(error: unknown) {
  if (error instanceof SqlSourceReadBusyError) return response({ error: "Já existe uma leitura SQL em andamento para este cliente." }, 409);
  if (error instanceof LocalSqlMetadataError || error instanceof FlowRequestError || error instanceof ConfigDraftError) return response({ error: error.message }, error.status);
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
    const raw = await readFlowJson(request);
    const input = parseSqlSourceDraft(raw);
    const draft = await boundSqlDraft(input);
    const result = await runSqlSourceRead(input.tenantId, configured, draft,
      () => readLocalSqlMetadata(raw, configured));
    return response({ observation: result.observation, table: result.table, columns: result.columns });
  } catch (error) { return failure(error); }
}
