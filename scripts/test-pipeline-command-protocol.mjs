import assert from "node:assert/strict";
import test from "node:test";
import {
  allowedCommandTenant, applyCommandEvent, assertCommandRecordTenant, assertCommandSameOrigin, authorizedCommandAgent,
  commandAgentKey, commandExecutionMode, commandExpiresAt, commandIdentity, commandsEnabled, leaseMatches,
  newLease, normalizeCommandEvent, normalizeCommandInput, parseCommandId, isExpiredQueued,
  parseIdempotencyKey, readCommandJson,
} from "../src/lib/pipelines/command-protocol.ts";

const env = {
  PIPELINE_COMMANDS_MODE: "synthetic", PIPELINE_COMMAND_TENANTS: "DEMO_ISOLADA",
  PIPELINE_COMMAND_AGENT_KEYS: JSON.stringify({ DEMO_ISOLADA: "a".repeat(32) }),
};
const sample = { tenantId: "DEMO_ISOLADA", mode: "preview", job: "pedidos", rows: 100 };

test("desligado por padrão; agente usa chave isolada por tenant", () => {
  assert.equal(commandsEnabled({}), false);
  assert.equal(allowedCommandTenant("CLIENTE_REAL", env), false);
  assert.equal(commandAgentKey("CLIENTE_REAL", env), null);
  assert.equal(commandAgentKey("DEMO_ISOLADA", { ...env, PIPELINE_COMMAND_AGENT_KEYS: JSON.stringify({ DEMO_ISOLADA: "a".repeat(32), OUTRO: "a".repeat(32) }) }), null);
  const request = new Request("https://portal.example/api/pipelines/agent/commands", { headers: { authorization: `Bearer ${"a".repeat(32)}` } });
  assert.equal(authorizedCommandAgent(request, "DEMO_ISOLADA", env), true);
  assert.equal(authorizedCommandAgent(request, "CLIENTE_REAL", env), false);
  assert.equal(authorizedCommandAgent(request, "DEMO_ISOLADA", { ...env, PIPELINE_COMMANDS_MODE: "off" }), false);
  assert.equal(authorizedCommandAgent(new Request(request.url, { headers: { authorization: `Bearer ${"b".repeat(32)}` } }), "DEMO_ISOLADA", env), false);
});

test("prévia real exige opt-in e aceita apenas job allowlisted com até 20 linhas", () => {
  const real = { PIPELINE_COMMANDS_MODE: "preview_real", PIPELINE_REAL_PREVIEW_ENABLED: "yes",
    PIPELINE_REAL_PREVIEW_TENANTS: "DEMO_ISOLADA",
    PIPELINE_REAL_PREVIEW_AGENT_KEYS: JSON.stringify({ DEMO_ISOLADA: "r".repeat(32) }),
    PIPELINE_REAL_PREVIEW_ALLOWED_JOBS: JSON.stringify({ DEMO_ISOLADA: ["pedidos"] }) };
  assert.equal(commandExecutionMode({ ...real, PIPELINE_REAL_PREVIEW_ENABLED: "" }), null);
  assert.equal(commandExecutionMode(real), "preview_real");
  assert.equal(commandAgentKey("DEMO_ISOLADA", real), "r".repeat(32));
  assert.equal(allowedCommandTenant("DEMO_ISOLADA", real), true);
  assert.equal(allowedCommandTenant("CLIENTE_REAL", real), false);
  assert.deepEqual(normalizeCommandInput({ ...sample, rows: 20 }, ["pedidos"], "preview_real").rows, 20);
  for (const invalid of [{ ...sample, rows: 21 }, { ...sample, mode: "job_stg", rows: undefined }, { ...sample, mode: "flow_full", job: undefined, rows: undefined }]) {
    assert.throws(() => normalizeCommandInput(invalid, ["pedidos"], "preview_real"));
  }
});

test("payload fechado e limites de job/linhas", () => {
  assert.deepEqual(normalizeCommandInput(sample, ["pedidos"]), sample);
  for (const input of [
    { ...sample, token: "secret" }, { ...sample, rows: 100001 },
    { ...sample, job: "outro" }, { ...sample, mode: "exec" },
    { ...sample, rows: 1.5 }, { ...sample, job: "../secret" },
  ]) assert.throws(() => normalizeCommandInput(input, ["pedidos"]));
  assert.deepEqual(normalizeCommandInput({ tenantId: "DEMO_ISOLADA", mode: "flow_full" }, []), { tenantId: "DEMO_ISOLADA", mode: "flow_full", job: null, rows: null });
});

