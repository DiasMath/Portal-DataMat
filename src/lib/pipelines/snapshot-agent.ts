import { createHash, timingSafeEqual } from "node:crypto";

const tenantPattern = /^[A-Za-z0-9_-]{1,64}$/;

export function snapshotAllowedTenants(env = process.env): string[] {
  return [...new Set((env.PIPELINE_AGENT_TENANTS ?? "").split(",").map((item) => item.trim()).filter((item) => tenantPattern.test(item)))];
}

export function snapshotAgentKeys(env = process.env): Map<string, string> {
  const allowed = snapshotAllowedTenants(env);
  const raw = env.PIPELINE_AGENT_KEYS?.trim();
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return new Map();
      const entries = Object.entries(parsed);
      if (entries.some(([tenant, key]) => !tenantPattern.test(tenant) || typeof key !== "string" || key.length < 32)) return new Map();
      if (new Set(entries.map(([, key]) => key)).size !== entries.length) return new Map();
      const keys = new Map<string, string>();
      for (const tenant of allowed) {
        const key = (parsed as Record<string, string>)[tenant];
        if (key) keys.set(tenant, key);
      }
      return keys;
    } catch { return new Map(); }
  }
  const legacy = env.PIPELINE_AGENT_KEY;
  return allowed.length === 1 && typeof legacy === "string" && legacy.length >= 32
    ? new Map([[allowed[0], legacy]]) : new Map();
}

function bearer(request: Request): string | null {
  const header = request.headers.get("authorization");
  return header?.startsWith("Bearer ") ? header.slice(7) : null;
}

function secureMatch(received: string, expected: string): boolean {
  return timingSafeEqual(createHash("sha256").update(received).digest(), createHash("sha256").update(expected).digest());
}

export function authorizedSnapshotAgent(request: Request, tenantId: string, keys: Map<string, string>): boolean {
  const received = bearer(request);
  const expected = keys.get(tenantId);
  return Boolean(received && expected && secureMatch(received, expected));
}

export function authorizedAnySnapshotAgent(request: Request, keys: Map<string, string>): boolean {
  const received = bearer(request);
  if (!received) return false;
  let matched = false;
  for (const expected of keys.values()) matched = secureMatch(received, expected) || matched;
  return matched;
}
