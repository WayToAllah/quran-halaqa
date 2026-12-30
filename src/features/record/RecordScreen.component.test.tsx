import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import { ToastProvider } from '../../ui/ToastProvider';
import { RecordScreen } from './RecordScreen';
import { DraftGuardProvider } from '../tenant/DraftGuard';
import { localDateStr } from '../../domain';
import type { SessionRecord, Student } from '../../types';

const students: Student[] = [
  { id: 's_1', name: 'زيد احمد' },
  { id: 's_2', name: 'محمد علي' },
];

// Controllable so a test can simulate students arriving AFTER edit mode starts.
let studentsForHook: Student[] = students;

const saveGroupMock = vi.fn().mockResolvedValue(undefined);
const saveRecordMock = vi.fn().mockResolvedValue(undefined);
let previousSessionForS1: SessionRecord | null = null;
let previousSessionLoading = false;

vi.mock('../../hooks/useStudents', () => ({
  useStudents: () => ({ students: studentsForHook, loaded: true }),
}));
vi.mock('../../hooks/usePreviousSession', () => ({
  usePreviousSession: (_m: string, _h: string, student: Student | null) => ({
    prev: student?.id === 's_1' ? previousSessionForS1 : null,
    loading: previousSessionLoading,
  }),
}));
const getRecordsByDateMock = vi.fn().mockResolvedValue([]);
vi.mock('../../data/records.repo', () => ({
  saveGroupAttendance: (...args: unknown[]) => saveGroupMock(...args),
  saveRecord: (...args: unknown[]) => saveRecordMock(...args),
  getRecordsByDate: (...args: unknown[]) => getRecordsByDateMock(...args),
}));
// publishStats is fired-and-forgotten after every save — without this mock it
// reaches records.repo's UNmocked getAllRecords/getAllStudents and throws an
// async VitestMocker error after the test body finishes (an unhandled error
// that fails the whole run on CI even though every test passes).
const republishMock = vi.fn().mockResolvedValue(undefined);
vi.mock('../../data/publishStats', () => ({
  republishPublicStatsFor: (...args: unknown[]) => republishMock(...args),
}));

function renderScreen(
  props: { editRecord?: SessionRecord | null; onEditConsumed?: () => void } = {},
) {
  return render(
    <ToastProvider>
      <DraftGuardProvider>
        <RecordScreen editRecord={props.editRecord ?? null} onEditConsumed={props.onEditConsumed} />
      </DraftGuardProvider>
    </ToastProvider>,
  );
}

/** Picks a DIFFERENT student while one is already selected: the picker input
 * still holds the previous name, so it has to be cleared before searching. */
async function switchStudentTo(name: string) {
  const input = screen.getByPlaceholderText('ابحث أو اختر اسم الطالب…');
  await userEvent.clear(input);
  await userEvent.type(input, name);
  await userEvent.click(await screen.findByRole('button', { name }));
}

async function selectStudent(name: string) {
  const input = screen.getByPlaceholderText('ابحث أو اختر اسم الطالب…');
  await userEvent.click(input);
  await userEvent.type(input, name);
  await userEvent.click(screen.getByRole('button', { name }));
}

/** Pick a sura through the searchable combobox (replaces the old <select>).
 * `index` selects which sura input to use when several rows are present. */
async function pickSura(name: string, index = 0) {
  const inputs = screen.getAllByPlaceholderText('اكتب اسم السورة…');
  await userEvent.click(inputs[index]);
  await userEvent.type(inputs[index], name);
  // dropdown option button reads "N. الاسم  count آية · صفحة…" — match on the name
  const option = await screen.findByRole('button', { name: new RegExp(`\\d+\\. ${name}`) });
  await userEvent.click(option);
}

beforeEach(() => {
  vi.clearAllMocks();
  previousSessionForS1 = null;
  previousSessionLoading = false;
  studentsForHook = students;
  getRecordsByDateMock.mockResolvedValue([]);
});

/** The save flow is now two-step: tap the floating "حفظ الجلسة" to open the
 * review modal, then confirm. This helper does both. `via` picks which confirm
 * button to press. */
async function saveAndConfirm(via: 'send' | 'saveOnly' = 'saveOnly') {
  await userEvent.click(screen.getByRole('button', { name: /حفظ الجلسة|تحديث الجلسة/ }));
  // The review modal is now open; find its commit button.
  const name =
    via === 'send'
      ? /احفظ وأرسل واتساب|حدّث وأرسل واتساب/
      : /احفظ بدون إرسال|حدّث بدون إرسال|احفظ الجلسة|حدّث الجلسة/;
  await userEvent.click(await screen.findByRole('button', { name }));
}

describe('RecordScreen — student picker', () => {
  it('defaults the date to today', () => {
    renderScreen();
    const dateInput = screen.getByDisplayValue(
      new Date().toISOString().slice(0, 10),
    ) as HTMLInputElement;
    expect(dateInput).toBeInTheDocument();
  });

  it('filters and selects a student, normalizing Arabic hamza forms', async () => {
    renderScreen();
    const input = screen.getByPlaceholderText('ابحث أو اختر اسم الطالب…');
    await userEvent.click(input);
    await userEvent.type(input, 'احمد'); // no hamza, must still match "زيد احمد"
    await userEvent.click(screen.getByRole('button', { name: 'زيد احمد' }));
    expect((input as HTMLInputElement).value).toBe('زيد احمد');
  });

  it('closes the dropdown when tapping outside, same as the sura pickers', async () => {
    renderScreen();
    const input = screen.getByPlaceholderText('ابحث أو اختر اسم الطالب…');
    await userEvent.click(input);
    await userEvent.type(input, 'محمد');
    expect(screen.getByRole('button', { name: 'محمد علي' })).toBeInTheDocument();
    fireEvent.blur(input);
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'محمد علي' })).not.toBeInTheDocument();
    });
  });
});

