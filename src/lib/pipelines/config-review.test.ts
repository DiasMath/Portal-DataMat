import assert from "node:assert/strict";
import test from "node:test";
import { projectConfigReview } from "./config-review.ts";
import type { ConfigDraft } from "./config-draft";

const base: ConfigDraft = {
  id: "imported-job", tenantId: "DEMO_ISOLADA", kind: "job", name: "Pedidos",
  revision: 1, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z",
  origin: "imported", config: {
    jobType: "api", mode: "full", sourceRef: "Fonte Pedidos", mappingRef: "Mapa Pedidos", stgTable: "stg_pedidos",
    api: { endpointRef: "ENDPOINT_abcdef012345", paramRefs: ["status"], paramMatrixRefs: ["situacoes[]"] },
    load: { full: { dateFormat: "DATE_FORMAT_abcdef012345" } },
  },
};

test("imported drafts expose only fixed review messages, never config values", () => {
  const draft = { ...base, config: { ...base.config, privateValue: "must-not-leak" } };
  const result = projectConfigReview(draft);
  assert.equal(result.state, "needs_runtime_review");
  assert.deepEqual(result.issues.map((issue) => issue.field), ["api.endpointRef", "api.paramRefs", "api.paramMatrixRefs", "load.full.dateFormat"]);
  assert.ok(!JSON.stringify(result).includes("must-not-leak"));
  assert.ok(!JSON.stringify(result).includes("abcdef012345"));
});

test("manual edits do not inherit import warnings; database verification remains separate", () => {
  assert.deepEqual(projectConfigReview({ ...base, origin: "manual" }), { state: "manual", issues: [] });
  assert.deepEqual(projectConfigReview({ ...base, kind: "mapping", config: { fields: [] } }), { state: "metadata_only", issues: [] });
});

test("tenant and source imports require runtime confirmation", () => {
  const tenant = projectConfigReview({ ...base, kind: "tenant", config: { displayName: "Demo", timezone: "America/Sao_Paulo" } });
  const source = projectConfigReview({ ...base, kind: "source", config: { type: "api", connectionRef: "BLING_CONFIG", objectRef: "Pedidos" } });
  assert.deepEqual(tenant.issues.map((issue) => issue.code), ["timezone_verification"]);
  assert.deepEqual(source.issues.map((issue) => issue.code), ["connection_reference", "base_url_reference"]);
});
