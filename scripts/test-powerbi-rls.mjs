import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const source = readFileSync(fileURLToPath(new URL('../src/lib/powerbi-rls.ts', import.meta.url)), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { resolvePowerBiRlsRole, validPowerBiRlsRoles, validPowerBiRlsAssignments } =
  await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

const roles = ['TodosOsDados', 'SomenteCDSudeste'];
const assignments = { dashboardA: 'SomenteCDSudeste', dashboardB: 'TodosOsDados' };
assert.equal(resolvePowerBiRlsRole(undefined, undefined, 'dashboardA'), null);
assert.equal(resolvePowerBiRlsRole([], undefined, 'dashboardA'), null);
assert.equal(resolvePowerBiRlsRole(roles, assignments, 'dashboardA'), 'SomenteCDSudeste');
assert.equal(resolvePowerBiRlsRole(roles, assignments, 'dashboardB'), 'TodosOsDados');
assert.equal(resolvePowerBiRlsRole(roles, assignments, 'dashboardC'), undefined);
assert.equal(resolvePowerBiRlsRole(roles, undefined, 'dashboardA'), undefined);
assert.equal(resolvePowerBiRlsRole(roles, { dashboardA: 'OutroPapel' }, 'dashboardA'), undefined);
assert.equal(resolvePowerBiRlsRole({ enabled: false }, assignments, 'dashboardA'), undefined);
assert.equal(validPowerBiRlsRoles(['Role', 'Role']), false);
assert.equal(validPowerBiRlsRoles(['Role', '']), false);
assert.equal(validPowerBiRlsAssignments({ 'bad/id': 'Role' }), false);
console.log('RLS: acesso completo, limitado e negações passaram.');