test("idempotência estável e lease não aceita token falso", () => {
  const key = parseIdempotencyKey("request_1234567890");
  const a = commandIdentity("uid", "DEMO_ISOLADA", key, sample);
  const b = commandIdentity("uid", "DEMO_ISOLADA", key, { ...sample, rows: 101 });
  assert.equal(a.id, b.id);
  assert.notEqual(a.fingerprint, b.fingerprint);
  assert.equal(parseCommandId(a.id), a.id);
  assert.throws(() => parseCommandId("cmd-../../"));
  const lease = newLease();
  assert.equal(leaseMatches(lease.token, lease.hash), true);
  assert.equal(leaseMatches("x".repeat(43), lease.hash), false);
  assert.equal(Date.parse(commandExpiresAt(0)), 600000);
});

test("apenas transições tipadas; incerteza não libera execução", () => {
  const at = "2027-01-01T00:00:00.000Z";
  const base = { ...sample, id: "cmd-" + "a".repeat(40), fingerprint: "f", state: "claimed", createdAt: at, expiresAt: "2027-01-01T00:10:00.000Z", createdBy: "uid", claimedAt: at, startedAt: null, finishedAt: null, leaseHash: "h", outcome: null };
  assert.doesNotThrow(() => assertCommandRecordTenant(base, "DEMO_ISOLADA"));
  assert.throws(() => assertCommandRecordTenant({ ...base, tenantId: "OUTRO" }, "DEMO_ISOLADA"), /tenant incorreto/);
  const started = applyCommandEvent(base, normalizeCommandEvent({ state: "started" }), at);
  assert.equal(started.state, "started");
  assert.equal(applyCommandEvent(started, { state: "started", outcome: null }, at), started);
  assert.equal(applyCommandEvent(started, normalizeCommandEvent({ state: "finished", outcome: "synthetic_exit_0" }), at).state, "finished");
  assert.equal(applyCommandEvent(base, normalizeCommandEvent({ state: "unknown", outcome: "interrupted" }), at).state, "unknown");
  assert.equal(applyCommandEvent(base, normalizeCommandEvent({ state: "rejected", outcome: "gate_closed" }), at).state, "rejected");
  assert.throws(() => applyCommandEvent(started, normalizeCommandEvent({ state: "rejected", outcome: "gate_closed" }), at));
  assert.throws(() => applyCommandEvent(base, normalizeCommandEvent({ state: "finished", outcome: "synthetic_exit_0" }), at));
  assert.throws(() => applyCommandEvent({ ...base, expiresAt: at }, { state: "started", outcome: null }, at));
  assert.throws(() => normalizeCommandEvent({ state: "finished", outcome: "real_exit_0" }));
  assert.throws(() => applyCommandEvent(base, normalizeCommandEvent({ state: "finished", outcome: "preview_exit_0" }), at));
  assert.equal(applyCommandEvent({ ...started, executionMode: "preview_real" }, normalizeCommandEvent({ state: "finished", outcome: "preview_exit_0" }), at).state, "finished");
  assert.equal(isExpiredQueued({ ...base, state: "queued", expiresAt: at }, Date.parse(at)), true);
  assert.equal(isExpiredQueued({ ...base, state: "claimed", expiresAt: at }, Date.parse(at)), false);
});

test("mesma origem e corpo com limite rígido", async () => {
  assertCommandSameOrigin(new Request("https://portal.example/commands", { headers: { origin: "https://portal.example" } }));
  const local = new Request("http://localhost:3200/api/pipelines/local-extract", { headers: {
    host: "127.0.0.1:3200", origin: "http://127.0.0.1:3200", "sec-fetch-site": "same-origin",
  } });
  assert.doesNotThrow(() => assertCommandSameOrigin(local));
  assert.throws(() => assertCommandSameOrigin(new Request(local.url, { headers: {
    host: "127.0.0.1:3200", origin: "http://127.0.0.1:3200", "sec-fetch-site": "cross-site",
  } })), /Origem não permitida/);
  assert.throws(() => assertCommandSameOrigin(new Request(local.url, { headers: {
    host: "evil.example", origin: "http://127.0.0.1:3200", "sec-fetch-site": "same-origin",
  } })), /Origem não permitida/);
  assert.throws(() => assertCommandSameOrigin(new Request("https://portal.example/commands", { headers: { origin: "https://evil.example" } })));
  await assert.rejects(() => readCommandJson(new Request("https://portal.example", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ secret: "x".repeat(3000) }) })), /grande/);
});
