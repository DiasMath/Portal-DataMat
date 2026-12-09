import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(fileURLToPath(new URL('../src/lib/auth-helpers.ts', import.meta.url)), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

let authChecks = 0;
let profileReads = 0;
let profile = { role: 'admin', authorized: true, permissions: { canEdit: true } };
const firebase = {
  adminAuth: {
    verifySessionCookie: async () => {
      authChecks += 1;
      return { uid: 'user-1', email: 'user@example.test' };
    },
  },
  adminDb: {
    collection: () => ({
      doc: () => ({
        get: async () => {
          profileReads += 1;
          return { exists: true, data: () => profile };
        },
      }),
    }),
  },
};
const exports = {};
vm.runInNewContext(compiled, {
  exports,
  require: (name) => name === 'crypto' ? { createHash } : firebase,
  setInterval: () => 0,
  console,
});

const request = { cookies: { get: () => ({ value: 'session-cookie' }) } };
assert.equal((await exports.validateAdmin(request))?.role, 'admin');
profile = { role: 'admin', authorized: true, permissions: { canEdit: false } };
assert.equal((await exports.validateAdmin(request))?.userData.permissions.canEdit, false,
  'permissões editadas devem aparecer na requisição seguinte');
profile = { role: 'user', authorized: true, permissions: { canEdit: false } };
assert.equal(await exports.validateAdmin(request), null, 'admin revogado deve perder acesso na próxima requisição');
assert.equal((await exports.validateAuthorized(request))?.role, 'user');
profile = { role: 'user', authorized: false, permissions: { canEdit: false } };
assert.equal(await exports.validateAuthorized(request), null, 'usuário desautorizado deve perder acesso na próxima requisição');
assert.equal(authChecks, 1, 'a verificação do cookie pode permanecer em cache');
assert.equal(profileReads, 5, 'o perfil deve ser lido novamente em cada requisição');
console.log('Revogação de permissões: acesso atualizado na requisição seguinte.');
