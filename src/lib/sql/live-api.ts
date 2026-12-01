function liveApiUrl(): string {
  const configured = process.env.LIVE_API_URL?.trim();
  if (!configured && process.env.NODE_ENV === 'production') {
    throw new Error('LIVE_API_URL_NOT_CONFIGURED');
  }
  const value = configured || 'http://127.0.0.1:8002';
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('LIVE_API_URL_INVALID');
  }
  const localHttp = process.env.NODE_ENV !== 'production' && parsed.protocol === 'http:' &&
    ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname);
  if (parsed.username || parsed.password || parsed.search || parsed.hash ||
      (parsed.protocol !== 'https:' && !localHttp)) {
    throw new Error('LIVE_API_URL_INVALID');
  }
  return value.replace(/\/+$/, '');
}

let verifiedAt = 0;
let verification: Promise<void> | null = null;
const HEALTH_TTL_MS = 60_000;

async function verifyLiveApiVersion() {
  if (Date.now() - verifiedAt < HEALTH_TTL_MS) return;
  if (!verification) {
    verification = (async () => {
      const timeout = process.env.NODE_ENV === 'production' ? 90_000 : 3_000;
      const response = await fetch(`${liveApiUrl()}/health`, { cache: 'no-store', signal: AbortSignal.timeout(timeout) });
      if (!response.ok || (await response.json()).live_sql_version !== 3) {
        throw new Error('LIVE_API_BACKEND_OUTDATED');
      }
      verifiedAt = Date.now();
    })();
  }
  const pending = verification;
  try { await pending; }
  finally { if (verification === pending) verification = null; }
}

export function liveApiFailureMessage(error: unknown): string {
  if (error instanceof Error && error.name === 'TimeoutError') {
    return 'O serviço Live API demorou a responder. No plano gratuito, aguarde o início do serviço e tente novamente.';
  }
  if (error instanceof Error && error.message === 'LIVE_API_BACKEND_OUTDATED') {
    return 'Serviço Live API desatualizado na URL configurada. Publique a versão atual do FastAPI.';
  }
  if (error instanceof Error && error.message === 'LIVE_API_URL_NOT_CONFIGURED') {
    return 'Configure LIVE_API_URL no ambiente do Portal e publique novamente.';
  }
  if (error instanceof Error && error.message === 'LIVE_API_URL_INVALID') {
    return 'LIVE_API_URL inválida. Em produção, configure a URL HTTPS do FastAPI.';
  }
  if (error instanceof Error && error.message === 'LIVE_API_INTERNAL_KEY não configurada no Portal') {
    return 'Configure LIVE_API_INTERNAL_KEY no Portal e reinicie o Next.js.';
  }
  return 'Serviço Live API indisponível. Confira a URL e a disponibilidade do FastAPI.';
}

export async function liveApi(path: string, userId: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', body?: unknown) {
  const key = process.env.LIVE_API_INTERNAL_KEY;
  if (!key) throw new Error('LIVE_API_INTERNAL_KEY não configurada no Portal');
  await verifyLiveApiVersion();
  const response = await fetch(`${liveApiUrl()}${path}`, {
    method,
    headers: {
      'X-Live-API-Key': key,
      'X-Live-User': userId,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
    signal: AbortSignal.timeout(path.endsWith('/page') ? 90_000 : process.env.NODE_ENV === 'production' ? 25_000 : 15_000),
  });
  const data = await response.json();
  return { status: response.status, data };
}
