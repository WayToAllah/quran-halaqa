import {
  collection,
  doc,
  getDocFromServer,
  getDocs,
  setDoc,
  runTransaction,
  onSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from './firebase';
import { studentConverter } from './converters';
import { assertUnchanged, nextRevision, WriteConflictError } from './writeConflict';
import { genParentToken } from '../domain/ids';
import type { Student } from '../types';

/**
 * Every student read/write for a given halaqa goes through this module —
 * no other file should call `doc()`/`collection()` on the students path
 * directly. This is what makes it possible to, e.g., swap the underlying
 * storage or add caching later without touching feature code.
 */
function studentsCollection(mosqueId: string, halaqaId: string) {
  return collection(db, 'mosques', mosqueId, 'halaqat', halaqaId, 'students').withConverter(
    studentConverter,
  );
}

export function studentDocRef(mosqueId: string, halaqaId: string, studentId: string) {
  return doc(db, 'mosques', mosqueId, 'halaqat', halaqaId, 'students', studentId).withConverter(
    studentConverter,
  );
}

/** Live-subscribes to the full student list for a halaqa (typically ≤50 rows —
 * see PROJECT_CONTEXT.md §10 — so loading the whole collection is intentional,
 * unlike `records`, which is paginated/queried instead). */
export function subscribeStudents(
  mosqueId: string,
  halaqaId: string,
  onChange: (students: Student[]) => void,
  onError: (err: unknown) => void,
): Unsubscribe {
  return onSnapshot(
    studentsCollection(mosqueId, halaqaId),
    (snap) => onChange(snap.docs.map((d) => d.data())),
    onError,
  );
}

/** One-shot fetch of the full student list — used when recomputing publicStats
 * (needs all students for cross-student ranking), where a live subscription
 * isn't wanted. */
export async function getAllStudents(mosqueId: string, halaqaId: string): Promise<Student[]> {
  const snap = await getDocs(studentsCollection(mosqueId, halaqaId));
  return snap.docs.map((d) => d.data());
}

/** Only for a freshly generated id. Firestore can queue this write offline. */
export function createStudent(mosqueId: string, halaqaId: string, student: Student): Promise<void> {
  return setDoc(studentDocRef(mosqueId, halaqaId, student.id), {
    ...student,
    revision: nextRevision({}),
  });
}

/** Explicit reload after a conflict must bypass a possibly stale local cache. */
export async function getStudentFromServer(
  mosqueId: string,
  halaqaId: string,
  studentId: string,
): Promise<Student> {
  const student = (await getDocFromServer(studentDocRef(mosqueId, halaqaId, studentId))).data();
  if (!student) throw new WriteConflictError('missing');
  return student;
}

const profileFields = [
  'name',
  'age',
  'grade',
  'joinDate',
  'school',
  'phonePrimary',
  'phoneSecondary',
] as const;
type ProfileChanges = Partial<Pick<Student, (typeof profileFields)[number]>>;

/** A stale form must never recreate a deleted student or replace their link. */
export function updateStudent(
  mosqueId: string,
  halaqaId: string,
  original: Student,
  fields: ProfileChanges,
): Promise<Student> {
  const ref = studentDocRef(mosqueId, halaqaId, original.id);
  return runTransaction(db, async (tx) => {
    const current = (await tx.get(ref)).data();
    assertUnchanged(original, current);
    const patch: ProfileChanges = {};
    for (const key of profileFields) {
      const value = fields[key];
      if (value !== undefined && value !== (current[key] ?? '')) patch[key] = value;
    }
    if (!Object.keys(patch).length) return current;
    const changes = { ...patch, revision: nextRevision(current) };
    tx.update(ref, changes);
    return { ...current, ...changes };
  });
}

/** Two teachers requesting the first link must receive the same token. */
export function ensureParentToken(
  mosqueId: string,
  halaqaId: string,
  studentId: string,
): Promise<Student & { parentToken: string }> {
  const ref = studentDocRef(mosqueId, halaqaId, studentId);
  return runTransaction(db, async (tx) => {
    const current = (await tx.get(ref)).data();
    if (!current) throw new WriteConflictError('missing');
    if (current.parentToken) return { ...current, parentToken: current.parentToken };
    const changes = { parentToken: genParentToken(), revision: nextRevision(current) };
    tx.update(ref, changes);
    return { ...current, ...changes };
  });
}

/** Undo cannot overwrite a profile restored or edited on another device. */
export function restoreStudent(
  mosqueId: string,
  halaqaId: string,
  deleted: Student,
): Promise<Student> {
  const ref = studentDocRef(mosqueId, halaqaId, deleted.id);
  return runTransaction(db, async (tx) => {
    if ((await tx.get(ref)).exists()) throw new WriteConflictError('exists');
    const restored = { ...deleted, revision: nextRevision(deleted) };
    tx.set(ref, restored);
    return restored;
  });
}

/** Requires a connection. Firestore retries if another device changes the student.
 * Return the committed version so undo restores exactly what was deleted. */
export function deleteStudent(
  mosqueId: string,
  halaqaId: string,
  original: Student,
): Promise<Student> {
  const ref = studentDocRef(mosqueId, halaqaId, original.id);
  return runTransaction(db, async (tx) => {
    const current = (await tx.get(ref)).data();
    assertUnchanged(original, current);
    const expectedToken = original.parentToken;
    if (current.parentToken !== expectedToken) throw new WriteConflictError('changed');
    if (expectedToken !== undefined) {
      if (!expectedToken || typeof expectedToken !== 'string' || expectedToken.includes('/')) {
        throw new Error('Invalid parent link');
      }
      const page = doc(db, 'publicStats', expectedToken);
      const stats = (await tx.get(page)).data();
      if (
        stats &&
        ((stats.mosqueId ?? 'altayseer') !== mosqueId ||
          (stats.halaqaId !== undefined && stats.halaqaId !== halaqaId))
      ) {
        throw new Error('Parent link belongs to another group');
      }
      tx.delete(page);
    }
    tx.delete(ref);
    return { ...current, id: ref.id };
  });
}
