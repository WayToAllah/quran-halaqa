// Launched exclusively by Firebase emulators:exec. Use the browser SDK and
// the real rules to seed a fresh, throwaway project. No admin credentials.
import assert from 'node:assert/strict';
import { tsImport } from 'tsx/esm/api';
import { initializeApp, deleteApp } from 'firebase/app';
import {
  initializeAuth,
  inMemoryPersistence,
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import {
  getFirestore,
  connectFirestoreEmulator,
  collection,
  doc,
  setDoc,
  getDocFromServer,
  getDocsFromServer,
  terminate,
} from 'firebase/firestore';

const projectId = 'demo-halaqa-v4';
const host = '127.0.0.1';
const firestorePort = 8189;
const authURL = 'http://127.0.0.1:9198';
const port = 5179;
const password = 'HalaqaDemo4!';
const email = (role) => role + '@halaqa.example.test';

for (const [name, expected] of Object.entries({
  GCLOUD_PROJECT: projectId,
  FIREBASE_AUTH_EMULATOR_HOST: new URL(authURL).host,
  FIRESTORE_EMULATOR_HOST: `${host}:${firestorePort}`,
})) {
  if (process.env[name] !== expected) {
    throw new Error(
      `Refusing to seed. Expected ${name}=${expected}. Run npm run test:firebase-demo.`,
    );
  }
}

const app = initializeApp({ projectId, apiKey: 'local-demo-only' });
const auth = initializeAuth(app, { persistence: inMemoryPersistence });
connectAuthEmulator(auth, authURL);
const db = getFirestore(app);
connectFirestoreEmulator(db, host, firestorePort);
const mosque = 'mosques/altayseer';
const halaqa = mosque + '/halaqat/main';
const write = (path, data) => setDoc(doc(db, path), data);

async function login(role) {
  const { user } = await signInWithEmailAndPassword(auth, email(role), password);
  return user.uid;
}

async function seedAndCheck() {
  const { buildStudentPublicStats } = await tsImport('../src/domain/stats.ts', import.meta.url);
  const { localDateStr } = await tsImport('../src/domain/dates.ts', import.meta.url);
  for (const role of ['owner', 'member', 'guest']) {
    await createUserWithEmailAndPassword(auth, email(role), password);
    await signOut(auth);
  }
  // All accounts are created locally; the guest has no membership.
  const member = await login('member');
  const owner = await login('owner');
  await write(mosque, {
    id: 'altayseer',
    name: 'مسجد التجربة المحلية',
    createdAt: Date.now(),
    ownerUid: owner,
  });
  await write(mosque + '/members/' + owner, { role: 'owner' });
  await write(mosque + '/members/' + member, { role: 'admin' });
  await write('users/' + owner, { mosqueIds: ['altayseer'] });
  await write(halaqa, { name: 'حلقة الفجر', attendanceBadgeThreshold: 80 });

  const names = ['زيد التجريبي', 'مريم التجريبية', 'عمر التجريبي'];
  const date = localDateStr(new Date(Date.now() - 86400000));
  for (const [index, name] of names.entries()) {
    const studentId = 'local_' + index;
    const parentToken = 'localReport' + index;
    const record = {
      studentId,
      student: name,
      date,
      loh: { score: 90 - index * 5 },
      newLoh: [{ sura: 'الفاتحة', from: '1', to: '7' }],
    };
    await write(`${halaqa}/students/${studentId}`, { name, parentToken });
    await write(`${halaqa}/records/record_${index}`, record);
    const stats = buildStudentPublicStats(
      { id: studentId, name },
      [{ id: 'record_' + index, ...record }],
      1,
      1,
      [date],
    );
    await write('publicStats/' + parentToken, { ...stats, mosqueId: 'altayseer' });
  }

  await login('member');
  await write('users/' + member, { mosqueIds: ['altayseer'] });
  const membership = await getDocFromServer(doc(db, mosque + '/members/' + member));
  assert.equal(membership.data()?.role, 'admin');
  const roster = collection(db, halaqa, 'students');
  assert.equal((await getDocsFromServer(roster)).size, names.length);
  await login('guest');
  await assert.rejects(getDocsFromServer(roster), { code: 'permission-denied' });
  await signOut(auth);
  const parent = await getDocFromServer(doc(db, 'publicStats/localReport0'));
  assert.equal(parent.data()?.name, names[0]);
  console.log(
    'Local Firebase checks passed: sign-in, membership, roster, access denial, public report.',
  );
}

try {
  await seedAndCheck();
} finally {
  await terminate(db);
  await deleteApp(app);
}

if (process.argv.includes('--serve')) {
  const { createServer } = await import('vite');
  const server = await createServer({
    mode: 'firebase-demo',
    plugins: [
      {
        name: 'local-demo-html',
        transformIndexHtml(html) {
          // The parent page normally loads hosted fonts. No third-party
          // requests are needed to test a parent link from the local roster.
          return html
            .replace(/<link\b[^>]*href="https:\/\/fonts\.[^>]+>/g, '')
            .replace('<title>', '<title>تجربة محلية · ');
        },
      },
    ],
    server: {
      host,
      port,
      strictPort: true,
      headers: {
        'Content-Security-Policy':
          `connect-src 'self' http://${host}:${firestorePort} ${authURL} ws://${host}:${port}; ` +
          "frame-src 'none'; form-action 'self'; object-src 'none'; font-src 'self' data:; " +
          "img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'",
      },
    },
  });
  await server.listen();
  server.printUrls();
  console.log(`Local demo only — ${email('owner')} / ${password}`);
}
