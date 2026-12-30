import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { WriteConflictError } from '../../data/writeConflict';
import { ToastProvider } from '../../ui/ToastProvider';
import { DraftGuardProvider } from '../tenant/DraftGuard';
import type { SessionRecord, Student } from '../../types';
import { RecordScreen } from './RecordScreen';

const pupil: Student = {
  id: 's1',
  name: 'زيد أحمد',
  phonePrimary: '01000000001',
  parentToken: 'old-link',
};
const namesake = { ...pupil, id: 's2', phonePrimary: '01000000002', parentToken: 'other-link' };
const session: SessionRecord = {
  id: 'r1',
  studentId: pupil.id,
  student: pupil.name,
  date: '2026-05-01',
  note: 'مراجعة',
};
let roster: Student[];
const save = vi.fn();
vi.mock('../../hooks/useStudents', () => ({
  useStudents: () => ({ students: roster, loaded: true }),
}));
vi.mock('../../hooks/usePreviousSession', () => ({
  usePreviousSession: () => ({ prev: null, loading: false }),
}));
vi.mock('../../data/records.repo', () => ({
  getRecordsByDate: async () => [],
  saveRecord: (...args: unknown[]) => save(...args),
}));
vi.mock('../../data/publishStats', () => ({
  republishPublicStatsFor: vi.fn().mockResolvedValue(undefined),
}));

function show(editRecord?: SessionRecord) {
  const tree = () => (
    <ToastProvider>
      <DraftGuardProvider>
        <RecordScreen editRecord={editRecord} />
      </DraftGuardProvider>
    </ToastProvider>
  );
  const view = render(tree());
  return (students: Student[]) => {
    roster = students;
    view.rerender(tree());
  };
}

const button = (name: RegExp) => screen.getByRole('button', { name });
const picker = () => screen.getByPlaceholderText('ابحث أو اختر اسم الطالب…');

