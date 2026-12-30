import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createStudent,
  updateStudent,
  restoreStudent,
  deleteStudent,
  ensureParentToken,
  getStudentFromServer,
} from './students.repo';
import { setPublicStats } from './publicStats.repo';
import type { PublicStats } from '../types';

const tx = vi.hoisted(() => ({ get: vi.fn(), delete: vi.fn(), set: vi.fn(), update: vi.fn() }));
const { setDoc, getDocFromServer } = vi.hoisted(() => ({
  setDoc: vi.fn(),
  getDocFromServer: vi.fn(),
}));
vi.mock('./firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  setDoc,
  getDocFromServer,
  doc: (_db: unknown, ...path: string[]) => ({
    path: path.join('/'),
    id: path.at(-1),
    withConverter() {
      return this;
    },
  }),
  runTransaction: (_db: unknown, callback: (transaction: typeof tx) => Promise<unknown>) =>
    callback(tx),
}));

const student = { id: 's', name: 'زيد', parentToken: 'current' };
const stats = { mosqueId: 'm', halaqaId: 'h' } as PublicStats & {
  mosqueId: string;
  halaqaId: string;
};
beforeEach(() => vi.resetAllMocks());

describe('transactional student and parent link lifecycle', () => {
  it('creates a new student using the offline-capable write path', async () => {
    await createStudent('m', 'h', student);
    expect(tx.get).not.toHaveBeenCalled();
    expect(setDoc).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'mosques/m/halaqat/h/students/s' }),
      { ...student, revision: 1 },
    );
  });

  it('updates only fields changed since opening an existing profile, preserving the token and other metadata', async () => {
    const original = { ...student, phonePrimary: '01000000000', phoneType: 'mobile', revision: 3 };
    tx.get.mockResolvedValueOnce({ data: () => original });
    const incoming = {
      ...original,
      id: 'different',
      parentToken: 'other',
      name: 'علي',
      phonePrimary: '',
      school: '',
      revision: 900,
    };
    const saved = await updateStudent('m', 'h', original, incoming);
    expect(saved).toEqual({ ...original, name: 'علي', phonePrimary: '', revision: 4 });
    expect(tx.update).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'mosques/m/halaqat/h/students/s' }),
      { name: 'علي', phonePrimary: '', revision: 4 },
    );
    expect(tx.set).not.toHaveBeenCalled();
    expect(setDoc).not.toHaveBeenCalled();
  });

  it('checks a no-op edit but does not invalidate other forms', async () => {
    tx.get.mockResolvedValueOnce({ data: () => student });
    expect(await updateStudent('m', 'h', student, { name: student.name, age: '' })).toEqual(
      student,
    );
    expect(tx.get).toHaveBeenCalledOnce();
    expect(tx.update).not.toHaveBeenCalled();
  });

  it.each([
    { reason: 'missing', current: undefined },
    { reason: 'changed', current: { ...student, phonePrimary: '01022222222' } },
    { reason: 'changed', current: { ...student, revision: 1 } },
  ])('refuses an edit or delete whose original record is $reason', async ({ current, reason }) => {
    tx.get.mockResolvedValue({ data: () => current });
    await expect(updateStudent('m', 'h', student, { school: 'جديدة' })).rejects.toMatchObject({
      reason,
    });
    await expect(deleteStudent('m', 'h', student)).rejects.toMatchObject({ reason });
    expect(tx.set).not.toHaveBeenCalled();
    expect(setDoc).not.toHaveBeenCalled();
    expect(tx.update).not.toHaveBeenCalled();
    expect(tx.delete).not.toHaveBeenCalled();
  });

  it('loads a new baseline directly from the server or reports a missing student', async () => {
    getDocFromServer
      .mockResolvedValueOnce({ data: () => student })
      .mockResolvedValueOnce({ data: () => undefined });
    expect(await getStudentFromServer('m', 'h', 's')).toEqual(student);
    await expect(getStudentFromServer('m', 'h', 's')).rejects.toMatchObject({ reason: 'missing' });
  });

  it('restores only into a vacant slot and invalidates forms older than the delete', async () => {
    tx.get
      .mockResolvedValueOnce({ exists: () => false })
      .mockResolvedValueOnce({ exists: () => true });
    expect(await restoreStudent('m', 'h', { ...student, revision: 3 })).toEqual({
      ...student,
      revision: 4,
    });
    expect(tx.set).toHaveBeenCalledWith(expect.objectContaining({ id: 's' }), {
      ...student,
      revision: 4,
    });
    await expect(restoreStudent('m', 'h', student)).rejects.toMatchObject({ reason: 'exists' });
    expect(tx.set).toHaveBeenCalledOnce();
  });

  it('issues one link for a legacy student and uses the winning token on a concurrent request', async () => {
    tx.get
      .mockResolvedValueOnce({ data: () => ({ id: 's', name: 'زيد' }) })
      .mockResolvedValueOnce({ data: () => student })
      .mockResolvedValueOnce({ data: () => undefined });
    const generated = await ensureParentToken('m', 'h', 's');
    expect(generated).toEqual({
      id: 's',
      name: 'زيد',
      revision: 1,
      parentToken: expect.any(String),
    });
    expect(generated.parentToken).toHaveLength(20);
    expect(tx.update).toHaveBeenCalledWith(expect.objectContaining({ id: 's' }), {
      parentToken: generated.parentToken,
      revision: 1,
    });
    expect(await ensureParentToken('m', 'h', 's')).toEqual(student);
    await expect(ensureParentToken('m', 'h', 's')).rejects.toMatchObject({ reason: 'missing' });
    expect(tx.update).toHaveBeenCalledOnce();
  });

  it('deletes both documents and returns the latest saved student for undo', async () => {
    tx.get
      .mockResolvedValueOnce({ data: () => student })
      .mockResolvedValueOnce({ data: () => stats });
    expect(await deleteStudent('m', 'h', student)).toEqual({ ...student, id: 's' });
    expect(tx.delete.mock.calls.map(([ref]) => ref.path)).toEqual([
      'publicStats/current',
      'mosques/m/halaqat/h/students/s',
    ]);
  });

  it('refuses a changed token even if the local student had no link', async () => {
    tx.get.mockResolvedValueOnce({ data: () => student });
    await expect(deleteStudent('m', 'h', { id: 's', name: student.name })).rejects.toThrow(
      'changed',
    );
    expect(tx.delete).not.toHaveBeenCalled();
  });

  it('leaves both documents intact on a mismatched halaqa', async () => {
    tx.get
      .mockResolvedValueOnce({ data: () => student })
      .mockResolvedValueOnce({ data: () => ({ ...stats, halaqaId: 'other' }) });
    await expect(deleteStudent('m', 'h', student)).rejects.toThrow('another group');
    expect(tx.delete).not.toHaveBeenCalled();
  });

  it('skips delayed publication after deletion or token replacement', async () => {
    tx.get
      .mockResolvedValueOnce({ data: () => undefined })
      .mockResolvedValueOnce({ data: () => student });
    await setPublicStats('current', stats, student);
    await setPublicStats('old', stats, student);
    expect(tx.set).not.toHaveBeenCalled();
  });

  it('skips outdated profiles including a pre-undo report with the same name and link', async () => {
    const restored = { ...student, revision: 1 };
    tx.get
      .mockResolvedValueOnce({ data: () => ({ ...student, name: 'اسم جديد' }) })
      .mockResolvedValueOnce({ data: () => restored })
      .mockResolvedValueOnce({ data: () => restored });
    await setPublicStats('current', stats, student);
    await setPublicStats('current', stats, student);
    expect(tx.set).not.toHaveBeenCalled();
    await setPublicStats('current', stats, restored);
    expect(tx.set).toHaveBeenCalledTimes(1);
  });
});
