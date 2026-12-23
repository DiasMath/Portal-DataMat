import assert from "node:assert/strict";
import test from "node:test";
import { authorizedAnySnapshotAgent, authorizedSnapshotAgent, snapshotAgentKeys, snapshotAllowedTenants } from "../src/lib/pipelines/snapshot-agent.ts";
import { healthAllowedTenants } from "../src/lib/pipelines/health.ts";

const keyA = "a".repeat(32);
const keyB = "b".repeat(32);
const request = (key) => new Request("https://portal.example/api/pipelines/agent/snapshot", { headers: { Authorization: `Bearer ${key}` } });

test("compatibilidade legada só habilita uma empresa", () => {
  assert.deepEqual(snapshotAllowedTenants({ PIPELINE_AGENT_TENANTS: "CLIENTE_A, CLIENTE_A, ../invalid" }), ["CLIENTE_A"]);
  assert.equal(snapshotAgentKeys({ PIPELINE_AGENT_TENANTS: "CLIENTE_A", PIPELINE_AGENT_KEY: keyA }).get("CLIENTE_A"), keyA);
  assert.equal(snapshotAgentKeys({ PIPELINE_AGENT_TENANTS: "CLIENTE_A,CLIENTE_B", PIPELINE_AGENT_KEY: keyA }).size, 0);
});

test("chaves dedicadas impedem envio de A para B", () => {
  const keys = snapshotAgentKeys({ PIPELINE_AGENT_TENANTS: "CLIENTE_A,CLIENTE_B", PIPELINE_AGENT_KEYS: JSON.stringify({ CLIENTE_A: keyA, CLIENTE_B: keyB }), PIPELINE_AGENT_KEY: "l".repeat(32) });
  assert.equal(keys.size, 2);
  assert.equal(authorizedAnySnapshotAgent(request(keyA), keys), true);
  assert.equal(authorizedSnapshotAgent(request(keyA), "CLIENTE_A", keys), true);
  assert.equal(authorizedSnapshotAgent(request(keyA), "CLIENTE_B", keys), false);
  assert.equal(authorizedAnySnapshotAgent(request("l".repeat(32)), keys), false);
  assert.equal(authorizedAnySnapshotAgent(request("wrong"), keys), false);
});

test("configuração inválida ou chaves repetidas fecham acesso", () => {
  const env = { PIPELINE_AGENT_TENANTS: "CLIENTE_A,CLIENTE_B", PIPELINE_AGENT_KEY: keyA };
  assert.equal(snapshotAgentKeys({ ...env, PIPELINE_AGENT_KEYS: "{invalid" }).size, 0);
  assert.equal(snapshotAgentKeys({ ...env, PIPELINE_AGENT_KEYS: JSON.stringify({ CLIENTE_A: keyA, CLIENTE_B: keyA }) }).size, 0);
  assert.equal(snapshotAgentKeys({ PIPELINE_AGENT_TENANTS: "CLIENTE_A", PIPELINE_AGENT_KEY: keyA, PIPELINE_AGENT_KEYS: "{invalid" }).size, 0);
});

test("saúde lista somente empresas com inventário e chave de snapshot ativa", () => {
  const keys = snapshotAgentKeys({
    PIPELINE_AGENT_TENANTS: "CLIENTE_A,CLIENTE_B",
    PIPELINE_AGENT_KEYS: JSON.stringify({ CLIENTE_A: keyA }),
  });
  assert.deepEqual(healthAllowedTenants("CLIENTE_A,CLIENTE_B", [...keys.keys()].join(",")), ["CLIENTE_A"]);
});
