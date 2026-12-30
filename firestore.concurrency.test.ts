/** Exercise the actual v3 write paths with two isolated Firestore clients.
 * Only the Firebase initializer is replaced. No application credentials or
 * production project are used by this suite. */
import { readFileSync } from 'node:fs';
import { beforeAll, beforeEach, afterAll, expect, it, vi } from 'vitest';
import {
  initializeTestEnvironment,
  type RulesTestEnvironment,
  type RulesTestContext,
} from '@firebase/rules-unit-testing';
import {
  doc,
  getDocFromServer,
  setDoc,
  updateDoc,
  disableNetwork,
  enableNetwork,
  collection,
  getDocsFromServer,
} from 'firebase/firestore';
import {
  deleteStudent,
  restoreStudent,
  updateStudent,
  getStudentFromServer,
  ensureParentToken,
} from './src/data/students.repo';
import {
  saveRecord,
  deleteRecord,
  restoreRecord,
  saveGroupAttendance,
} from './src/data/records.repo';
import type { SessionRecord, Student } from './src/types';
import { setPublicStats } from './src/data/publicStats.repo';
import { buildStudentPublicStats } from './src/domain/stats';

let env: RulesTestEnvironment;
type Client = ReturnType<RulesTestContext['firestore']>;
let teacher: Client;
let manager: Client;
vi.mock('./src/data/firebase', () => ({
  get db() {
    if (!teacher) throw new Error('A test client is required');
    return teacher;
  },
}));

const mosque = 'local-mosque';
const halaqa = 'dawn';
const root = 'mosques/' + mosque;
const base = root + '/halaqat/' + halaqa;
const token = 'temporary-link';
const initial = { id: 's1', name: 'زيد', parentToken: token };
const original: SessionRecord = {
  id: 'r_1',
  date: '2026-05-01',
  studentId: 's1',
  newLoh: [{ sura: 'الملك', from: '1', to: '5' }],
};
const session: SessionRecord = {
  id: 'r_2',
  date: '2026-05-02',
  studentId: 's1',
  gradedRecordId: original.id,
  note: 'جلسة',
};
const profilePath = base + '/students/s1';
const reportPath = 'publicStats/' + token;
const path = (r: SessionRecord) => base + '/records/' + r.id;
const profile = () => getStudentFromServer(mosque, halaqa, initial.id);
const read = async (p: string) => (await getDocFromServer(doc(manager, p))).data();

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-quran-halaqa-rules-test',
    firestore: { host: '127.0.0.1', port: 8080, rules: readFileSync('firestore.rules', 'utf8') },
  });
  teacher = env.authenticatedContext('t').firestore();
  manager = env.authenticatedContext('owner').firestore();
});
afterAll(async () => {
  await env.cleanup();
});
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const docs: [string, object][] = [
      [root, { name: 'تجربة', ownerUid: 'owner' }],
      [root + '/members/owner', { role: 'owner' }],
      [root + '/members/t', { role: 'teacher', halaqaIds: [halaqa] }],
      [base, { name: 'الفجر' }],
      [profilePath, { name: initial.name, parentToken: token }],
      [reportPath, { mosqueId: mosque, halaqaId: halaqa, name: initial.name }],
    ];
    await Promise.all(docs.map(([p, body]) => setDoc(doc(db, p), body)));
  });
});

it('rejects a stale form after deletion, then rejects it again after intentional undo', async () => {
  const open = await profile();
  const removed = await deleteStudent(mosque, halaqa, open);
  await expect(updateStudent(mosque, halaqa, open, { name: 'تعديل قديم' })).rejects.toMatchObject({
    reason: 'missing',
  });
  expect(await read(profilePath)).toBeUndefined();
  expect(await read(reportPath)).toBeUndefined();
  await restoreStudent(mosque, halaqa, removed);
  await expect(updateStudent(mosque, halaqa, open, { name: 'تعديل قديم' })).rejects.toMatchObject({
    reason: 'changed',
  });
  await expect(restoreStudent(mosque, halaqa, removed)).rejects.toMatchObject({ reason: 'exists' });
  expect(await profile()).toEqual({ ...initial, revision: 1 });
});

