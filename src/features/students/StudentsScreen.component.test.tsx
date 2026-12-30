import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import { WriteConflictError } from '../../data/writeConflict';
import { ToastProvider } from '../../ui/ToastProvider';
import { StudentsScreen } from './StudentsScreen';
import type { Student } from '../../types';
import type { Season } from '../../domain/seasons';
import type { SessionRecord } from '../../types';

const students: Student[] = [
  {
    id: 's_1',
    name: 'زيد احمد',
    age: '10',
    grade: 'الصف الرابع الابتدائي',
    phonePrimary: '01000000000',
    joinDate: '2026-01-15',
    parentToken: 'EXISTING_TOKEN_123',
  },
  { id: 's_2', name: 'محمد علي', age: '12' },
];
const records: SessionRecord[] = [
  { id: 'r1', studentId: 's_1', date: '2026-07-01' },
  { id: 'r1b', studentId: 's_1', date: '2026-07-02' },
];

const createStudentMock = vi.fn().mockResolvedValue(undefined);
const updateStudentMock = vi.fn().mockResolvedValue(students[0]);
const deleteStudentMock = vi.fn(async (_m: string, _h: string, original: Student) => original);
const restoreStudentMock = vi.fn().mockResolvedValue({ ...students[1], revision: 1 });
const ensureTokenMock = vi
  .fn()
  .mockResolvedValue({ ...students[1], parentToken: 'WINNING_TOKEN', revision: 1 });
const reloadMock = vi.fn();
const republishMock = vi.fn().mockResolvedValue(undefined);

// Controllable so a test can render the empty roster.
let studentsForHook: Student[] = students;
let recordsForHook = records;
let seasonsForHook: Season[] = [];
vi.mock('../../hooks/useStudents', () => ({
  useStudents: () => ({ students: studentsForHook, loaded: true }),
}));
const downloadXlsxMock = vi.fn((_sheet: { header: string[]; rows: unknown[][] }, _name: string) =>
  Promise.resolve(),
);
vi.mock('../../data/excel', () => ({
  downloadXlsx: (sheet: { header: string[]; rows: unknown[][] }, name: string) =>
    downloadXlsxMock(sheet, name),
}));
vi.mock('../../hooks/useSeasons', () => ({
  useSeasons: () => ({ seasons: seasonsForHook, loaded: true, save: vi.fn() }),
}));
vi.mock('../../hooks/useAllRecords', () => ({
  useAllRecords: () => ({ records: recordsForHook, loaded: true }),
}));
vi.mock('../../data/students.repo', () => ({
  createStudent: (...args: unknown[]) => createStudentMock(...args),
  updateStudent: (...args: unknown[]) => updateStudentMock(...args),
  deleteStudent: (m: string, h: string, original: Student) => deleteStudentMock(m, h, original),
  restoreStudent: (...args: unknown[]) => restoreStudentMock(...args),
  ensureParentToken: (...args: unknown[]) => ensureTokenMock(...args),
  getStudentFromServer: (...args: unknown[]) => reloadMock(...args),
}));
// The screen now keeps the parent-page projection in sync on save/copy/delete.
// Stubbed so this suite stays hermetic: the real modules reach for Firestore,
// and a queued offline write never resolves.
vi.mock('../../data/publishStats', () => ({
  republishPublicStatsFor: (...args: unknown[]) => republishMock(...args),
}));

function renderScreen() {
  return render(
    <ToastProvider>
      <StudentsScreen />
    </ToastProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal(
    'confirm',
    vi.fn(() => true),
  );
  studentsForHook = students;
  recordsForHook = records;
  seasonsForHook = [];
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
    configurable: true,
  });
});

