import type { SchemaTable } from "./schema-inventory";

export type SourceEvidence = "api_sample" | "openapi_schema" | "sql_result_metadata" | "sql_table_metadata" | "file_header" | "drive_header" | "sheets_header";
export type SourceType = "api" | "database" | "file" | "google_drive" | "google_sheets";
export type VerificationState = "confirmed" | "observed" | "unverified";
export type SourceObservation = {
  schemaVersion: 1; tenantId: string; sourceName: string; sourceType: SourceType;
  evidence: SourceEvidence; capturedAt: string; fields: string[]; complete: boolean;
};
export type Prevalidation = {
  state: VerificationState; source: VerificationState; stg: VerificationState;
  sourceEvidence: SourceEvidence | null; observedAt: string | null;
  matchedSource: number; missingSource: string[]; missingTargets: string[];
  issues: Array<{ code: "source_unavailable" | "source_field_unobserved" | "source_field_missing" | "stg_unavailable" | "stg_target_missing"; severity: "info" | "warning" | "error" }>;
};

const observedFieldName = /^[\p{L}\p{N}_][\p{L}\p{N} _./-]{0,119}$/u;
const sourceNamePattern = /^[\p{L}\p{N} _.-]{1,100}$/u;
const tenantName = /^[A-Za-z0-9_-]{1,64}$/;
const evidenceByType: Record<SourceType, SourceEvidence[]> = {
  api: ["api_sample", "openapi_schema"], database: ["sql_result_metadata", "sql_table_metadata"],
  file: ["file_header"], google_drive: ["drive_header"], google_sheets: ["sheets_header"],
};

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid_source_schema");
  return value as Record<string, unknown>;
}
function names(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 100) throw new Error("invalid_source_fields");
  const output: string[] = [], seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string" || !item.trim() || !observedFieldName.test(item)
        || /[A-Za-z0-9_-]{48,}/.test(item)) throw new Error("invalid_source_fields");
    const key = item.normalize("NFKC").toLocaleLowerCase("pt-BR");
    if (seen.has(key)) throw new Error("duplicate_source_field");
    seen.add(key); output.push(item);
  }
  return output;
}

/** Closed, metadata-only contract. Never contains URL, query, credentials or row values. */
export function normalizeSourceObservation(value: unknown): SourceObservation {
  const raw = object(value);
  if (Object.keys(raw).sort().join(",") !== "capturedAt,complete,evidence,fields,schemaVersion,sourceName,sourceType,tenantId"
      || raw.schemaVersion !== 1 || typeof raw.tenantId !== "string" || !tenantName.test(raw.tenantId)
      || typeof raw.sourceName !== "string" || !raw.sourceName.trim() || raw.sourceName !== raw.sourceName.trim() || !sourceNamePattern.test(raw.sourceName)
      || /[A-Za-z0-9_-]{48,}/.test(raw.sourceName)
      || typeof raw.sourceType !== "string" || !(raw.sourceType in evidenceByType)
      || typeof raw.evidence !== "string" || !evidenceByType[raw.sourceType as SourceType].includes(raw.evidence as SourceEvidence)
      || typeof raw.capturedAt !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(raw.capturedAt)
      || !Number.isFinite(Date.parse(raw.capturedAt)) || typeof raw.complete !== "boolean") throw new Error("invalid_source_schema");
  const fields = names(raw.fields);
  if (fields.length === 0 && raw.complete) throw new Error("empty_complete_schema");
  if ((raw.evidence === "api_sample" || raw.evidence === "sql_table_metadata" || raw.evidence === "file_header" || raw.evidence === "drive_header" || raw.evidence === "sheets_header") && raw.complete) throw new Error("sample_cannot_claim_completeness");
  return { schemaVersion: 1, tenantId: raw.tenantId, sourceName: raw.sourceName,
    sourceType: raw.sourceType as SourceType, evidence: raw.evidence as SourceEvidence,
    capturedAt: raw.capturedAt, fields, complete: raw.complete };
}

