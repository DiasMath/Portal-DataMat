import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { NextRequest, NextResponse } from "next/server";
import { validateMasterAdmin } from "@/lib/auth-helpers";
import { adminDb } from "@/lib/firebase-admin";
import { CONFIG_DRAFT_MAX_ITEMS, ConfigDraftError, storedConfigDraft, type ConfigDraft, type ConfigDraftInput } from "@/lib/pipelines/config-draft";
import { assertCommandSameOrigin, CommandProtocolError } from "@/lib/pipelines/command-protocol";
import { LocalFileSourceError, localFileConfig, matchingSavedFileDraft, selectLocalFile, validateLocalFileResult } from "@/lib/pipelines/local-file-source";
import { rememberFileObservation } from "@/lib/pipelines/source-observation-memory";

export const runtime = "nodejs";
const run = promisify(execFile);
const noStore = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const active = new Set<string>();
async function boundFileDraft(input: ConfigDraftInput): Promise<ConfigDraft | null> {
  if (!adminDb) return null;
  const docs = await adminDb.collection("pipelineConfigDrafts").doc(input.tenantId).collection("items")
    .limit(CONFIG_DRAFT_MAX_ITEMS + 1).get();
  if (docs.size > CONFIG_DRAFT_MAX_ITEMS) return null;
  const drafts = docs.docs.flatMap((doc) => {
    try {
      return [storedConfigDraft(doc.id, doc.data())];
    } catch { return []; }
  });
  return matchingSavedFileDraft(input, drafts);
}
function response(body: unknown, status = 200) { return NextResponse.json(body, { status, headers: noStore }); }
function localHost(request: NextRequest) { return ["localhost", "127.0.0.1", "[::1]"].includes(request.nextUrl.hostname); }
function failure(error: unknown) {
  if (error instanceof LocalFileSourceError || error instanceof ConfigDraftError || error instanceof CommandProtocolError) return response({ error: error.message }, error.status);
  return response({ error: "Não foi possível ler o cabeçalho da fonte local." }, 503);
}
function tenantId(request: NextRequest): string {
  const value = request.nextUrl.searchParams.get("tenantId");
  if (!value || !/^[A-Za-z0-9_-]{1,64}$/.test(value)) throw new LocalFileSourceError(400, "Cliente inválido.");
  return value;
}

async function readBody(request: NextRequest): Promise<unknown> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) throw new LocalFileSourceError(415, "Content-Type inválido.");
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > 4096) throw new LocalFileSourceError(413, "Rascunho muito grande.");
  const reader = request.body?.getReader();
  if (!reader) throw new LocalFileSourceError(400, "Corpo vazio.");
  const chunks: Uint8Array[] = []; let bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 4096) { await reader.cancel(); throw new LocalFileSourceError(413, "Rascunho muito grande."); }
    chunks.push(value);
  }
  if (!bytes) throw new LocalFileSourceError(400, "Corpo vazio.");
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))); }
  catch { throw new LocalFileSourceError(400, "JSON inválido."); }
}

export async function GET(request: NextRequest) {
  if (!await validateMasterAdmin(request)) return response({ error: "Acesso negado." }, 403);
  try {
    const id = tenantId(request);
    return response({ enabled: localHost(request) && Boolean(localFileConfig(id)), localOnly: true });
  } catch (error) { return failure(error); }
}

export async function POST(request: NextRequest) {
  if (!await validateMasterAdmin(request)) return response({ error: "Acesso negado." }, 403);
  try {
    if (!localHost(request)) throw new LocalFileSourceError(403, "Leitura disponível somente no Portal local.");
    assertCommandSameOrigin(request);
    const raw = await readBody(request);
    const parsed = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
    if (!parsed || typeof parsed.tenantId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(parsed.tenantId)) throw new LocalFileSourceError(400, "Cliente inválido.");
    const config = localFileConfig(parsed.tenantId);
    if (!config) throw new LocalFileSourceError(503, "Leitura local desabilitada para este cliente.");
    const { draft, entry } = selectLocalFile(raw, config);
    const lock = `${draft.tenantId}\0${draft.name}`;
    if (active.has(lock)) throw new LocalFileSourceError(409, "Leitura já em andamento para esta fonte.");
    active.add(lock);
    try {
      const savedDraft = await boundFileDraft(draft);
      let stdout: string;
      try {
        const result = await run(config.python, [config.worker, "--root", config.root, "--relative-path", entry.relativePath,
          "--tenant", draft.tenantId, "--source-name", draft.name, "--delimiter", entry.delimiter], {
          cwd: process.cwd(), windowsHide: true, shell: false, timeout: 10_000, maxBuffer: 16 * 1024,
          encoding: "utf8", env: { NODE_ENV: "development", SystemRoot: process.env.SystemRoot, SYSTEMROOT: process.env.SYSTEMROOT,
            PATH: process.env.PATH, Path: process.env.Path, PYTHONDONTWRITEBYTECODE: "1", PYTHONNOUSERSITE: "1", PYTHONIOENCODING: "utf-8" },
        });
        stdout = result.stdout;
      } catch { return response({ error: "Não foi possível ler o cabeçalho local.", errorCode: "source_header_failed" }, 502); }
      let output: unknown;
      try { output = JSON.parse(stdout); } catch { throw new LocalFileSourceError(502, "Resposta inválida do leitor local."); }
      if (output && typeof output === "object" && !Array.isArray(output) && (output as Record<string, unknown>).status === "error") {
        const code = (output as Record<string, unknown>).errorCode;
        return response({ error: "Cabeçalho indisponível ou fora do formato permitido.", errorCode: typeof code === "string" && /^[A-Z_]{1,50}$/.test(code) ? code : "SOURCE_UNAVAILABLE" }, 422);
      }
      const observation = validateLocalFileResult(output, draft.tenantId, draft.name);
      if (savedDraft) rememberFileObservation(observation, config, savedDraft);
      return response({ observation });
    } finally { active.delete(lock); }
  } catch (error) { return failure(error); }
}