describe('StudentsScreen — list rendering', () => {
  it('updates the badges when a season quota changes without replacing the roster or records', () => {
    recordsForHook = [...records, { id: 'r2', studentId: 's_2', date: '2026-07-01' }];
    const view = renderScreen();
    expect(screen.getAllByTitle('المركز 1 في الحضور')).toHaveLength(1);
    seasonsForHook = [{ id: 's', name: 'موسم', from: '2026-06-01', daysPerWeek: 1 }];
    view.rerender(
      <ToastProvider>
        <StudentsScreen />
      </ToastProvider>,
    );
    expect(screen.getAllByTitle('المركز 1 في الحضور')).toHaveLength(2);
    seasonsForHook = [];
    view.rerender(
      <ToastProvider>
        <StudentsScreen />
      </ToastProvider>,
    );
    expect(screen.getAllByTitle('المركز 1 في الحضور')).toHaveLength(1);
  });

  it('renders every student with their session count', () => {
    renderScreen();
    expect(screen.getByText('زيد احمد')).toBeInTheDocument();
    expect(screen.getByText('محمد علي')).toBeInTheDocument();
    expect(screen.getByText('2 جلسة مسجلة')).toBeInTheDocument(); // s_1 has 2 records
    expect(screen.getByText('0 جلسة مسجلة')).toBeInTheDocument(); // s_2 has none
  });

  it('shows age/grade meta line when present', () => {
    renderScreen();
    expect(screen.getByText(/10 سنة.*الصف الرابع الابتدائي/)).toBeInTheDocument();
  });
});

describe('StudentsScreen — search', () => {
  it('filters the list as the user types', async () => {
    renderScreen();
    const input = screen.getByPlaceholderText('ابحث بالاسم…');
    await userEvent.type(input, 'محمد');
    expect(screen.queryByText('زيد احمد')).not.toBeInTheDocument();
    expect(screen.getByText('محمد علي')).toBeInTheDocument();
  });

  it('normalizes Arabic hamza forms when searching', async () => {
    renderScreen();
    const input = screen.getByPlaceholderText('ابحث بالاسم…');
    await userEvent.type(input, 'احمد'); // no hamza, should still match "زيد احمد"
    expect(screen.getByText('زيد احمد')).toBeInTheDocument();
  });

  it('shows a no-results message for an unmatched query', async () => {
    renderScreen();
    const input = screen.getByPlaceholderText('ابحث بالاسم…');
    await userEvent.type(input, 'اسم غير موجود');
    expect(screen.getByText(/لا يوجد نتائج/)).toBeInTheDocument();
  });
});

describe('StudentsScreen — add student', () => {
  it('opens the modal via the FAB and saves a new student', async () => {
    renderScreen();
    await userEvent.click(screen.getByRole('button', { name: 'إضافة طالب جديد' }));
    expect(screen.getByText('إضافة طالب جديد')).toBeInTheDocument();

    const nameInput = screen.getByPlaceholderText('اسم الطالب');
    await userEvent.type(nameInput, 'طالب جديد');
    await userEvent.click(screen.getByRole('button', { name: 'حفظ' }));

    await waitFor(() => expect(createStudentMock).toHaveBeenCalledTimes(1));
    const savedArg = createStudentMock.mock.calls[0][2];
    expect(savedArg.name).toBe('طالب جديد');
    expect(savedArg.parentToken).toBeTruthy(); // a new token was minted
  });

  it('saves an optional join date, and defaults to empty when left blank', async () => {
    renderScreen();
    await userEvent.click(screen.getByRole('button', { name: 'إضافة طالب جديد' }));
    await userEvent.type(screen.getByPlaceholderText('اسم الطالب'), 'طالب بتاريخ انضمام');

    const dateInput = screen.getByLabelText(/تاريخ الانضمام/) as HTMLInputElement;
    await userEvent.type(dateInput, '2026-07-01');
    await userEvent.click(screen.getByRole('button', { name: 'حفظ' }));

    await waitFor(() => expect(createStudentMock).toHaveBeenCalledTimes(1));
    expect(createStudentMock.mock.calls[0][2].joinDate).toBe('2026-07-01');
  });

  it('pre-fills the join date when editing an existing student', async () => {
    renderScreen();
    await userEvent.click(await screen.findByText('زيد احمد'));
    const dateInput = screen.getByLabelText(/تاريخ الانضمام/) as HTMLInputElement;
    expect(dateInput.value).toBe('2026-01-15');
  });

  it('rejects an empty name without calling createStudent', async () => {
    renderScreen();
    await userEvent.click(screen.getByRole('button', { name: 'إضافة طالب جديد' }));
    await userEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    expect(screen.getByText('الاسم مطلوب')).toBeInTheDocument();
    expect(createStudentMock).not.toHaveBeenCalled();
  });

  it('rejects a duplicate name (excluding the student being edited)', async () => {
    renderScreen();
    await userEvent.click(screen.getByRole('button', { name: 'إضافة طالب جديد' }));
    await userEvent.type(screen.getByPlaceholderText('اسم الطالب'), 'زيد احمد');
    await userEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    expect(screen.getByText('الاسم موجود بالفعل')).toBeInTheDocument();
    expect(createStudentMock).not.toHaveBeenCalled();
  });
});

