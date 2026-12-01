/** Execute a Live API SELECT in the user's browser; API credentials stay in Python. */

import { deleteLiveCache, getLiveCache, liveCacheKey, putLiveCache } from './live-page-cache';

type Page = {
  rows: Record<string, unknown>[];
  columns: string[];
  children: Record<string, Record<string, unknown>[]>;
  child_columns?: Record<string, string[]>;
  checkpoint: Record<string, unknown>;
  complete: boolean;
  pages: number;
  records: number;
};

type Plan = { endpoints: Array<{ dataset: string }>; child_tables: string[] };

type Collected = { rows: Record<string, unknown>[]; columns: Set<string>; children: Record<string, Record<string, unknown>[]>; childColumns: Record<string, Set<string>>; pages: number; records: number };
type StoredCollection = Omit<Collected, 'columns' | 'childColumns'> & { columns: string[]; childColumns: Record<string, string[]> };

let activeController: AbortController | null = null;

function setting(key: string, fallback: number, maximum: number): number {
  const value = Number(localStorage.getItem(key));
  return Number.isSafeInteger(value) && value > 0 ? Math.min(value, maximum) : fallback;
}

export function cancelBrowserLive(): void {
  activeController?.abort();
}

function quote(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

async function post<T>(url: string, body: unknown, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
  const data = await response.json();
  if (!response.ok) throw new Error(data.detail || data.error || `Falha HTTP ${response.status}`);
  return data as T;
}

function normalize(value: unknown): unknown {
  if (typeof value === 'bigint') return Number.isSafeInteger(Number(value)) ? Number(value) : value.toString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) result[key] = normalize(item);
    return result;
  }
  return value;
}

async function collect(userId: string, sourceId: string, dataset: string, sql: string, parameters: Record<string, unknown>,
                       reuse: boolean, maxPages: number, signal: AbortSignal, progress: (message: string) => void): Promise<Collected> {
  const key = liveCacheKey('pages', userId, sourceId, dataset, sql, parameters);
  if (reuse) {
    const cached = await getLiveCache<StoredCollection>(key, userId);
    if (signal.aborted) throw new Error('Execução cancelada');
    if (cached) {
      progress(`Reutilizando ${dataset}: ${cached.pages} página(s), ${cached.records} registro(s)`);
      return { ...cached, columns: new Set(cached.columns), childColumns: Object.fromEntries(
        Object.entries(cached.childColumns).map(([name, columns]) => [name, new Set(columns)])) };
    }
  } else await deleteLiveCache(key);
  const result: Collected = { rows: [], columns: new Set(), children: {}, childColumns: {}, pages: 0, records: 0 };
  let checkpoint: Record<string, unknown> | null = null;
  for (let attempt = 0; attempt < maxPages; attempt++) {
    if (signal.aborted) throw new Error('Execução cancelada');
    const page: Page = await post<Page>(`/api/sql/live/sources/${sourceId}/page`,
      { sql, dataset, parameters, checkpoint, reuse }, signal);
    if (!page.complete && page.pages <= result.pages) throw new Error('A paginação da API não avançou');
    result.rows.push(...page.rows);
    page.columns.forEach((name) => result.columns.add(name));
    for (const [name, rows] of Object.entries(page.children)) {
      (result.children[name] ||= []).push(...rows);
      const columns = (result.childColumns[name] ||= new Set());
      (page.child_columns?.[name] || Object.keys(rows[0] || {})).forEach((column) => columns.add(column));
    }
    result.pages = page.pages;
    result.records = page.records;
    checkpoint = page.checkpoint;
    progress(`Coletando ${dataset}: ${result.pages} página(s), ${result.records} registro(s)`);
    if (page.complete) {
      if (signal.aborted) throw new Error('Execução cancelada');
      await putLiveCache(key, userId, sourceId, { ...result, columns: [...result.columns], childColumns: Object.fromEntries(
        Object.entries(result.childColumns).map(([name, columns]) => [name, [...columns]])) } satisfies StoredCollection);
      return result;
    }
  }
  throw new Error(`Limite de ${maxPages} páginas atingido. Aumente-o em Limites para continuar.`);
}

