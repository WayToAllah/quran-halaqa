import { useMemo, useState } from 'preact/hooks';
import { useStudents } from '../../hooks/useStudents';
import { useAllRecords } from '../../hooks/useAllRecords';
import { useUndoableDelete } from '../../hooks/useUndoableDelete';
import {
  deleteStudent as deleteStudentDoc,
  ensureParentToken,
  restoreStudent,
} from '../../data/students.repo';
import { normAr, toArabicDigits } from '../../domain/text';
import { getStudentName, recordsForStudent, sortStudentsByName } from '../../domain/students';
import {
  getAttendanceRanking,
  ATTENDANCE_BADGE_THRESHOLD,
  rankBadgeEmoji,
} from '../../domain/attendance';
import { policyFromSeasons } from '../../domain/attendancePolicy';
import { useToast } from '../../ui/ToastProvider';
import { useTenant } from '../tenant/TenantContext';
import { republishPublicStatsFor } from '../../data/publishStats';
import { StudentModal } from './StudentModal';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { SearchInput } from '../../ui/SearchInput';
import { FloatingAddButton } from '../../ui/FloatingAddButton';
import type { Student } from '../../types';

import { CHILD_STATS_BASE_URL } from '../../config';
import { useSeasons } from '../../hooks/useSeasons';
import { ExportButton } from '../../ui/ExportButton';
import { buildStudentsSheet, exportFileName } from '../../domain/excelExport';
import { downloadXlsx } from '../../data/excel';
import { localDateStr } from '../../domain/dates';

// A generic person-silhouette icon for the student avatar circle (Heroicons
// "user" solid, inlined so we don't need an icon-library dependency for one glyph).
function PersonAvatarIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" class="w-6 h-6" aria-hidden="true">
      <path
        fill-rule="evenodd"
        d="M7.5 6a4.5 4.5 0 1 1 9 0 4.5 4.5 0 0 1-9 0ZM3.751 20.105a8.25 8.25 0 0 1 16.498 0 .75.75 0 0 1-.437.695A18.683 18.683 0 0 1 12 22.5c-2.786 0-5.433-.608-7.812-1.7a.75.75 0 0 1-.437-.695Z"
        clip-rule="evenodd"
      />
    </svg>
  );
}

