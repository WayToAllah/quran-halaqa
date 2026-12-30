import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteStudent } from './students.repo';
import { setPublicStats } from './publicStats.repo';
import type { PublicStats } from '../types';

const tx = vi.hoisted(() => ({ get: vi.fn(), delete: vi.fn(), set: vi.fn() }));
vi.mock('./firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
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

const student = { name: 'زيد', parentToken: 'current' };
const stats = { mosqueId: 'm', halaqaId: 'h' } as PublicStats & {
  mosqueId: string;
  halaqaId: string;
};
beforeEach(() => vi.resetAllMocks());

describe('transactional student and parent link lifecycle', () => {
  it('deletes both documents and returns the latest saved student for undo', async () => {
    tx.get
      .mockResolvedValueOnce({ data: () => student })
      .mockResolvedValueOnce({ data: () => stats });
    expect(await deleteStudent('m', 'h', 's', 'current')).toEqual({ ...student, id: 's' });
    expect(tx.delete.mock.calls.map(([ref]) => ref.path)).toEqual([
      'publicStats/current',
      'mosques/m/halaqat/h/students/s',
    ]);
  });

  it('refuses a changed token even if the local student had no link', async () => {
    tx.get.mockResolvedValueOnce({ data: () => student });
    await expect(deleteStudent('m', 'h', 's', undefined)).rejects.toThrow('changed');
    expect(tx.delete).not.toHaveBeenCalled();
  });

  it('leaves both documents intact on a mismatched halaqa', async () => {
    tx.get
      .mockResolvedValueOnce({ data: () => student })
      .mockResolvedValueOnce({ data: () => ({ ...stats, halaqaId: 'other' }) });
    await expect(deleteStudent('m', 'h', 's', 'current')).rejects.toThrow('another group');
    expect(tx.delete).not.toHaveBeenCalled();
  });

  it('skips delayed publication after deletion or token replacement', async () => {
    tx.get
      .mockResolvedValueOnce({ data: () => undefined })
      .mockResolvedValueOnce({ data: () => student });
    await setPublicStats('current', stats, 's');
    await setPublicStats('old', stats, 's');
    expect(tx.set).not.toHaveBeenCalled();
  });
});
