import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

function compile(path, replacement) {
  const source = readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText.replace('from "@/lib/powerbi-rls"', `from "${replacement}"`);
  return `data:text/javascript;base64,${Buffer.from(output).toString('base64')}`;
}

const validator = compile('../src/lib/powerbi-rls.ts', '');
const { reportRolesFromScan, roleNamesFromFabricDefinition } = await import(compile('../src/lib/powerbi-rls-scan.ts', validator));

const workspace = {
  reports: [{ id: 'report-1', datasetId: 'dataset-1' }, { id: 'report-2', datasetId: 'dataset-2' }],
  datasets: [
    { id: 'dataset-1', tables: [{}], roles: [{ name: 'Tudo' }, { name: 'CD Sudeste' }] },
    { id: 'dataset-2', tables: [{}] },
  ],
};
assert.deepEqual(reportRolesFromScan(workspace, 'REPORT-1'), { status: 'found', roles: ['Tudo', 'CD Sudeste'] });
assert.deepEqual(reportRolesFromScan(workspace, 'report-2'), { status: 'found', roles: [] });
assert.deepEqual(reportRolesFromScan(workspace, 'unknown'), { status: 'missing' });
assert.deepEqual(reportRolesFromScan({ ...workspace, datasets: [{ id: 'dataset-1', schemaRetrievalError: true }] }, 'report-1'),
  { status: 'incomplete', datasetId: 'dataset-1', rolesRequired: false });
assert.deepEqual(reportRolesFromScan({ ...workspace, datasets: [{ id: 'dataset-1', roles: [{ name: 'Tudo' }, { name: 'Tudo' }] }] }, 'report-1'),
  { status: 'incomplete', datasetId: 'dataset-1', rolesRequired: false });
assert.deepEqual(reportRolesFromScan({ ...workspace, datasets: [{ id: 'dataset-1', tables: [{}], isEffectiveIdentityRolesRequired: true }] }, 'report-1'),
  { status: 'incomplete', datasetId: 'dataset-1', rolesRequired: true });
const fabric = { definition: { parts: [
  { path: 'definition/model.tmdl', payload: Buffer.from('model Model').toString('base64') },
  { path: 'definition/roles/TodosOsDados.tmdl', payload: Buffer.from('role TodosOsDados\n\tmodelPermission: read').toString('base64') },
  { path: 'definition/roles/CD Sudeste.tmdl', payload: Buffer.from("role 'CD Sudeste'\n\tmodelPermission: read").toString('base64') },
] } };
assert.deepEqual(roleNamesFromFabricDefinition(fabric), ['TodosOsDados', 'CD Sudeste']);
assert.equal(roleNamesFromFabricDefinition({ definition: { parts: [{ path: 'definition/roles/Test.tmdl', payload: Buffer.from('role Test').toString('base64') }] } }), null);
console.log('RLS scan: papéis, modelo sem RLS e metadados incompletos passaram.');
