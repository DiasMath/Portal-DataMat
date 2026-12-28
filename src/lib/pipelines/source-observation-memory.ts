import { createHash, createHmac, randomBytes } from "node:crypto";
import type { LocalSheetsConfig } from "./local-sheets-source";
import type { LocalSqlMetadataConfig } from "./local-sql-metadata";
import { selectLocalFile, type LocalFileConfig } from "./local-file-source";
import { matchingSavedDriveDraft, type LocalDriveConfig } from "./local-drive-source";
import type { ConfigDraft } from "./config-draft";
import { normalizeSourceObservation, type SourceObservation } from "./source-prevalidation";

const TTL_MS = 15 * 60_000;
const MAX_ENTRIES = 50;
type Entry = { observation: SourceObservation; identity: string; draftId: string; revision: number; draftConfig: string; expiresAt: number };
type Store = Map<string, Entry>;
const host = globalThis as typeof globalThis & { __pipelineSourceObservations?: Store };
const store = () => host.__pipelineSourceObservations ??= new Map<string, Entry>();
const sqlIdentityKey = randomBytes(32);
const sqlActiveHost = globalThis as typeof globalThis & { __pipelineSqlReads?: Set<string> };
const activeSqlReads = () => sqlActiveHost.__pipelineSqlReads ??= new Set<string>();
const entryKey = (tenantId: string, sourceType: SourceObservation["sourceType"], sourceName: string) => `${tenantId}\0${sourceType}\0${sourceName}`;
const nameKey = (value: string) => value.trim().normalize("NFKC").toLocaleLowerCase("pt-BR");
const draftConfig = (draft: ConfigDraft) => createHash("sha256").update(JSON.stringify(draft.config)).digest("hex");

function identity(config: LocalSheetsConfig, sourceName: string): string {
  return createHash("sha256").update(config.root).update("\0").update(config.allowlist).update("\0").update(sourceName).digest("hex");
}
function sqlIdentity(config: LocalSqlMetadataConfig): string {
  const env = config.env;
  return createHmac("sha256", sqlIdentityKey).update(env.PIPELINE_SQL_SOURCE_ALLOWLIST ?? "").update("\0")
    .update(env.PIPELINE_SQL_SOURCE_RO_HOST ?? "").update("\0")
    .update(env.PIPELINE_SQL_SOURCE_RO_PORT ?? "").update("\0")
    .update(env.PIPELINE_SQL_SOURCE_RO_USER ?? "").update("\0")
    .update(env.PIPELINE_SQL_SOURCE_RO_SSL_CA ?? "").update("\0")
    .update(env.PIPELINE_SQL_SOURCE_RO_PASSWORD ?? "").digest("hex");
}

function fileIdentity(config: LocalFileConfig, sourceName: string): string {
  const entries = config.entries.filter((entry) => entry.sourceName === sourceName);
  return createHash("sha256").update(JSON.stringify({ root: config.root, entries })).digest("hex");
}

function driveIdentity(config: LocalDriveConfig, sourceName: string): string {
  return createHash("sha256").update(JSON.stringify({ root: config.root, entry: config.entries[sourceName],
    credentialVersion: config.credentialVersion })).digest("hex");
}

function matchesFileDraft(draft: ConfigDraft, config: LocalFileConfig): boolean {
  try {
    selectLocalFile({ tenantId: draft.tenantId, kind: draft.kind, name: draft.name, config: draft.config }, config);
    return true;
  } catch { return false; }
}

/** Process-local lock; the SQL reader is enabled only on the local dev server. */
export function acquireSqlSourceRead(tenantId: string): (() => void) | null {
  const active = activeSqlReads();
  if (active.has(tenantId)) return null;
  active.add(tenantId);
  return () => { active.delete(tenantId); };
}
export class SqlSourceReadBusyError extends Error {}

export async function runSqlSourceRead<T extends { observation: SourceObservation }>(tenantId: string,
  config: LocalSqlMetadataConfig, draft: ConfigDraft | null, read: () => Promise<T>): Promise<T> {
  const release = acquireSqlSourceRead(tenantId);
  if (!release) throw new SqlSourceReadBusyError();
  try {
    const result = await read();
    if (draft) rememberSqlObservation(result.observation, config, draft);
    return result;
  } finally { release(); }
}

function prune(now: number) {
  const entries = store();
  for (const [key, entry] of entries) if (entry.expiresAt <= now) entries.delete(key);
  while (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value as string);
}

