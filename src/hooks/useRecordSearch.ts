import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { getAllRecordsForStudent } from '../data/records.repo';
import { byNewest } from '../domain/dates';
import { normAr } from '../domain/text';
import { getStudentName } from '../domain/students';
import type { SessionRecord, Student } from '../types';

export interface RecordSearchResult {
  results: SessionRecord[];
  searching: boolean;
  /** True once a non-empty query has been resolved against Firestore. */
  resolved: boolean;
}

/**
 * Full-log search that is NOT limited to the records already paged into memory.
 *
 * The log screen normally shows a paginated slice (40 at a time). Searching
 * only that slice would silently miss older sessions — the exact gap this
 * closes. Instead, when there's a query we:
 *   1. match it against the full student list (≤50, always fully loaded) by
 *      normalized name substring, and
 *   2. search the shared live history when available. While it loads, use
 *      the indexed `studentId` queries as a fallback.
 *
 * An empty query returns nothing here (the screen falls back to its paginated
 * list). Results are capped generously to mirror the live app's 200-row cap.
 */
const MAX_RESULTS = 200;

export function useRecordSearch(
  mosqueId: string,
  halaqaId: string,
  query: string,
  students: Student[],
  live?: SessionRecord[],
): RecordSearchResult {
  const [results, setResults] = useState<SessionRecord[]>([]);
  const [searching, setSearching] = useState(false);
  const [resolved, setResolved] = useState(false);
  // Guards against out-of-order responses: only the latest query's result wins.
  const runIdRef = useRef(0);
  const q = query.trim();
  const matchingIds = useMemo(() => {
    const normalized = normAr(q);
    return new Set(
      students.filter((s) => q && normAr(getStudentName(s)).includes(normalized)).map((s) => s.id),
    );
  }, [students, q]);
  const liveResults = useMemo(() => {
    if (!live || !q) return null;
    return live
      .filter((r) => r.studentId && matchingIds.has(r.studentId))
      .sort(byNewest)
      .slice(0, MAX_RESULTS);
  }, [live, q, matchingIds]);
  const hasLive = liveResults !== null;

  useEffect(() => {
    const runId = ++runIdRef.current;
    if (hasLive) return;
    if (!q) {
      setResults([]);
      setSearching(false);
      setResolved(false);
      return;
    }

    // No student matches — resolve immediately with an empty set (no fetch).
    if (matchingIds.size === 0) {
      setResults([]);
      setSearching(false);
      setResolved(true);
      return;
    }

    setSearching(true);
    setResolved(false);

    // Debounce so we don't fire a Firestore query on every keystroke.
    const timer = setTimeout(() => {
      Promise.all(
        Array.from(matchingIds, (id) =>
          getAllRecordsForStudent(mosqueId, halaqaId, id).catch(() => []),
        ),
      )
        .then((lists) => {
          if (runId !== runIdRef.current) return; // a newer query superseded this one
          const merged = lists.flat().sort(byNewest).slice(0, MAX_RESULTS);
          setResults(merged);
          setSearching(false);
          setResolved(true);
        })
        .catch(() => {
          if (runId !== runIdRef.current) return;
          setResults([]);
          setSearching(false);
          setResolved(true);
        });
    }, 300);

    return () => clearTimeout(timer);
  }, [mosqueId, halaqaId, q, matchingIds, hasLive]);

  if (liveResults) return { results: liveResults, searching: false, resolved: true };
  return { results, searching, resolved };
}