describe('RecordScreen — duplicate session detection', () => {
  it('warns when the picked student already has a session on the picked date', async () => {
    getRecordsByDateMock.mockResolvedValueOnce([
      { id: 'r1', studentId: 's_1', date: localDateStr(), note: 'جلسة سابقة' },
    ]);
    renderScreen();
    await selectStudent('زيد احمد');
    await waitFor(() => expect(screen.getByText(/مسجّل بالفعل/)).toBeInTheDocument());
  });

  it('does not warn for a student with no session that day', async () => {
    getRecordsByDateMock.mockResolvedValueOnce([]);
    renderScreen();
    await selectStudent('زيد احمد');
    await waitFor(() => expect(getRecordsByDateMock).toHaveBeenCalled());
    expect(screen.queryByText(/مسجّل بالفعل/)).not.toBeInTheDocument();
  });

  it('"فتح الجلسة الموجودة" loads the existing record into edit mode instead of leaving a new blank one', async () => {
    getRecordsByDateMock.mockResolvedValueOnce([
      { id: 'r1', studentId: 's_1', date: localDateStr(), note: 'جلسة سابقة' },
    ]);
    renderScreen();
    await selectStudent('زيد احمد');
    await waitFor(() => expect(screen.getByText(/مسجّل بالفعل/)).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: 'فتح الجلسة الموجودة' }));
    expect(screen.getByText('✏️ تعديل جلسة محفوظة')).toBeInTheDocument();
    expect(screen.getByDisplayValue('جلسة سابقة')).toBeInTheDocument();
    // now editing the existing record, so the warning is gone
    expect(screen.queryByText(/مسجّل بالفعل/)).not.toBeInTheDocument();
  });

  it('passes the original attendance slot separately when promoting it to a graded session', async () => {
    const date = localDateStr();
    const attendance = {
      id: 'att_day_' + date + '_s_1',
      studentId: 's_1',
      date,
      attendance_only: true,
      revision: 3,
    };
    getRecordsByDateMock.mockResolvedValueOnce([attendance]);
    renderScreen();
    await selectStudent('زيد احمد');
    fireEvent.click(await screen.findByRole('button', { name: 'فتح الجلسة الموجودة' }));
    fireEvent.input(screen.getByPlaceholderText('أي ملاحظة عن أداء الطالب اليوم…'), {
      target: { value: 'جلسة فردية' },
    });
    await saveAndConfirm();
    await waitFor(() => expect(saveRecordMock).toHaveBeenCalledOnce());
    const [, , graded, , , opened] = saveRecordMock.mock.calls[0];
    expect(graded).toMatchObject({ id: attendance.id, note: 'جلسة فردية' });
    expect(graded.attendance_only).toBeFalsy();
    expect(opened).toEqual(attendance);
  });
});

describe('RecordScreen — previous session card', () => {
  it('is hidden when the student has no previous session', async () => {
    renderScreen();
    await selectStudent('زيد احمد');
    expect(screen.queryByText('📋 ما سمعناه النهارده')).not.toBeInTheDocument();
  });

  it('shows the previous assignment and lets the admin enter an evaluation score', async () => {
    previousSessionForS1 = {
      id: 'r_prev',
      studentId: 's_1',
      date: '2026-07-01',
      newLoh: [{ sura: 'البقرة', from: '1', to: '10' }],
    };
    renderScreen();
    await selectStudent('زيد احمد');
    expect(screen.getByText('📋 ما سمعناه النهارده')).toBeInTheDocument();
    // The sura sits in its editable box in the eval card.
    expect(screen.getByLabelText('تعديل سورة البقرة')).toHaveValue('البقرة');
  });

  // The card used to re-implement its own sura formatter, which knew nothing
  // about whole-sura range mode: it printed the start sura alone, so a "من
  // الناس إلى الفلق" assignment looked like a single-sura one and the teacher
  // graded less than was actually given.
  it('shows the full span of a whole-sura range assignment', async () => {
    previousSessionForS1 = {
      id: 'r_prev',
      studentId: 's_1',
      date: '2026-07-01',
      newLoh: [{ sura: 'الناس', toSura: 'الفلق', range: true }],
    };
    renderScreen();
    await selectStudent('زيد احمد');
    expect(screen.getByText('من الناس إلى الفلق')).toBeInTheDocument();
  });

  it('only shows the madi sub-section when a previous madi assignment exists', async () => {
    previousSessionForS1 = {
      id: 'r_prev',
      studentId: 's_1',
      date: '2026-07-01',
      newLoh: [{ sura: 'البقرة', from: '1', to: '10' }],
    };
    renderScreen();
    await selectStudent('زيد احمد');
    expect(screen.queryByText('الماضي')).not.toBeInTheDocument();
  });

  it('auto-blurs the score field once two digits can\'t become "100" (keyboard dismisses itself)', async () => {
    previousSessionForS1 = {
      id: 'r_prev',
      studentId: 's_1',
      date: '2026-07-01',
      newLoh: [{ sura: 'البقرة', from: '1', to: '10' }],
    };
    renderScreen();
    await selectStudent('زيد احمد');
    const scoreInput = screen.getByPlaceholderText('مثلاً 90') as HTMLInputElement;
    scoreInput.focus();
    expect(document.activeElement).toBe(scoreInput);
    await userEvent.type(scoreInput, '95');
    expect(document.activeElement).not.toBe(scoreInput);
    expect(scoreInput.value).toBe('95');
  });

  it('does NOT auto-blur after exactly "10" — the teacher might still type "100"', async () => {
    previousSessionForS1 = {
      id: 'r_prev',
      studentId: 's_1',
      date: '2026-07-01',
      newLoh: [{ sura: 'البقرة', from: '1', to: '10' }],
    };
    renderScreen();
    await selectStudent('زيد احمد');
    const scoreInput = screen.getByPlaceholderText('مثلاً 90') as HTMLInputElement;
    scoreInput.focus();
    await userEvent.type(scoreInput, '10');
    expect(document.activeElement).toBe(scoreInput);
    await userEvent.type(scoreInput, '0');
    expect(scoreInput.value).toBe('100');
    expect(document.activeElement).not.toBe(scoreInput);
  });
});

