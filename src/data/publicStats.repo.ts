import { doc, getDoc, runTransaction } from 'firebase/firestore';
import { studentDocRef } from './students.repo';
import { db } from './firebase';
import { publicStatsConverter } from './converters';
import type { PublicStats } from '../types';

/**
 * `publicStats` is a top-level (not nested under mosques/halaqat) collection
 * deliberately — child.html reads it by parentToken alone, with no mosque/
 * halaqa context and no sign-in. See /firestore.rules: `get` is public,
 * `list` is denied and writes require access to the publishing mosque
 * and, for a restricted teacher, the student's halaqa.
 */
function publicStatsDocRef(token: string) {
  return doc(db, 'publicStats', token).withConverter(publicStatsConverter);
}

export async function getPublicStats(token: string): Promise<PublicStats | null> {
  const snap = await getDoc(publicStatsDocRef(token));
  return snap.exists() ? snap.data() : null;
}

/** A delayed projection must never recreate a deleted or replaced link.
 * A concurrent student deletion invalidates the read and forces a retry. */
export function setPublicStats(
  token: string,
  stats: PublicStats & { mosqueId: string; halaqaId: string },
  studentId: string,
): Promise<void> {
  const student = studentDocRef(stats.mosqueId, stats.halaqaId, studentId);
  return runTransaction(db, async (tx) => {
    if ((await tx.get(student)).data()?.parentToken !== token) return;
    tx.set(publicStatsDocRef(token), stats);
  });
}
