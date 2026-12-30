import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { ToastProvider } from '../../ui/ToastProvider';
import { DraftGuardProvider } from '../tenant/DraftGuard';
import type { SessionRecord } from '../../types';
import { RecordScreen } from './RecordScreen';

// Keep the real history hook. Only the data boundary is mocked so the date
// picker, assessment, suggestions and final correction have to agree.
const student = { id: 's1', name: 'زيد أحمد' };
const earlier: SessionRecord = {
  id: 'r_1',
  studentId: student.id,
  date: '2026-05-01',
  newLoh: [{ sura: 'الملك', from: '1', to: '5' }],
};
const later: SessionRecord = {
  id: 'r_3',
  studentId: student.id,
  date: '2026-05-03',
  newLoh: [{ sura: 'النبأ', from: '1', to: '8' }],
};
const history = vi.fn();
const save = vi.fn();
vi.mock('../../hooks/useStudents', () => ({
  useStudents: () => ({ students: [student], loaded: true }),
}));
vi.mock('../../data/records.repo', () => ({
  getAllRecordsForStudent: (...args: unknown[]) => history(...args),
  getRecordsByDate: async () => [],
  saveRecord: (...args: unknown[]) => save(...args),
}));
vi.mock('../../data/publishStats', () => ({
  republishPublicStatsFor: vi.fn().mockResolvedValue(undefined),
}));

beforeEach(() => {
  history.mockReset().mockResolvedValue([later, earlier]);
  save.mockReset().mockResolvedValue(undefined);
});

const date = () => screen.getByLabelText('تاريخ الجلسة');
const input = (field: HTMLElement, value: string) => fireEvent.input(field, { target: { value } });
const click = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const newLoh = () => screen.getAllByPlaceholderText('اكتب اسم السورة…')[0];
const endAyah = (sura: string) => screen.getByLabelText('آخر آية اتحفظت في ' + sura);

function show(editRecord?: SessionRecord) {
  render(
    <ToastProvider>
      <DraftGuardProvider>
        <RecordScreen editRecord={editRecord} />
      </DraftGuardProvider>
    </ToastProvider>,
  );
}

function startOn(day: string) {
  show();
  input(date(), day);
  fireEvent.focus(screen.getByPlaceholderText('ابحث أو اختر اسم الطالب…'));
  fireEvent.mouseDown(screen.getByRole('button', { name: student.name }));
}