describe('RecordScreen — multi-sura rows', () => {
  it('adds and removes loh rows', async () => {
    renderScreen();
    await selectStudent('زيد احمد');
    const addButtons = screen.getAllByRole('button', { name: '+ إضافة سورة' });
    await userEvent.click(addButtons[0]); // loh add button
    expect(screen.getAllByText(/سورة \d/).length).toBeGreaterThan(0); // "سورة 2" row label appeared
    await userEvent.click(screen.getAllByRole('button', { name: 'حذف' })[0]);
    expect(screen.queryByText('سورة 2')).not.toBeInTheDocument();
  });
});

describe('RecordScreen — save validation', () => {
  it('shows the session controls only after a student is selected', async () => {
    renderScreen();
    expect(screen.queryByRole('button', { name: /حفظ الجلسة/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '+ إضافة سورة' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /حضور جماعي/ })).toBeInTheDocument();
    await selectStudent('زيد احمد');
    expect(screen.getByRole('button', { name: /حفظ الجلسة/ })).toBeInTheDocument();
    expect(saveRecordMock).not.toHaveBeenCalled();
  });

  it('asks for confirmation before saving a completely empty session, and respects "cancel"', async () => {
    renderScreen();
    await selectStudent('زيد احمد');
    await userEvent.click(screen.getByRole('button', { name: /حفظ الجلسة/ }));
    expect(screen.getByText('جلسة فارغة')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'إلغاء' }));
    expect(screen.queryByText('جلسة فارغة')).not.toBeInTheDocument();
    expect(saveRecordMock).not.toHaveBeenCalled();
  });

  it('proceeds to the review modal when the teacher confirms an empty session anyway', async () => {
    renderScreen();
    await selectStudent('زيد احمد');
    await userEvent.click(screen.getByRole('button', { name: /حفظ الجلسة/ }));
    await userEvent.click(screen.getByRole('button', { name: 'حفظ برضه' }));
    // the WhatsApp review modal is now the one open
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /احفظ بدون إرسال|احفظ الجلسة/ }),
      ).toBeInTheDocument(),
    );
  });

  it('saves without confirmation when a note is present (non-empty session)', async () => {
    renderScreen();
    await selectStudent('زيد احمد');
    await userEvent.type(
      screen.getByPlaceholderText('أي ملاحظة عن أداء الطالب اليوم…'),
      'ملاحظة تجريبية',
    );
    await saveAndConfirm();
    await waitFor(() => expect(saveRecordMock).toHaveBeenCalledTimes(1));
  });
});

