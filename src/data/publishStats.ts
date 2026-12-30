import type { SessionRecord, Student } from '../types';
import { buildStudentPublicStats } from '../domain/stats';
import {
  getAttendanceRanking,
  ATTENDANCE_BADGE_THRESHOLD,
  sortedHalaqaDatesDesc,
} from '../domain/attendance';
import { setPublicStats } from './publicStats.repo';
import { getAllRecords, type RecordCommit } from './records.repo';
import { getAllStudents } from './students.repo';
import { getCachedHalaqaSnapshot } from './halaqaCache';
import { getSeasons } from './seasons.repo';
import type { Season } from '../domain/seasons';
import { policyFromSeasons } from '../domain/attendancePolicy';
import type { Tenant } from '../domain/tenant';

/**
 * Recompute the shared, halaqa-wide inputs (total halaqa days, dense rank by
 * name, the descending halaqa-date list) that buildStudentPublicStats needs,
 * once, from the full students+records set. Returned so a caller pushing many
 * students at once (bulk attendance) computes them a single time.
 */
export function computeSharedStatsInputs(
  students: Student[],
  records: SessionRecord[],
  seasons: Season[] = [],
) {
  // The rank on the parent page follows the same weekly quota as everything
  // else once a season sets one.
  const { totalHalaqaDays, list } = getAttendanceRanking(
    students,
    records,
    ATTENDANCE_BADGE_THRESHOLD,
    policyFromSeasons(seasons),
  );
  // Keyed by stable student id, NOT display name — two students with the same
  // name must never share/steal a rank (same principle as studentMatch()).
  const rankById: Record<string, number> = {};
  list.forEach((x) => {
    rankById[x.id] = x.rank;
  });
  const halaqaDatesDesc = sortedHalaqaDatesDesc(records);
  return { totalHalaqaDays, rankById, halaqaDatesDesc };
}

// A transaction can resolve before onSnapshot delivers its changes. Apply the
// committed rows to a private copy for this report only. A newer revision in
// the live data wins, e.g. if a deletion has already been undone.
function withCommit<T extends { id: string; revision?: number }>(
  cached: T[],
  written: T[] = [],
  removed?: T,
): T[] {
  if (!written.length && !removed) return cached;
  const rows = new Map(cached.map((item) => [item.id, item]));
  if (removed && (rows.get(removed.id)?.revision ?? 0) <= (removed.revision ?? 0)) {
    rows.delete(removed.id);
  }
  for (const item of written) {
    if ((rows.get(item.id)?.revision ?? 0) <= (item.revision ?? 0)) rows.set(item.id, item);
  }
  return [...rows.values()];
}

/** Reuse the shared live snapshot while mounted. Only a cold cache needs
 * full reads. Publication is best-effort and never blocks the teacher. */
export async function republishPublicStatsFor(
  tenant: Tenant,
  studentIds: string[],
  commit: Partial<RecordCommit> & { student?: Student } = {},
): Promise<void> {
  if (!studentIds.length) return;
  try {
    const { mosqueId, halaqaId } = tenant;
    const cached = getCachedHalaqaSnapshot(mosqueId, halaqaId);
    const allStudents = cached
      ? withCommit(cached.students, commit.student ? [commit.student] : [])
      : await getAllStudents(mosqueId, halaqaId);
    const allRecords = cached
      ? withCommit(cached.records, commit.records, commit.removed)
      : await getAllRecords(mosqueId, halaqaId);
    // Seasons failing to load must not block the rest of the projection.
    const seasons = await getSeasons(mosqueId, halaqaId).catch((err) => {
      console.warn('republishPublicStatsFor: seasons read failed', err);
      return [] as Season[];
    });
    const inputs = computeSharedStatsInputs(allStudents, allRecords, seasons);
    await Promise.all(
      studentIds.map(async (id) => {
        const student = allStudents.find((s) => s.id === id);
        if (!student?.parentToken) return;
        try {
          const rank = inputs.rankById[student.id] ?? null;
          const stats = buildStudentPublicStats(
            student,
            allRecords,
            inputs.totalHalaqaDays,
            rank,
            inputs.halaqaDatesDesc,
            seasons,
          );
          await setPublicStats(student.parentToken, { ...stats, mosqueId, halaqaId }, student);
        } catch (err) {
          console.warn('republishPublicStatsFor: failed for', id, err);
        }
      }),
    );
  } catch (err) {
    console.warn('republishPublicStatsFor: fetch failed', err);
  }
}
