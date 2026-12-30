import {
  collection,
  doc,
  getDocs,
  setDoc,
  updateDoc,
  runTransaction,
  onSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from './firebase';
import { studentConverter } from './converters';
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

export function saveStudent(mosqueId: string, halaqaId: string, student: Student): Promise<void> {
  return setDoc(studentDocRef(mosqueId, halaqaId, student.id), student);
}

export function updateStudent(
  mosqueId: string,
  halaqaId: string,
  studentId: string,
  patch: Partial<Student>,
): Promise<void> {
  return updateDoc(studentDocRef(mosqueId, halaqaId, studentId), patch);
}

/** Requires a connection. Firestore retries if another device changes the student.
 * Return the committed version so undo restores exactly what was deleted. */
export function deleteStudent(
  mosqueId: string,
  halaqaId: string,
  studentId: string,
  expectedToken: string | undefined,
): Promise<Student> {
  const ref = studentDocRef(mosqueId, halaqaId, studentId);
  return runTransaction(db, async (tx) => {
    const current = (await tx.get(ref)).data();
    if (!current || current.parentToken !== expectedToken) {
      throw new Error('Student or parent link changed');
    }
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