it('rejects an edit or delete after a legacy device changed a field without incrementing revision', async () => {
  const open: Student = await profile();
  await updateDoc(doc(manager, profilePath), { phonePrimary: '01000000000' });
  await expect(updateStudent(mosque, halaqa, open, { name: 'تعديل قديم' })).rejects.toMatchObject({
    reason: 'changed',
  });
  await expect(deleteStudent(mosque, halaqa, open)).rejects.toMatchObject({ reason: 'changed' });
  await updateStudent(mosque, halaqa, await profile(), { name: 'زيد أحمد' });
  expect(await profile()).toMatchObject({
    name: 'زيد أحمد',
    phonePrimary: '01000000000',
    parentToken: token,
    revision: 1,
  });
  expect(await read(reportPath)).toBeDefined();
});

it('prevents a delayed report from replacing the page of a restored profile', async () => {
  const open = await profile();
  const report = {
    ...buildStudentPublicStats(open, [], 0, null, []),
    mosqueId: mosque,
    halaqaId: halaqa,
  };
  const deleted = await deleteStudent(mosque, halaqa, open);
  await setPublicStats(token, report, open);
  expect(await read(reportPath)).toBeUndefined();
  const restored = await restoreStudent(mosque, halaqa, deleted);
  const fresh = { ...report, updatedAt: report.updatedAt + 1 };
  await setPublicStats(token, fresh, restored);
  await setPublicStats(token, report, open);
  expect(await read(reportPath)).toEqual(fresh);
});

it('commits only one concurrent edit and allocates a single shared link', async () => {
  await setDoc(doc(manager, profilePath), { name: initial.name });
  const [a, b] = await Promise.all([
    ensureParentToken(mosque, halaqa, 's1'),
    ensureParentToken(mosque, halaqa, 's1'),
  ]);
  expect(a.parentToken).toBeTruthy();
  expect(b).toEqual(a);
  const open = await profile();
  const result = await Promise.allSettled(
    ['زيد أ', 'زيد ب'].map((name) => updateStudent(mosque, halaqa, open, { name })),
  );
  expect(result.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
  expect(result.find((x) => x.status === 'rejected')).toMatchObject({
    reason: { reason: 'changed' },
  });
  expect(await profile()).toMatchObject({ parentToken: a.parentToken, revision: 2 });
});

it('rolls back the assignment correction if its paired session was edited or deleted', async () => {
  await saveRecord(mosque, halaqa, original);
  await saveRecord(mosque, halaqa, session);
  const draft = { ...session, note: 'مسودة' };
  const correction = { ...original, newLoh: [{ sura: 'الملك', from: '1', to: '3' }] };
  await updateDoc(doc(manager, path(session)), { note: 'تعديل آخر' });
  await expect(
    saveRecord(mosque, halaqa, draft, correction, original, session),
  ).rejects.toMatchObject({ reason: 'changed' });
  expect((await read(path(original)))?.newLoh).toEqual(original.newLoh);
  await expect(deleteRecord(mosque, halaqa, session)).rejects.toMatchObject({ reason: 'changed' });
  const updated = { ...session, note: 'تعديل آخر' };
  await deleteRecord(mosque, halaqa, updated);
  await expect(saveRecord(mosque, halaqa, draft, null, null, updated)).rejects.toMatchObject({
    reason: 'missing',
  });
  expect(await read(path(session))).toBeUndefined();
  await restoreRecord(mosque, halaqa, updated);
  await expect(restoreRecord(mosque, halaqa, session)).rejects.toMatchObject({ reason: 'exists' });
  const restored = { ...updated, revision: 1 };
  await saveRecord(mosque, halaqa, draft, correction, original, restored);
  expect(await read(path(session))).toMatchObject({ revision: 2, note: draft.note });
  expect(await read(path(original))).toMatchObject({ revision: 1, newLoh: correction.newLoh });
});

it('queues ordinary recitations and repeated attendance offline and reconciles on reconnect', async () => {
  await disableNetwork(teacher);
  const day = '2026-04-24';
  const writes = Promise.all([
    saveRecord(mosque, halaqa, original),
    saveGroupAttendance(mosque, halaqa, day, [initial]),
    saveGroupAttendance(mosque, halaqa, day, [initial]),
  ]);
  try {
    await setDoc(doc(manager, base + '/records/att_day_' + day + '_s1'), {
      studentId: 's1',
      date: day,
      attendance_only: true,
    });
    expect(await read(path(original))).toBeUndefined();
  } finally {
    await enableNetwork(teacher);
  }
  await writes;
  const rows = await getDocsFromServer(collection(manager, base + '/records'));
  expect(rows.size).toBe(2);
  expect(rows.docs.filter((d) => d.data().attendance_only)).toHaveLength(1);
  expect(await read(path(original))).toMatchObject({ studentId: 's1', newLoh: original.newLoh });
});
