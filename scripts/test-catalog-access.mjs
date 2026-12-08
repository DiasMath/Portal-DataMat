import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const source = readFileSync(fileURLToPath(new URL('../src/lib/catalog-access.ts', import.meta.url)), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { catalogScope, canSeeCatalogItem } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

const restricted = {
  role: 'user', companyId: 'company-a', defaultDashboardId: 'home',
  permissions: {
    canViewDashboardList: true,
    allowedDashboards: { 'company-b': ['report-1'], 'company-a': ['home'] },
    canViewResourceList: false,
    allowedResources: { 'company-b': ['file-1'] },
  },
};
assert.deepEqual(catalogScope(restricted, 'dashboard', 'company-b'), ['report-1']);
assert.equal(canSeeCatalogItem(restricted, 'dashboard', 'company-b', 'report-1'), true);
assert.equal(canSeeCatalogItem(restricted, 'dashboard', 'company-b', 'report-2'), false);
assert.equal(canSeeCatalogItem(restricted, 'dashboard', 'company-c', 'report-1'), false);
assert.equal(canSeeCatalogItem(restricted, 'dashboard', 'company-a', 'other'), false);
assert.equal(canSeeCatalogItem(restricted, 'resource', 'company-b', 'file-1'), true);
assert.equal(canSeeCatalogItem(restricted, 'resource', 'company-b', 'file-2'), false);

const ownCompany = { role: 'user', companyId: 'company-a', defaultDashboardId: 'home' };
assert.deepEqual(catalogScope(ownCompany, 'dashboard', 'company-a'), ['home']);
assert.equal(canSeeCatalogItem(ownCompany, 'dashboard', 'company-a', 'other'), false);
assert.equal(catalogScope(ownCompany, 'resource', 'company-a'), 'all');
assert.equal(catalogScope(ownCompany, 'dashboard', 'company-b'), null);

const global = { role: 'user', permissions: { canViewDashboardList: true, allowedDashboards: {} } };
assert.equal(catalogScope(global, 'dashboard', 'company-b'), 'all');
assert.equal(catalogScope({ role: 'admin' }, 'resource', 'company-b'), 'all');
console.log('Permissões do catálogo: cenários autorizados e negados passaram.');
