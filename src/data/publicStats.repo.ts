import { doc, getDoc, runTransaction } from 'firebase/firestore';
import { studentDocRef } from './students.repo';
import { db } from './firebase';
import { publicStatsConverter } from './converters';
import type { PublicStats, Student } from '../types';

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

/** Skip work computed before a profile change, deletion or undo. An undo can
 * reuse the same token and name but always advances the profile revision. */
export function setPublicStats(
  token: string,
  stats: PublicStats & { mosqueId: string; halaqaId: string },
  source: Pick<Student, 'id' | 'name' | 'revision'>,
): Promise<void> {
  const student = studentDocRef(stats.mosqueId, stats.halaqaId, source.id);
  return runTransaction(db, async (tx) => {
    const current = (await tx.get(student)).data();
    if (
      !current ||
      current.parentToken !== token ||
      current.revision !== source.revision ||
      current.name !== source.name
    )
      return;
    tx.set(publicStatsDocRef(token), stats);
  });
}
