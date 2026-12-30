import { beforeEach, describe, expect, it, vi } from 'vitest';
import { saveGroupAttendance, saveRecord } from './records.repo';
import type { SessionRecord } from '../types';

const { tx, batch, setDoc, runTransaction } = vi.hoisted(() => {
  const tx = { get: vi.fn(), set: vi.fn(), update: vi.fn(), delete: vi.fn() };
  return {
    tx,
    batch: { set: vi.fn(), delete: vi.fn(), commit: vi.fn() },
    setDoc: vi.fn(),
    runTransaction: vi.fn(async (_db: unknown, fn: (writer: typeof tx) => Promise<void>) => fn(tx)),
  };
});
vi.mock('./firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...parts: string[]) => ({ withConverter: () => parts.join('/') }),
  writeBatch: () => batch,
  setDoc,
  runTransaction,
}));

const path = 'mosques/m/halaqat/h/records/';
const previous: SessionRecord = {
  id: 'before',
  studentId: 's',
  date: '2026-06-01',
  newLoh: [{ sura: 'البقرة', from: '1', to: '5' }],
  note: 'old',
};
const correction = { ...previous, newLoh: [{ sura: 'البقرة', from: '1', to: '4' }] };
const session: SessionRecord = {
  id: 'now',
  studentId: 's',
  date: '2026-06-02',
  gradedRecordId: 'before',
};
const slot = 'att_day_2026-06-02_s';

beforeEach(() => {
  vi.clearAllMocks();
  tx.get.mockResolvedValue({ data: () => ({ ...previous, note: 'another teacher' }) });
});

describe('previous assignment corrections', () => {
  it('patches only assignments in the same transaction as the graded session', async () => {
    await saveRecord('m', 'h', session, correction, previous);
    expect(runTransaction).toHaveBeenCalledTimes(1);
    expect(tx.get).toHaveBeenCalledWith(path + 'before');
    expect(tx.update).toHaveBeenCalledWith(path + 'before', {
      newLoh: correction.newLoh,
      newMadi: [],
    });
    expect(tx.set).toHaveBeenCalledWith(path + 'now', session);
    expect(setDoc).not.toHaveBeenCalled();
    expect(batch.commit).not.toHaveBeenCalled();
  });

  it.each([
    ['deleted', undefined],
    ['student', { ...previous, studentId: 'other' }],
    ['date', { ...previous, date: '2026-05-31' }],
    ['attendance', { ...previous, attendance_only: true }],
    ['loh', correction],
    ['madi', { ...previous, newMadi: [{ sura: 'الفاتحة' }] }],
    ['legacy', { ...previous, newLoh: undefined, loh: { sura: 'الفاتحة' } }],
  ])('rejects a changed or missing source (%s) before staging either write', async (_, current) => {
    tx.get.mockResolvedValueOnce({ data: () => current });
    await expect(saveRecord('m', 'h', session, correction, previous)).rejects.toMatchObject({
      name: 'AssignmentConflictError',
    });
    expect(tx.update).not.toHaveBeenCalled();
    expect(tx.set).not.toHaveBeenCalled();
    expect(setDoc).not.toHaveBeenCalled();
    expect(batch.commit).not.toHaveBeenCalled();
  });

  it('rejects an absent baseline or a mismatched grade target', async () => {
    await expect(saveRecord('m', 'h', session, correction)).rejects.toMatchObject({
      name: 'AssignmentConflictError',
    });
    await expect(
      saveRecord('m', 'h', { ...session, gradedRecordId: 'other' }, correction, previous),
    ).rejects.toMatchObject({ name: 'AssignmentConflictError' });
    expect(runTransaction).not.toHaveBeenCalled();
  });

  it('includes promotion in the correction transaction', async () => {
    await saveRecord('m', 'h', { ...session, id: slot }, correction, previous);
    expect(tx.delete).toHaveBeenCalledWith(path + slot);
    expect(tx.set).toHaveBeenCalledWith(
      expect.stringContaining(path + 'r_'),
      expect.objectContaining({ gradedRecordId: 'before' }),
    );
    expect(tx.update).toHaveBeenCalledTimes(1);
    expect(batch.commit).not.toHaveBeenCalled();
  });
});

describe('offline-capable saves', () => {
  const student = { id: 's', name: 'زيد' };
  const checkIn = () => saveGroupAttendance('m', 'h', session.date, [student]);
  it('uses the same student/day slot on concurrent submissions and retries', async () => {
    await Promise.all([checkIn(), checkIn()]);
    await checkIn();
    await saveGroupAttendance('m', 'h', previous.date, [student, { ...student, id: 't' }]);
    await saveGroupAttendance('m', 'other', session.date, [student]);
    await saveGroupAttendance('other', 'h', session.date, [student]);
    expect(batch.set.mock.calls.map(([key]) => key)).toEqual([
      path + slot,
      path + slot,
      path + slot,
      path + 'att_day_2026-06-01_s',
      path + 'att_day_2026-06-01_t',
      'mosques/m/halaqat/other/records/' + slot,
      'mosques/other/halaqat/h/records/' + slot,
    ]);
    expect(batch.commit).toHaveBeenCalledTimes(6);
    expect(runTransaction).not.toHaveBeenCalled();
  });
  it('moves grading out of the group slot before a delayed check-in', async () => {
    await saveRecord('m', 'h', { ...session, id: slot });
    expect(batch.delete).toHaveBeenCalledWith(path + slot);
    const [destination, saved] = batch.set.mock.calls[0];
    expect(saved.id).toMatch(/^r_/);
    expect(destination).toBe(path + saved.id);
    expect(batch.commit).toHaveBeenCalledTimes(1);
    await checkIn();
    expect(batch.set).toHaveBeenLastCalledWith(
      path + slot,
      expect.objectContaining({ attendance_only: true }),
    );
    expect(runTransaction).not.toHaveBeenCalled();
  });
  it('keeps ordinary saves a single write', async () => {
    await saveRecord('m', 'h', session);
    expect(setDoc).toHaveBeenCalledWith(path + 'now', session);
    expect(runTransaction).not.toHaveBeenCalled();
    expect(batch.commit).not.toHaveBeenCalled();
  });
});
