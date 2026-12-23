import { spawn } from "node:child_process";
import { NextRequest, NextResponse } from "next/server";
import { validateMasterAdmin } from "@/lib/auth-helpers";
import { assertCommandSameOrigin, CommandProtocolError } from "@/lib/pipelines/command-protocol";
import { acquireLocalPreview, LocalPreviewError, parseLocalPreviewTenant, validateLocalPreviewResult } from "@/lib/pipelines/local-api-preview";
import { localDraftPreviewConfig, normalizeDraftPreviewInput } from "@/lib/pipelines/local-draft-preview";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const MAX_BODY = 16 * 1024;
const MAX_OUTPUT = 512 * 1024;

function response(body: unknown, status = 200) { return NextResponse.json(body, { status, headers }); }
function localHost(request: NextRequest): boolean { return ["localhost", "127.0.0.1", "[::1]"].includes(request.nextUrl.hostname); }
function failure(error: unknown) {
  if (error instanceof LocalPreviewError || error instanceof CommandProtocolError) return response({ error: error.message }, error.status);
  return response({ error: "Não foi possível preparar a prévia da API." }, 503);
}

async function readJson(request: Request): Promise<unknown> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) throw new LocalPreviewError(415, "Content-Type inválido.");
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY) throw new LocalPreviewError(413, "Configuração de prévia muito grande.");
  const reader = request.body?.getReader();
  if (!reader) throw new LocalPreviewError(400, "Corpo vazio.");
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > MAX_BODY) { await reader.cancel(); throw new LocalPreviewError(413, "Configuração de prévia muito grande."); }
    chunks.push(value);
  }
  if (!length) throw new LocalPreviewError(400, "Corpo vazio.");
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))); }
  catch { throw new LocalPreviewError(400, "JSON inválido."); }
}

function runWorker(python: string, worker: string, root: string, tenantId: string, mode: string,
                   rows: number, config: unknown): Promise<string> {
  return new Promise((resolve, reject) => {
    const childEnv: NodeJS.ProcessEnv = {
      NODE_ENV: "development", PATH: process.env.PATH, Path: process.env.Path,
      SystemRoot: process.env.SystemRoot, SYSTEMROOT: process.env.SYSTEMROOT,
      TEMP: process.env.TEMP, TMP: process.env.TMP, USERPROFILE: process.env.USERPROFILE,
      APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA,
      PYTHONDONTWRITEBYTECODE: "1", PYTHONNOUSERSITE: "1",
      PIPELINE_PREVIEW_ALLOWED_HOSTS: process.env.PIPELINE_PREVIEW_ALLOWED_HOSTS,
    };
    const child = spawn(python, [worker, "--root", root, "--tenant", tenantId,
      "--config-stdin", "--rows", String(rows), "--mode", mode], {
      cwd: process.cwd(), env: childEnv, windowsHide: true, shell: false, stdio: ["pipe", "pipe", "ignore"],
    });
    const chunks: Buffer[] = [];
    let size = 0, settled = false;
    const fail = () => { if (!settled) { settled = true; child.kill(); reject(new Error("preview_worker_failed")); } };
    const timeout = setTimeout(fail, 60_000);
    child.on("error", fail);
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_OUTPUT) fail();
      else chunks.push(chunk);
    });
    child.on("close", (code) => {
      clearTimeout(timeout);
      if (settled) return;
      settled = true;
      if (code !== 0) reject(new Error("preview_worker_failed"));
      else resolve(Buffer.concat(chunks).toString("utf8"));
    });
    child.stdin.on("error", fail);
    child.stdin.end(JSON.stringify(config));
  });
}

export async function GET(request: NextRequest) {
  if (!await validateMasterAdmin(request)) return response({ error: "Acesso negado." }, 403);
  try {
    const tenantId = parseLocalPreviewTenant(request.nextUrl.searchParams.get("tenantId"));
    return response({ enabled: localHost(request) && Boolean(localDraftPreviewConfig(tenantId)), localOnly: true });
  } catch (error) { return failure(error); }
}

export async function POST(request: NextRequest) {
  if (!await validateMasterAdmin(request)) return response({ error: "Acesso negado." }, 403);
  try {
    if (!localHost(request)) throw new LocalPreviewError(403, "Prévia disponível somente no Portal local.");
    assertCommandSameOrigin(request);
    const input = normalizeDraftPreviewInput(await readJson(request));
    const local = localDraftPreviewConfig(input.tenantId);
    if (!local) throw new LocalPreviewError(503, "Prévia local desabilitada para este cliente.");
    const release = acquireLocalPreview(input.tenantId);
    try {
      let output: unknown;
      try {
        output = JSON.parse(await runWorker(local.python, local.worker, local.root,
          input.tenantId, input.mode, input.rows, input.config));
      } catch { return response({ error: "A prévia não terminou. Confira a API e tente novamente.", errorCode: "preview_worker_failed" }, 502); }
      if (!output || typeof output !== "object" || Array.isArray(output)) return response({ error: "Resposta inválida do agente de prévia." }, 502);
      const data = output as Record<string, unknown>;
      if (data.status === "error" && typeof data.errorCode === "string" && /^[A-Z_]{1,50}$/.test(data.errorCode)) {
        return response({ error: "Não foi possível consultar esta API ou montar a amostra.", errorCode: data.errorCode }, 422);
      }
      return response(validateLocalPreviewResult(data, { tenantId: input.tenantId, mode: input.mode,
        rows: input.rows, jobName: input.config.jobName }));
    } finally { release(); }
  } catch (error) { return failure(error); }
}
