import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const source = readFileSync(fileURLToPath(new URL('../src/lib/catalog-access.ts', import.meta.url)), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { catalogScope, canSeeCatalogItem, canMutateCatalogItem } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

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
const assignedAdmin = {
  role: 'admin', companyId: 'company-a',
  permissions: {
    adminCompanyAccess: 'assigned',
    canViewDashboardList: true,
    canViewResourceList: true,
    allowedDashboards: { 'company-b': ['report-1'] },
    allowedResources: { 'company-b': 'all' },
  },
};
assert.equal(catalogScope(assignedAdmin, 'dashboard', 'company-a'), 'all');
assert.deepEqual(catalogScope(assignedAdmin, 'dashboard', 'company-b'), ['report-1']);
assert.equal(canSeeCatalogItem(assignedAdmin, 'dashboard', 'company-b', 'report-2'), false);
assert.equal(catalogScope(assignedAdmin, 'dashboard', 'company-c'), null);
assert.equal(catalogScope(assignedAdmin, 'resource', 'company-b'), 'all');
assert.equal(catalogScope(assignedAdmin, 'resource', 'company-c'), null);
assert.equal(catalogScope({ ...assignedAdmin, permissions: { adminCompanyAccess: 'all' } }, 'dashboard', 'company-c'), 'all');
assert.equal(canMutateCatalogItem(assignedAdmin, 'dashboard', 'POST', 'new', null, 'company-b'), false);
assert.equal(canMutateCatalogItem(assignedAdmin, 'dashboard', 'PATCH', 'report-1', 'company-b', 'company-b'), true);
assert.equal(canMutateCatalogItem(assignedAdmin, 'dashboard', 'PATCH', 'report-2', 'company-b', 'company-b'), false);
assert.equal(canMutateCatalogItem(assignedAdmin, 'dashboard', 'PATCH', 'report-1', 'company-b', 'company-c'), false);
assert.equal(canMutateCatalogItem(assignedAdmin, 'resource', 'POST', 'new', null, 'company-b'), true);
assert.equal(canMutateCatalogItem(assignedAdmin, 'resource', 'DELETE', 'file-1', 'company-b', null), true);
console.log('Permissões do catálogo: cenários autorizados e negados passaram.');
