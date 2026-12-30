import { act, render } from '@testing-library/preact';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { QueryDocumentSnapshot } from 'firebase/firestore';
import { loadMoreRecords, subscribeRecentRecords } from '../data/records.repo';
import type { SessionRecord } from '../types';
import { useRecentRecords } from './useRecentRecords';

vi.mock('../data/records.repo', () => ({
  subscribeRecentRecords: vi.fn(),
  loadMoreRecords: vi.fn(),
}));

const rows: SessionRecord[] = Array.from({ length: 60 }, (_, i) => ({
  id: 'r_' + (60 - i),
  date: '2026-05-01',
}));
const first = rows.slice(0, 40);
const shifted = [{ id: 'r_61', date: '2026-05-02' }, ...first.slice(0, 39)];
const cursor = (list: SessionRecord[]) =>
  list.length ? ({ id: list.at(-1)!.id } as QueryDocumentSnapshot) : null;
const page = (records: SessionRecord[]) => ({ records, lastDoc: cursor(records) });

let state: ReturnType<typeof useRecentRecords>;
let emit: Parameters<typeof subscribeRecentRecords>[3];
function Probe({ halaqa = 'h', live }: { halaqa?: string; live?: SessionRecord[] }) {
  state = useRecentRecords('m', halaqa, live);
  return null;
}
function snapshot(list: SessionRecord[]) {
  act(() => emit(list, cursor(list)));
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(subscribeRecentRecords).mockImplementation((_m, _h, _size, onChange) => {
    emit = onChange;
    return vi.fn();
  });
});

describe('useRecentRecords — live first page and paginated history', () => {
  it('reconciles an older page with live edits, deletes and restores without refetching', async () => {
    const view = render(<Probe live={rows} />);
    snapshot(first);
    expect(state.records).toHaveLength(40);
    vi.mocked(loadMoreRecords).mockResolvedValueOnce(page(rows.slice(40)));
    await act(() => state.loadMore());
    const changed = { ...rows[52], revision: 2, note: 'تعديل من محفظ آخر' };
    view.rerender(<Probe live={rows.map((r) => (r.id === changed.id ? changed : r))} />);
    expect(state.records[52]).toEqual(changed);
    view.rerender(<Probe live={rows.filter((r) => r.id !== changed.id)} />);
    expect(state.records).toHaveLength(59);
    expect(state.records.some((r) => r.id === changed.id)).toBe(false);
    view.rerender(<Probe live={rows} />);
    expect(state.records).toEqual(rows);
    expect(loadMoreRecords).toHaveBeenCalledOnce();
    expect(subscribeRecentRecords).toHaveBeenCalledOnce();
  });

  it('keeps an exhausted tail when a teacher edits a note on the live page', async () => {
    render(<Probe />);
    snapshot(first);
    vi.mocked(loadMoreRecords).mockResolvedValueOnce(page(rows.slice(40)));
    await act(() => state.loadMore());
    expect(state.records).toHaveLength(60);
    expect(state.hasMore).toBe(false);

    snapshot([{ ...first[0], note: 'تحديث' }, ...first.slice(1)]);
    expect(state.records[0].note).toBe('تحديث');
    expect(state.records.map((r) => r.id)).toEqual(rows.map((r) => r.id));
    expect(state.hasMore).toBe(false);
  });

  it('makes older rows reachable from a changed page boundary without gaps or duplicates', async () => {
    render(<Probe />);
    snapshot(first);
    vi.mocked(loadMoreRecords).mockResolvedValueOnce(page(rows.slice(40)));
    await act(() => state.loadMore());
    snapshot(shifted);
    expect(state.hasMore).toBe(true);
    vi.mocked(loadMoreRecords).mockResolvedValueOnce(page(rows.slice(39)));
    await act(() => state.loadMore());
    expect(loadMoreRecords).toHaveBeenLastCalledWith('m', 'h', 40, cursor(shifted));
    expect(state.records).toEqual([shifted[0], ...rows]);
    expect(state.hasMore).toBe(false);
  });

  it('ignores the old page response after the cursor moves, including its loading flag', async () => {
    render(<Probe />);
    snapshot(first);
    let resolveOld!: (data: ReturnType<typeof page>) => void;
    let resolveNew!: (data: ReturnType<typeof page>) => void;
    vi.mocked(loadMoreRecords)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOld = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveNew = resolve;
          }),
      );
    let oldRequest!: Promise<void>;
    let newRequest!: Promise<void>;
    act(() => {
      oldRequest = state.loadMore();
    });
    snapshot(shifted);
    expect(state.loadingMore).toBe(false);
    act(() => {
      newRequest = state.loadMore();
    });
    await act(async () => {
      resolveOld(page(rows.slice(40)));
      await oldRequest;
    });
    expect(state.loadingMore).toBe(true);
    expect(state.records).toEqual(shifted);
    await act(async () => {
      resolveNew(page(rows.slice(39)));
      await newRequest;
    });
    expect(state.records).toEqual([shifted[0], ...rows]);
    expect(state.loadingMore).toBe(false);
  });

  it('drops a late history page and a late listener callback after switching halaqat', async () => {
    const view = render(<Probe />);
    snapshot(first);
    const oldListener = emit;
    let finish!: (data: ReturnType<typeof page>) => void;
    vi.mocked(loadMoreRecords).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    let request!: Promise<void>;
    act(() => {
      request = state.loadMore();
    });
    view.rerender(<Probe halaqa="other" />);
    const other = [{ id: 'other', date: '2026-05-03' }];
    snapshot(other);
    await act(async () => {
      oldListener(first, cursor(first));
      finish(page(rows.slice(40)));
      await request;
    });
    expect(state.records).toEqual(other);
    expect(state.hasMore).toBe(false);
    expect(state.loadingMore).toBe(false);
  });
});