beforeEach(() => {
  roster = [pupil];
  save.mockReset().mockResolvedValue(undefined);
  vi.spyOn(window, 'open').mockReturnValue(null);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('RecordScreen — student identity and WhatsApp recipient', () => {
  it.each([true, false])(
    'never links an orphaned session to a namesake (roster delayed: %s)',
    (delayed) => {
      roster = delayed ? [] : [namesake];
      const changeRoster = show(session);
      if (delayed) changeRoster([namesake]);
      expect(screen.getByRole('alert')).toHaveTextContent('ملف الطالب مش موجود');
      expect(picker()).toBeDisabled();
      expect(screen.queryByRole('button', { name: /تحديث الجلسة/ })).toBeNull();
      changeRoster([pupil]);
      expect(button(/تحديث الجلسة/)).toBeEnabled();
      expect(save).not.toHaveBeenCalled();
    },
  );

  it('only falls back to a unique name for legacy sessions without an id', async () => {
    roster = [pupil, namesake];
    const changeRoster = show({ ...session, studentId: undefined });
    expect(screen.queryByRole('button', { name: /تحديث الجلسة/ })).toBeNull();
    changeRoster([pupil]);
    fireEvent.click(await screen.findByRole('button', { name: /تحديث الجلسة/ }));
    expect(screen.getByText(/بالتحديث هتربطها بملف زيد أحمد/)).toBeInTheDocument();
    fireEvent.click(button(/حدّث بدون إرسال/));
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0][2].studentId).toBe(pupil.id);
  });

  it('reflects a profile correction in the preview, saved name and WhatsApp URL', async () => {
    const changeRoster = show();
    fireEvent.focus(picker());
    fireEvent.mouseDown(button(/زيد أحمد/));
    fireEvent.input(screen.getByPlaceholderText('أي ملاحظة عن أداء الطالب اليوم…'), {
      target: { value: 'مراجعة' },
    });
    const updated = {
      ...pupil,
      name: 'زيد علي',
      phonePrimary: '01000000003',
      parentToken: 'new-link',
    };
    changeRoster([namesake, updated]);
    expect(picker()).toHaveValue(updated.name);
    fireEvent.click(button(/حفظ الجلسة/));
    expect(screen.getByText('+201000000003')).toBeInTheDocument();
    fireEvent.click(button(/احفظ وأرسل واتساب/));
    await waitFor(() => expect(window.open).toHaveBeenCalledOnce());
    const url = new URL(String(vi.mocked(window.open).mock.calls[0][0]));
    expect(url.pathname).toBe('/201000000003');
    expect(url.searchParams.get('text')).toContain('new-link');
    expect(save.mock.calls[0][2]).toMatchObject({ studentId: pupil.id, student: updated.name });
  });

  it('withdraws a stale preview before saving when the parent link changes', () => {
    const changeRoster = show(session);
    fireEvent.click(button(/تحديث الجلسة/));
    changeRoster([{ ...pupil, parentToken: 'new-link' }]);
    expect(screen.getByRole('alert')).toHaveTextContent('بيانات الطالب اتغيّرت');
    expect(screen.queryByRole('button', { name: /أرسل واتساب|نسخ النص/ })).toBeNull();
    expect(screen.queryByText(/old-link/)).toBeNull();
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(button(/رجوع للتعديل/));
    fireEvent.click(button(/تحديث الجلسة/));
    expect(screen.getByText(/new-link/)).toBeInTheDocument();
  });

  it.each([
    { change: 'phone correction', updated: [{ ...pupil, phonePrimary: '01000000003' }] },
    { change: 'token rotation', updated: [{ ...pupil, parentToken: 'new-link' }] },
    { change: 'deletion and replacement', updated: [namesake] },
  ])('does not send after $change while the write is in flight', async ({ updated }) => {
    let finish!: () => void;
    save.mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    const changeRoster = show(session);
    fireEvent.click(button(/تحديث الجلسة/));
    fireEvent.click(button(/حدّث وأرسل واتساب/));
    expect(save).toHaveBeenCalledOnce();
    changeRoster(updated);
    await act(async () => finish());
    expect(await screen.findByText(/تم حفظ الجلسة بدون إرسال/)).toBeInTheDocument();
    expect(window.open).not.toHaveBeenCalled();
  });

  it('keeps the draft on reselect and after backing out of a delayed save', async () => {
    let finish!: () => void;
    save.mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    show();
    const pick = () => {
      fireEvent.focus(picker());
      fireEvent.mouseDown(button(/زيد أحمد/));
    };
    pick();
    const note = screen.getByPlaceholderText('أي ملاحظة عن أداء الطالب اليوم…');
    fireEvent.input(note, { target: { value: 'تجربة' } });
    pick();
    expect(note).toHaveValue('تجربة');
    fireEvent.click(button(/حفظ الجلسة/));
    fireEvent.click(button(/احفظ وأرسل واتساب/));
    fireEvent.click(button(/رجوع للتعديل/));
    fireEvent.input(note, { target: { value: 'تجربة جديدة' } });
    await act(async () => finish());
    expect(note).toHaveValue('تجربة جديدة');
    expect(window.open).not.toHaveBeenCalled();
  });

  it('also checks the recipient when a new session times out and later completes', async () => {
    vi.useFakeTimers();
    let finish!: () => void;
    save.mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    const changeRoster = show();
    fireEvent.focus(picker());
    fireEvent.mouseDown(button(/زيد أحمد/));
    fireEvent.input(screen.getByPlaceholderText('أي ملاحظة عن أداء الطالب اليوم…'), {
      target: { value: 'مراجعة' },
    });
    fireEvent.click(button(/حفظ الجلسة/));
    fireEvent.click(button(/احفظ وأرسل واتساب/));
    changeRoster([]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8000);
    });
    expect(screen.queryByText('مراجعة قبل الحفظ')).toBeNull();
    expect(screen.getByText(/الجلسة مستنية النت/)).toBeInTheDocument();
    await act(async () => finish());
    expect(window.open).not.toHaveBeenCalled();
  });

  it.each([
    { reason: 'missing' as const, message: 'الجلسة اتحذفت' },
    { reason: 'changed' as const, message: 'الجلسة اتغيّرت' },
  ])(
    'keeps the draft and suppresses WhatsApp on a $reason session',
    async ({ reason, message }) => {
      const opened = { ...session, revision: 2 };
      save.mockRejectedValueOnce(new WriteConflictError(reason));
      show(opened);
      const note = screen.getByPlaceholderText('أي ملاحظة عن أداء الطالب اليوم…');
      fireEvent.input(note, { target: { value: 'تعديل لسه متحفظش' } });
      fireEvent.click(button(/تحديث الجلسة/));
      fireEvent.click(button(/حدّث وأرسل واتساب/));
      expect(await screen.findByRole('alert')).toHaveTextContent(message);
      expect(screen.queryByText('مراجعة قبل الحفظ')).toBeNull();
      expect(note).toHaveValue('تعديل لسه متحفظش');
      expect(save.mock.calls[0][2].note).toBe('تعديل لسه متحفظش');
      expect(save.mock.calls[0][5]).toEqual(opened);
      expect(window.open).not.toHaveBeenCalled();
    },
  );

  it('never calls an unconfirmed edit queued and keeps the draft when the server is unreachable', async () => {
    vi.useFakeTimers();
    let fail!: (error: Error) => void;
    save.mockReturnValue(
      new Promise<void>((_, reject) => {
        fail = reject;
      }),
    );
    show(session);
    fireEvent.click(button(/تحديث الجلسة/));
    expect(screen.getByText(/تحديث الجلسة يحتاج اتصال/)).toBeInTheDocument();
    fireEvent.click(button(/حدّث وأرسل واتساب/));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9000);
    });
    expect(screen.getByText('مراجعة قبل الحفظ')).toBeInTheDocument();
    expect(screen.queryByText(/اتسجلت على الجهاز/)).toBeNull();
    await act(async () => {
      fail(new Error('offline'));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText(/تعذّر تحديث الجلسة/)).toBeInTheDocument();
    fireEvent.click(button(/رجوع للتعديل/));
    expect(screen.getByDisplayValue(session.note!)).toBeInTheDocument();
    expect(window.open).not.toHaveBeenCalled();
  });
});
