import { describe, expect, it } from 'vitest';
import { assertUnchanged, nextRevision, WriteConflictError } from './writeConflict';

describe('checking data opened on another device', () => {
  const opened = {
    id: 's',
    name: 'أحمد',
    rows: [{ sura: 'الناس', from: '1', to: '2' }, { sura: 'الفلق' }],
  };
  it('accepts legacy documents with unordered map keys', () => {
    const live = {
      rows: [{ from: '1', to: '2', sura: 'الناس' }, { sura: 'الفلق' }],
      name: 'أحمد',
      id: 's',
    };
    expect(() => assertUnchanged(opened, live)).not.toThrow();
    expect(nextRevision({})).toBe(1);
    expect(nextRevision({ revision: 1 })).toBe(2);
  });
  it('distinguishes a deletion from an edit', () => {
    expect(() => assertUnchanged(opened, undefined)).toThrow(
      expect.objectContaining({ reason: 'missing' }),
    );
    expect(() => assertUnchanged(opened, { ...opened, name: 'عمر' })).toThrow(
      expect.objectContaining({ reason: 'changed' }),
    );
  });
  it('rejects an old version even if another teacher restored identical data', () => {
    expect(() => assertUnchanged({ ...opened, revision: 1 }, { ...opened, revision: 2 })).toThrow(
      WriteConflictError,
    );
  });
  it('detects changed fields from clients without revision tracking', () => {
    for (const changed of [
      { ...opened, rows: [...opened.rows].reverse() },
      { ...opened, rows: [{ ...opened.rows[0], to: '3' }, opened.rows[1]] },
      { ...opened, studentId: 'other' },
      { ...opened, id: 's2' },
    ]) {
      expect(() => assertUnchanged(opened, changed)).toThrow(WriteConflictError);
    }
  });
  it.each([0.5, -1, Number.NaN, Number.MAX_SAFE_INTEGER])(
    'rejects unsafe revision %s',
    (revision) => {
      expect(() => nextRevision({ revision })).toThrow(WriteConflictError);
    },
  );
});
