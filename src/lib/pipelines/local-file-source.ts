import { existsSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { normalizeConfigDraft, type ConfigDraft, type ConfigDraftInput } from "./config-draft";
import { normalizeSourceObservation, type SourceObservation } from "./source-prevalidation";

export class LocalFileSourceError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
export type LocalFileEntry = { tenantId: string; sourceName: string; connectionRef: string; objectRef: string; fileRef: string; relativePath: string; delimiter: string };
export type LocalFileConfig = { root: string; python: string; worker: string; entries: LocalFileEntry[] };

const tenant = /^[A-Za-z0-9_-]{1,64}$/;
const safeRelative = /^[A-Za-z0-9_ .\\/-]{1,240}\.(?:csv|txt)$/i;
const name = /^[\p{L}\p{N} _.-]{1,100}$/u;

export function localFileConfig(tenantId: string, env: NodeJS.ProcessEnv = process.env): LocalFileConfig | null {
  if (!tenant.test(tenantId) || env.NODE_ENV !== "development" || env.PIPELINE_LOCAL_FILE_HEADER_ENABLED !== "yes") return null;
  const root = env.PIPELINE_LOCAL_FILE_ROOT, python = env.PIPELINE_LOCAL_FILE_PYTHON;
  if (!root || !python || !isAbsolute(root) || !isAbsolute(python)) return null;
  let entries: LocalFileEntry[];
  try {
    const raw: unknown = JSON.parse(env.PIPELINE_LOCAL_FILE_SOURCES ?? "[]");
    if (!Array.isArray(raw) || raw.length > 50) return null;
    entries = raw.map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("entry");
      const row = item as Record<string, unknown>;
      if (Object.keys(row).sort().join(",") !== "connectionRef,delimiter,fileRef,objectRef,relativePath,sourceName,tenantId"
          || typeof row.tenantId !== "string" || !tenant.test(row.tenantId)
          || typeof row.sourceName !== "string" || !name.test(row.sourceName)
          || typeof row.connectionRef !== "string" || !name.test(row.connectionRef)
          || typeof row.objectRef !== "string" || !name.test(row.objectRef)
          || typeof row.fileRef !== "string" || !name.test(row.fileRef)
          || typeof row.relativePath !== "string" || !safeRelative.test(row.relativePath)
          || row.relativePath.startsWith("/") || row.relativePath.startsWith("\\") || isAbsolute(row.relativePath)
          || row.relativePath.split(/[\\/]/).some((part) => part === "." || part === "..")
          || typeof row.delimiter !== "string" || ![";", ",", "\t", "|"].includes(row.delimiter)) throw new Error("entry");
      return row as LocalFileEntry;
    });
  } catch { return null; }
  const selected = entries.filter((item) => item.tenantId === tenantId);
  if (!selected.length || new Set(selected.map((item) => `${item.sourceName}\0${item.connectionRef}\0${item.objectRef}\0${item.fileRef}`)).size !== selected.length) return null;
  const worker = join(process.cwd(), "tools", "pipelines-agent", "source_header_probe.py");
  if (!existsSync(root) || !existsSync(python) || !existsSync(worker)) return null;
  return { root: resolve(root), python: resolve(python), worker, entries: selected };
}

export function selectLocalFile(value: unknown, config: LocalFileConfig): { draft: ConfigDraftInput; entry: LocalFileEntry } {
  const draft = normalizeConfigDraft(value);
  if (draft.kind !== "source" || draft.config.type !== "file" || typeof draft.config.fileRef !== "string") throw new LocalFileSourceError(400, "Fonte de arquivo inválida.");
  const matches = config.entries.filter((item) => item.tenantId === draft.tenantId && item.sourceName === draft.name
    && item.connectionRef === draft.config.connectionRef && item.objectRef === draft.config.objectRef
    && item.fileRef === draft.config.fileRef);
  if (matches.length !== 1) throw new LocalFileSourceError(403, "Fonte local não autorizada.");
  if ((draft.config.delimiter ?? ";") !== matches[0].delimiter)
    throw new LocalFileSourceError(403, "Delimitador diferente da fonte local autorizada.");
  return { draft, entry: matches[0] };
}

/** A local header may be associated with the general validation only for one saved draft. */
export function matchingSavedFileDraft(input: ConfigDraftInput, drafts: ConfigDraft[]): ConfigDraft | null {
  const matches = drafts.filter((draft) => draft.tenantId === input.tenantId && draft.kind === "source"
    && draft.config.type === "file" && draft.name === input.name
    && JSON.stringify(draft.config) === JSON.stringify(input.config));
  return matches.length === 1 ? matches[0] : null;
}

export function validateLocalFileResult(value: unknown, tenantId: string, sourceName: string, now = Date.now()): SourceObservation {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new LocalFileSourceError(502, "Resposta inválida do leitor local.");
  const row = value as Record<string, unknown>;
  if (Object.keys(row).sort().join(",") !== "observation,status" || row.status !== "ok") throw new LocalFileSourceError(502, "Resposta inválida do leitor local.");
  if (!row.observation || typeof row.observation !== "object" || Array.isArray(row.observation)) throw new LocalFileSourceError(502, "Observação local inválida.");
  const raw = row.observation as Record<string, unknown>;
  let observation: SourceObservation;
  try { observation = normalizeSourceObservation(raw); }
  catch { throw new LocalFileSourceError(502, "Observação local inválida."); }
  if (!observation.fields.length) throw new LocalFileSourceError(502, "Observação local inválida.");
  if (observation.tenantId !== tenantId || observation.sourceName !== sourceName || observation.sourceType !== "file"
      || observation.evidence !== "file_header" || observation.complete || Math.abs(now - Date.parse(observation.capturedAt)) > 60_000) throw new LocalFileSourceError(502, "Observação local inválida.");
  return observation;
}
