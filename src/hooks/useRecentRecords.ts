import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { QueryDocumentSnapshot } from 'firebase/firestore';
import { subscribeRecentRecords, loadMoreRecords } from '../data/records.repo';
import { byNewest } from '../domain/dates';
import type { SessionRecord } from '../types';

const PAGE_SIZE = 40;

// Dates and document ids are the two ordering keys of the Firestore query.
// A grade or note edit can refresh the first page without moving the cursor.
function sameWindow(before: SessionRecord[], after: SessionRecord[]): boolean {
  return (
    before.length === after.length &&
    before.every((record, i) => record.id === after[i].id && record.date === after[i].date)
  );
}

export function useRecentRecords(mosqueId: string, halaqaId: string, live?: SessionRecord[]) {
  const [records, setRecords] = useState<SessionRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const nextPage = useRef<{ cursor: QueryDocumentSnapshot; loading: boolean } | null>(null);

  function setCursor(lastDoc: QueryDocumentSnapshot | null, length: number) {
    nextPage.current = lastDoc && length === PAGE_SIZE ? { cursor: lastDoc, loading: false } : null;
    setHasMore(!!nextPage.current);
    setLoadingMore(false);
  }

  useEffect(() => {
    let active = true;
    let head: SessionRecord[] | null = null;
    setRecords([]);
    setLoaded(false);
    setCursor(null, 0);
    const unsubscribe = subscribeRecentRecords(
      mosqueId,
      halaqaId,
      PAGE_SIZE,
      (list, lastDoc) => {
        if (!active) return;
        if (head && sameWindow(head, list)) {
          setRecords((previous) => [...list, ...previous.slice(PAGE_SIZE)]);
        } else {
          // A moved boundary can leave a gap or repeat a row. Reset both
          // the visible range and the old cursor, even after exhaustion.
          setRecords(list);
          setCursor(lastDoc, list.length);
        }
        head = list;
        setLoaded(true);
      },
      (err) => console.error('subscribeRecentRecords failed:', err),
    );
    return () => {
      active = false;
      nextPage.current = null;
      unsubscribe();
    };
  }, [mosqueId, halaqaId]);

  async function loadMore() {
    const page = nextPage.current;
    if (!page || page.loading) return;
    page.loading = true;
    setLoadingMore(true);
    try {
      const { records: more, lastDoc } = await loadMoreRecords(
        mosqueId,
        halaqaId,
        PAGE_SIZE,
        page.cursor,
      );
      // A different halaqa or live window has its own pagination state.
      if (nextPage.current !== page) return;
      setRecords((prev) => [...prev, ...more]);
      setCursor(lastDoc, more.length);
    } catch (err) {
      if (nextPage.current !== page) return;
      page.loading = false;
      console.error('loadMoreRecords failed:', err);
      setLoadingMore(false);
    }
  }

  // Only the first page has its own live query. Keep pagination and its cursor
  // independent, but resolve older ids from the shared snapshot on each update.
  const current = useMemo(() => {
    if (!live || records.length <= PAGE_SIZE) return records;
    const older = new Set(records.slice(PAGE_SIZE).map((r) => r.id));
    const tail = live.filter((r) => older.has(r.id)).sort(byNewest);
    return [...records.slice(0, PAGE_SIZE), ...tail];
  }, [records, live]);

  return { records: current, loaded, loadMore, loadingMore, hasMore };
}