describe('RecordScreen — save flow', () => {
  it('builds a correct record and resets the form on success (keeping the date)', async () => {
    renderScreen();
    await selectStudent('زيد احمد');

    // fill first loh row
    await pickSura('البقرة');
    const fromInputs = screen.getAllByPlaceholderText('من آية');
    const toInputs = screen.getAllByPlaceholderText('إلى آية');
    await userEvent.type(fromInputs[0], '1');
    await userEvent.type(toInputs[0], '10');

    await saveAndConfirm();

    await waitFor(() => expect(saveRecordMock).toHaveBeenCalledTimes(1));
    const savedRecord = saveRecordMock.mock.calls[0][2];
    expect(savedRecord.studentId).toBe('s_1');
    expect(savedRecord.newLoh).toEqual([{ sura: 'البقرة', from: '1', to: '10' }]);

    // form resets: student field clears
    expect(screen.getByPlaceholderText('ابحث أو اختر اسم الطالب…')).toHaveValue('');
  });

  it('mistake counter fills the loh score and saves the tally into the record', async () => {
    previousSessionForS1 = {
      id: 'r_prev',
      studentId: 's_1',
      date: '2026-07-01',
      newLoh: [{ sura: 'البقرة', from: '1', to: '10' }],
    };
    renderScreen();
    await selectStudent('زيد احمد');

    // open the loh mistake counter, tap two full + two tajweed mistakes
    await userEvent.click(screen.getByRole('button', { name: /عدّاد الأخطاء/ }));
    await userEvent.click(screen.getByText('➖ خطأ'));
    await userEvent.click(screen.getByText('➖ خطأ'));
    await userEvent.click(screen.getByText('➖ خطأ تجويدي'));
    await userEvent.click(screen.getByText('➖ خطأ تجويدي'));
    // 100 - 2 - 1 = 97
    await userEvent.click(screen.getByRole('button', { name: /حفظ الدرجة/ }));

    // score field now shows 97
    expect(screen.getByDisplayValue('97')).toBeInTheDocument();

    await saveAndConfirm();
    await waitFor(() => expect(saveRecordMock).toHaveBeenCalledTimes(1));
    const savedRecord = saveRecordMock.mock.calls[0][2];
    expect(savedRecord.loh.score).toBe(97);
    expect(savedRecord.loh.mistakes).toEqual({ full: 2, tajweed: 2 });
    // madi eval was untouched, so it carries no mistakes field
    expect(savedRecord.madi.mistakes).toBeUndefined();
  });

  it('shows an error toast and keeps form data on failure', async () => {
    saveRecordMock.mockRejectedValueOnce(new Error('network'));
    renderScreen();
    await selectStudent('زيد احمد');
    await userEvent.type(screen.getByPlaceholderText('أي ملاحظة عن أداء الطالب اليوم…'), 'ملاحظة');
    await saveAndConfirm();

    await waitFor(() => expect(screen.getByText(/فشل الحفظ/)).toBeInTheDocument());
    // student selection preserved after failure
    expect(screen.getByPlaceholderText('ابحث أو اختر اسم الطالب…')).toHaveValue('زيد احمد');
  });

  it('rejects an out-of-range ayah before calling saveRecord', async () => {
    renderScreen();
    await selectStudent('زيد احمد');
    await pickSura('الفاتحة'); // only 7 ayat
    const fromInputs = screen.getAllByPlaceholderText('من آية');
    await userEvent.type(fromInputs[0], '1');
    const toInputs = screen.getAllByPlaceholderText('إلى آية');
    await userEvent.type(toInputs[0], '20'); // out of range

    await userEvent.click(screen.getByRole('button', { name: /حفظ الجلسة/ }));
    expect(screen.getByText(/يوجد خطأ في أرقام الآيات/)).toBeInTheDocument();
    expect(saveRecordMock).not.toHaveBeenCalled();
  });
});

describe('RecordScreen — tajweed toggle', () => {
  it('hides tajweed fields until the toggle is checked', () => {
    renderScreen();
    expect(screen.queryByText('سورة التجويد')).not.toBeInTheDocument();
  });

  it('shows tajweed fields once toggled on', async () => {
    renderScreen();
    await selectStudent('زيد احمد');
    const toggle = screen.getByRole('switch');
    await userEvent.click(toggle);
    expect(screen.getByText('سورة التجويد')).toBeInTheDocument();
  });

  // The tajweed row must not offer "🔗 نطاق سور" at all: TajweedEval has no
  // toSura/range fields, so a range entered there could never be stored — it
  // used to break the save outright, then (once guarded) vanish silently.
  it('does not offer whole-sura range mode on the tajweed row', async () => {
    renderScreen();
    await selectStudent('زيد احمد');
    const before = screen.getAllByRole('checkbox').length; // اللوح + الماضي
    await userEvent.click(screen.getByRole('switch'));
    expect(screen.getByText('سورة التجويد')).toBeInTheDocument();
    expect(screen.getAllByRole('checkbox')).toHaveLength(before);
  });

  it('saves the tajweed section with string ayah fields, never undefined', async () => {
    renderScreen();
    await selectStudent('زيد احمد');
    await userEvent.click(screen.getByRole('switch'));

    const suraInputs = screen.getAllByPlaceholderText('اكتب اسم السورة…');
    await userEvent.type(suraInputs[suraInputs.length - 1], 'الناس');
    await userEvent.click(await screen.findByRole('button', { name: /\d+\. الناس/ }));

    await saveAndConfirm();

    await waitFor(() => expect(saveRecordMock).toHaveBeenCalled());
    const saved = saveRecordMock.mock.calls[0][2] as SessionRecord;
    expect(saved.tajweed).toEqual({ sura: 'الناس', from: '', to: '', stars: 0, note: '' });
    expect(JSON.stringify(saved)).not.toContain('undefined');
  });

  // Nothing auto-fills tajweed, so a filled-in section always belongs to the
  // student who was picked before — switching students mid-entry must not
  // carry it over onto the next one.
  it('clears the tajweed section when a different student is picked', async () => {
    renderScreen();
    await selectStudent('زيد احمد');
    await userEvent.click(screen.getByRole('switch'));

    const suraInputs = screen.getAllByPlaceholderText('اكتب اسم السورة…');
    await userEvent.type(suraInputs[suraInputs.length - 1], 'الناس');
    await userEvent.click(await screen.findByRole('button', { name: /\d+\. الناس/ }));
    const noteInput = screen.getByPlaceholderText('اختيارية');
    await userEvent.type(noteInput, 'إخفاء');
    expect(screen.getByText('سورة التجويد')).toBeInTheDocument();

    await switchStudentTo('محمد علي');
    await userEvent.click(await screen.findByRole('button', { name: 'ابدأ من جديد' }));

    // Toggle back off, fields gone with it.
    expect(screen.queryByText('سورة التجويد')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('switch'));
    expect(screen.getByPlaceholderText('اختيارية')).toHaveValue('');
    expect(screen.queryByText('الناس')).not.toBeInTheDocument();
  });
});

