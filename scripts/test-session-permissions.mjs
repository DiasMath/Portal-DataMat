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
const accessSource = readFileSync(fileURLToPath(new URL('../src/lib/access-transition.ts', import.meta.url)), 'utf8');
const accessCompiled = ts.transpileModule(accessSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
let now = Date.now();
class ClockDate extends Date {
  static now() { return now; }
}
const access = {};
vm.runInNewContext(accessCompiled, { exports: access, Date: ClockDate });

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
  require: (name) => {
    if (name === 'crypto') return { createHash };
    if (name === '@/lib/access-transition') return access;
    if (name === '@/lib/firebase-admin') return firebase;
    throw new Error(`Import inesperado: ${name}`);
  },
  setInterval: () => 0,
  Date: ClockDate,
  console,
});

const request = { cookies: { get: () => ({ value: 'session-cookie' }) } };
const simultaneous = await Promise.all([exports.validateAdmin(request), exports.validateAdmin(request)]);
assert.equal(simultaneous[0]?.role, 'admin');
assert.equal(simultaneous[1]?.role, 'admin');
assert.equal(authChecks, 1, 'requisições simultâneas compartilham a verificação do cookie');
assert.equal(profileReads, 1, 'requisições simultâneas compartilham só a leitura em andamento');
const future = () => {
  const effectiveAt = now + 10_000;
  return { toMillis: () => effectiveAt };
};
profile = {
  role: 'admin', authorized: true, permissions: { canEdit: false },
  accessTransition: {
    previous: { role: 'admin', authorized: true, permissions: { canEdit: true } },
    effectiveAt: future(),
  },
};
assert.equal((await exports.validateAdmin(request))?.userData.permissions.canEdit, true,
  'a edição deve continuar permitida durante os 10 segundos');
now += 10_001;
assert.equal((await exports.validateAdmin(request))?.userData.permissions.canEdit, false,
  'a edição deve ser revogada no fim do prazo');
profile = {
  role: 'user', authorized: true, permissions: { canEdit: false },
  accessTransition: {
    previous: { role: 'admin', authorized: true, permissions: { canEdit: false } },
    effectiveAt: future(),
  },
};
assert.equal((await exports.validateAdmin(request))?.role, 'admin');
now += 10_001;
assert.equal(await exports.validateAdmin(request), null, 'admin deve perder acesso após o prazo');
assert.equal((await exports.validateAuthorized(request))?.role, 'user');
profile = {
  role: 'user', authorized: false, permissions: { canEdit: false },
  accessTransition: {
    previous: { role: 'user', authorized: true, permissions: { canEdit: false } },
    effectiveAt: future(),
  },
};
assert.equal((await exports.validateAuthorized(request))?.authorized, true);
now += 10_001;
assert.equal(await exports.validateAuthorized(request), null, 'usuário desautorizado deve perder acesso após o prazo');
assert.equal(authChecks, 1, 'a verificação do cookie pode permanecer em cache');
assert.equal(profileReads, 8, 'o perfil deve ser lido novamente em cada requisição');
console.log('Revogação de permissões: prazo de 10 segundos aplicado pelo servidor.');