describe('StudentsScreen — edit student', () => {
  it('opens the modal pre-filled and preserves the existing parentToken on save', async () => {
    renderScreen();
    const row = screen.getByText('زيد احمد').closest('.rounded-2xl') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: 'تعديل' }));

    expect(screen.getByText('تعديل بيانات الطالب')).toBeInTheDocument();
    const nameInput = screen.getByPlaceholderText('اسم الطالب') as HTMLInputElement;
    expect(nameInput.value).toBe('زيد احمد');

    await userEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    await waitFor(() => expect(updateStudentMock).toHaveBeenCalledTimes(1));
    const [, , original, profile] = updateStudentMock.mock.calls[0];
    expect(original).toEqual(students[0]);
    expect(profile).not.toHaveProperty('parentToken');
    expect(createStudentMock).not.toHaveBeenCalled();
  });
});

describe('StudentModal — simultaneous edits', () => {
  const button = (name: string) => screen.getByRole('button', { name });
  const field = () => screen.getByPlaceholderText('اسم الطالب');

  function openDraft() {
    const view = renderScreen();
    const row = screen.getByText(students[0].name).closest('.rounded-2xl') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'تعديل' }));
    fireEvent.input(field(), { target: { value: 'زيد محمد' } });
    return view;
  }

  it('keeps an old draft after deletion but never recreates the student or republishes the link', async () => {
    updateStudentMock.mockRejectedValueOnce(new WriteConflictError('missing'));
    const view = openDraft();
    studentsForHook = [students[1]];
    view.rerender(
      <ToastProvider>
        <StudentsScreen />
      </ToastProvider>,
    );
    fireEvent.click(button('حفظ'));
    expect(await screen.findByRole('alert')).toHaveTextContent('ملف الطالب اتحذف');
    expect(field()).toHaveValue('زيد محمد');
    expect(updateStudentMock.mock.calls[0][2]).toEqual(students[0]);
    expect(createStudentMock).not.toHaveBeenCalled();
    expect(restoreStudentMock).not.toHaveBeenCalled();
    expect(republishMock).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'حفظ' })).toBeNull();
  });

  it('requires explicit confirmation to discard a draft, then edits the new baseline', async () => {
    const latest = { ...students[0], revision: 2, name: 'زيد أحمد علي' };
    updateStudentMock.mockRejectedValueOnce(new WriteConflictError('changed'));
    const committed = { ...latest, name: 'زيد أحمد علي عمر', revision: 3 };
    updateStudentMock.mockResolvedValueOnce(committed);
    reloadMock.mockResolvedValueOnce(latest);
    openDraft();
    fireEvent.click(button('حفظ'));
    expect(await screen.findByRole('alert')).toHaveTextContent('بيانات الطالب اتغيّرت');
    expect(republishMock).not.toHaveBeenCalled();
    fireEvent.click(button('تحميل آخر نسخة'));
    fireEvent.click(button('احتفظ بتعديلاتي'));
    expect(reloadMock).not.toHaveBeenCalled();
    expect(field()).toHaveValue('زيد محمد');
    fireEvent.click(button('تحميل آخر نسخة'));
    fireEvent.click(button('استبدل التعديلات'));
    await waitFor(() => expect(field()).toHaveValue(latest.name));
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.input(field(), { target: { value: 'زيد أحمد علي عمر' } });
    fireEvent.click(button('حفظ'));
    await waitFor(() => expect(republishMock).toHaveBeenCalledOnce());
    expect(republishMock.mock.calls[0][2]).toEqual({ student: committed });
    expect(updateStudentMock.mock.calls[1][2]).toEqual(latest);
    expect(updateStudentMock.mock.calls[1][3].name).toBe('زيد أحمد علي عمر');
  });

  it('keeps the draft when an explicit reload cannot reach the server', async () => {
    updateStudentMock.mockRejectedValueOnce(new WriteConflictError('changed'));
    reloadMock.mockRejectedValueOnce(new Error('offline'));
    openDraft();
    fireEvent.click(button('حفظ'));
    await screen.findByRole('alert');
    fireEvent.click(button('تحميل آخر نسخة'));
    fireEvent.click(button('استبدل التعديلات'));
    await screen.findByText(/تعذّر تحميل البيانات/);
    expect(field()).toHaveValue('زيد محمد');
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(republishMock).not.toHaveBeenCalled();
  });

  it('queues one creation on a double tap and republishes only after acknowledgement', async () => {
    vi.useFakeTimers();
    try {
      let finish!: () => void;
      createStudentMock.mockReturnValueOnce(
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
      );
      renderScreen();
      fireEvent.click(button('إضافة طالب جديد'));
      fireEvent.input(field(), { target: { value: 'محمود' } });
      const save = button('حفظ');
      fireEvent.click(save);
      fireEvent.click(save);
      expect(createStudentMock).toHaveBeenCalledOnce();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(8000);
      });
      expect(screen.queryByPlaceholderText('اسم الطالب')).toBeNull();
      expect(screen.getByText(/انتظار المزامنة/)).toBeInTheDocument();
      expect(republishMock).not.toHaveBeenCalled();
      await act(async () => finish());
      expect(republishMock).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('StudentsScreen — delete with undo', () => {
  /** Row delete button + the in-app confirmation that now stands in front of it. */
  async function deleteStudent(name: string) {
    const row = screen.getByText(name).closest('.rounded-2xl') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: 'حذف' }));
    await userEvent.click(screen.getByRole('button', { name: 'احذف الطالب' }));
  }

  it('hides the student and commits the delete straight away', async () => {
    // The delete used to be merely scheduled: quitting the app inside the undo
    // window meant it never ran and the student silently reappeared.
    renderScreen();
    await deleteStudent('محمد علي');

    expect(screen.queryByText('محمد علي')).not.toBeInTheDocument();
    await waitFor(() => expect(deleteStudentMock).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/تم حذف محمد علي/)).toBeInTheDocument();
  });

  it('writes the student back under the same id when undo is tapped', async () => {
    renderScreen();
    await deleteStudent('محمد علي');
    await userEvent.click(await screen.findByText('تراجع'));

    expect(screen.getByText('محمد علي')).toBeInTheDocument();
    // Same id back, so their records and parent link re-attach.
    await waitFor(() => expect(restoreStudentMock).toHaveBeenCalledTimes(1));
    expect(restoreStudentMock.mock.calls[0][2]).toEqual(students[1]);
    expect(createStudentMock).not.toHaveBeenCalled();
  });

  // The browser's confirm() is unstyled, blocks the page and reads as a system
  // error on a phone — every other destructive action here uses the app's own.
  it("asks in the app's own dialog, naming the sessions that will be orphaned", async () => {
    renderScreen();
    const row = screen.getByText('زيد احمد').closest('.rounded-2xl') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: 'حذف' }));

    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(screen.getByText('حذف زيد احمد؟')).toBeInTheDocument();
    expect(screen.getByText(/له 2 جلسة مسجلة/)).toBeInTheDocument();
  });

  it('keeps the student when the confirmation is declined', async () => {
    renderScreen();
    const row = screen.getByText('زيد احمد').closest('.rounded-2xl') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: 'حذف' }));
    await userEvent.click(screen.getByRole('button', { name: 'إلغاء' }));

    expect(screen.getByText('زيد احمد')).toBeInTheDocument();
    expect(deleteStudentMock).not.toHaveBeenCalled();
  });
});

