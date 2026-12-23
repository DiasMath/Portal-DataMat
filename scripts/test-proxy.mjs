import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import nextServer from "next/server.js";

const { NextRequest } = nextServer;
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const proxyPath = path.resolve(__dirname, "../src/proxy.ts");
const source = fs.readFileSync(proxyPath, "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const loaded = new Module(proxyPath);
loaded.filename = proxyPath;
loaded.paths = Module._nodeModulePaths(path.dirname(proxyPath));
loaded._compile(compiled, proxyPath);
const { proxy } = loaded.exports;

assert.equal(typeof proxy, "function", "src/proxy.ts deve exportar proxy");

const request = (pathname, init) => new NextRequest(`http://localhost:3200${pathname}`, init);

const admin = proxy(request("/admin"));
assert.equal(admin.status, 307);
assert.equal(new URL(admin.headers.get("location")).pathname, "/login");

const catalog = proxy(request("/api/catalog?kind=dashboard"));
assert.equal(catalog.status, 401);

const pipelineOverview = proxy(request("/api/pipelines/overview"));
assert.equal(pipelineOverview.status, 401);

const pipelineFlows = proxy(request("/api/pipelines/flows?tenantId=DEMO_ISOLADA"));
assert.equal(pipelineFlows.status, 401);
const pipelineFlowWrite = proxy(request("/api/pipelines/flows", {
  method: "POST", headers: { origin: "https://example.org" },
}));
assert.equal(pipelineFlowWrite.status, 403);

const pipelineAgent = proxy(request("/api/pipelines/agent/snapshot", { method: "POST" }));
assert.equal(pipelineAgent.status, 200);
assert.equal(pipelineAgent.headers.get("x-middleware-next"), "1");
assert.equal(proxy(request("/api/pipelines/agent/reconciliation?tenantId=DEMO_ISOLADA", { method: "POST" })).status, 200);
assert.equal(proxy(request("/api/pipelines/agent/reconciliation/extra", { method: "POST" })).status, 401);
assert.equal(proxy(request("/api/pipelines/agent/reconciliation", { method: "POST", headers: { origin: "https://evil.example" } })).status, 403);

const queuePoll = proxy(request("/api/pipelines/agent/commands?tenantId=DEMO_ISOLADA"));
assert.equal(queuePoll.status, 200);
const commandId = `cmd-${"a".repeat(40)}`;
assert.equal(proxy(request(`/api/pipelines/agent/commands/${commandId}/claim`, { method: "POST" })).status, 200);
assert.equal(proxy(request(`/api/pipelines/agent/commands/${commandId}/events`, { method: "POST" })).status, 200);
assert.equal(proxy(request("/api/pipelines/agent/commands/other/claim", { method: "POST" })).status, 401);
assert.equal(proxy(request("/api/pipelines/commands", { method: "POST" })).status, 401);
assert.equal(proxy(request(`/api/pipelines/agent/commands/${commandId}/events`, { method: "POST", headers: { origin: "https://evil.example" } })).status, 403);

const pipelineAgentCrossOrigin = proxy(request("/api/pipelines/agent/snapshot", {
  method: "POST",
  headers: { origin: "https://example.org" },
}));
assert.equal(pipelineAgentCrossOrigin.status, 403);

const crossOrigin = proxy(request("/api/auth/session", {
  method: "POST",
  headers: { origin: "https://example.org" },
}));
assert.equal(crossOrigin.status, 403);

const sameOrigin = proxy(request("/api/auth/session", {
  method: "POST",
  headers: { origin: "http://localhost:3200" },
}));
assert.equal(sameOrigin.status, 200);
assert.equal(sameOrigin.headers.get("x-middleware-next"), "1");

const devLoopbackOrigin = proxy(request("/api/auth/session", {
  method: "POST",
  headers: { host: "127.0.0.1:3200", origin: "http://127.0.0.1:3200" },
}));
assert.equal(devLoopbackOrigin.status, 200);

const forgedLoopbackOrigin = proxy(request("/api/auth/session", {
  method: "POST",
  headers: { host: "127.0.0.1:3200", origin: "https://example.org" },
}));
assert.equal(forgedLoopbackOrigin.status, 403);

const originalNodeEnv = process.env.NODE_ENV;
process.env.NODE_ENV = "production";
try {
  const productionLoopbackOrigin = proxy(request("/api/auth/session", {
    method: "POST",
    headers: { host: "127.0.0.1:3200", origin: "http://127.0.0.1:3200" },
  }));
  assert.equal(productionLoopbackOrigin.status, 403);
} finally {
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = originalNodeEnv;
}

const login = proxy(request("/login"));
assert.equal(login.status, 200);
assert.equal(login.headers.get("x-middleware-next"), "1");

console.log("Proxy: acesso público, sessão e origem validados.");
