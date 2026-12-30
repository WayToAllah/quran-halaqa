import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { getRecordsByDate, saveGroupAttendance } from '../data/records.repo';
import { republishPublicStatsFor } from '../data/publishStats';
import { getStudentName, studentHasRecordOnDate } from '../domain/students';
import { useTenant } from '../features/tenant/TenantContext';
import type { SessionRecord, Student } from '../types';

/**
 * Group (checklist) attendance logic, shared between the record screen's
 * "حضور جماعي" tab. Takes `date` from the caller rather than managing its
 * own — the record screen has a single date picker shared by both individual
 * and group modes (matches the approved design: one date control at the top
 * of the screen, not a per-mode one).
 */
export function useGroupAttendance(date: string, students: Student[]) {
  const tenant = useTenant();
  const { mosqueId, halaqaId } = tenant;
  const [dayRecords, setDayRecords] = useState<SessionRecord[] | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());

  const revision = useRef(0);
  useEffect(() => {
    setDayRecords(null);
    setChecked(new Set());
    if (date) void refresh();
    return () => {
      revision.current++;
    };
  }, [date, mosqueId, halaqaId]);

  /** Re-reads the day's coverage. The individual tab needs this too: it warns
   * "مسجّل بالفعل" off this same snapshot, which is otherwise only taken when
   * the date changes — so a student saved and then picked again in the same
   * sitting drew no warning at all. */
  async function refresh() {
    try {
      const request = ++revision.current;
      const records = await getRecordsByDate(mosqueId, halaqaId, date);
      if (revision.current === request) setDayRecords(records);
    } catch (err) {
      console.error('getRecordsByDate failed:', err);
    }
  }

  const sorted = useMemo(
    () => [...students].sort((a, b) => getStudentName(a).localeCompare(getStudentName(b), 'ar')),
    [students],
  );

  const eligible = useMemo(() => {
    if (!dayRecords) return [];
    return sorted.filter((s) => !studentHasRecordOnDate(s, date, dayRecords));
  }, [sorted, dayRecords, date]);

  function toggle(id: string, isChecked: boolean) {
    setChecked((prev) => {
      const next = new Set(prev);
      if (isChecked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function toggleAll() {
    const allChecked = eligible.length > 0 && eligible.every((s) => checked.has(s.id));
    setChecked(allChecked ? new Set() : new Set(eligible.map((s) => s.id)));
  }

  /** Returns true on success. Errors/empty-selection are reported via the
   * caller-supplied showToast so this hook stays UI-framework-agnostic about
   * *how* messages are shown, just not *whether* to show one. */
  async function handleSave(showToast: (msg: string, isError?: boolean) => void): Promise<boolean> {
    if (!date) {
      showToast('اختر التاريخ أولاً', true);
      return false;
    }
    const toSave = eligible.filter((s) => checked.has(s.id));
    if (!toSave.length) {
      showToast('اختر طالباً واحداً على الأقل', true);
      return false;
    }
    try {
      // A second teacher may have recorded individual sessions or legacy
      // attendance since this sheet opened. Stable check-in keys also cover
      // the race where both teachers complete this read before either writes.
      const request = revision.current;
      const latest = await getRecordsByDate(mosqueId, halaqaId, date);
      if (request !== revision.current) return false;
      const remaining = toSave.filter((s) => !studentHasRecordOnDate(s, date, latest));
      if (remaining.length) {
        await saveGroupAttendance(mosqueId, halaqaId, date, remaining);
        showToast(`✓ تم تسجيل حضور ${remaining.length} طالب`);
        void republishPublicStatsFor(
          tenant,
          remaining.map((s) => s.id),
        );
        if (revision.current !== request) return true;
        setChecked(new Set());
        await refresh();
      } else {
        setDayRecords(latest);
        setChecked(new Set());
        showToast('تم تسجيل حضور الطلاب المحددين بالفعل');
      }
      return true;
    } catch (err) {
      console.error('saveGroupAttendance failed:', err);
      showToast('⚠️ تعذر حفظ الحضور — تأكد من الإنترنت', true);
      return false;
    }
  }

  return { dayRecords, sorted, eligible, checked, toggle, toggleAll, handleSave, refresh };
}
