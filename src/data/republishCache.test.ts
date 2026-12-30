import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionRecord, Student } from '../types';

/**
 * Proves the read-cost win: when the shared cache is warm, republishPublicStatsFor
 * must NOT issue one-shot getAllStudents/getAllRecords, and when cold it MUST
 * fall back to them (preserving pre-optimisation behaviour).
 */

const getAllStudentsMock = vi.fn();
const getAllRecordsMock = vi.fn();
const setPublicStatsMock = vi.fn().mockResolvedValue(undefined);
const getCachedSnapshotMock = vi.fn();

vi.mock('./seasons.repo', () => ({ getSeasons: vi.fn().mockResolvedValue([]) }));
vi.mock('./students.repo', () => ({
  getAllStudents: (...a: unknown[]) => getAllStudentsMock(...a),
  subscribeStudents: vi.fn(),
}));
vi.mock('./records.repo', () => ({
  getAllRecords: (...a: unknown[]) => getAllRecordsMock(...a),
  subscribeAllRecords: vi.fn(),
}));
vi.mock('./publicStats.repo', () => ({
  setPublicStats: (...a: unknown[]) => setPublicStatsMock(...a),
}));
vi.mock('./halaqaCache', () => ({
  getCachedHalaqaSnapshot: (...a: unknown[]) => getCachedSnapshotMock(...a),
}));

import { republishPublicStatsFor } from './publishStats';
import type { Tenant } from '../domain/tenant';

const TENANT: Tenant = { mosqueId: 'altayseer', halaqaId: 'main' };

const students: Student[] = [
  { id: 's_1', name: 'زيد', parentToken: 'T1' },
  { id: 's_2', name: 'محمد', parentToken: 'T2' },
];
const records: SessionRecord[] = [
  { id: 'r1', studentId: 's_1', date: '2026-07-01' },
  { id: 'r2', studentId: 's_1', date: '2026-07-03' },
];

beforeEach(() => {
  vi.clearAllMocks();
  setPublicStatsMock.mockResolvedValue(undefined);
});
afterEach(() => vi.clearAllMocks());

describe('republishPublicStatsFor read source', () => {
  it('uses the warm cache and does NOT fetch the full halaqa', async () => {
    getCachedSnapshotMock.mockReturnValue({ students, records });

    await republishPublicStatsFor(TENANT, ['s_1']);

    expect(getAllStudentsMock).not.toHaveBeenCalled();
    expect(getAllRecordsMock).not.toHaveBeenCalled();
    expect(setPublicStatsMock).toHaveBeenCalledTimes(1);
    expect(setPublicStatsMock.mock.calls[0][0]).toBe('T1'); // s_1's token
  });

  it('publishes a restored profile even before the listener sees it', async () => {
    const restored = { ...students[0], name: 'زيد أحمد', revision: 4 };
    getCachedSnapshotMock.mockReturnValue({ students: [], records });
    await republishPublicStatsFor(TENANT, [restored.id], { student: restored });
    expect(setPublicStatsMock).toHaveBeenCalledWith(
      'T1',
      expect.objectContaining({ name: restored.name }),
      restored,
    );
    expect(getAllStudentsMock).not.toHaveBeenCalled();
  });

  it('includes a promoted check-in once without mutating the live cache', async () => {
    const checkIn = { ...records[0], attendance_only: true };
    const snapshot = { students, records: [checkIn] };
    getCachedSnapshotMock.mockReturnValue(snapshot);
    await republishPublicStatsFor(TENANT, ['s_1'], {
      removed: checkIn,
      records: [{ ...records[0], id: 'new', revision: 1 }],
    });
    expect(setPublicStatsMock.mock.calls[0][1]).toMatchObject({ sessionsCount: 1, uniqueDays: 1 });
    expect(snapshot.records).toEqual([checkIn]);
    expect(getAllRecordsMock).not.toHaveBeenCalled();
  });

  it('applies a committed deletion unless the cache already holds a newer restoration', async () => {
    getCachedSnapshotMock.mockReturnValue({ students, records });
    await republishPublicStatsFor(TENANT, ['s_1'], { removed: records[0] });
    expect(setPublicStatsMock.mock.calls[0][1]).toMatchObject({ uniqueDays: 1 });
    const restored = { ...records[0], revision: 1 };
    getCachedSnapshotMock.mockReturnValue({ students, records: [restored, records[1]] });
    await republishPublicStatsFor(TENANT, ['s_1'], { removed: records[0] });
    expect(setPublicStatsMock.mock.calls[1][1]).toMatchObject({ uniqueDays: 2 });
  });

  it('falls back to one-shot fetch when the cache is cold', async () => {
    getCachedSnapshotMock.mockReturnValue(null);
    getAllStudentsMock.mockResolvedValue(students);
    getAllRecordsMock.mockResolvedValue(records);

    await republishPublicStatsFor(TENANT, ['s_1']);

    expect(getAllStudentsMock).toHaveBeenCalledTimes(1);
    expect(getAllRecordsMock).toHaveBeenCalledTimes(1);
    expect(setPublicStatsMock).toHaveBeenCalledTimes(1);
  });

  it('scopes every read to the tenant it was handed, not a global constant', async () => {
    const other: Tenant = { mosqueId: 'alnour', halaqaId: 'nashieen' };
    getCachedSnapshotMock.mockReturnValue(null);
    getAllStudentsMock.mockResolvedValue(students);
    getAllRecordsMock.mockResolvedValue(records);

    await republishPublicStatsFor(other, ['s_1']);

    expect(getCachedSnapshotMock).toHaveBeenCalledWith('alnour', 'nashieen');
    expect(getAllStudentsMock).toHaveBeenCalledWith('alnour', 'nashieen');
    expect(getAllRecordsMock).toHaveBeenCalledWith('alnour', 'nashieen');
  });

  // firestore.rules checks the write against the members of the mosque named
  // IN the doc — a page without it is refused for every mosque but the first.
  it('stamps each published page with the mosque that publishes it', async () => {
    const other: Tenant = { mosqueId: 'm_new', halaqaId: 'h_1' };
    getCachedSnapshotMock.mockReturnValue({ students, records });

    await republishPublicStatsFor(other, ['s_1']);

    expect(setPublicStatsMock).toHaveBeenCalledTimes(1);
    expect(setPublicStatsMock.mock.calls[0][1]).toMatchObject({ mosqueId: 'm_new' });
  });

  it('does nothing for an empty id list (no reads at all)', async () => {
    await republishPublicStatsFor(TENANT, []);
    expect(getCachedSnapshotMock).not.toHaveBeenCalled();
    expect(getAllStudentsMock).not.toHaveBeenCalled();
    expect(setPublicStatsMock).not.toHaveBeenCalled();
  });

  it('skips a student with no parentToken but still uses one snapshot for the batch', async () => {
    const mixed: Student[] = [
      { id: 's_1', name: 'زيد', parentToken: 'T1' },
      { id: 's_3', name: 'بدون', parentToken: undefined },
    ];
    getCachedSnapshotMock.mockReturnValue({ students: mixed, records });

    await republishPublicStatsFor(TENANT, ['s_1', 's_3']);

    expect(getAllStudentsMock).not.toHaveBeenCalled();
    expect(setPublicStatsMock).toHaveBeenCalledTimes(1); // only s_1
  });
});
