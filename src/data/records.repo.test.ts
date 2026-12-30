import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteRecord, restoreRecord, saveGroupAttendance, saveRecord } from './records.repo';
import { WriteConflictError } from './writeConflict';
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
const checkIn: SessionRecord = {
  id: slot,
  studentId: 's',
  date: session.date,
  attendance_only: true,
  note: '',
};
const original: SessionRecord = { ...session, note: 'original', revision: 4 };
const edited: SessionRecord = { ...session, note: 'edited' };
let stored: Map<string, SessionRecord>;

beforeEach(() => {
  vi.clearAllMocks();
  stored = new Map<string, SessionRecord>([
    [path + previous.id, { ...previous, note: 'another teacher', revision: 6 }],
    [path + slot, checkIn],
  ]);
  tx.get.mockImplementation(async (key: string) => ({ data: () => stored.get(key) }));
});

function expectNoWrites() {
  expect(tx.update).not.toHaveBeenCalled();
  expect(tx.set).not.toHaveBeenCalled();
  expect(tx.delete).not.toHaveBeenCalled();
  expect(setDoc).not.toHaveBeenCalled();
  expect(batch.commit).not.toHaveBeenCalled();
}

describe('previous assignment corrections', () => {
  it('patches only assignments in the same transaction as the graded session', async () => {
    await saveRecord('m', 'h', session, correction, previous);
    expect(runTransaction).toHaveBeenCalledTimes(1);
    expect(tx.get).toHaveBeenCalledWith(path + 'before');
    expect(tx.update).toHaveBeenCalledWith(path + 'before', {
      newLoh: correction.newLoh,
      newMadi: [],
      revision: 7,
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
    tx.get.mockImplementation(async (key: string) => ({
      data: () => (key === path + 'before' ? current : undefined),
    }));
    await expect(saveRecord('m', 'h', session, correction, previous)).rejects.toMatchObject({
      name: 'AssignmentConflictError',
    });
    expectNoWrites();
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
    await saveRecord('m', 'h', { ...session, id: slot }, correction, previous, checkIn);
    expect(tx.delete).toHaveBeenCalledWith(path + slot);
    expect(tx.set).toHaveBeenCalledWith(
      expect.stringContaining(path + 'r_'),
      expect.objectContaining({ gradedRecordId: 'before', revision: 1 }),
    );
    expect(tx.update).toHaveBeenCalledTimes(1);
    expect(batch.commit).not.toHaveBeenCalled();
  });
});

describe('concurrent edits, deletes and undo', () => {
  it('checks the original and commits the edit and assignment patch in one transaction', async () => {
    stored.set(path + original.id, original);
    const result = await saveRecord('m', 'h', edited, correction, previous, original);
    expect(result.records).toEqual([
      { ...correction, note: 'another teacher', newMadi: [], revision: 7 },
      { ...edited, revision: 5 },
    ]);
    expect(runTransaction).toHaveBeenCalledOnce();
    expect(tx.get).toHaveBeenCalledWith(path + original.id);
    expect(tx.get).toHaveBeenCalledWith(path + previous.id);
    expect(tx.set).toHaveBeenCalledWith(path + edited.id, { ...edited, revision: 5 });
    expect(tx.update).toHaveBeenCalledWith(path + previous.id, {
      newLoh: correction.newLoh,
      newMadi: [],
      revision: 7,
    });
    expect(setDoc).not.toHaveBeenCalled();
  });

  it('upgrades an unchanged legacy record on its first edit', async () => {
    stored.set(path + session.id, session);
    await saveRecord('m', 'h', edited, null, null, session);
    expect(tx.set).toHaveBeenCalledWith(path + session.id, { ...edited, revision: 1 });
    expect(setDoc).not.toHaveBeenCalled();
  });

  it.each([
    { reason: 'missing', current: undefined },
    { reason: 'changed', current: { ...original, revision: 5 } },
    { reason: 'changed', current: { ...original, note: 'other teacher' } },
  ])(
    'rejects a stale edit or delete ($reason) before touching the previous assignment',
    async ({ reason, current }) => {
      if (current) stored.set(path + original.id, current);
      const error = { name: 'WriteConflictError', reason };
      await expect(saveRecord('m', 'h', edited, null, null, original)).rejects.toMatchObject(error);
      await expect(
        saveRecord('m', 'h', edited, correction, previous, original),
      ).rejects.toMatchObject(error);
      await expect(deleteRecord('m', 'h', original)).rejects.toMatchObject(error);
      expectNoWrites();
    },
  );

  it('rejects promotion when the check-in has been deleted or changed', async () => {
    const promote = () => saveRecord('m', 'h', { ...edited, id: slot }, null, null, checkIn);
    stored.delete(path + slot);
    await expect(promote()).rejects.toMatchObject({ reason: 'missing' });
    stored.set(path + slot, { ...checkIn, revision: 1 });
    await expect(promote()).rejects.toMatchObject({ reason: 'changed' });
    await expect(
      saveRecord('m', 'h', { ...edited, id: slot }, correction, previous, checkIn),
    ).rejects.toMatchObject({ reason: 'changed' });
    expectNoWrites();
  });

  it('refuses an edit for a different id or promotion without the original slot', async () => {
    await expect(saveRecord('m', 'h', edited, null, null, previous)).rejects.toBeInstanceOf(
      WriteConflictError,
    );
    await expect(saveRecord('m', 'h', { ...edited, id: slot })).rejects.toBeInstanceOf(
      WriteConflictError,
    );
    expectNoWrites();
  });

  it('deletes the snapshot shown in the log and advances revision on undo', async () => {
    stored.set(path + original.id, original);
    await deleteRecord('m', 'h', original);
    expect(tx.delete).toHaveBeenCalledWith(path + original.id);
    stored.delete(path + original.id);
    await restoreRecord('m', 'h', original);
    expect(tx.set).toHaveBeenCalledWith(path + original.id, { ...original, revision: 5 });
    expect(runTransaction).toHaveBeenCalledTimes(2);
  });

  it('never overwrites a reused id on undo', async () => {
    stored.set(path + original.id, edited);
    await expect(restoreRecord('m', 'h', original)).rejects.toMatchObject({ reason: 'exists' });
    expectNoWrites();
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
  it('keeps delayed check-ins separate from a transactionally promoted session', async () => {
    const attendance = stored.get(path + slot)!;
    const result = await saveRecord('m', 'h', { ...session, id: slot }, null, null, attendance);
    expect(tx.delete).toHaveBeenCalledWith(path + slot);
    const [destination, saved] = tx.set.mock.calls[0];
    expect(result).toEqual({ records: [saved], removed: attendance });
    expect(saved.id).toMatch(/^r_/);
    expect(destination).toBe(path + saved.id);
    expect(saved.revision).toBe(1);
    expect(batch.commit).not.toHaveBeenCalled();
    await checkIn();
    expect(batch.set).toHaveBeenLastCalledWith(
      path + slot,
      expect.objectContaining({ attendance_only: true }),
      { merge: true },
    );
    expect(runTransaction).toHaveBeenCalledOnce();
  });
  it('keeps ordinary saves a single write', async () => {
    await saveRecord('m', 'h', session);
    expect(setDoc).toHaveBeenCalledWith(path + 'now', session);
    expect(runTransaction).not.toHaveBeenCalled();
    expect(batch.commit).not.toHaveBeenCalled();
  });
});
