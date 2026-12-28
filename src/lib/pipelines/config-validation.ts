import { normalizeFlowDraft } from "./flow-draft";
import type { ConfigDraft, ConfigDraftKind } from "./config-draft";
import type { PipelineInventory } from "./inventory";
import { projectConfigReview, type ConfigReview } from "./config-review";
import { schemaStatus, type PipelineSchemaInventory } from "./schema-inventory";
import { projectPrevalidation, type Prevalidation, type SourceObservation } from "./source-prevalidation";

export type ValidationStatus = "valid_draft" | "unverified_database" | "missing_reference" | "invalid_draft";
export type ValidationIssueCode = "duplicate_name" | "source_ref_missing" | "mapping_ref_missing" | "table_mismatch" | "mapping_fields_mismatch" | "mapping_targets_not_in_stg" | "mapping_key_missing" | "mapping_compare_missing" | "mapping_date_missing" | "mapping_rule_missing" | "mapping_parent_missing" | "flow_invalid";
export type ValidationItem = { id: string; kind: ConfigDraftKind | "flow"; name: string; status: ValidationStatus; databaseVerified: false; stgTableObserved?: { schema: string; name: string; capturedAt: string }; stgColumnsObserved?: { schema: string; table: string; capturedAt: string; matched: number; missing: number; total: number; missingTargets: string[] }; prevalidation?: Prevalidation; issues: Array<{ code: ValidationIssueCode; message: string }>; review?: ConfigReview };
export type ValidationView = { tenantId: string; summary: { validDraft: number; unverifiedDatabase: number; missingReference: number; invalidDraft: number; needsRuntimeReview: number; runtimeIssues: number }; items: ValidationItem[] };
export type FlowCandidate = { id: string; tenantId: string; name: string; nodes: unknown; edges: unknown };

function key(value: string): string { return value.trim().normalize("NFKC").toLocaleLowerCase("pt-BR"); }
function issue(code: ValidationIssueCode): ValidationItem["issues"][number] {
  const messages: Record<ValidationIssueCode, string> = {
    duplicate_name: "Há outro rascunho deste tipo com o mesmo nome.",
    source_ref_missing: "A fonte referenciada pelo job não foi encontrada nos rascunhos.",
    mapping_ref_missing: "O mapping referenciado pelo job não foi encontrado nos rascunhos ou inventário.",
    table_mismatch: "A tabela STG do rascunho difere do inventário observado; confirme antes de usar.",
    mapping_fields_mismatch: "Os campos de destino diferem do inventário observado; confirme antes de usar.",
    mapping_targets_not_in_stg: "Alguns campos de destino não aparecem na estrutura STG observada; confira a tabela antes de usar.",
    mapping_key_missing: "Uma coluna chave não é produzida pelo mapping; confira keyCols.",
    mapping_compare_missing: "Uma coluna de comparação não é produzida pelo mapping; confira compareCols.",
    mapping_date_missing: "A coluna de data não é produzida pelo mapping; confira dateCol.",
    mapping_rule_missing: "Uma regra de validação aponta para coluna que não é produzida pelo mapping.",
    mapping_parent_missing: "A coluna do registro pai não é produzida pelo mapping; confira lineNumberParentCol.",
    flow_invalid: "O grafo salvo não passou na validação de etapas e ligações.",
  };
  return { code, message: messages[code] };
}
function countByName(items: Array<{ name: string }>): Map<string, number> {
  const counts = new Map<string, number>();
  items.forEach((item) => counts.set(key(item.name), (counts.get(key(item.name)) ?? 0) + 1));
  return counts;
}

function mappingReferenceIssues(config: Record<string, unknown>): ValidationIssueCode[] {
  if (!Array.isArray(config.fields)) return [];
  const targets = new Set(config.fields.map((field) => key(String((field as { target?: unknown }).target ?? ""))));
  const generated = typeof config.lineNumberColumn === "string" ? key(config.lineNumberColumn) : null;
  const produced = (name: string) => targets.has(key(name)) || generated !== null && generated === key(name);
  const missing = (names: unknown, has: (name: string) => boolean) => Array.isArray(names) && names.some((name) => typeof name === "string" && !has(name));
  const issues: ValidationIssueCode[] = [];
  if (missing(config.keyCols, produced)) issues.push("mapping_key_missing");
  if (missing(config.compareCols, produced)) issues.push("mapping_compare_missing");
  if (typeof config.dateCol === "string" && !produced(config.dateCol)) issues.push("mapping_date_missing");
  if (Array.isArray(config.validationRules) && config.validationRules.some((rule) => {
    const field = (rule as { field?: unknown }).field;
    return typeof field === "string" && !produced(field);
  })) issues.push("mapping_rule_missing");
  if (typeof config.lineNumberParentCol === "string" && !produced(config.lineNumberParentCol)) issues.push("mapping_parent_missing");
  return issues;
}

