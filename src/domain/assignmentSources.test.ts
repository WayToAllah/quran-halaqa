import { describe, expect, it } from 'vitest';
import type { SessionRecord } from '../types';
import { markedAssignments } from './logGrouping';
import {
  assignmentSources,
  assignmentsGradedRepeat,
  findPreviousSession,
  sessionGrading,
} from './record';
import { buildStudentPublicStats } from './stats';
import { computeLohSpan, computeSummaryStats, gradedAssignmentIds } from './statsScreen';

const student = { id: 'private-student', name: 'زيد' };
const assigned: SessionRecord = {
  id: 'private-source',
  studentId: student.id,
  date: '2026-01-28',
  newLoh: [{ sura: 'الفاتحة' }],
};
const inserted: SessionRecord = {
  id: 'private-inserted',
  studentId: student.id,
  date: '2026-01-31',
  newLoh: [{ sura: 'الناس' }],
};
const graded: SessionRecord = {
  id: 'private-grader',
  studentId: student.id,
  date: '2026-02-01',
  gradedRecordId: assigned.id,
  loh: { score: 0 },
};

function project(records: SessionRecord[]) {
  const days = records
    .map((r) => r.date)
    .sort()
    .reverse();
  return buildStudentPublicStats(student, records, days.length, null, days);
}

describe('explicit assignment links', () => {
  it('keeps grades on their original assignment across a backdated insertion', () => {
    const records = [graded, assigned, inserted];
    expect(findPreviousSession(student, records, graded.id)).toBe(assigned);
    expect(sessionGrading(assigned, records)).toBe(graded);
    expect(sessionGrading(inserted, records)).toBeNull();
    expect(markedAssignments(records).get(graded.id)?.loh).toEqual(assigned.newLoh);
    expect(gradedAssignmentIds(records)).toEqual(new Set([assigned.id]));
    expect(computeLohSpan(student, records, '2026-01')?.endLabel).toBe('الفاتحة ٧');
    expect(computeSummaryStats([assigned, inserted], records).totalAyat).toBe(6);

    const stats = project(records);
    expect(stats.monthlyStats['2026-01'].totalAyat).toBe(6);
    expect(stats.recentSessions[0].recited).toEqual({ newLoh: assigned.newLoh, newMadi: [] });
    expect(JSON.stringify(stats)).not.toContain('private-');
  });

  it('keeps the adjacent representation for both legacy and matching explicit links', () => {
    expect(project([graded, assigned]).recentSessions[0]).not.toHaveProperty('recited');
    const legacy = { ...graded, gradedRecordId: undefined };
    const records = [legacy, assigned, inserted];
    expect(assignmentSources(records).get(graded.id)).toBe(inserted);
    expect(project(records).recentSessions[0]).not.toHaveProperty('recited');
  });

  it.each([null, 'missing', 'other', 'attendance', 'future', graded.id])(
    'never substitutes a neighboring assignment for an unavailable source (%s)',
    (gradedRecordId) => {
      const records = [
        assigned,
        { ...assigned, id: 'other', studentId: 'other' },
        { ...assigned, id: 'attendance', attendance_only: true },
        { ...assigned, id: 'future', date: '2026-02-02' },
        { ...graded, gradedRecordId },
      ];
      expect(findPreviousSession(student, records, graded.id)).toBeNull();
      expect(sessionGrading(assigned, records)).toBeNull();
      expect(markedAssignments(records).has(graded.id)).toBe(false);
      expect(gradedAssignmentIds(records).size).toBe(0);
      expect(assignmentsGradedRepeat(records).get(assigned.id)?.loh).toBe(false);
      expect(project(records).recentSessions[1].recited).toBeNull();
    },
  );

  it('uses the latest actual mark on each side, regardless of input order', () => {
    const earlier = { ...graded, madi: { score: 45 } };
    const later = { ...graded, id: 'again', date: '2026-02-03', loh: { score: 99 } };
    const records = [later, assigned, earlier];
    expect(assignmentsGradedRepeat(records).get(assigned.id)).toEqual({ loh: false, madi: true });
    expect(sessionGrading(assigned, records)).toBe(later);
  });

  it('publishes the passage when the source falls just outside the timeline', () => {
    const newer = Array.from({ length: 9 }, (_, i) => ({
      ...inserted,
      id: 'private-' + i,
      date: '2026-03-1' + i,
    }));
    const stats = project([assigned, graded, ...newer]);
    expect(stats.recentSessions).toHaveLength(10);
    expect(stats.recentSessions[9].recited?.newLoh).toEqual(assigned.newLoh);
    expect(JSON.stringify(stats)).not.toContain('private-');
  });
});
