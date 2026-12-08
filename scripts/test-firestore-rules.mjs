import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, setDoc, updateDoc, serverTimestamp } from 'firebase/firestore';

const rules = readFileSync(fileURLToPath(new URL('../firestore.rules', import.meta.url)), 'utf8');
const testEnv = await initializeTestEnvironment({
  projectId: 'demo-datamat-security',
  firestore: { host: '127.0.0.1', port: 8080, rules },
});

try {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await Promise.all([
      setDoc(doc(db, 'users', 'member-a'), { role: 'user', authorized: true, companyId: 'company-a' }),
      setDoc(doc(db, 'users', 'member-b'), { role: 'user', authorized: true, companyId: 'company-b' }),
      setDoc(doc(db, 'users', 'admin-a'), { role: 'admin', authorized: true, companyId: 'company-a' }),
      setDoc(doc(db, 'users', 'admin-limited'), { role: 'admin', authorized: true, companyId: 'company-a', permissions: { adminCompanyAccess: 'assigned' } }),
      setDoc(doc(db, 'users', 'disabled-a'), { role: 'user', authorized: false, companyId: 'company-a' }),
      setDoc(doc(db, 'companies', 'company-a'), { name: 'Empresa A' }),
      setDoc(doc(db, 'companies', 'company-b'), { name: 'Empresa B' }),
      setDoc(doc(db, 'dashboards', 'report-a'), { companyId: 'company-a', name: 'Relatório A' }),
      setDoc(doc(db, 'resources', 'resource-a'), { companyId: 'company-a', name: 'Recurso A' }),
    ]);
  });

  const member = testEnv.authenticatedContext('member-a').firestore();
  const administrator = testEnv.authenticatedContext('admin-a').firestore();
  const limitedAdmin = testEnv.authenticatedContext('admin-limited').firestore();
  const disabled = testEnv.authenticatedContext('disabled-a').firestore();
  const guest = testEnv.unauthenticatedContext().firestore();

  await assertSucceeds(getDoc(doc(member, 'users', 'member-a')));
  await assertFails(getDoc(doc(member, 'users', 'member-b')));
  await assertFails(getDocs(collection(member, 'users')));
  await assertSucceeds(getDoc(doc(member, 'companies', 'company-a')));
  await assertFails(getDoc(doc(member, 'companies', 'company-b')));
  await assertFails(getDocs(collection(member, 'companies')));
  await assertFails(getDoc(doc(member, 'dashboards', 'report-a')));
  await assertFails(getDoc(doc(member, 'resources', 'resource-a')));
  await assertSucceeds(updateDoc(doc(member, 'users', 'member-a'), {
    lastLogin: serverTimestamp(), updatedAt: serverTimestamp(),
  }));
  await assertSucceeds(updateDoc(doc(member, 'users', 'member-a'), { crmTheme: 'dark' }));
  await assertFails(updateDoc(doc(member, 'users', 'member-a'), { role: 'admin' }));
  await assertFails(updateDoc(doc(member, 'users', 'member-b'), { crmTheme: 'dark' }));
  await assertFails(setDoc(doc(member, 'companies', 'company-a'), { name: 'Sobrescrita' }));

  await assertSucceeds(getDocs(collection(administrator, 'companies')));
  await assertSucceeds(getDoc(doc(administrator, 'dashboards', 'report-a')));
  await assertSucceeds(getDoc(doc(administrator, 'resources', 'resource-a')));
  await assertFails(updateDoc(doc(administrator, 'dashboards', 'report-a'), { name: 'Sobrescrita' }));
  await assertSucceeds(getDoc(doc(limitedAdmin, 'users', 'admin-limited')));
  await assertFails(getDoc(doc(limitedAdmin, 'users', 'member-b')));
  await assertFails(getDocs(collection(limitedAdmin, 'users')));
  await assertSucceeds(getDoc(doc(limitedAdmin, 'companies', 'company-a')));
  await assertFails(getDoc(doc(limitedAdmin, 'companies', 'company-b')));
  await assertFails(getDocs(collection(limitedAdmin, 'companies')));
  await assertFails(getDoc(doc(limitedAdmin, 'dashboards', 'report-a')));
  await assertFails(getDocs(collection(limitedAdmin, 'dashboards')));
  await assertFails(getDoc(doc(limitedAdmin, 'resources', 'resource-a')));
  await assertSucceeds(getDoc(doc(disabled, 'users', 'disabled-a')));
  await assertFails(getDoc(doc(disabled, 'companies', 'company-a')));
  await assertFails(getDoc(doc(guest, 'companies', 'company-a')));
  console.log('Regras do Firestore: leituras e escritas autorizadas/bloqueadas passaram.');
} finally {
  await testEnv.cleanup();
}