describe('StudentsScreen — copy link', () => {
  it('copies the existing parentToken link to the clipboard', async () => {
    renderScreen();
    const row = screen.getByText('زيد احمد').closest('.rounded-2xl') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: 'نسخ رابط المتابعة' }));

    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(1));
    const copiedUrl = (navigator.clipboard.writeText as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(copiedUrl).toContain('child.html?t=');
    expect(ensureTokenMock).not.toHaveBeenCalled(); // s_1 already had a token — no mint needed
  });

  it('mints and persists a new token for a student without one', async () => {
    renderScreen();
    const row = screen.getByText('محمد علي').closest('.rounded-2xl') as HTMLElement; // s_2 has no parentToken
    await userEvent.click(within(row).getByRole('button', { name: 'نسخ رابط المتابعة' }));

    await waitFor(() => expect(ensureTokenMock).toHaveBeenCalledWith('altayseer', 'main', 's_2'));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      expect.stringContaining('?t=WINNING_TOKEN'),
    );
    expect(updateStudentMock).not.toHaveBeenCalled();
  });
});

describe('StudentsScreen — the add control', () => {
  // The roster runs to ~50 rows and the add control used to sit after the last
  // one, so adding a student meant scrolling past everybody first.
  it('stays available when the list is scrolled past or filtered to nothing', async () => {
    renderScreen();
    await userEvent.type(screen.getByPlaceholderText('ابحث بالاسم…'), 'لا أحد بهذا الاسم');
    expect(screen.getByText(/لا يوجد نتائج/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'إضافة طالب جديد' })).toBeInTheDocument();
  });

  it('opens an empty form, not the last student that was edited', async () => {
    renderScreen();
    await userEvent.click(screen.getAllByRole('button', { name: 'تعديل' })[0]);
    await userEvent.click(screen.getByRole('button', { name: 'إلغاء' }));
    await userEvent.click(screen.getByRole('button', { name: 'إضافة طالب جديد' }));
    expect(screen.getByText('إضافة طالب جديد')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('اسم الطالب')).toHaveValue('');
  });

  it('invites the first student in on an empty roster', async () => {
    studentsForHook = [];
    renderScreen();
    expect(screen.getByText('لا يوجد طلاب بعد')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '+ إضافة أول طالب' }));
    expect(screen.getByText('إضافة طالب جديد')).toBeInTheDocument();
  });
});

