import {
  collection,
  doc,
  setDoc,
  runTransaction,
  writeBatch,
  onSnapshot,
  query,
  where,
  orderBy,
  limit,
  getDocs,
  startAfter,
  type Unsubscribe,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { db } from './firebase';
import { recordConverter } from './converters';
import { assertUnchanged, nextRevision, WriteConflictError } from './writeConflict';
import { assignmentPairSignature, extractAssignedSuras } from '../domain/record';
import { genId } from '../domain/ids';
import { getStudentName } from '../domain/students';
import type { SessionRecord, Student } from '../types';

function recordsCollection(mosqueId: string, halaqaId: string) {
  return collection(db, 'mosques', mosqueId, 'halaqat', halaqaId, 'records').withConverter(
    recordConverter,
  );
}

export function recordDocRef(mosqueId: string, halaqaId: string, recordId: string) {
  return doc(db, 'mosques', mosqueId, 'halaqat', halaqaId, 'records', recordId).withConverter(
    recordConverter,
  );
}

/**
 * Live-subscribes to only the most recent `pageSize` records, newest first.
 *
 * This replaces the old `.on('value')` on the whole `records` RTDB tree,
 * which re-downloaded every session ever recorded on every single change —
 * fine at a few thousand records, a real problem an order of magnitude up.
 * The السجل screen calls `loadMore()` (a plain `getDocs` with `startAfter`,
 * not a second live listener) to page further back in history.
 */
export function subscribeRecentRecords(
  mosqueId: string,
  halaqaId: string,
  pageSize: number,
  onChange: (records: SessionRecord[], lastDoc: QueryDocumentSnapshot | null) => void,
  onError: (err: unknown) => void,
): Unsubscribe {
  const q = query(recordsCollection(mosqueId, halaqaId), orderBy('date', 'desc'), limit(pageSize));
  return onSnapshot(
    q,
    (snap) =>
      onChange(
        snap.docs.map((d) => d.data()),
        snap.docs[snap.docs.length - 1] ?? null,
      ),
    onError,
  );
}

/** One-time (non-live) page of older records, for "تحميل المزيد" in the log screen.
 * Returns the new records plus the new last-doc cursor for a further page. */
export async function loadMoreRecords(
  mosqueId: string,
  halaqaId: string,
  pageSize: number,
  afterDoc: QueryDocumentSnapshot,
): Promise<{ records: SessionRecord[]; lastDoc: QueryDocumentSnapshot | null }> {
  const q = query(
    recordsCollection(mosqueId, halaqaId),
    orderBy('date', 'desc'),
    startAfter(afterDoc),
    limit(pageSize),
  );
  const snap = await getDocs(q);
  return {
    records: snap.docs.map((d) => d.data()),
    lastDoc: snap.docs[snap.docs.length - 1] ?? null,
  };
}

/**
 * Targeted lookup used by شاشة التسجيل to auto-load a student's most recent
 * assignment — a single indexed query instead of loading every record and
 * filtering client-side (requires a composite index on
 * studentId + date desc, see firestore.indexes.json).
 */
export async function getMostRecentRecordForStudent(
  mosqueId: string,
  halaqaId: string,
  studentId: string,
): Promise<SessionRecord | null> {
  const q = query(
    recordsCollection(mosqueId, halaqaId),
    where('studentId', '==', studentId),
    orderBy('date', 'desc'),
    limit(1),
  );
  const snap = await getDocs(q);
  return snap.empty ? null : snap.docs[0].data();
}

/** All records for one student — used for that student's own history/stats,
 * not for the general log screen (which stays paginated). */
export async function getAllRecordsForStudent(
  mosqueId: string,
  halaqaId: string,
  studentId: string,
): Promise<SessionRecord[]> {
  const q = query(
    recordsCollection(mosqueId, halaqaId),
    where('studentId', '==', studentId),
    orderBy('date', 'desc'),
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => d.data());
}

/** All records in a date range (inclusive) — used by the إحصاءات screen's
 * month filter and by the public-stats recompute job. */
export async function getRecordsInDateRange(
  mosqueId: string,
  halaqaId: string,
  fromDate: string,
  toDate: string,
): Promise<SessionRecord[]> {
  const q = query(
    recordsCollection(mosqueId, halaqaId),
    where('date', '>=', fromDate),
    where('date', '<=', toDate),
    orderBy('date', 'desc'),
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => d.data());
}

/**
 * Live-subscribes to EVERY record in the halaqa, with no limit — the one
 * deliberate exception to this file's "no whole-tree loads" rule. Cross-
 * student aggregates (attendance ranking, badges) are mathematically
 * cross-cutting and can't be computed from a paginated slice; the Log
 * screen and record-lookup functions above all stay paginated/targeted,
 * which is what actually scales badly with history (every session, every
 * change, on every screen). This one scales the same way the original app
 * did — acceptable at "a few thousand records" today, and the real fix is
 * moving ranking into a server-side recompute (Phase 5), not fixing it here.
 */
export function subscribeAllRecords(
  mosqueId: string,
  halaqaId: string,
  onChange: (records: SessionRecord[]) => void,
  onError: (err: unknown) => void,
): Unsubscribe {
  return onSnapshot(
    recordsCollection(mosqueId, halaqaId),
    (snap) => onChange(snap.docs.map((d) => d.data())),
    onError,
  );
}

/** All records on one specific date — used by group attendance to find
 * students already covered that day, without loading the whole halaqa's
 * history. Single-field equality filter, no composite index needed. */
export async function getRecordsByDate(
  mosqueId: string,
  halaqaId: string,
  dateStr: string,
): Promise<SessionRecord[]> {
  const q = query(recordsCollection(mosqueId, halaqaId), where('date', '==', dateStr));
  const snap = await getDocs(q);
  return snap.docs.map((d) => d.data());
}

/** One-shot fetch of every record in the halaqa. Used when recomputing a
 * student's publicStats projection (needs the whole set for halaqa-day counts
 * and cross-student ranking), not for the paginated log view. */
export async function getAllRecords(mosqueId: string, halaqaId: string): Promise<SessionRecord[]> {
  const snap = await getDocs(recordsCollection(mosqueId, halaqaId));
  return snap.docs.map((d) => d.data());
}

// Reserve these keys for group check-ins. Every teacher and every retry
// addresses the same document for a student and day within this halaqa.
const attendancePrefix = 'att_day_';

export async function saveGroupAttendance(
  mosqueId: string,
  halaqaId: string,
  date: string,
  students: Student[],
): Promise<void> {
  if (!students.length) return;
  const batch = writeBatch(db);
  for (const student of students) {
    const id = `${attendancePrefix}${date}_${student.id}`;
    // A delayed check-in must not erase the revision of a restored slot.
    batch.set(
      recordDocRef(mosqueId, halaqaId, id),
      {
        id,
        studentId: student.id,
        student: getStudentName(student),
        date,
        attendance_only: true,
        note: '',
      },
      { merge: true },
    );
  }
  await batch.commit();
}

function assignments(record: SessionRecord) {
  return assignmentPairSignature(
    extractAssignedSuras(record.newLoh, record.loh),
    extractAssignedSuras(record.newMadi, record.madi),
  );
}

class AssignmentConflictError extends Error {
  override name = 'AssignmentConflictError';
  constructor() {
    super('The previous assignment no longer matches the reviewed session');
  }
}

/** The exact rows committed by Firestore, including a possible correction
 * and the replacement of a group check-in by a full session. */
export interface RecordCommit {
  records: SessionRecord[];
  removed?: SessionRecord;
}

/** Pass the untouched snapshot opened by the editor as originalRecord,
 * including when turning an attendance check-in into a graded session.
 * A plain new session with a freshly generated id stays available offline. */
export async function saveRecord(
  mosqueId: string,
  halaqaId: string,
  record: SessionRecord,
  correction?: SessionRecord | null,
  originalPrevious?: SessionRecord | null,
  originalRecord?: SessionRecord | null,
): Promise<RecordCommit> {
  const ref = recordDocRef(mosqueId, halaqaId, record.id);
  const promote = record.id.startsWith(attendancePrefix) && !record.attendance_only;
  if (promote && !originalRecord?.attendance_only) {
    throw new WriteConflictError('changed');
  }
  if (originalRecord && originalRecord.id !== record.id) {
    throw new WriteConflictError('changed');
  }
  if (!originalRecord && !correction) {
    await setDoc(ref, record);
    return { records: [record] };
  }

  if (
    correction &&
    (!originalPrevious ||
      !correction.id ||
      correction.id === record.id ||
      record.gradedRecordId !== correction.id ||
      originalPrevious.id !== correction.id ||
      !record.studentId ||
      correction.studentId !== record.studentId ||
      originalPrevious.studentId !== record.studentId ||
      !correction.date ||
      originalPrevious.date !== correction.date ||
      correction.date > record.date ||
      originalPrevious.attendance_only ||
      correction.attendance_only ||
      record.attendance_only)
  ) {
    throw new AssignmentConflictError();
  }

  // Keep graded sessions outside the group slot. Generate the destination once
  // so a transaction retry stages the same promotion.
  const destinationId = promote ? genId('r') : record.id;
  const destination = promote ? recordDocRef(mosqueId, halaqaId, destinationId) : ref;
  // Read both snapshots before staging any writes. Firestore reruns these
  // checks if another teacher changes either document before the commit.
  return runTransaction(db, async (tx) => {
    const records: SessionRecord[] = [];
    if (originalRecord) {
      assertUnchanged(originalRecord, (await tx.get(ref)).data());
    }
    if ((!originalRecord || promote) && (await tx.get(destination)).data()) {
      throw new WriteConflictError('exists');
    }
    if (correction && originalPrevious) {
      const source = recordDocRef(mosqueId, halaqaId, correction.id);
      const current = (await tx.get(source)).data();
      // An unrelated note or grade can change while we correct an assignment.
      // Preserve those fields and advance from the latest revision.
      if (
        !current ||
        current.attendance_only ||
        current.studentId !== record.studentId ||
        current.date !== correction.date ||
        assignments(current) !== assignments(originalPrevious)
      ) {
        throw new AssignmentConflictError();
      }
      const patch = {
        newLoh: correction.newLoh ?? [],
        newMadi: correction.newMadi ?? [],
        revision: nextRevision(current),
      };
      tx.update(source, patch);
      records.push({ ...current, ...patch });
    }
    if (promote) tx.delete(ref);
    const saved = originalRecord
      ? { ...record, id: destinationId, revision: nextRevision(originalRecord) }
      : record;
    tx.set(destination, saved);
    records.push(saved);
    return promote ? { records, removed: originalRecord! } : { records };
  });
}

export function deleteRecord(
  mosqueId: string,
  halaqaId: string,
  expected: SessionRecord,
): Promise<void> {
  const ref = recordDocRef(mosqueId, halaqaId, expected.id);
  return runTransaction(db, async (tx) => {
    assertUnchanged(expected, (await tx.get(ref)).data());
    tx.delete(ref);
  });
}

export function restoreRecord(
  mosqueId: string,
  halaqaId: string,
  deleted: SessionRecord,
): Promise<SessionRecord> {
  const ref = recordDocRef(mosqueId, halaqaId, deleted.id);
  return runTransaction(db, async (tx) => {
    if ((await tx.get(ref)).data()) throw new WriteConflictError('exists');
    const restored = { ...deleted, revision: nextRevision(deleted) };
    tx.set(ref, restored);
    return restored;
  });
}
