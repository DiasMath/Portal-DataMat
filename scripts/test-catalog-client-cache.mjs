import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const source = readFileSync(path.join(process.cwd(), 'src/lib/catalog-client-cache.ts'), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const loadedModule = { exports: {} };
new Function('module', 'exports', 'require', compiled)(loadedModule, loadedModule.exports, require);
const { loadCatalogItems, cachedCatalogItems, clearCatalogCache } = loadedModule.exports;

const originalFetch = globalThis.fetch;
try {
  let completeFetch;
  let requests = 0;
  globalThis.fetch = () => {
    requests += 1;
    return new Promise((resolve) => { completeFetch = resolve; });
  };

  const first = loadCatalogItems('dashboard', 'company', 'user-a');
  const duplicate = loadCatalogItems('dashboard', 'company', 'user-a');
  assert.equal(requests, 1, 'consultas simultâneas devem compartilhar a mesma requisição');

  clearCatalogCache();
  completeFetch({ ok: true, json: async () => ({ company: { id: 'company', name: 'Empresa' }, items: [{ id: 'report', name: 'Relatório' }] }) });
  await Promise.all([first, duplicate]);
  assert.equal(cachedCatalogItems('dashboard', 'company', 'user-a'), undefined,
    'uma resposta pendente não pode recriar o cache após o logout');
  assert.equal(cachedCatalogItems('dashboard', 'company', 'user-b'), undefined,
    'outro usuário não pode receber itens do perfil anterior');
  console.log('Cache do catálogo: deduplicação e limpeza após logout passaram.');
} finally {
  globalThis.fetch = originalFetch;
}