describe('StudentsScreen — duplicate names', () => {
  // The roster is SEARCHED with normAr, so two spellings that differ only in
  // hamza are already one name as far as the app is concerned. Letting both in
  // creates two profiles for one boy with his sessions split between them.
  it('rejects a name that differs from an existing one only in hamza', async () => {
    renderScreen();
    await userEvent.click(screen.getByRole('button', { name: 'إضافة طالب جديد' }));
    await userEvent.type(screen.getByPlaceholderText('اسم الطالب'), 'زيد أحمد');
    await userEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    expect(createStudentMock).not.toHaveBeenCalled();
    // Naming the stored spelling — otherwise the warning looks wrong to
    // someone reading a list that appears not to contain it.
    expect(screen.getByText(/مسجّل باسم "زيد احمد"/)).toBeInTheDocument();
  });

  it('rejects a name differing only in spacing', async () => {
    renderScreen();
    await userEvent.click(screen.getByRole('button', { name: 'إضافة طالب جديد' }));
    await userEvent.type(screen.getByPlaceholderText('اسم الطالب'), 'زيد   احمد');
    await userEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    expect(createStudentMock).not.toHaveBeenCalled();
  });

  it('still allows a genuinely new name', async () => {
    renderScreen();
    await userEvent.click(screen.getByRole('button', { name: 'إضافة طالب جديد' }));
    await userEvent.type(screen.getByPlaceholderText('اسم الطالب'), 'سعيد منصور');
    await userEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    await waitFor(() => expect(createStudentMock).toHaveBeenCalled());
  });
});