describe('RecordScreen — session chronology', () => {
  it('backdates the new session and corrects only the assignment preceding it', async () => {
    startOn('2026-05-02');
    await waitFor(() => expect(newLoh()).toHaveValue('الملك'));
    expect(screen.queryByLabelText(/آخر آية اتحفظت في النبأ/)).toBeNull();
    input(endAyah('الملك'), '4');
    click(/حفظ الجلسة/);
    click(/احفظ الجلسة/);
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    const [, , current, correction] = save.mock.calls[0];
    expect(current).toMatchObject({
      date: '2026-05-02',
      studentId: student.id,
      gradedRecordId: earlier.id,
    });
    expect(save.mock.calls[0][4]).toEqual(earlier);
    expect(correction).toMatchObject({
      id: earlier.id,
      date: earlier.date,
      newLoh: [{ sura: 'الملك', from: '1', to: '4' }],
    });
  });

  it('updates the assessment and untouched suggestion as the date moves, including before the first session', async () => {
    startOn('2026-05-04');
    await waitFor(() => expect(newLoh()).toHaveValue('النبأ'));
    expect(endAyah('النبأ')).toHaveValue(8);
    input(date(), '2026-05-02');
    await waitFor(() => expect(newLoh()).toHaveValue('الملك'));
    expect(endAyah('الملك')).toHaveValue(5);
    expect(screen.queryByDisplayValue('النبأ')).toBeNull();
    expect(screen.getByDisplayValue('6')).toBeInTheDocument();
    input(date(), '2026-04-30');
    await waitFor(() => expect(newLoh()).toHaveValue(''));
    expect(screen.queryByText(/ما سمعناه النهارده/)).toBeNull();
    expect(history).toHaveBeenCalledOnce();
  });

  it('confirms discarding a correction when the predecessor changes and preserves manual work', async () => {
    startOn('2026-05-04');
    await waitFor(() => expect(newLoh()).toHaveValue('النبأ'));
    input(endAyah('النبأ'), '7');
    input(screen.getByPlaceholderText('أي ملاحظة عن أداء الطالب اليوم…'), 'ملاحظة');
    input(date(), '2026-05-02');
    expect(screen.getByRole('alertdialog')).toHaveTextContent('الواجب السابق هيتغيّر');
    click(/^إلغاء$/);
    expect(date()).toHaveValue('2026-05-04');
    expect(endAyah('النبأ')).toHaveValue(7);
    input(date(), '2026-05-02');
    click(/غيّر التاريخ/);
    expect(date()).toHaveValue('2026-05-02');
    await waitFor(() => expect(newLoh()).toHaveValue('الملك'));
    expect(endAyah('الملك')).toHaveValue(5);
    click(/حفظ الجلسة/);
    click(/احفظ الجلسة/);
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0][2]).toMatchObject({ note: 'ملاحظة', date: '2026-05-02' });
    expect(save.mock.calls[0][3] ?? null).toBeNull();
  });

  it('moves an existing session without replacing its own assigned work with a suggestion', async () => {
    const edited = {
      id: 'r_4',
      studentId: student.id,
      date: '2026-05-04',
      newLoh: [{ sura: 'الفلق', from: '1', to: '3' }],
    };
    history.mockResolvedValue([edited, later, earlier]);
    show(edited);
    await waitFor(() => expect(endAyah('النبأ')).toHaveValue(8));
    input(date(), '2026-05-02');
    expect(endAyah('الملك')).toHaveValue(5);
    expect(newLoh()).toHaveValue('الفلق');
  });

  it('keeps an explicit source when a new session has since been inserted between the two dates', async () => {
    const edited = {
      id: 'r_4',
      studentId: student.id,
      date: '2026-05-04',
      gradedRecordId: earlier.id,
      note: 'ملاحظة',
    };
    history.mockResolvedValue([edited, later, earlier]);
    show(edited);
    await waitFor(() => expect(endAyah('الملك')).toHaveValue(5));
    expect(screen.queryByLabelText(/آخر آية اتحفظت في النبأ/)).toBeNull();
  });

  it('does not silently reassign a missing graded assignment to another session', async () => {
    const edited = {
      id: 'r_4',
      studentId: student.id,
      date: '2026-05-04',
      gradedRecordId: 'missing',
      note: 'ملاحظة',
    };
    history.mockResolvedValue([edited, later, earlier]);
    show(edited);
    expect(await screen.findByRole('alert')).toHaveTextContent('الواجب المرتبط بالتقييم مش موجود');
    click(/تحديث الجلسة/);
    expect(screen.queryByText('مراجعة قبل الحفظ')).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });

  it('shows a conflict and reloads the other teacher’s assignment without dropping the note', async () => {
    save.mockRejectedValueOnce(
      Object.assign(new Error('Assignment changed'), { name: 'AssignmentConflictError' }),
    );
    startOn('2026-05-02');
    await waitFor(() => expect(newLoh()).toHaveValue('الملك'));
    input(endAyah('الملك'), '4');
    const note = screen.getByPlaceholderText('أي ملاحظة عن أداء الطالب اليوم…');
    input(note, 'ملاحظة');
    click(/حفظ الجلسة/);
    click(/احفظ الجلسة/);
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('الواجب السابق اتغيّر');
    history.mockResolvedValue([{ ...earlier, newLoh: [{ sura: 'الملك', from: '1', to: '7' }] }]);
    click(/تحميل آخر نسخة/);
    await waitFor(() => expect(endAyah('الملك')).toHaveValue(7));
    expect(note).toHaveValue('ملاحظة');
    expect(save).toHaveBeenCalledOnce();
  });

  it('does not treat a failed history read as an empty first session', async () => {
    history.mockRejectedValueOnce(new Error('history unavailable'));
    startOn('2026-05-02');
    expect(await screen.findByRole('alert')).toHaveTextContent('تعذّر تحميل سجل الطالب');
    click(/حفظ الجلسة/);
    expect(save).not.toHaveBeenCalled();
    click(/إعادة التحميل/);
    await waitFor(() => expect(endAyah('الملك')).toHaveValue(5));
  });

  it('rejects a cleared date before review or persistence', async () => {
    startOn('2026-05-02');
    await waitFor(() => expect(newLoh()).toHaveValue('الملك'));
    input(date(), '');
    input(screen.getByPlaceholderText('أي ملاحظة عن أداء الطالب اليوم…'), 'ملاحظة');
    click(/حفظ الجلسة/);
    expect(screen.getByText(/اختر تاريخ الجلسة/)).toBeInTheDocument();
    expect(screen.queryByText('مراجعة قبل الحفظ')).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });
});