export function StudentsScreen() {
  const tenant = useTenant();
  const { mosqueId, halaqaId } = tenant;
  const { students, loaded: studentsLoaded } = useStudents(mosqueId, halaqaId);
  const { records, loaded: recordsLoaded } = useAllRecords(mosqueId, halaqaId);
  const { seasons } = useSeasons(mosqueId, halaqaId);
  const today = localDateStr();
  const { showToast } = useToast();

  /** Whole roster (search ignored) with this season's numbers — the same ones
   * الإحصائيات shows by default. */
  async function exportStudents() {
    const roster = sortStudentsByName(students.filter((s) => !pendingDeleteIds.has(s.id)));
    const sheet = buildStudentsSheet(roster, records, seasons, today);
    await downloadXlsx(sheet, exportFileName(`الطلاب - ${sheet.title}`, today));
  }

  const [query, setQuery] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const { pendingIds: pendingDeleteIds, requestDelete } = useUndoableDelete(students);
  const [pendingDeleteStudent, setPendingDeleteStudent] = useState<Student | null>(null);

  const topRanks = useMemo(() => {
    const map: Record<string, number> = {};
    getAttendanceRanking(
      students,
      records,
      ATTENDANCE_BADGE_THRESHOLD,
      policyFromSeasons(seasons),
      today,
    ).list.forEach((x) => {
      map[x.id] = x.rank;
    });
    return map;
  }, [students, records, seasons, today]);

  const visibleStudents = useMemo(() => {
    let list = students.filter((s) => !pendingDeleteIds.has(s.id));
    const q = query.trim();
    if (q) {
      const nq = normAr(q);
      list = list.filter((s) => normAr(getStudentName(s)).includes(nq));
    }
    return sortStudentsByName(list);
  }, [students, pendingDeleteIds, query]);

  function openAddModal() {
    setEditingStudent(null);
    setModalOpen(true);
  }
  function openEditModal(s: Student) {
    setEditingStudent(s);
    setModalOpen(true);
  }

  async function handleCopyLink(s: Student) {
    let student = s;
    if (!s.parentToken) {
      try {
        student = await ensureParentToken(mosqueId, halaqaId, s.id);
      } catch (err) {
        console.error('failed to mint parentToken:', err);
        showToast('⚠️ تعذّر إنشاء رابط المتابعة', true);
        return;
      }
    }
    // The projection is what the family actually opens. A student created but
    // never yet recorded has none, so the link used to lead to an error page —
    // publish before handing the URL over. Fire-and-forget like every other
    // republish: an offline setDoc would otherwise block the copy indefinitely.
    void republishPublicStatsFor(tenant, [s.id], { student });
    const url = `${CHILD_STATS_BASE_URL}?t=${student.parentToken}`;
    try {
      await navigator.clipboard.writeText(url);
      showToast('✓ تم نسخ رابط المتابعة');
    } catch {
      showToast('⚠️ تعذر نسخ الرابط', true);
    }
  }

  /** Confirmation is the app's own dialog, not the browser's: `confirm()` is
   * unstyled, blocks the whole page and reads as a system error on a phone —
   * the same reason ConfirmDialog exists for every other destructive action. */
  function handleDelete(s: Student) {
    setPendingDeleteStudent(s);
  }

  function confirmDelete() {
    const s = pendingDeleteStudent;
    if (!s) return;
    setPendingDeleteStudent(null);
    let deleted = s;
    requestDelete(
      s.id,
      `🗑 تم حذف ${getStudentName(s)}`,
      async () => {
        deleted = await deleteStudentDoc(mosqueId, halaqaId, s);
      },
      // Same id back, so the student's records and parent link re-attach —
      // including the projection the delete just removed.
      async () => {
        const student = await restoreStudent(mosqueId, halaqaId, deleted);
        void republishPublicStatsFor(tenant, [s.id], { student });
      },
      (error) =>
        s.parentToken && (error as { code?: string })?.code === 'permission-denied'
          ? 'تعذّر حذف الطالب ورابط المتابعة. لو الرابط قديم، اطلب من مدير المسجد حذف الطالب.'
          : 'تعذّر حذف الطالب. تأكد من الاتصال وحدّث الصفحة وحاول تاني.',
    );
  }

  return (
    <div class="p-[18px] pb-[100px]" dir="rtl">
      <div class="flex items-center gap-2 mb-4">
        <div class="text-[19px] font-extrabold text-ink-dark">الطلاب</div>
        <div class="flex-1" />
        <ExportButton
          label="تصدير الطلاب وإحصائياتهم Excel"
          disabled={!studentsLoaded || !recordsLoaded || students.length === 0}
          onExport={exportStudents}
        />
        <span class="text-xs font-bold text-[#8A6A15] bg-[#FFF8E6] px-3 py-1 rounded-full">
          {/* While searching, count what is actually listed — "٥٣ طالب" over
              two visible rows just looks wrong. */}
          {query
            ? `${toArabicDigits(visibleStudents.length)} من ${toArabicDigits(students.length)}`
            : `${toArabicDigits(students.length)} طالب`}
        </span>
      </div>

      <SearchInput
        class="mb-3.5"
        value={query}
        onChange={setQuery}
        placeholder="ابحث بالاسم…"
        label="ابحث عن طالب بالاسم"
      />

      {!studentsLoaded && (
        <div class="space-y-2.5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} class="h-16 rounded-2xl bg-[#F1ECDD] animate-pulse" />
          ))}
        </div>
      )}

      {studentsLoaded && visibleStudents.length === 0 && (
        <div class="text-center py-8">
          <div class="text-sm text-taupe">
            {/* No esc() here: JSX escapes text content, so running it first
                showed the entities themselves (a search for "<" read "&lt;").
                Left over from the innerHTML-based original. */}
            {query ? `لا يوجد نتائج لـ "${query}"` : 'لا يوجد طلاب بعد'}
          </div>
          {!query && (
            <button
              type="button"
              class="mt-4 px-5 py-3 rounded-2xl border-[1.5px] border-dashed border-mustard bg-[#FFFCF3] text-[#8A6A15] text-sm font-bold"
              onClick={openAddModal}
            >
              + إضافة أول طالب
            </button>
          )}
        </div>
      )}

      <div class="space-y-2.5 mb-4">
        {visibleStudents.map((s) => {
          const name = getStudentName(s);
          const metaParts = [s.age ? s.age + ' سنة' : '', s.grade || '', s.school || ''].filter(
            Boolean,
          );
          const count = recordsForStudent(s, records).length;
          const rank = topRanks[s.id];
          return (
            <div
              key={s.id}
              class="bg-white border border-hairline rounded-2xl p-3.5 flex items-start gap-3"
            >
              <div
                class="w-11 h-11 shrink-0 rounded-full bg-[#F1ECDD] text-forest font-extrabold flex items-center justify-center text-sm cursor-pointer"
                onClick={() => openEditModal(s)}
              >
                <PersonAvatarIcon />
              </div>
              <div class="flex-1 min-w-0 cursor-pointer" onClick={() => openEditModal(s)}>
                <div class="font-bold text-ink-dark text-sm flex items-center gap-1.5">
                  <span>{name}</span>
                  {rank && <span title={`المركز ${rank} في الحضور`}>{rankBadgeEmoji(rank)}</span>}
                </div>
                {metaParts.length > 0 && (
                  <div class="text-xs text-taupe mt-0.5">{metaParts.join(' · ')}</div>
                )}
                {s.phonePrimary ? (
                  <div class="text-xs text-taupe mt-0.5">واتساب: {s.phonePrimary}</div>
                ) : (
                  // Without a number the WhatsApp report simply never goes out,
                  // and nothing on the screen said so.
                  <div class="text-xs text-[#B24A3A] mt-0.5">⚠️ مفيش رقم واتساب</div>
                )}
                <div class="text-xs text-taupe mt-0.5">{count} جلسة مسجلة</div>
              </div>
              <div class="flex gap-1 shrink-0">
                <button
                  class="w-8 h-8 rounded-[9px] border border-hairline bg-white flex items-center justify-center"
                  aria-label="نسخ رابط المتابعة"
                  onClick={() => handleCopyLink(s)}
                >
                  🔗
                </button>
                <button
                  class="w-8 h-8 rounded-[9px] border border-hairline bg-white flex items-center justify-center"
                  aria-label="تعديل"
                  onClick={() => openEditModal(s)}
                >
                  ✏️
                </button>
                <button
                  class="w-8 h-8 rounded-[9px] border border-hairline bg-white flex items-center justify-center text-[#B24A3A]"
                  aria-label="حذف"
                  onClick={() => handleDelete(s)}
                >
                  🗑
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <FloatingAddButton label="إضافة طالب جديد" onClick={openAddModal} />

      {pendingDeleteStudent && (
        <ConfirmDialog
          title={`حذف ${getStudentName(pendingDeleteStudent)}؟`}
          message={
            recordsForStudent(pendingDeleteStudent, records).length
              ? `له ${recordsForStudent(pendingDeleteStudent, records).length} جلسة مسجلة. الجلسات هتفضل في السجل والإحصائيات باسمه الحالي، لكن مش هتقدر تربطها بملفه تاني بعد الحذف.`
              : 'مفيش جلسات مسجلة له.'
          }
          confirmLabel="احذف الطالب"
          cancelLabel="إلغاء"
          destructive
          onConfirm={confirmDelete}
          onCancel={() => setPendingDeleteStudent(null)}
        />
      )}

      {modalOpen && (
        <StudentModal
          student={editingStudent}
          allStudents={students}
          onClose={() => setModalOpen(false)}
        />
      )}
    </div>
  );
}