describe('StudentModal — discarding unsaved work', () => {
  async function openAndType(text: string) {
    renderScreen();
    await userEvent.click(screen.getByRole('button', { name: 'إضافة طالب جديد' }));
    await userEvent.type(screen.getByPlaceholderText('اسم الطالب'), text);
  }

  it('closes straight away when nothing was typed', async () => {
    renderScreen();
    await userEvent.click(screen.getByRole('button', { name: 'إضافة طالب جديد' }));
    await userEvent.click(screen.getByRole('button', { name: 'إلغاء' }));
    expect(screen.queryByText('إضافة طالب جديد')).not.toBeInTheDocument();
  });

  // A stray tap beside a bottom sheet used to wipe a fully typed profile.
  it('warns instead of discarding when the backdrop is tapped', async () => {
    await openAndType('طالب جديد');
    await userEvent.click(document.querySelector('.fixed.inset-0.z-40') as HTMLElement);
    expect(screen.getByText('بيانات لسه متحفظتش')).toBeInTheDocument();
    // The form is still there behind the warning.
    expect(screen.getByPlaceholderText('اسم الطالب')).toHaveValue('طالب جديد');
  });

  it('keeps the typed data when the warning is dismissed', async () => {
    await openAndType('طالب جديد');
    await userEvent.click(document.querySelector('.fixed.inset-0.z-40') as HTMLElement);
    await userEvent.click(screen.getByRole('button', { name: 'أكمل التعديل' }));
    expect(screen.queryByText('بيانات لسه متحفظتش')).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('اسم الطالب')).toHaveValue('طالب جديد');
  });

  it('closes only once the discard is confirmed', async () => {
    await openAndType('طالب جديد');
    await userEvent.click(document.querySelector('.fixed.inset-0.z-40') as HTMLElement);
    await userEvent.click(screen.getByRole('button', { name: 'اقفل وامسح' }));
    expect(screen.queryByPlaceholderText('اسم الطالب')).not.toBeInTheDocument();
    expect(createStudentMock).not.toHaveBeenCalled();
  });

  it('warns on an edit that changed a field other than the name', async () => {
    renderScreen();
    await userEvent.click(screen.getAllByRole('button', { name: 'تعديل' })[0]);
    await userEvent.type(screen.getByPlaceholderText('اسم المدرسة'), 'مدرسة جديدة');
    await userEvent.click(screen.getByRole('button', { name: 'إلغاء' }));
    expect(screen.getByText('بيانات لسه متحفظتش')).toBeInTheDocument();
  });
});

describe('StudentsScreen — ordering', () => {
  // Firestore hands documents back in document-id order and the ids are
  // opaque, so the roster used to arrive shuffled.
  it('lists students alphabetically regardless of the order they arrive in', () => {
    studentsForHook = [
      { id: 's_9', name: 'ياسين محمود' },
      { id: 's_8', name: 'ابراهيم سمير' },
      { id: 's_7', name: 'خالد ماهر' },
    ];
    renderScreen();
    const names = screen
      .getAllByText(/^(ياسين محمود|ابراهيم سمير|خالد ماهر)$/)
      .map((el) => el.textContent);
    expect(names).toEqual(['ابراهيم سمير', 'خالد ماهر', 'ياسين محمود']);
  });
});

describe('StudentsScreen — search affordances', () => {
  it('counts what is on screen while searching, and the whole roster otherwise', async () => {
    renderScreen();
    expect(screen.getByText('٢ طالب')).toBeInTheDocument();
    await userEvent.type(screen.getByPlaceholderText('ابحث بالاسم…'), 'زيد');
    expect(screen.getByText('١ من ٢')).toBeInTheDocument();
  });

  it('clears the search from the field itself', async () => {
    renderScreen();
    await userEvent.type(screen.getByPlaceholderText('ابحث بالاسم…'), 'زيد');
    expect(screen.queryByText('محمد علي')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'مسح البحث' }));
    expect(screen.getByPlaceholderText('ابحث بالاسم…')).toHaveValue('');
    expect(screen.getByText('محمد علي')).toBeInTheDocument();
  });

  it('shows the query as typed, not as HTML entities', async () => {
    // esc() ran before JSX's own escaping, so a "<" came back as "&lt;".
    renderScreen();
    await userEvent.type(screen.getByPlaceholderText('ابحث بالاسم…'), '<');
    expect(screen.getByText(/لا يوجد نتائج لـ "<"/)).toBeInTheDocument();
  });
});

