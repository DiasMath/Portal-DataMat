import assert from "node:assert/strict";
import test from "node:test";
import { CONFIG_DRAFT_MAX_FIELDS, normalizeConfigDraft, storedConfigDraft } from "../src/lib/pipelines/config-draft.ts";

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