describe('RecordScreen — switching students', () => {
  // The old behaviour only leaked when the NEW student had no previous session
  // (or an incomplete one) — the autofill overwrote the rows otherwise. That is
  // exactly the case where the wrong assignment is hardest to notice: a student
  // with no history to contradict it.
  it("does not carry the previous student's assignment onto a student with no history", async () => {
    previousSessionForS1 = {
      id: 'r_prev',
      studentId: 's_1',
      date: '2026-07-01',
      newLoh: [{ sura: 'البقرة', from: '1', to: '10' }],
    };
    renderScreen();
    await selectStudent('زيد احمد'); // autofills اللوح from his own last session
    await waitFor(() =>
      expect(screen.getAllByPlaceholderText('اكتب اسم السورة…')[0]).toHaveValue('البقرة'),
    );

    // محمد علي has no previous session, so nothing refills the row for him.
    await switchStudentTo('محمد علي');

    // Untouched autofill is the app's own suggestion, not the teacher's work —
    // no confirmation should interrupt the switch.
    expect(screen.queryByText('بيانات لسه متحفظتش')).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getAllByPlaceholderText('اكتب اسم السورة…')[0]).toHaveValue(''),
    );
  });

  it('warns before discarding work the teacher typed, and keeps it on cancel', async () => {
    renderScreen();
    await selectStudent('زيد احمد');
    await userEvent.type(
      screen.getByPlaceholderText('أي ملاحظة عن أداء الطالب اليوم…'),
      'ممتاز النهارده',
    );

    await switchStudentTo('محمد علي');
    expect(await screen.findByText('بيانات لسه متحفظتش')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'إلغاء' }));

    // Still زيد, still his note.
    expect(screen.getByPlaceholderText('ابحث أو اختر اسم الطالب…')).toHaveValue('زيد احمد');
    expect(screen.getByPlaceholderText('أي ملاحظة عن أداء الطالب اليوم…')).toHaveValue(
      'ممتاز النهارده',
    );
  });

  it("discards the previous student's note once the switch is confirmed", async () => {
    renderScreen();
    await selectStudent('زيد احمد');
    await userEvent.type(
      screen.getByPlaceholderText('أي ملاحظة عن أداء الطالب اليوم…'),
      'ممتاز النهارده',
    );

    await switchStudentTo('محمد علي');
    await userEvent.click(await screen.findByRole('button', { name: 'ابدأ من جديد' }));

    expect(screen.getByPlaceholderText('ابحث أو اختر اسم الطالب…')).toHaveValue('محمد علي');
    expect(screen.getByPlaceholderText('أي ملاحظة عن أداء الطالب اليوم…')).toHaveValue('');
  });

  it('does not interrupt when the form is still untouched', async () => {
    renderScreen();
    await selectStudent('زيد احمد');
    await switchStudentTo('محمد علي');
    expect(screen.queryByText('بيانات لسه متحفظتش')).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('ابحث أو اختر اسم الطالب…')).toHaveValue('محمد علي');
  });
});

