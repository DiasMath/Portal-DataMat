import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

function compile(path, replacement) {
  const source = readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText.replace('from "./powerbi-rls"', `from "${replacement}"`);
  return `data:text/javascript;base64,${Buffer.from(output).toString('base64')}`;
}

const roleModule = compile('../src/lib/powerbi-rls.ts', '');
const { resolvePowerBiRlsAccess, encodeDynamicRlsFilters, validDynamicRlsFilters, buildDynamicRlsAssignments } =
  await import(compile('../src/lib/powerbi-dynamic-rls.ts', roleModule));

const dashboardId = 'dashboardA';
const limited = { turnos: ['Manhã'], unidades: ['CD Sudeste'] };
assert.equal(encodeDynamicRlsFilters(limited), '|T:Manhã|U:CD Sudeste|');
assert.equal(encodeDynamicRlsFilters({ turnos: ['*'], unidades: ['*'] }), '|T:*|U:*|');
assert.deepEqual(resolvePowerBiRlsAccess('dynamic', [], {}, { [dashboardId]: limited }, dashboardId),
  { role: 'PortalAcesso', customData: '|T:Manhã|U:CD Sudeste|' });
assert.deepEqual(resolvePowerBiRlsAccess('dynamic', [], {}, { [dashboardId]: { turnos: ['Manhã', 'Tarde'], unidades: ['CD Sul'] } }, dashboardId),
  { role: 'PortalAcesso', customData: '|T:Manhã|T:Tarde|U:CD Sul|' });
assert.equal(resolvePowerBiRlsAccess('dynamic', [], {}, {}, dashboardId), undefined);
assert.equal(resolvePowerBiRlsAccess('dynamic', [], {}, { [dashboardId]: { turnos: ['Manhã'], unidades: [] } }, dashboardId), undefined);
assert.equal(validDynamicRlsFilters({ turnos: ['Manhã|U:CD Sul'], unidades: ['CD Sudeste'] }), false);
assert.equal(validDynamicRlsFilters({ turnos: ['*', 'Manhã'], unidades: ['CD Sudeste'] }), false);
assert.equal(resolvePowerBiRlsAccess('static', [], {}, {}, dashboardId), undefined);
assert.deepEqual(resolvePowerBiRlsAccess(undefined, ['SomenteCDSudeste'], { [dashboardId]: 'SomenteCDSudeste' }, {}, dashboardId),
  { role: 'SomenteCDSudeste' });
assert.deepEqual(resolvePowerBiRlsAccess('static', ['PortalAcesso', 'TodosOsDados'], { [dashboardId]: 'PortalAcesso' }, { [dashboardId]: limited }, dashboardId),
  { role: 'PortalAcesso', customData: '|T:Manhã|U:CD Sudeste|' });
assert.equal(resolvePowerBiRlsAccess('static', ['PortalAcesso', 'TodosOsDados'], { [dashboardId]: 'PortalAcesso' }, {}, dashboardId), undefined);
assert.equal(resolvePowerBiRlsAccess('none', [], {}, {}, dashboardId), null);
assert.equal(resolvePowerBiRlsAccess(undefined, undefined, undefined, undefined, dashboardId), null);
assert.equal(resolvePowerBiRlsAccess('static', ['SomenteCDSudeste'], {}, {}, dashboardId), undefined);
assert.equal(resolvePowerBiRlsAccess('pending', [], {}, {}, dashboardId), undefined);
const dashboard = { id: dashboardId, name: 'Teste', rlsMode: 'static' };
const savedFilters = buildDynamicRlsAssignments([dashboard], { [dashboardId]: 'PortalAcesso' }, {},
  { [dashboardId]: { turnos: 'Manhã, Tarde', unidades: 'CD Sudeste' } });
assert.deepEqual(savedFilters, { [dashboardId]: { turnos: ['Manhã', 'Tarde'], unidades: ['CD Sudeste'] } });
assert.deepEqual(buildDynamicRlsAssignments([dashboard], { [dashboardId]: 'PortalAcesso' }, savedFilters, {}), savedFilters);
assert.deepEqual(buildDynamicRlsAssignments([dashboard], {}, savedFilters, {}), {});
assert.throws(() => buildDynamicRlsAssignments([dashboard], { [dashboardId]: 'PortalAcesso' }, {}, {}),
  /Preencha Turnos e CDs/);
assert.throws(() => buildDynamicRlsAssignments([dashboard], { [dashboardId]: 'PortalAcesso' }, {},
  { [dashboardId]: { turnos: 'Manhã', unidades: '' } }), /Confira os Turnos e CDs/);
console.log('RLS dinâmica: filtros combinados, negações e compatibilidade passaram.');