/** Stores only bounded field names from a successful, authorized local Sheets read. */
export function rememberSheetsObservation(value: SourceObservation, config: LocalSheetsConfig, draft: ConfigDraft, now = Date.now()) {
  const observation = normalizeSourceObservation({
    schemaVersion: value.schemaVersion, tenantId: value.tenantId, sourceName: value.sourceName,
    sourceType: value.sourceType, evidence: value.evidence, capturedAt: value.capturedAt,
    fields: value.fields, complete: value.complete,
  });
  if (observation.sourceType !== "google_sheets" || observation.evidence !== "sheets_header" || observation.complete
      || observation.fields.length > 50 || !config.sourceNames.includes(observation.sourceName)
      || draft.tenantId !== observation.tenantId || draft.kind !== "source" || draft.config.type !== "google_sheets"
      || nameKey(draft.name) !== nameKey(observation.sourceName)
      || now - Date.parse(observation.capturedAt) < -300_000 || now - Date.parse(observation.capturedAt) > 60_000) {
    throw new Error("invalid_local_sheets_observation");
  }
  const entries = store();
  entries.set(entryKey(observation.tenantId, "google_sheets", observation.sourceName), {
    observation, identity: identity(config, observation.sourceName), draftId: draft.id,
    revision: draft.revision, draftConfig: draftConfig(draft), expiresAt: now + TTL_MS,
  });
  prune(now);
}

export function forgetSheetsObservation(tenantId: string, sourceName: string) {
  store().delete(entryKey(tenantId, "google_sheets", sourceName));
}

export function recentSheetsObservations(tenantId: string, config: LocalSheetsConfig | null, drafts: ConfigDraft[],
  now = Date.now()): SourceObservation[] {
  prune(now);
  if (!config) return [];
  const output: SourceObservation[] = [];
  for (const sourceName of config.sourceNames) {
    const entry = store().get(entryKey(tenantId, "google_sheets", sourceName));
    if (!entry) continue;
    const matches = drafts.filter((draft) => draft.tenantId === tenantId && draft.kind === "source"
      && draft.config.type === "google_sheets" && nameKey(draft.name) === nameKey(sourceName));
    if (entry.identity !== identity(config, sourceName) || matches.length !== 1 || matches[0].id !== entry.draftId
        || matches[0].revision !== entry.revision || draftConfig(matches[0]) !== entry.draftConfig) {
      forgetSheetsObservation(tenantId, sourceName); continue;
    }
    output.push(entry.observation);
  }
  return output;
}

/** SQL metadata is cached only after a successful explicit read of an allowlisted table. */
export function rememberSqlObservation(value: SourceObservation, config: LocalSqlMetadataConfig,
  draft: ConfigDraft, now = Date.now()) {
  const observation = normalizeSourceObservation(value);
  if (observation.sourceType !== "database" || observation.evidence !== "sql_table_metadata" || observation.complete
      || observation.fields.length > 100 || draft.tenantId !== observation.tenantId
      || draft.kind !== "source" || draft.config.type !== "database"
      || nameKey(draft.name) !== nameKey(observation.sourceName)
      || now - Date.parse(observation.capturedAt) < -300_000 || now - Date.parse(observation.capturedAt) > 60_000) {
    throw new Error("invalid_local_sql_observation");
  }
  const entries = store();
  entries.set(entryKey(observation.tenantId, "database", observation.sourceName), {
    observation, identity: sqlIdentity(config), draftId: draft.id,
    revision: draft.revision, draftConfig: draftConfig(draft), expiresAt: now + TTL_MS,
  });
  prune(now);
}

export function forgetSqlObservation(tenantId: string, sourceName: string) {
  store().delete(entryKey(tenantId, "database", sourceName));
}

export function recentSqlObservations(tenantId: string, config: LocalSqlMetadataConfig | null,
  drafts: ConfigDraft[], now = Date.now()): SourceObservation[] {
  prune(now);
  if (!config) return [];
  const output: SourceObservation[] = [];
  for (const [key, entry] of store()) {
    const observation = entry.observation;
    if (observation.tenantId !== tenantId || observation.sourceType !== "database") continue;
    const matches = drafts.filter((draft) => draft.tenantId === tenantId && draft.kind === "source"
      && draft.config.type === "database" && nameKey(draft.name) === nameKey(observation.sourceName));
    if (entry.identity !== sqlIdentity(config) || matches.length !== 1 || matches[0].id !== entry.draftId
        || matches[0].revision !== entry.revision || draftConfig(matches[0]) !== entry.draftConfig) {
      store().delete(key); continue;
    }
    output.push(observation);
  }
  return output;
}

