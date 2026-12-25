import { createHash } from "node:crypto";
import type { LocalSheetsConfig } from "./local-sheets-source";
import type { ConfigDraft } from "./config-draft";
import { normalizeSourceObservation, type SourceObservation } from "./source-prevalidation";

const TTL_MS = 15 * 60_000;
const MAX_ENTRIES = 50;
type Entry = { observation: SourceObservation; identity: string; draftId: string; revision: number; draftConfig: string; expiresAt: number };
type Store = Map<string, Entry>;
const host = globalThis as typeof globalThis & { __pipelineSourceObservations?: Store };
const store = () => host.__pipelineSourceObservations ??= new Map<string, Entry>();
const entryKey = (tenantId: string, sourceName: string) => `${tenantId}\0${sourceName}`;
const nameKey = (value: string) => value.trim().normalize("NFKC").toLocaleLowerCase("pt-BR");
const draftConfig = (draft: ConfigDraft) => createHash("sha256").update(JSON.stringify(draft.config)).digest("hex");

function identity(config: LocalSheetsConfig, sourceName: string): string {
  return createHash("sha256").update(config.root).update("\0").update(config.allowlist).update("\0").update(sourceName).digest("hex");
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
  entries.set(entryKey(observation.tenantId, observation.sourceName), {
    observation, identity: identity(config, observation.sourceName), draftId: draft.id,
    revision: draft.revision, draftConfig: draftConfig(draft), expiresAt: now + TTL_MS,
  });
  prune(now);
}

export function forgetSheetsObservation(tenantId: string, sourceName: string) {
  store().delete(entryKey(tenantId, sourceName));
}

export function recentSheetsObservations(tenantId: string, config: LocalSheetsConfig | null, drafts: ConfigDraft[],
  now = Date.now()): SourceObservation[] {
  prune(now);
  if (!config) return [];
  const output: SourceObservation[] = [];
  for (const sourceName of config.sourceNames) {
    const entry = store().get(entryKey(tenantId, sourceName));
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
