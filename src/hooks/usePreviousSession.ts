import { useEffect, useMemo, useState } from 'preact/hooks';
import { getAllRecordsForStudent } from '../data/records.repo';
import { findPreviousSession, historyBeforeSession } from '../domain/record';
import { buildMushafBook } from '../domain/mushafBook';
import { localDateStr } from '../domain/dates';
import type { SessionRecord, Student } from '../types';

/** Fetch once per selection. Date changes re-slice the same history for both
 * the assignment and the marked mushaf. Never show the last pupil's answer
 * while the new one is loading, even on a slow connection. */
export function usePreviousSession(
  mosqueId: string,
  halaqaId: string,
  student: Student | null,
  editingId?: string,
  date = localDateStr(),
) {
  const [revision, setRevision] = useState(0);
  const key = student
    ? JSON.stringify([mosqueId, halaqaId, student.id, editingId, revision])
    : null;
  const [answer, setAnswer] = useState<{ key: string; records: SessionRecord[] | null } | null>(
    null,
  );
  useEffect(() => {
    setAnswer(null);
    if (!key || !student) return;
    let cancelled = false;
    getAllRecordsForStudent(mosqueId, halaqaId, student.id)
      .then((records) => {
        if (!cancelled) setAnswer({ key, records });
      })
      .catch((err) => {
        console.error('usePreviousSession failed:', err);
        if (!cancelled) setAnswer({ key, records: null });
      });
    return () => {
      cancelled = true;
    };
  }, [key]);

  const records = key && answer?.key === key ? answer.records : undefined;
  const result = useMemo(() => {
    if (!student || !records)
      return { prev: null, book: null, loading: !!student && records === undefined };
    const edited = editingId ? records.find((r) => r.id === editingId) : null;
    const history = historyBeforeSession(records, date, editingId);
    // Preserve the assignment originally assessed if an intermediate
    // session was added later. A date move needs a fresh predecessor.
    const previousOn = (nextDate: string) => {
      if (edited && edited.date === nextDate)
        return findPreviousSession(student, records, editingId);
      return findPreviousSession(
        student,
        nextDate === date ? history : historyBeforeSession(records, nextDate, editingId),
      );
    };
    const prev = previousOn(date);
    return {
      prev,
      book: buildMushafBook(student, history),
      loading: false,
      previousOn,
      sourceMissing: edited?.date === date && !!edited.gradedRecordId && !prev,
    };
  }, [student, records, date, editingId]);
  return { ...result, failed: records === null, reload: () => setRevision((n) => n + 1) };
}