describe('RecordScreen — edit mode', () => {
  const editRec: SessionRecord = {
    id: 'r_edit_1',
    studentId: 's_1',
    student: 'زيد احمد',
    date: '2026-07-05',
    loh: { score: 90, stars: 4, mistakes: { full: 2, tajweed: 1 } },
    madi: { score: 80, stars: 4 },
    newLoh: [{ sura: 'البقرة', from: '1', to: '10' }],
    newMadi: [{ sura: 'الفاتحة', from: '1', to: '7' }],
    note: 'ملاحظة قديمة',
  };

  it('pre-fills the form from the record being edited', async () => {
    renderScreen({ editRecord: editRec });
    // edit banner + updated save label
    expect(await screen.findByText(/تعديل جلسة محفوظة/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /تحديث الجلسة/ })).toBeInTheDocument();
    // student, date, scores, note prefilled
    expect(screen.getByDisplayValue('زيد احمد')).toBeInTheDocument();
    expect(screen.getByDisplayValue('2026-07-05')).toBeInTheDocument();
    expect(screen.getByDisplayValue('90')).toBeInTheDocument();
    expect(screen.getByDisplayValue('80')).toBeInTheDocument();
    expect(screen.getByDisplayValue('ملاحظة قديمة')).toBeInTheDocument();
    // the assigned suras must appear in the SuraRow inputs (regression: the
    // combobox kept its empty initial query and showed only the tiny page hint)
    expect(screen.getByDisplayValue('البقرة')).toBeInTheDocument();
    expect(screen.getByDisplayValue('الفاتحة')).toBeInTheDocument();
    // the loh mistake counter carries its restored tally (2 full + 1 tajweed = 3)
    expect(screen.getByRole('button', { name: /عدّاد الأخطاء.*\(3\)/ })).toBeInTheDocument();
  });

  it('still fills the form when the students list loads AFTER edit mode starts', async () => {
    // Reproduce the real bug: opening ✏️ from a search result hands the record
    // in before useStudents has resolved. The evaluation card (which needs
    // selectedStudent) and the scores must still appear once students arrive.
    studentsForHook = []; // students not loaded yet
    const { rerender } = renderScreen({ editRecord: editRec });
    // edit mode engaged, but student not resolvable yet
    expect(await screen.findByText(/تعديل جلسة محفوظة/)).toBeInTheDocument();

    // students arrive
    studentsForHook = students;
    rerender(
      <ToastProvider>
        <DraftGuardProvider>
          <RecordScreen editRecord={null} onEditConsumed={() => {}} />
        </DraftGuardProvider>
      </ToastProvider>,
    );

    // the evaluation card + prefilled values now show
    expect(await screen.findByText('📋 ما سمعناه النهارده')).toBeInTheDocument();
    expect(screen.getByDisplayValue('زيد احمد')).toBeInTheDocument();
    expect(screen.getByDisplayValue('90')).toBeInTheDocument();
    expect(screen.getByDisplayValue('البقرة')).toBeInTheDocument();
  });

  it('overwrites the same record id on save and does not create a new one', async () => {
    const onEditConsumed = vi.fn();
    renderScreen({ editRecord: editRec, onEditConsumed });
    await screen.findByText(/تعديل جلسة محفوظة/);
    expect(onEditConsumed).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole('button', { name: /تحديث الجلسة/ }));
    // review modal opens; confirm the update
    await userEvent.click(await screen.findByRole('button', { name: /حدّث/ }));
    await waitFor(() => expect(saveRecordMock).toHaveBeenCalledTimes(1));
    const saved = saveRecordMock.mock.calls[0][2];
    expect(saved.id).toBe('r_edit_1'); // same id — overwrite, not new
    expect(saved.studentId).toBe('s_1');
    expect(saved.loh.score).toBe(90);
    expect(saved.loh.mistakes).toEqual({ full: 2, tajweed: 1 });
  });

  it('shows the review modal before an edit save, then saves on confirm', async () => {
    renderScreen({ editRecord: editRec });
    await screen.findByText(/تعديل جلسة محفوظة/);
    await userEvent.click(screen.getByRole('button', { name: /تحديث الجلسة/ }));
    // review modal appears BEFORE anything is saved
    expect(await screen.findByText('مراجعة قبل الحفظ')).toBeInTheDocument();
    expect(saveRecordMock).not.toHaveBeenCalled();
    // confirm → save happens
    await userEvent.click(screen.getByRole('button', { name: /حدّث/ }));
    await waitFor(() => expect(saveRecordMock).toHaveBeenCalledTimes(1));
    expect(screen.getByText(/تم تحديث الجلسة/)).toBeInTheDocument();
  });

  it('cancel edit clears the form back to a blank new session', async () => {
    renderScreen({ editRecord: editRec });
    await screen.findByText(/تعديل جلسة محفوظة/);
    await userEvent.click(screen.getByRole('button', { name: 'إلغاء التعديل' }));
    expect(screen.queryByText(/تعديل جلسة محفوظة/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /حفظ الجلسة/ })).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue('ملاحظة قديمة')).not.toBeInTheDocument();
  });
});

