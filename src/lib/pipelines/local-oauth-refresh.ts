import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";

export type RefreshCode = "AUTH_REFRESH_PENDING" | "AUTH_REFRESH_READY" |
  "AUTH_REAUTH_REQUIRED" | "AUTH_REFRESH_FAILED";
type Entry = { directory: string; pid?: number; failed?: boolean };
const entries = new Map<string, Entry>();
const resultCodes = new Set<RefreshCode>(["AUTH_REFRESH_PENDING", "AUTH_REFRESH_READY", "AUTH_REAUTH_REQUIRED", "AUTH_REFRESH_FAILED"]);

export function localRefreshEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return process.platform === "win32" && env.NODE_ENV !== "production" &&
    env.PIPELINE_LOCAL_OAUTH_REFRESH_ENABLED === "yes";
}

function cleanup(directory: string): void {
  const temp = resolve(tmpdir()) + sep;
  const target = resolve(directory);
  if (target.startsWith(temp) && target.slice(temp.length).match(/^datamat-pipeline-oauth-[A-Za-z0-9_-]+$/)) {
    rmSync(target, { recursive: true, force: true });
  }
}

function readResult(entry: Entry): RefreshCode | null {
  const path = join(entry.directory, "result.json");
  if (!existsSync(path)) return null;
  try {
    if (statSync(path).size > 128) return "AUTH_REFRESH_FAILED";
    const value = JSON.parse(readFileSync(path, "utf8")) as { code?: string };
    return resultCodes.has(value.code as RefreshCode) ? value.code as RefreshCode : "AUTH_REFRESH_FAILED";
  } catch {
    return "AUTH_REFRESH_FAILED";
  }
}

function running(entry: Entry): boolean {
  if (entry.failed || !entry.pid) return false;
  try { process.kill(entry.pid, 0); return true; }
  catch { return false; }
}

function state(key: string): RefreshCode | null {
  const entry = entries.get(key);
  if (!entry) return null;
  const code = readResult(entry);
  if (code) {
    entries.delete(key);
    cleanup(entry.directory);
    return code;
  }
  if (!running(entry)) {
    entries.delete(key);
    cleanup(entry.directory);
    return "AUTH_REFRESH_FAILED";
  }
  return "AUTH_REFRESH_PENDING";
}

export async function requestLocalOAuthRefresh(input: {
  python: string; root: string; tenantId: string; jobName: string; worker: string;
  env: NodeJS.ProcessEnv;
}): Promise<RefreshCode> {
  const key = `${input.root}\0${input.tenantId}`;
  const current = state(key);
  if (current) return current;
  const directory = mkdtempSync(join(tmpdir(), "datamat-pipeline-oauth-"));
  const entry: Entry = { directory };
  entries.set(key, entry);
  try {
    const child = spawn(input.python, [input.worker, "--root", input.root,
      "--tenant", input.tenantId, "--job", input.jobName, "--state-dir", directory], {
      cwd: process.cwd(), env: input.env, detached: true, windowsHide: true,
      shell: false, stdio: "ignore",
    });
    entry.pid = child.pid;
    child.on("error", () => { entry.failed = true; });
    child.on("exit", () => {
      const timer = setTimeout(() => {
        if (entries.get(key) === entry) {
          entries.delete(key);
          cleanup(entry.directory);
        }
      }, 60_000);
      timer.unref();
    });
    child.unref();
  } catch {
    entry.failed = true;
  }
  for (let attempt = 0; attempt < 10; attempt++) {
    await new Promise((done) => setTimeout(done, 200));
    const result = state(key);
    if (result !== "AUTH_REFRESH_PENDING") return result ?? "AUTH_REFRESH_FAILED";
  }
  return "AUTH_REFRESH_PENDING";
}