/** Derive names from at most 20 API records; a sample is always incomplete. */
export function apiSampleFields(records: unknown): string[] {
  if (!Array.isArray(records) || records.length > 20) throw new Error("invalid_api_sample");
  const found = new Set<string>();
  const walk = (value: unknown, prefix: string, depth: number) => {
    if (depth > 2 || !value || typeof value !== "object" || Array.isArray(value)) return;
    for (const [key, child] of Object.entries(value)) {
      const path = prefix ? `${prefix}.${key}` : key;
      if (!observedFieldName.test(path) || /[A-Za-z0-9_-]{48,}/.test(path)) continue;
      found.add(path);
      if (found.size > 100) throw new Error("too_many_source_fields");
      walk(child, path, depth + 1);
    }
  };
  records.forEach((record) => walk(record, "", 0));
  return [...found];
}

/** Inline OpenAPI response properties only. $ref/compositions require resolution upstream. */
export function openApiPropertyFields(schema: unknown): { fields: string[]; complete: boolean } {
  const raw = object(schema);
  if (raw.$ref !== undefined || raw.allOf !== undefined || raw.oneOf !== undefined || raw.anyOf !== undefined) return { fields: [], complete: false };
  const container = raw.type === "array" ? object(raw.items) : raw;
  if (container.$ref !== undefined || !container.properties || typeof container.properties !== "object" || Array.isArray(container.properties)) return { fields: [], complete: false };
  const fields = names(Object.keys(container.properties));
  return { fields, complete: fields.length > 0 && container.additionalProperties === false };
}

export function metadataColumnFields(columns: unknown): string[] {
  if (!Array.isArray(columns) || columns.length > 100) throw new Error("invalid_metadata_columns");
  return names(columns.map((column) => object(column).name));
}

export function headerFields(header: unknown): string[] { return names(header); }

export function projectPrevalidation(mapping: Array<{ source: string; target: string }>,
  source: SourceObservation | null, stg: SchemaTable | null): Prevalidation {
  if (!Array.isArray(mapping) || mapping.length > 100) throw new Error("invalid_mapping");
  const sourceFields = new Set(source?.fields.map((name) => name.normalize("NFKC").toLocaleLowerCase("pt-BR")) ?? []);
  const targetFields = new Set(stg?.columns.map((column) => column.name.normalize("NFKC").toLocaleLowerCase("pt-BR")) ?? []);
  const missingSource = source ? mapping.filter((pair) => !sourceFields.has(pair.source.normalize("NFKC").toLocaleLowerCase("pt-BR"))).map((pair) => pair.source) : [];
  const missingTargets = stg ? mapping.filter((pair) => !targetFields.has(pair.target.normalize("NFKC").toLocaleLowerCase("pt-BR"))).map((pair) => pair.target) : [];
  const sourceState: VerificationState = !source ? "unverified" : source.complete && !missingSource.length ? "confirmed" : "observed";
  const stgState: VerificationState = !stg ? "unverified" : missingTargets.length ? "observed" : "confirmed";
  const issues: Prevalidation["issues"] = [];
  if (!source) issues.push({ code: "source_unavailable", severity: "info" });
  else if (missingSource.length) issues.push({ code: source.complete ? "source_field_missing" : "source_field_unobserved", severity: source.complete ? "error" : "warning" });
  if (!stg) issues.push({ code: "stg_unavailable", severity: "info" });
  else if (missingTargets.length) issues.push({ code: "stg_target_missing", severity: "error" });
  const state: VerificationState = sourceState === "confirmed" && stgState === "confirmed" ? "confirmed"
    : source || stg ? "observed" : "unverified";
  return { state, source: sourceState, stg: stgState, sourceEvidence: source?.evidence ?? null,
    observedAt: source?.capturedAt ?? null, matchedSource: source ? mapping.length - missingSource.length : 0,
    missingSource, missingTargets, issues };
}