describe('RecordScreen — group attendance sheet', () => {
  /** Group attendance is no longer a tab that replaces the form — it's a
   * bottom sheet opened over it, so the individual form stays put underneath. */
  async function openGroupSheet() {
    renderScreen();
    await userEvent.click(screen.getByRole('button', { name: /حضور جماعي/ }));
  }

  it('lists all students once the day-check completes', async () => {
    await openGroupSheet();
    await waitFor(() => expect(screen.getByText('زيد احمد')).toBeInTheDocument());
    expect(screen.getByText('محمد علي')).toBeInTheDocument();
  });

  it('labels a student who already has a record that day and gives them no checkbox', async () => {
    getRecordsByDateMock.mockResolvedValueOnce([
      { id: 'r1', studentId: 's_1', date: localDateStr() },
    ]);
    await openGroupSheet();
    await waitFor(() => expect(screen.getByText('مسجّل بالفعل')).toBeInTheDocument());
    // Scoped to the sheet: the individual form now stays mounted underneath and
    // has checkboxes of its own, so an unscoped query would count those too.
    const sheet = within(screen.getByRole('dialog', { name: 'تسجيل حضور جماعي' }));
    // only the eligible student (محمد) gets a checkbox
    expect(sheet.getAllByRole('checkbox')).toHaveLength(1);
    expect(sheet.getByRole('checkbox', { name: 'محمد علي' })).toBeInTheDocument();
  });

  it('re-fetches day coverage when the shared date changes', async () => {
    await openGroupSheet();
    await waitFor(() => expect(getRecordsByDateMock).toHaveBeenCalled());
    const callsBefore = getRecordsByDateMock.mock.calls.length;
    const dateInputs = document.querySelectorAll('input[type="date"]');
    const dateInput = dateInputs[0] as HTMLInputElement;
    fireEvent.input(dateInput, { target: { value: '2026-07-07' } });
    await waitFor(() =>
      expect(getRecordsByDateMock.mock.calls.length).toBeGreaterThan(callsBefore),
    );
  });

  it('selects/deselects all eligible students via the toggle', async () => {
    await openGroupSheet();
    await waitFor(() => expect(screen.getByText('زيد احمد')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: 'تحديد الكل / إلغاء' }));
    expect(screen.getByText('2 محدد')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'تحديد الكل / إلغاء' }));
    expect(screen.getByText('0 محدد')).toBeInTheDocument();
  });

  it('rejects saving with nothing checked', async () => {
    await openGroupSheet();
    await waitFor(() => expect(screen.getByText('زيد احمد')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /حفظ الحضور/ }));
    expect(await screen.findByText('اختر طالباً واحداً على الأقل')).toBeInTheDocument();
    expect(saveRecordMock).not.toHaveBeenCalled();
    expect(saveGroupMock).not.toHaveBeenCalled();
    // The sheet must NOT close on a rejected save, or the teacher silently
    // loses the checklist they were part-way through.
    expect(screen.getByRole('dialog', { name: 'تسجيل حضور جماعي' })).toBeInTheDocument();
  });

  it('saves attendance-only records only for checked, eligible students', async () => {
    getRecordsByDateMock.mockResolvedValueOnce([
      { id: 'r1', studentId: 's_1', date: localDateStr() },
    ]); // زيد already covered
    await openGroupSheet();
    await waitFor(() => expect(screen.getByText('محمد علي')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: 'تحديد الكل / إلغاء' })); // selects only eligible (محمد)

    await userEvent.click(screen.getByRole('button', { name: /حفظ الحضور/ }));
    await waitFor(() => expect(saveGroupMock).toHaveBeenCalledTimes(1));
    expect(saveGroupMock.mock.calls[0][2]).toBe(localDateStr());
    expect(saveGroupMock.mock.calls[0][3]).toEqual([expect.objectContaining({ id: 's_2' })]);
    expect(saveRecordMock).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'تسجيل حضور جماعي' })).not.toBeInTheDocument(),
    );
  });

  it('rechecks a stale checklist so a second teacher does not duplicate legacy attendance or a session', async () => {
    await openGroupSheet();
    await userEvent.click(await screen.findByRole('button', { name: /تحديد الكل/ }));
    getRecordsByDateMock.mockResolvedValueOnce([
      { id: 'att_123', date: localDateStr(), studentId: 's_1', attendance_only: true },
      { id: 'r_123', date: localDateStr(), studentId: 's_2' },
    ]);
    await userEvent.click(screen.getByRole('button', { name: /حفظ الحضور/ }));
    expect(await screen.findByText('تم تسجيل حضور الطلاب المحددين بالفعل')).toBeInTheDocument();
    expect(saveGroupMock).not.toHaveBeenCalled();
    expect(saveRecordMock).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: 'تسجيل حضور جماعي' })).not.toBeInTheDocument();
  });

  it('keeps the checklist on failure and filters out anyone already saved before retry', async () => {
    await openGroupSheet();
    await userEvent.click(await screen.findByRole('button', { name: /تحديد الكل/ }));
    saveGroupMock.mockRejectedValueOnce(new Error('failed batch'));
    await userEvent.click(screen.getByRole('button', { name: /حفظ الحضور/ }));
    expect(await screen.findByText(/تعذر حفظ الحضور/)).toBeInTheDocument();
    expect(screen.getByText('2 محدد')).toBeInTheDocument();
    expect(saveGroupMock.mock.calls[0][3]).toHaveLength(2);
    getRecordsByDateMock.mockResolvedValueOnce([
      { id: 'r_123', date: localDateStr(), studentId: 's_2' },
    ]);
    await userEvent.click(screen.getByRole('button', { name: /حفظ الحضور/ }));
    await waitFor(() => expect(saveGroupMock).toHaveBeenCalledTimes(2));
    expect(saveGroupMock.mock.calls[1][3]).toEqual([expect.objectContaining({ id: 's_1' })]);
  });

  it('dismissing the sheet does not lose the checklist selection', async () => {
    await openGroupSheet();
    await waitFor(() => expect(screen.getByText('زيد احمد')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: 'تحديد الكل / إلغاء' }));
    expect(screen.getByText('2 محدد')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'إلغاء' }));
    expect(screen.queryByRole('dialog', { name: 'تسجيل حضور جماعي' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /حضور جماعي/ }));
    expect(screen.getByText('2 محدد')).toBeInTheDocument(); // selection preserved
  });

  it('leaves the individual form mounted underneath instead of replacing it', async () => {
    await openGroupSheet();
    await waitFor(() => expect(screen.getByText('زيد احمد')).toBeInTheDocument());
    // The old two-tab layout swapped the form out entirely; the sheet must not.
    expect(screen.getByPlaceholderText('ابحث أو اختر اسم الطالب…')).toBeInTheDocument();
    expect(screen.queryByText(/تعديل جلسة محفوظة/)).not.toBeInTheDocument();
  });
});