export async function executeLiveInBrowser(input: {
  userId: string;
  sourceId: string;
  sql: string;
  parameters: Record<string, unknown>;
  reuse: boolean;
  onProgress: (message: string) => void;
}): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  activeController = controller;
  const started = performance.now();
  const maxGridRows = setting('live-api-grid-rows', 5_000, 50_000);
  const maxPages = setting('live-api-max-pages', 100_000, 100_000);
  try {
    const planKey = liveCacheKey('plan', input.userId, input.sourceId, input.sql, input.parameters);
    let plan = input.reuse ? await getLiveCache<Plan>(planKey, input.userId) : null;
    if (controller.signal.aborted) throw new Error('Execução cancelada');
    if (!plan) {
      if (!input.reuse) await deleteLiveCache(planKey);
      plan = await post<Plan>(`/api/sql/live/sources/${input.sourceId}/preview`,
        { sql: input.sql, parameters: input.parameters, reuse: false }, controller.signal);
      if (!controller.signal.aborted) await putLiveCache(planKey, input.userId, input.sourceId, plan);
    }
    const collections: Array<{ dataset: string; pages: number; records: number; reused?: boolean }> = [];
    const tables = new Map<string, { rows: Record<string, unknown>[]; columns: string[] }>();
    for (const endpoint of plan.endpoints) {
      const collected = await collect(input.userId, input.sourceId, endpoint.dataset, input.sql, input.parameters,
        input.reuse, maxPages, controller.signal, input.onProgress);
      tables.set(endpoint.dataset, { rows: collected.rows, columns: [...collected.columns] });
      for (const [name, rows] of Object.entries(collected.children)) {
        if (plan.child_tables.includes(name)) tables.set(name, { rows, columns: [...collected.childColumns[name]] });
      }
      collections.push({ dataset: endpoint.dataset, pages: collected.pages, records: collected.records });
    }
    const apiMs = performance.now() - started;
    input.onProgress('Preparando DuckDB no navegador');
    const duckdb = await import('@duckdb/duckdb-wasm/dist/duckdb-browser');
    if (!(await duckdb.getPlatformFeatures()).wasmExceptions) {
      throw new Error('Este navegador não suporta DuckDB-Wasm. Desative Executar no navegador para usar o servidor.');
    }
    const assetUrl = (path: string) => new URL(path, window.location.origin).href;
    const localBundle = {
      mvp: { mainModule: assetUrl('/duckdb/duckdb-eh.wasm'), mainWorker: assetUrl('/duckdb/duckdb-browser-eh.worker.js') },
      eh: { mainModule: assetUrl('/duckdb/duckdb-eh.wasm'), mainWorker: assetUrl('/duckdb/duckdb-browser-eh.worker.js') },
    };
    const bundle = await duckdb.selectBundle(localBundle);
    if (!bundle.mainWorker || !bundle.mainModule) throw new Error('DuckDB-Wasm indisponível neste navegador');
    const worker = new Worker(bundle.mainWorker);
    const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker);
    let instantiated = false;
    try {
      const workerFailure = new Promise<never>((_resolve, reject) => {
        worker.addEventListener('error', () => reject(new Error('Não foi possível iniciar o DuckDB no navegador. Verifique os arquivos DuckDB publicados.')), { once: true });
      });
      await Promise.race([db.instantiate(bundle.mainModule, bundle.pthreadWorker), workerFailure]);
      instantiated = true;
      await db.open({ path: ':memory:' });
      const connection = await db.connect();
      try {
        let index = 0;
        for (const [name, table] of tables) {
          if (controller.signal.aborted) throw new Error('Execução cancelada');
          if (table.rows.length) {
            const path = `datamat_${index++}.json`;
            await db.registerFileText(path, JSON.stringify(table.rows));
            try {
              await connection.insertJSONFromPath(path, { name });
            } finally {
              await db.dropFile(path);
            }
          } else {
            const columns = table.columns.length ? table.columns : ['_empty'];
            await connection.query(`CREATE TABLE ${quote(name)} (${columns.map((column) => `${quote(column)} VARCHAR`).join(', ')})`);
          }
        }
        await connection.query('SET enable_external_access=false');
        const queryStart = performance.now();
        const cleanSql = input.sql.trim().replace(/;+\s*$/, '');
        const limitedSql = `SELECT * FROM (${cleanSql}) AS datamat_result LIMIT ${maxGridRows + 1}`;
        const arrow = await connection.query(limitedSql);
        const allRows = arrow.toArray().map((row: { toJSON: () => unknown }) => normalize(row.toJSON()) as Record<string, unknown>);
        const truncated = allRows.length > maxGridRows;
        const rows = truncated ? allRows.slice(0, maxGridRows) : allRows;
        const datasetColumns: Record<string, Array<{ name: string; type: string }>> = {};
        for (const name of tables.keys()) {
          const described = await connection.query(`DESCRIBE ${quote(name)}`);
          datasetColumns[name] = described.toArray().map((row: { toJSON: () => unknown }) => {
            const value = row.toJSON() as Record<string, unknown>;
            return { name: String(value.column_name), type: String(value.column_type) };
          });
        }
        const sqlMs = performance.now() - queryStart;
        return { success: true, type: 'select', columns: arrow.schema.fields.map((field: { name: string }) => field.name), rows,
          row_count: rows.length, api_ms: Math.round(apiMs), sql_ms: Math.round(sqlMs),
          collection: collections, dataset_columns: datasetColumns,
          message: `${rows.length} linha(s) · API ${apiMs.toFixed(0)} ms · DuckDB no navegador ${sqlMs.toFixed(0)} ms` +
            (truncated ? ` · grade limitada a ${maxGridRows} linhas; use LIMIT ou agregação` : '') };
      } finally {
        await connection.close();
      }
    } finally {
      if (instantiated) await db.terminate();
      else worker.terminate();
    }
  } finally {
    if (activeController === controller) activeController = null;
  }
}
