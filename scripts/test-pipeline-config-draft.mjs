import assert from "node:assert/strict";
import test from "node:test";
import { CONFIG_DRAFT_MAX_FIELDS, normalizeConfigDraft, storedConfigDraft } from "../src/lib/pipelines/config-draft.ts";
import { configDraftImportDigest, configDraftImportId, normalizeConfigDraftImport } from "../src/lib/pipelines/config-draft-import.ts";

const make = (kind, config) => ({ tenantId: "DEMO_ISOLADA", kind, name: "Rascunho Operacional", config });

test("aceita quatro modelos fechados com referências lógicas e UTC", () => {
  const tenant = normalizeConfigDraft(make("tenant", { displayName: "Loja Juntos", timezone: "UTC" }));
  assert.equal(tenant.config.timezone, "UTC");
  assert.equal(normalizeConfigDraft(make("tenant", { displayName: "Loja Juntos", timezone: "America/Sao_Paulo" })).config.timezone, "America/Sao_Paulo");
  assert.equal(normalizeConfigDraft(make("source", { type: "api", connectionRef: "Bling Principal", objectRef: "Pedidos" })).config.objectRef, "Pedidos");
  assert.equal(normalizeConfigDraft(make("job", { mode: "incremental", sourceRef: "Pedidos", mappingRef: "Mapa Pedidos", stgTable: "stg_pedidos" })).config.mode, "incremental");
  assert.deepEqual(normalizeConfigDraft(make("mapping", { fields: [{ source: "id", target: "pedido_id" }] })).config.fields, [{ source: "id", target: "pedido_id" }]);
});

test("recusa URL, path, JWT, campos extras e mapping ambíguo", () => {
  assert.throws(() => normalizeConfigDraft(make("source", { type: "api", connectionRef: "https://secret.example", objectRef: "Pedidos" })), /alias/);
  assert.throws(() => normalizeConfigDraft(make("source", { type: "api", connectionRef: "D:\\DATAMAT\\_PY", objectRef: "Pedidos" })), /alias/);
  assert.throws(() => normalizeConfigDraft(make("source", { type: "api", connectionRef: "eyJabcdefghijklmnopqrst.eyJabcdefghijklmnopqrst.abc123456789012345", objectRef: "Pedidos" })), /alias/);
  assert.throws(() => normalizeConfigDraft({ ...make("tenant", { displayName: "Loja", timezone: "UTC" }), secret: "x" }), /Campos não permitidos/);
  assert.throws(() => normalizeConfigDraft(make("mapping", { fields: [{ source: "id", target: "Pedido_ID" }, { source: "codigo", target: "pedido_id" }] })), /duplicado/);
  assert.throws(() => normalizeConfigDraft(make("mapping", { fields: Array.from({ length: CONFIG_DRAFT_MAX_FIELDS + 1 }, (_, index) => ({ source: `src_${index}`, target: `dst_${index}` })) })), /Quantidade/);
});

test("recarrega somente documentos com revisão válida", () => {
  const input = normalizeConfigDraft(make("tenant", { displayName: "Loja", timezone: "UTC" }));
  const stored = { ...input, revision: 2, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-02T00:00:00Z" };
  assert.equal(storedConfigDraft("item-1", stored).revision, 2);
  assert.throws(() => storedConfigDraft("item-1", { ...stored, revision: 0 }), /armazenado inválido/);
});

test("modela opções reais de fonte, job, carga e mapping sem valores de credencial", () => {
  const source = normalizeConfigDraft(make("source", { type: "google_sheets", connectionRef: "Google Sheets Local", objectRef: "Planilha Pedidos", authKind: "service_account", authRef: "credencial_google_local", spreadsheetRef: "planilha_local", sheetRangeRef: "faixa_local" }));
  assert.equal(source.config.type, "google_sheets");
  assert.equal(normalizeConfigDraft(make("source", { type: "file", connectionRef: "Arquivos Locais", objectRef: "Pedidos CSV", delimiter: ";" })).config.delimiter, ";");
  const job = normalizeConfigDraft(make("job", { mode: "incremental", sourceRef: "Pedidos", mappingRef: "Mapa Pedidos", stgTable: "stg_pedidos", jobType: "api", dbNameRef: "STG_LOCAL", table: "stg_pedidos", api: { endpointRef: "pedidos_endpoint", paging: { mode: "page", pageParam: "pagina", sizeParam: "limite", size: 100, startPage: 1 }, enrichById: true, enrichmentStrategy: "concurrent", requestsPerMinute: 120, paramMatrixRefs: ["situacoes_local"] }, load: { deleteInsert: false, minRows: 1, incremental: { enabled: true, daysToLoad: 7, dateParamStart: "dataInicial", dateParamEnd: "dataFinal" } } }));
  assert.equal(job.config.api.paging.size, 100);
  assert.deepEqual(normalizeConfigDraft(make("job", { ...job.config, api: { paramMatrixRefs: ["situacoes[]"] } })).config.api.paramMatrixRefs, ["situacoes[]"]);
  assert.throws(() => normalizeConfigDraft(make("job", { ...job.config, api: { paramMatrixRefs: ["situacoes[0]"] } })), /parâmetro inválido/);
  assert.equal(normalizeConfigDraft(make("job", { ...job.config, api: { parentSync: { endpointRef: "pedidos_pai", urlParamField: "id", chunkSize: 10, injectAs: "param" } } })).config.api.parentSync.chunkSize, 10);
  const mapping = normalizeConfigDraft(make("mapping", { fields: [{ source: "id", target: "pedido_id" }], keyCols: ["pedido_id"], compareCols: ["pedido_id"], validationRules: [{ field: "pedido_id", nullable: false, unique: true }], inheritFromParent: [{ source: "id", target: "pedido_id" }], lineNumberColumn: "linha", lineNumberStart: 1 }));
  assert.equal(mapping.config.validationRules[0].unique, true);
  const full = normalizeConfigDraft(make("job", { ...job.config, load: { full: { years: [2024, 2025], weekday: 7 } } }));
  assert.deepEqual(full.config.load.full.years, [2024, 2025]);
  assert.equal(full.config.load.full.weekday, 7);
  assert.throws(() => normalizeConfigDraft(make("job", { ...job.config, load: { parallel: true } })), /paralela/);
  assert.throws(() => normalizeConfigDraft(make("job", { ...job.config, api: { endpointRef: "https://api.example" } })), /alias/);
  assert.throws(() => normalizeConfigDraft(make("mapping", { ...mapping.config, validationRules: [{ field: "pedido_id", customCode: "x" }] })), /Campos não permitidos/);
});

test("importação em lote tem identidade e digest estáveis, com payload fechado", () => {
  const item = { kind: "mapping", name: "Mapa Pedidos", config: { fields: [{ source: "id", target: "pedido_id" }] } };
  const payload = normalizeConfigDraftImport({ tenantId: "DEMO_ISOLADA", dryRun: true, items: [item] });
  assert.equal(payload.items.length, 1);
  assert.equal(configDraftImportId(payload.items[0]), configDraftImportId(payload.items[0]));
  assert.equal(configDraftImportDigest(payload.items[0]).length, 64);
  assert.throws(() => normalizeConfigDraftImport({ tenantId: "DEMO_ISOLADA", dryRun: false, items: [item, { ...item, name: "mapa pedidos" }] }), /duplicado/);
  assert.throws(() => normalizeConfigDraftImport({ tenantId: "DEMO_ISOLADA", dryRun: false, items: [item], secret: "x" }), /Campos não permitidos/);
});
