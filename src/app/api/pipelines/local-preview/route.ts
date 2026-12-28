import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { NextRequest, NextResponse } from "next/server";
import { validateMasterAdmin } from "@/lib/auth-helpers";
import { assertCommandSameOrigin, CommandProtocolError, readCommandJson } from "@/lib/pipelines/command-protocol";
import { LocalPreviewError, acquireLocalPreview, localPreviewConfig, normalizeLocalPreviewInput, parseLocalPreviewTenant, validateLocalPreviewResult } from "@/lib/pipelines/local-api-preview";
import { localRefreshEnabled, requestLocalOAuthRefresh } from "@/lib/pipelines/local-oauth-refresh";

export const runtime = "nodejs";
const run = promisify(execFile);
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

function response(body: unknown, status = 200) { return NextResponse.json(body, { status, headers }); }
function localHost(request: NextRequest): boolean { return ["localhost", "127.0.0.1", "[::1]"].includes(request.nextUrl.hostname); }
function failure(error: unknown) {
  if (error instanceof LocalPreviewError) return response({ error: error.message }, error.status);
  if (error instanceof CommandProtocolError) return response({ error: error.message }, error.status);
  return response({ error: "Não foi possível preparar a prévia local." }, 503);
}

export async function GET(request: NextRequest) {
  if (!await validateMasterAdmin(request)) return response({ error: "Acesso negado." }, 403);
  try {
    const tenantId = parseLocalPreviewTenant(request.nextUrl.searchParams.get("tenantId"));
    const config = localHost(request) ? localPreviewConfig(tenantId) : null;
    return response({ enabled: Boolean(config), allowedJobs: config?.allowedJobs ?? [], localOnly: true });
  } catch (error) { return failure(error); }
}

export async function POST(request: NextRequest) {
  if (!await validateMasterAdmin(request)) return response({ error: "Acesso negado." }, 403);
  try {
    if (!localHost(request)) throw new LocalPreviewError(403, "Prévia disponível somente no Portal local.");
    assertCommandSameOrigin(request);
    const raw = await readCommandJson(request);
    const tenantId = parseLocalPreviewTenant(raw && typeof raw === "object" && !Array.isArray(raw) ? String((raw as Record<string, unknown>).tenantId ?? "") : null);
    const config = localPreviewConfig(tenantId);
    if (!config) throw new LocalPreviewError(503, "Prévia local desabilitada para este cliente.");
    const input = normalizeLocalPreviewInput(raw, config);
    if (input.tenantId !== tenantId) throw new LocalPreviewError(400, "Cliente inválido.");
    const release = acquireLocalPreview(tenantId);
    try {
    const childEnv: NodeJS.ProcessEnv = {
      NODE_ENV: "development",
      PATH: process.env.PATH,
      Path: process.env.Path,
      SystemRoot: process.env.SystemRoot,
      SYSTEMROOT: process.env.SYSTEMROOT,
      TEMP: process.env.TEMP,
      TMP: process.env.TMP,
      USERPROFILE: process.env.USERPROFILE,
      APPDATA: process.env.APPDATA,
      LOCALAPPDATA: process.env.LOCALAPPDATA,
      PYTHONDONTWRITEBYTECODE: "1",
      PYTHONNOUSERSITE: "1",
      PYTHONIOENCODING: "utf-8",
      PIPELINE_PREVIEW_ALLOWED_HOSTS: process.env.PIPELINE_PREVIEW_ALLOWED_HOSTS,
    };
    let stdout: string;
    try {
      const result = await run(config.python, [config.worker, "--root", config.root, "--tenant", tenantId, "--job", input.jobName, "--rows", String(input.rows), "--mode", input.mode], {
        cwd: process.cwd(), env: childEnv, windowsHide: true, timeout: 60_000, maxBuffer: 512 * 1024, encoding: "utf8",
      });
      stdout = result.stdout;
    } catch {
      return response({ error: "A prévia não terminou. Confira a API e tente novamente.", errorCode: "preview_worker_failed" }, 502);
    }
    let output: unknown;
    try { output = JSON.parse(stdout); }
    catch { return response({ error: "Resposta inválida do agente de prévia.", errorCode: "invalid_worker_response" }, 502); }
    if (!output || typeof output !== "object" || Array.isArray(output)) return response({ error: "Resposta inválida do agente de prévia." }, 502);
    const data = output as Record<string, unknown>;
    if (data.status === "error" && typeof data.errorCode === "string" && /^[A-Z_]{1,50}$/.test(data.errorCode)) {
      if (data.errorCode === "AUTH_EXPIRED" && localRefreshEnabled()) {
        const code = await requestLocalOAuthRefresh({
          python: config.python, root: config.root, tenantId, jobName: input.jobName,
          worker: join(process.cwd(), "tools", "pipelines-agent", "local_oauth_refresh.py"),
          env: childEnv,
        });
        return response({ error: "A autenticação local precisa ser renovada antes desta amostra.", errorCode: code }, 422);
      }
      return response({ error: "Não foi possível consultar esta API ou montar a amostra.", errorCode: data.errorCode }, 422);
    }
    return response(validateLocalPreviewResult(data, input));
    } finally { release(); }
  } catch (error) { return failure(error); }
}