describe('StudentsScreen — reachability', () => {
  it('flags a student the parent report can never reach', () => {
    studentsForHook = [
      { id: 's_1', name: 'زيد احمد', phonePrimary: '01000000000' },
      { id: 's_2', name: 'محمد علي' },
    ];
    renderScreen();
    expect(screen.getByText('⚠️ مفيش رقم واتساب')).toBeInTheDocument();
    expect(screen.getByText('واتساب: 01000000000')).toBeInTheDocument();
  });
});

describe('StudentModal — validation', () => {
  async function openAdd() {
    renderScreen();
    await userEvent.click(screen.getByRole('button', { name: 'إضافة طالب جديد' }));
    await userEvent.type(screen.getByPlaceholderText('اسم الطالب'), 'طالب جديد');
  }

  it('refuses an age outside the range the field itself declares', async () => {
    await openAdd();
    await userEvent.type(screen.getByPlaceholderText('مثلاً 10'), '999');
    await userEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    expect(createStudentMock).not.toHaveBeenCalled();
    expect(screen.getByText(/السن لازم يكون بين/)).toBeInTheDocument();
  });

  it('refuses a number too short to ever receive a message', async () => {
    await openAdd();
    await userEvent.type(screen.getAllByPlaceholderText('01XXXXXXXXX')[0], '0100');
    await userEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    expect(createStudentMock).not.toHaveBeenCalled();
    expect(screen.getByText(/الرقم قصير/)).toBeInTheDocument();
  });

  it('accepts a full number typed in Arabic-Indic digits', async () => {
    await openAdd();
    await userEvent.type(screen.getAllByPlaceholderText('01XXXXXXXXX')[0], '٠١٠١٢٣٤٥٦٧٨');
    await userEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    await waitFor(() => expect(createStudentMock).toHaveBeenCalled());
  });

  it('gives the new student the same id shape as the rest of the data', async () => {
    await openAdd();
    await userEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    await waitFor(() => expect(createStudentMock).toHaveBeenCalled());
    expect((createStudentMock.mock.calls[0][2] as { id: string }).id).toMatch(/^s_\d+_/);
  });

  it('closes on Escape when nothing was typed', async () => {
    renderScreen();
    await userEvent.click(screen.getByRole('button', { name: 'إضافة طالب جديد' }));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByPlaceholderText('اسم الطالب')).not.toBeInTheDocument();
  });

  it('warns on Escape when something was typed', async () => {
    await openAdd();
    await userEvent.keyboard('{Escape}');
    expect(screen.getByText('بيانات لسه متحفظتش')).toBeInTheDocument();
  });
});

describe('StudentModal — phone storage', () => {
  it('stores a spaced-out number without its spaces', async () => {
    renderScreen();
    await userEvent.click(screen.getByRole('button', { name: 'إضافة طالب جديد' }));
    await userEvent.type(screen.getByPlaceholderText('اسم الطالب'), 'طالب جديد');
    await userEvent.type(screen.getAllByPlaceholderText('01XXXXXXXXX')[0], '0100 123 4567');
    await userEvent.type(screen.getAllByPlaceholderText('01XXXXXXXXX')[1], ' 0111 765 4321 ');
    await userEvent.click(screen.getByRole('button', { name: 'حفظ' }));

    await waitFor(() => expect(createStudentMock).toHaveBeenCalled());
    const saved = createStudentMock.mock.calls[0][2] as {
      phonePrimary: string;
      phoneSecondary: string;
    };
    expect(saved.phonePrimary).toBe('01001234567');
    expect(saved.phoneSecondary).toBe('01117654321');
  });
});

describe('StudentsScreen — Excel export', () => {
  it("downloads the whole roster with this season's numbers, search ignored", async () => {
    renderScreen();
    await userEvent.type(screen.getByPlaceholderText('ابحث بالاسم…'), 'zzz');
    await userEvent.click(screen.getByRole('button', { name: 'تصدير الطلاب وإحصائياتهم Excel' }));

    await waitFor(() => expect(downloadXlsxMock).toHaveBeenCalledTimes(1));
    const [sheet, fileName] = downloadXlsxMock.mock.calls[0];
    expect(sheet.header[0]).toBe('الاسم');
    expect(sheet.rows).toHaveLength(students.length);
    expect(fileName).toMatch(/^الطلاب - .*\.xlsx$/);
  });
});