/** A successful explicit CSV/TXT header read stores field names only, never file data. */
export function rememberFileObservation(value: SourceObservation, config: LocalFileConfig,
  draft: ConfigDraft, now = Date.now()) {
  const observation = normalizeSourceObservation(value);
  if (observation.sourceType !== "file" || observation.evidence !== "file_header" || observation.complete
      || !observation.fields.length || observation.fields.length > 100
      || draft.tenantId !== observation.tenantId || draft.kind !== "source" || draft.config.type !== "file"
      || draft.name !== observation.sourceName || !matchesFileDraft(draft, config)
      || now - Date.parse(observation.capturedAt) < -300_000 || now - Date.parse(observation.capturedAt) > 60_000) {
    throw new Error("invalid_local_file_observation");
  }
  store().set(entryKey(observation.tenantId, "file", observation.sourceName), {
    observation, identity: fileIdentity(config, observation.sourceName), draftId: draft.id,
    revision: draft.revision, draftConfig: draftConfig(draft), expiresAt: now + TTL_MS,
  });
  prune(now);
}

export function forgetFileObservation(tenantId: string, sourceName: string) {
  store().delete(entryKey(tenantId, "file", sourceName));
}

export function recentFileObservations(tenantId: string, config: LocalFileConfig | null,
  drafts: ConfigDraft[], now = Date.now()): SourceObservation[] {
  prune(now);
  if (!config) return [];
  const output: SourceObservation[] = [];
  for (const [key, entry] of store()) {
    const observation = entry.observation;
    if (observation.tenantId !== tenantId || observation.sourceType !== "file") continue;
    const matches = drafts.filter((draft) => draft.tenantId === tenantId && draft.kind === "source"
      && draft.config.type === "file" && draft.name === observation.sourceName);
    if (entry.identity !== fileIdentity(config, observation.sourceName) || matches.length !== 1
        || matches[0].id !== entry.draftId || matches[0].revision !== entry.revision
        || draftConfig(matches[0]) !== entry.draftConfig || !matchesFileDraft(matches[0], config)) {
      store().delete(key); continue;
    }
    output.push(observation);
  }
  return output;
}

/** Only metadata from an explicit, allowlisted native Drive Sheet read is retained. */
export function rememberDriveObservation(value: SourceObservation, config: LocalDriveConfig,
  draft: ConfigDraft, now = Date.now()) {
  const observation = normalizeSourceObservation(value);
  if (observation.sourceType !== "google_drive" || observation.evidence !== "drive_header" || observation.complete
      || !observation.fields.length || observation.fields.length > 50
      || draft.tenantId !== observation.tenantId || draft.name !== observation.sourceName
      || matchingSavedDriveDraft({ tenantId: draft.tenantId, sourceName: draft.name }, config, [draft])?.id !== draft.id
      || now - Date.parse(observation.capturedAt) < -300_000 || now - Date.parse(observation.capturedAt) > 60_000)
    throw new Error("invalid_local_drive_observation");
  store().set(entryKey(observation.tenantId, "google_drive", observation.sourceName), {
    observation, identity: driveIdentity(config, observation.sourceName), draftId: draft.id,
    revision: draft.revision, draftConfig: draftConfig(draft), expiresAt: now + TTL_MS,
  });
  prune(now);
}

export function forgetDriveObservation(tenantId: string, sourceName: string) {
  store().delete(entryKey(tenantId, "google_drive", sourceName));
}

export function recentDriveObservations(tenantId: string, config: LocalDriveConfig | null,
  drafts: ConfigDraft[], now = Date.now()): SourceObservation[] {
  prune(now);
  if (!config) return [];
  const output: SourceObservation[] = [];
  for (const [key, cached] of store()) {
    const observation = cached.observation;
    if (observation.tenantId !== tenantId || observation.sourceType !== "google_drive") continue;
    const draft = matchingSavedDriveDraft({ tenantId, sourceName: observation.sourceName }, config, drafts);
    if (!draft || cached.identity !== driveIdentity(config, observation.sourceName) || draft.id !== cached.draftId
        || draft.revision !== cached.revision || draftConfig(draft) !== cached.draftConfig) {
      store().delete(key); continue;
    }
    output.push(observation);
  }
  return output;
}
