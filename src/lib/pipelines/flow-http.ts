export const FLOW_DRAFT_MAX_BYTES = 256 * 1024;

export class FlowRequestError extends Error {
  status: number;
  currentRevision?: number;
  constructor(status: number, message: string, currentRevision?: number) {
    super(message);
    this.status = status;
    this.currentRevision = currentRevision;
  }
}

export function flowEtag(revision: number): string { return `"rev-${revision}"`; }

export function assertFlowSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  const expected = new URL(request.url).origin;
  const host = request.headers.get("host");
  const localOrigin = process.env.NODE_ENV !== "production" && host !== null &&
    /^(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(host) && origin === `http://${host}`;
  if (fetchSite === "cross-site" || (origin ? origin !== expected && !localOrigin : fetchSite !== "same-origin")) {
    throw new FlowRequestError(403, "Origem não permitida.");
  }
}

export function expectedFlowRevision(header: string | null): number {
  if (!header) throw new FlowRequestError(428, "If-Match é obrigatório para salvar alterações.");
  const match = /^"rev-([1-9]\d*)"$/.exec(header);
  if (!match) throw new FlowRequestError(400, "If-Match inválido.");
  const revision = Number(match[1]);
  if (!Number.isSafeInteger(revision)) throw new FlowRequestError(400, "If-Match inválido.");
  return revision;
}

export function assertFlowRevision(expected: number, current: number): void {
  if (expected !== current) throw new FlowRequestError(409, "Versão desatualizada. Recarregue o flow antes de salvar.", current);
}

export async function readFlowJson(request: Request): Promise<unknown> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    throw new FlowRequestError(415, "Content-Type deve ser application/json.");
  }
  const length = Number(request.headers.get("content-length"));
  if (Number.isFinite(length) && length > FLOW_DRAFT_MAX_BYTES) throw new FlowRequestError(413, "Flow muito grande.");
  const reader = request.body?.getReader();
  if (!reader) throw new FlowRequestError(400, "Corpo vazio.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > FLOW_DRAFT_MAX_BYTES) {
      await reader.cancel();
      throw new FlowRequestError(413, "Flow muito grande.");
    }
    chunks.push(value);
  }
  if (!size) throw new FlowRequestError(400, "Corpo vazio.");
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw new FlowRequestError(400, "JSON inválido.");
  }
}