describe('RecordScreen — evaluation card', () => {
  it('waits visibly while the last session is being read', async () => {
    previousSessionLoading = true;
    renderScreen();
    await selectStudent('زيد احمد');
    // Without this the card is simply absent, which is exactly what a student
    // with no history looks like.
    expect(screen.getByText('⏳ بنجيب آخر جلسة للطالب…')).toBeInTheDocument();
  });

  it('offers no loh score box when the last session assigned no loh', async () => {
    previousSessionForS1 = {
      id: 'r_prev',
      studentId: 's_1',
      date: '2026-07-01',
      newMadi: [{ sura: 'الفاتحة', from: '1', to: '7' }],
    };
    renderScreen();
    await selectStudent('زيد احمد');

    expect(await screen.findByText('الماضي')).toBeInTheDocument();
    // A score box under a dash invites grading an assignment never given.
    expect(screen.queryByText('اللوح')).not.toBeInTheDocument();
  });

  it('hides the whole card when the last session assigned nothing at all', async () => {
    previousSessionForS1 = {
      id: 'r_prev',
      studentId: 's_1',
      date: '2026-07-01',
      attendance_only: true,
    };
    renderScreen();
    await selectStudent('زيد احمد');
    expect(screen.queryByText('📋 ما سمعناه النهارده')).not.toBeInTheDocument();
  });

  it('still shows a stored score whose assignment is missing, so editing cannot hide it', async () => {
    // Grading a session recorded before the assignment was captured: the mark
    // exists on the record and must stay visible and editable.
    const edited: SessionRecord = {
      id: 'r_edit',
      studentId: 's_1',
      date: '2026-07-10',
      loh: { score: 80, stars: 4 },
    };
    previousSessionForS1 = null;
    renderScreen({ editRecord: edited });
    expect(await screen.findByText('اللوح')).toBeInTheDocument();
    expect(screen.getByDisplayValue('80')).toBeInTheDocument();
  });
});

describe('RecordScreen — duplicate warning', () => {
  it("refreshes the day's coverage after saving so the same student cannot be recorded twice unwarned", async () => {
    // The day's coverage answers "is he already recorded today?" — empty until
    // the save lands, and holding the new session from then on.
    getRecordsByDateMock.mockImplementation(async () =>
      saveRecordMock.mock.calls.length
        ? [{ id: 'r_new', studentId: 's_1', student: 'زيد احمد', date: localDateStr() }]
        : [],
    );

    renderScreen();
    await selectStudent('زيد احمد');
    await pickSura('البقرة');
    await saveAndConfirm();
    await waitFor(() => expect(saveRecordMock).toHaveBeenCalled());
    // The snapshot used to be re-read only when the date changed, so picking
    // the same student again in the same sitting drew no warning at all.
    await waitFor(() => expect(getRecordsByDateMock).toHaveBeenCalledTimes(2));

    await selectStudent('زيد احمد');
    expect(await screen.findByText(/مسجّل بالفعل/)).toBeInTheDocument();
  });
});

describe('RecordScreen — a save that never gets a server ack', () => {
  // Reproduces the field report: mid-session, the WhatsApp preview's commit
  // button stuck on "جاري الحفظ…" and the teacher could not send, close the
  // modal, or escape by restarting the app. Firestore's setDoc() waits for a
  // SERVER acknowledgement, so with no connection the SDK queues the write and
  // the promise simply never settles — no rejection, no error path, no way out.
  it('unblocks the teacher after the deadline instead of hanging forever', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    // A write that is accepted locally and never acknowledged.
    saveRecordMock.mockReturnValue(new Promise(() => {}));

    try {
      renderScreen();
      const input = screen.getByPlaceholderText('ابحث أو اختر اسم الطالب…');
      await user.click(input);
      await user.type(input, 'زيد احمد');
      await user.click(screen.getByRole('button', { name: 'زيد احمد' }));
      await user.type(
        screen.getByPlaceholderText('أي ملاحظة عن أداء الطالب اليوم…'),
        'ملاحظة تجريبية',
      );
      await user.click(screen.getByRole('button', { name: /حفظ الجلسة|تحديث الجلسة/ }));
      await user.click(
        await screen.findByRole('button', {
          name: /احفظ بدون إرسال|حدّث بدون إرسال|احفظ الجلسة|حدّث الجلسة/,
        }),
      );

      // Still waiting on the server at this point — that part is unchanged.
      expect(saveRecordMock).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(8000);

      // The review modal is gone and the teacher is told the truth: the session
      // is on the device and will upload itself.
      await waitFor(() => expect(screen.queryByText('مراجعة قبل الحفظ')).not.toBeInTheDocument());
      expect(screen.getByText(/اتسجلت على الجهاز/)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
      saveRecordMock.mockResolvedValue(undefined);
    }
  });

  it('lets the teacher back out of the preview while a save is still in flight', async () => {
    saveRecordMock.mockReturnValue(new Promise(() => {}));
    try {
      renderScreen();
      await selectStudent('زيد احمد');
      await userEvent.type(
        screen.getByPlaceholderText('أي ملاحظة عن أداء الطالب اليوم…'),
        'ملاحظة تجريبية',
      );
      await userEvent.click(screen.getByRole('button', { name: /حفظ الجلسة|تحديث الجلسة/ }));
      await userEvent.click(
        await screen.findByRole('button', {
          name: /احفظ بدون إرسال|حدّث بدون إرسال|احفظ الجلسة|حدّث الجلسة/,
        }),
      );

      // The escape hatch: "رجوع للتعديل" must never be disabled, or a stalled
      // write locks the whole app behind the modal.
      const back = screen.getByRole('button', { name: /رجوع للتعديل/ });
      expect(back).not.toBeDisabled();
      await userEvent.click(back);
      await waitFor(() => expect(screen.queryByText('مراجعة قبل الحفظ')).not.toBeInTheDocument());
    } finally {
      saveRecordMock.mockResolvedValue(undefined);
    }
  });
});