export function validateConfigDrafts(tenantId: string, drafts: ConfigDraft[], flows: FlowCandidate[], inventory: PipelineInventory | null, schema: PipelineSchemaInventory | null = null, now = Date.now(), sourceObservations: SourceObservation[] = []): ValidationView {
  const scoped = drafts.filter((item) => item.tenantId === tenantId);
  const observed = inventory?.tenantId === tenantId ? inventory : null;
  const observedSchema = schema?.tenantId === tenantId && schemaStatus(schema.capturedAt, now) === "available" ? schema : null;
  const sourceNames = countByName(scoped.filter((item) => item.kind === "source"));
  const mappingNames = countByName(scoped.filter((item) => item.kind === "mapping"));
  const jobsByMapping = new Map<string, ConfigDraft[]>();
  for (const draft of scoped) {
    if (draft.kind !== "job") continue;
    const mappingRef = key(String(draft.config.mappingRef ?? ""));
    jobsByMapping.set(mappingRef, [...(jobsByMapping.get(mappingRef) ?? []), draft]);
  }
  const inventoryMappings = countByName(observed?.mappings ?? []);
  const inventoryJobs = countByName(observed?.jobs ?? []);
  const namesByKind = new Map<ConfigDraftKind, Map<string, number>>();
  for (const kind of ["tenant", "source", "job", "mapping"] as const) namesByKind.set(kind, countByName(scoped.filter((item) => item.kind === kind)));
  const items: ValidationItem[] = scoped.map((draft) => {
    const issues: ValidationItem["issues"] = [];
    let stgTableObserved: ValidationItem["stgTableObserved"];
    let stgColumnsObserved: ValidationItem["stgColumnsObserved"];
    let prevalidation: Prevalidation | undefined;
    if ((namesByKind.get(draft.kind)?.get(key(draft.name)) ?? 0) > 1) issues.push(issue("duplicate_name"));
    const invalidMappingReferences = draft.kind === "mapping" ? mappingReferenceIssues(draft.config) : [];
    for (const code of invalidMappingReferences) issues.push(issue(code));
    if (draft.kind === "job") {
      const sourceRef = String(draft.config.sourceRef ?? "");
      const mappingRef = String(draft.config.mappingRef ?? "");
      if (sourceNames.get(key(sourceRef)) !== 1) issues.push(issue("source_ref_missing"));
      const draftMappingCount = mappingNames.get(key(mappingRef)) ?? 0;
      if (!(draftMappingCount === 1 || draftMappingCount === 0 && inventoryMappings.get(key(mappingRef)) === 1)) issues.push(issue("mapping_ref_missing"));
      if (observed && inventoryJobs.get(key(draft.name)) === 1) {
        const catalog = observed.jobs.find((job) => key(job.name) === key(draft.name));
        const table = String(draft.config.stgTable ?? "");
        if (catalog?.stgTable && key(catalog.stgTable) !== key(table)) issues.push(issue("table_mismatch"));
      }
      const tableRef = String(draft.config.stgTable ?? "").trim();
      const matchingTables = observedSchema?.tables.filter((table) => tableRef === table.name || tableRef === `${table.schema}.${table.name}`) ?? [];
      if (matchingTables.length === 1 && observedSchema) stgTableObserved = { schema: matchingTables[0].schema, name: matchingTables[0].name, capturedAt: observedSchema.capturedAt };
      const relatedMappings = scoped.filter((entry) => entry.kind === "mapping" && key(entry.name) === key(mappingRef));
      if (relatedMappings.length === 1 && Array.isArray(relatedMappings[0].config.fields)) {
        const fields = relatedMappings[0].config.fields as Array<{ source: string; target: string }>;
        const relatedSources = scoped.filter((entry) => entry.kind === "source" && key(entry.name) === key(sourceRef));
        const observations = sourceObservations.filter((entry) => relatedSources.length === 1
          && entry.sourceType === relatedSources[0].config.type
          && entry.tenantId === tenantId && key(entry.sourceName) === key(sourceRef)
          && now - Date.parse(entry.capturedAt) >= -300_000 && now - Date.parse(entry.capturedAt) <= 86_400_000);
        prevalidation = projectPrevalidation(fields, observations.length === 1 ? observations[0] : null,
          matchingTables.length === 1 ? matchingTables[0] : null);
      }
    }
    if (draft.kind === "mapping" && observed && inventoryMappings.get(key(draft.name)) === 1) {
      const catalog = observed.mappings.find((mapping) => key(mapping.name) === key(draft.name));
      const fields = draft.config.fields;
      if (catalog && Array.isArray(fields) && catalog.targetFields.length) {
        const targets = fields.map((field) => key(String((field as { target?: unknown }).target ?? ""))).sort();
        const observedTargets = catalog.targetFields.map(key).sort();
        if (JSON.stringify(targets) !== JSON.stringify(observedTargets)) issues.push(issue("mapping_fields_mismatch"));
      }
    }
    if (draft.kind === "mapping" && observedSchema && mappingNames.get(key(draft.name)) === 1) {
      const relatedJobs = jobsByMapping.get(key(draft.name)) ?? [];
      if (relatedJobs.length === 1) {
        const tableRef = String(relatedJobs[0].config.stgTable ?? "").trim();
        const matches = observedSchema.tables.filter((table) => tableRef === table.name || tableRef === `${table.schema}.${table.name}`);
        const fields = draft.config.fields;
        if (matches.length === 1 && Array.isArray(fields)) {
          const table = matches[0];
          const columnNames = new Set(table.columns.map((column) => column.name));
          const targets = fields.map((field) => (field as { target?: unknown }).target).filter((target): target is string => typeof target === "string");
          if (targets.length === fields.length) {
            const missingTargets = targets.filter((target) => !columnNames.has(target));
            stgColumnsObserved = { schema: table.schema, table: table.name, capturedAt: observedSchema.capturedAt, matched: targets.length - missingTargets.length, missing: missingTargets.length, total: targets.length, missingTargets };
            if (stgColumnsObserved.missing > 0) issues.push(issue("mapping_targets_not_in_stg"));
          }
        }
      }
    }
    const status: ValidationStatus = issues.some((entry) => entry.code === "duplicate_name") || invalidMappingReferences.length ? "invalid_draft"
      : issues.some((entry) => entry.code.endsWith("_missing")) ? "missing_reference"
      : issues.some((entry) => entry.code === "mapping_targets_not_in_stg")
        || prevalidation?.issues.some((entry) => entry.severity === "error") ? "invalid_draft"
      : draft.kind === "tenant" || draft.kind === "mapping" && issues.length === 0 ? "valid_draft" : "unverified_database";
    return { id: draft.id, kind: draft.kind, name: draft.name, status, databaseVerified: false, ...(stgTableObserved ? { stgTableObserved } : {}), ...(stgColumnsObserved ? { stgColumnsObserved } : {}), ...(prevalidation ? { prevalidation } : {}), issues, review: projectConfigReview(draft) };
  });
  for (const flow of flows) {
    if (flow.tenantId !== tenantId) continue;
    const issues: ValidationItem["issues"] = [];
    try { normalizeFlowDraft({ tenantId: flow.tenantId, name: flow.name, nodes: flow.nodes, edges: flow.edges }); }
    catch { issues.push(issue("flow_invalid")); }
    items.push({ id: flow.id, kind: "flow", name: flow.name, status: issues.length ? "invalid_draft" : "unverified_database", databaseVerified: false, issues });
  }
  return { tenantId, summary: {
    validDraft: items.filter((item) => item.status === "valid_draft").length,
    unverifiedDatabase: items.filter((item) => item.status === "unverified_database").length,
    missingReference: items.filter((item) => item.status === "missing_reference").length,
    invalidDraft: items.filter((item) => item.status === "invalid_draft").length,
    needsRuntimeReview: items.filter((item) => item.review?.state === "needs_runtime_review").length,
    runtimeIssues: items.reduce((count, item) => count + (item.review?.issues.length ?? 0), 0),
  }, items };
}
