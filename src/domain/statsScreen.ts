import type { SessionRecord, Student, SuraAssignment } from '../types';
import { filterByPeriod, inPeriod, type PeriodFilter } from './seasons';
import { PER_DAY, saturdayOf, tallyAttendance, type AttendancePolicy } from './attendancePolicy';
import {
  assignmentAyahSpan,
  ayahAtLohPosition,
  globalAyahToSuraAyah,
  pagesInPathSpan,
  pathPositionOf,
  pathPositionOfGlobal,
  type MemorizationDirection,
} from './pages';
import { hasScore, scoreName } from './scoring';
import { SURAS, itemAyat } from './suras';
import { getStudentName, recordsForStudent } from './students';
import { computeAbsenceStreak, sortedHalaqaDatesDesc } from './attendance';
import { toArabicDigits } from './text';
import { byNewest, localDateStr } from './dates';
import { assignmentSources, assignmentsGradedRepeat, isRepeatGrade } from './record';

/** Ayat memorized across loh (new assignment, falling back to legacy shape),
 * madi (same), and tajweed for one record. Shared by the summary card and
 * the per-student breakdown so the two totals can never drift apart. */
function ayatInRecord(r: SessionRecord): number {
  let sum = 0;
  const lohArr = r.newLoh?.length
    ? r.newLoh
    : r.loh && (r.loh as unknown as { sura?: string }).sura
      ? [r.loh as never]
      : [];
  lohArr.forEach((l) => {
    if (l?.sura) sum += itemAyat(l);
  });
  const madiArr = r.newMadi?.length
    ? r.newMadi
    : r.madi && (r.madi as unknown as { sura?: string }).sura
      ? [r.madi as never]
      : [];
  madiArr.forEach((m) => {
    if (m?.sura) sum += itemAyat(m);
  });
  if (r.tajweed?.sura) sum += itemAyat(r.tajweed);
  return sum;
}

export interface SummaryStats {
  totalSessions: number;
  /** Students with at least one session in the records passed in (legacy
   * "ever recorded" reading — kept for callers that still want it). */
  activeStudents: number;
  totalAyat: number;
  lohAyat: number;
  madiAyat: number;
  avgLoh: number;
  avgMadi: number;
  totalHalaqaDays: number;
  /** Mean number of DISTINCT students present per halaqa day. Unrounded on
   * purpose — the screen decides how to render it. Denominator is exactly
   * `totalHalaqaDays`, so a day whose only record has no student still drags
   * the average down rather than silently vanishing. */
  avgDailyAttendance: number;
}

/**
 * Top-level summary cards. `avgLoh` falls back to a stars→percent estimate
 * (stars × 20) when nothing has a real numeric score yet — this is a
 * screen-level display choice (always show *some* number), distinct from
 * stats.ts's buildStudentPublicStats, which correctly returns `null` when
 * unscored since that's data meant for storage/comparison, not display.
 */
export function computeSummaryStats(
  records: SessionRecord[],
  /** Unfiltered history, used ONLY to work out which assignments were later
   * graded إعادة. When `records` is month-filtered, the session that grades a
   * month-end assignment falls outside it, so the verdict has to be looked up
   * against the full set or that failure goes uncounted. Defaults to
   * `records` for callers with nothing filtered out. */
  allRecords: SessionRecord[] = records,
): SummaryStats {
  const totalSessions = records.length;
  const activeStudents = new Set(records.map((r) => r.studentId || r.student)).size;

  const scoredLoh = records.filter((r) => hasScore(r.loh));
  const avgLoh = scoredLoh.length
    ? Math.round(scoredLoh.reduce((a, r) => a + r.loh!.score!, 0) / scoredLoh.length)
    : totalSessions
      ? Math.round((records.reduce((a, r) => a + (r.loh?.stars ?? 0), 0) / totalSessions) * 20)
      : 0;

  // Same rule as avgLoh, applied to الماضي: only evaluated sessions count, a
  // real 0 (إعادة) is an evaluation and must drag the average down, while
  // score: null means nobody graded it and is skipped entirely.
  const scoredMadi = records.filter((r) => hasScore(r.madi));
  const avgMadi = scoredMadi.length
    ? Math.round(scoredMadi.reduce((a, r) => a + r.madi!.score!, 0) / scoredMadi.length)
    : totalSessions
      ? Math.round((records.reduce((a, r) => a + (r.madi?.stars ?? 0), 0) / totalSessions) * 20)
      : 0;

  // Work graded إعادة doesn't count as recited. The grade for an assignment
  // sits on a later session, so it's resolved through a per-record
  // map built from the unfiltered history. Same rule as the parent page's
  // "آية مُسمّعة" so the two screens can't disagree.
  const repeatMap = assignmentsGradedRepeat(allRecords);
  let lohAyat = 0;
  let madiAyat = 0;
  records.forEach((r) => {
    const failed = repeatMap.get(r.id);
    if (!failed?.loh) {
      const lohArr = r.newLoh?.length
        ? r.newLoh
        : r.loh && (r.loh as unknown as { sura?: string }).sura
          ? [r.loh as never]
          : [];
      lohArr.forEach((l) => {
        if (l?.sura) lohAyat += itemAyat(l);
      });
    }
    if (!failed?.madi) {
      const madiArr = r.newMadi?.length
        ? r.newMadi
        : r.madi && (r.madi as unknown as { sura?: string }).sura
          ? [r.madi as never]
          : [];
      madiArr.forEach((m) => {
        if (m?.sura) madiAyat += itemAyat(m);
      });
    }
  });
  const tajweedAyat = records.reduce(
    (a, r) => a + (r.tajweed?.sura && !isRepeatGrade(r.tajweed) ? itemAyat(r.tajweed) : 0),
    0,
  );
  const totalAyat = lohAyat + madiAyat + tajweedAyat;

  // One pass builds both the halaqa-day set and the per-day attendee sets, so
  // the average can never be divided by a different day count than the one
  // shown as إجمالي أيام الحلقة. Presence is per student per day: two records
  // for the same student on one date (a session plus a group-attendance mark)
  // is still one attendee.
  const presentByDay = new Map<string, Set<string>>();
  records.forEach((r) => {
    const d = r.date;
    if (!d) return;
    let present = presentByDay.get(d);
    if (!present) {
      present = new Set<string>();
      presentByDay.set(d, present);
    }
    const key = r.studentId || r.student;
    if (key) present.add(key);
  });
  const totalHalaqaDays = presentByDay.size;
  const avgDailyAttendance = totalHalaqaDays
    ? Array.from(presentByDay.values()).reduce((a, s) => a + s.size, 0) / totalHalaqaDays
    : 0;

  return {
    totalSessions,
    activeStudents,
    totalAyat,
    lohAyat,
    madiAyat,
    avgLoh,
    avgMadi,
    totalHalaqaDays,
    avgDailyAttendance,
  };
}

/**
 * Counts students whose most recent session (across ALL records — not the
 * screen's month filter, since "active" is about real-world recency, not the
 * viewed month) falls within `withinDays` of `today`. This is deliberately a
 * different, stricter notion of "active" than `SummaryStats.activeStudents`
 * (which just means "has ever had a session"): a student who memorized last
 * year but hasn't attended since isn't "active" today even though they have
 * historical records.
 */
export function countRecentlyActiveStudents(
  students: Student[],
  allRecords: SessionRecord[],
  withinDays = 30,
  today: string = localDateStr(),
): number {
  const cutoff = new Date(today + 'T12:00:00');
  cutoff.setDate(cutoff.getDate() - withinDays);
  const cutoffStr = localDateStr(cutoff);

  const lastDateByStudent = new Map<string, string>();
  allRecords.forEach((r) => {
    const key = r.studentId || r.student;
    if (!key || !r.date) return;
    const prev = lastDateByStudent.get(key);
    if (!prev || r.date > prev) lastDateByStudent.set(key, r.date);
  });

  return students.filter((s) => {
    const last = lastDateByStudent.get(s.id);
    return !!last && last >= cutoffStr;
  }).length;
}

/** The halaqa's week runs Saturday→Friday (not the ISO Monday start) — this
 * returns the Saturday on/before the given date, as a local date string. */
export function getWeekStart(dateStr: string): string {
  const d = new Date(dateStr + 'T00:00:00');
  const day = d.getDay(); // 0=Sun .. 6=Sat
  const offset = (day + 1) % 7;
  d.setDate(d.getDate() - offset);
  return localDateStr(d);
}

export interface WeeklyBucket {
  weekStart: string;
  count: number;
}

/** Session counts bucketed by halaqa-week, most recent 8 weeks only (matches
 * the live chart's fixed window). */
export function computeWeeklyBuckets(records: SessionRecord[]): WeeklyBucket[] {
  const dated = records.filter((r) => r.date);
  const counts: Record<string, number> = {};
  dated.forEach((r) => {
    const wk = getWeekStart(r.date);
    counts[wk] = (counts[wk] || 0) + 1;
  });
  return Object.keys(counts)
    .sort()
    .slice(-8)
    .map((weekStart) => ({ weekStart, count: counts[weekStart] }));
}

export interface ScoreDistributionRow {
  label: string;
  count: number;
  pct: number;
}

const SCORE_DISTRIBUTION_ORDER = ['ممتاز', 'جيد جداً', 'جيد', 'مقبول', 'إعادة'];

/** How every recorded loh/madi/tajweed score breaks down across the five
 * performance labels, across ALL evaluations in the given records (a
 * student with 3 scored items contributes 3 counts, not 1). */
export function computeScoreDistribution(records: SessionRecord[]): ScoreDistributionRow[] {
  const buckets: Record<string, number> = Object.fromEntries(
    SCORE_DISTRIBUTION_ORDER.map((l) => [l, 0]),
  );
  let total = 0;
  records.forEach((r) => {
    [r.loh, r.madi, r.tajweed].forEach((obj) => {
      if (hasScore(obj)) {
        const name = scoreName(obj.score);
        if (name && name in buckets) {
          buckets[name]++;
          total++;
        }
      }
    });
  });
  return SCORE_DISTRIBUTION_ORDER.map((label) => ({
    label,
    count: buckets[label],
    pct: total ? Math.round((buckets[label] / total) * 100) : 0,
  }));
}

export interface TopAyatEntry {
  name: string;
  ayat: number;
  sessionsCount: number;
}

/** Top-N students by total ayat memorized in the given (already
 * period-filtered) records — independent of attendance ranking. */
export function computeTopAyat(
  students: Student[],
  records: SessionRecord[],
  limit = 3,
): TopAyatEntry[] {
  const per = students
    .map((s) => {
      const recs = recordsForStudent(s, records);
      if (!recs.length) return null;
      const ayat = recs.reduce((sum, r) => sum + ayatInRecord(r), 0);
      return { name: getStudentName(s), ayat, sessionsCount: recs.length };
    })
    .filter((x): x is TopAyatEntry => x !== null);
  return per.sort((a, b) => b.ayat - a.ayat).slice(0, limit);
}

export interface TopPagesEntry {
  /** Stable student id. Names collide and change, so this — not the name — is
   * the correct render key and lookup handle for a leaderboard row. */
  id: string;
  name: string;
  /** Endpoints of the measured span, e.g. "الحاقة ٣٨" → "التحريم ١٢". Shown
   * in the UI so a wrong endpoint is visible instead of silently skewing the
   * count. Empty when the student has no assignments in the period. */
  startLabel: string;
  endLabel: string;
  /** Mushaf pages memorized end-to-end. */
  pages: number;
  /** Sessions inside the viewed period (context for the number, not its basis). */
  sessionsCount: number;
  /** Dense rank by pages — students on the same page count share a rank and
   * the next distinct count takes the following integer, exactly like the
   * attendance leaderboard. The row's array index is NOT a rank: two students
   * tied at 12 pages both hold المركز الأول. */
  rank: number;
}

/**
 * Top-N students by whole mushaf pages memorized.
 *
 * Deliberately different from computeTopAyat on three counts, all requested:
 *  1. **Pages, not ayat, and only whole ones.** A page counts the moment it is
 *     finished; a part-page is worth nothing. Ten short ayat of جزء عم and ten
 *     long ones of البقرة stop looking like the same achievement.
 *  2. **New memorization only** (`newLoh`) — الماضي (`newMadi`) is revision of
 *     ground already held, and counting it would credit the same page twice.
 *     التجويد is likewise recitation practice, not new ground.
 *  3. **إعادة is dropped**, matching the summary card and the parent page: work
 *     the student was told to redo is not memorized yet.
 *
 * Pages are inherently distinct — coverage is tracked per ayah, so re-assigning
 * the same ayat can never raise the count.
 *
 * `allRecords` must be the UNFILTERED history: a page is a cumulative
 * achievement, so which pages are complete has to be worked out over the whole
 * history and only then attributed to the month the finishing session fell in.
 * Computing it from month-filtered records instead would erase every page whose
 * ayat straddle the month boundary.
 */
export function computeTopPages(
  students: Student[],
  allRecords: SessionRecord[],
  /** Pass `Infinity` for the whole ranked list (the screen's عرض الكل view). */
  limit = 3,
  /** 'all', a 'YYYY-MM' month, or a season's date range whose progress to count. */
  period: PeriodFilter = 'all',
): TopPagesEntry[] {
  const per = students
    .map((s) => {
      const span = computeLohSpan(s, allRecords, period);
      if (!span || !span.pages) return null;
      const recs = filterByPeriod(recordsForStudent(s, allRecords), period);
      return {
        id: s.id,
        name: getStudentName(s),
        startLabel: span.startLabel,
        endLabel: span.endLabel,
        pages: span.pages,
        sessionsCount: recs.length,
      };
    })
    .filter((x): x is Omit<TopPagesEntry, 'rank'> => x !== null);

  per.sort((a, b) => b.pages - a.pages);

  // Dense ranking over the FULL field, assigned before the limit slice so a
  // top-3 preview shows the same المركز the عرض الكل list does.
  const uniquePages = [...new Set(per.map((x) => x.pages))].sort((a, b) => b - a);
  const rankByPages: Record<number, number> = {};
  uniquePages.forEach((pages, i) => {
    rankByPages[pages] = i + 1;
  });

  return per.map((x) => ({ ...x, rank: rankByPages[x.pages] })).slice(0, limit);
}

/**
 * Pages memorized by the halaqa as a whole, for the period the rows were built
 * for.
 *
 * This is a sum of individual achievements, NOT the count of distinct mushaf
 * pages the halaqa collectively covers: two students who memorized the same
 * page contribute two. That is the intended reading — the number answers "how
 * much memorizing happened here", and every student's page is their own.
 *
 * Takes the already-computed leaderboard rather than students+records so the
 * screen never pays for a second pass over every student's history, and so the
 * headline total can never disagree with the ranking printed under it. Pass the
 * UNSLICED list (`computeTopPages(..., Infinity, ...)`); a top-3 slice would
 * total three students.
 */
export function sumMemorizedPages(entries: TopPagesEntry[]): number {
  return entries.reduce((a, e) => a + e.pages, 0);
}

export interface StudentStatsRow {
  /** Stable student id — see TopPagesEntry.id. */
  id: string;
  name: string;
  sessionsCount: number;
  uniqueDays: number;
  attendPct: number;
  /** `null` when the student has no scored session — distinct from a real 0
   * (إعادة). Rendering 0 for an unassessed student reads as a failing grade. */
  avg: number | null;
  ayat: number;
}

export type StatsSortKey = 'attend' | 'ayat' | 'avg' | 'name';

/** Per-student breakdown table backing the "تفصيل الطلاب" list.
 *
 * Every student on the roster gets a row, including those with no records in
 * the period. A student who never turned up is the one a teacher most needs
 * to see, and silently dropping them made the list a roll of the active only. */
export function computeStudentStatsRows(
  students: Student[],
  records: SessionRecord[],
  totalHalaqaDays: number,
  policy: AttendancePolicy = PER_DAY,
  today: string = localDateStr(),
): StudentStatsRow[] {
  const halaqaDates = policy === PER_DAY ? [] : sortedHalaqaDatesDesc(records);
  return students.map((s) => {
    const recs = recordsForStudent(s, records);
    const scoredLoh = recs.filter((r) => hasScore(r.loh));
    const starred = recs.filter((r) => (r.loh?.stars ?? 0) > 0);
    let avg: number | null = null;
    if (scoredLoh.length) {
      avg = Math.round(scoredLoh.reduce((a, r) => a + r.loh!.score!, 0) / scoredLoh.length);
    } else if (starred.length) {
      // Older records carry stars without a numeric score; approximate.
      avg = Math.round(
        (starred.reduce((a, r) => a + (r.loh?.stars ?? 0), 0) / starred.length) * 20,
      );
    }
    const ayat = recs.reduce((sum, r) => sum + ayatInRecord(r), 0);
    const uniqueDays = new Set(recs.map((r) => r.date)).size;
    const attendPct =
      policy === PER_DAY
        ? totalHalaqaDays > 0
          ? Math.min(100, Math.round((uniqueDays / totalHalaqaDays) * 100))
          : 0
        : tallyAttendance(
            new Set(recs.map((r) => r.date).filter((d): d is string => !!d)),
            halaqaDates,
            policy,
            today,
          ).pct;
    return {
      id: s.id,
      name: getStudentName(s),
      sessionsCount: recs.length,
      uniqueDays,
      attendPct,
      avg,
      ayat,
    };
  });
}

export function sortStudentStatsRows(
  rows: StudentStatsRow[],
  key: StatsSortKey,
): StudentStatsRow[] {
  const sortFns: Record<StatsSortKey, (a: StudentStatsRow, b: StudentStatsRow) => number> = {
    attend: (a, b) => b.attendPct - a.attendPct,
    ayat: (a, b) => b.ayat - a.ayat,
    // Unset averages sort last in either direction — they are missing data,
    // not a low score.
    avg: (a, b) => (b.avg ?? -1) - (a.avg ?? -1),
    name: (a, b) => a.name.localeCompare(b.name, 'ar'),
  };
  return [...rows].sort(sortFns[key]);
}

export interface FollowUpEntry {
  id: string;
  name: string;
  /** Consecutive most-recent halaqa days missed — or WEEKS short of the
   * quota, under a season with a weekly quota (see `unit`). */
  absenceStreak: number;
  unit: 'day' | 'week';
  /** Last halaqa day attended, or null if they never have. */
  lastAttended: string | null;
  neverAttended: boolean;
}

/**
 * Students who have missed the last `minStreak` halaqa days in a row.
 *
 * The counterpart to the leaderboards: those rank who is doing best, this
 * surfaces who has quietly stopped coming. Sorted by longest absence first,
 * so the most urgent name is at the top.
 */
export function computeFollowUpList(
  students: Student[],
  records: SessionRecord[],
  minStreak = 2,
  policy: AttendancePolicy = PER_DAY,
  today: string = localDateStr(),
): FollowUpEntry[] {
  const halaqaDatesDesc = sortedHalaqaDatesDesc(records);
  if (!halaqaDatesDesc.length) return [];

  return students
    .map((s) => {
      const dates = new Set(
        recordsForStudent(s, records)
          .map((r) => r.date)
          .filter((d): d is string => !!d),
      );
      const attendedHalaqaDays = halaqaDatesDesc.filter((d) => dates.has(d));
      const weekly =
        policy !== PER_DAY ? tallyAttendance(dates, halaqaDatesDesc, policy, today) : null;
      const absenceStreak = weekly
        ? weekly.missedStreak
        : computeAbsenceStreak(dates, halaqaDatesDesc);
      return {
        id: s.id,
        name: getStudentName(s),
        absenceStreak,
        unit: weekly?.unit ?? ('day' as const),
        lastAttended: attendedHalaqaDays[0] ?? null,
        neverAttended: attendedHalaqaDays.length === 0,
      };
    })
    .filter((x) => x.absenceStreak >= minStreak)
    .sort((a, b) => b.absenceStreak - a.absenceStreak || a.name.localeCompare(b.name, 'ar'));
}

// Use the same within-day order as the session that assigned each grade.
const byOldest = (a: SessionRecord, b: SessionRecord) => byNewest(b, a);

/**
 * Which direction a student walks the mushaf, inferred from their own history.
 *
 * Most of the halaqa memorizes الفاتحة then الناس downwards, but a couple of
 * students work forwards from البقرة. Assuming one order silently reports zero
 * pages for the other, because every step forward looks like a step back.
 *
 * Every consecutive pair of sessions that changes sura casts a vote and the
 * majority wins, so one out-of-order session — a revision, a typo — cannot
 * flip a student's whole history. Ties and students still inside a single sura
 * fall back to the halaqa's default order, which is also correct for them:
 * within one sura both paths run the same way.
 */
export function detectMemorizationDirection(records: SessionRecord[]): MemorizationDirection {
  const suraOf = (r: SessionRecord): number => {
    const first = lohAssignmentsOf(r)[0];
    if (!first?.sura) return 0;
    const idx = SURAS.findIndex((x) => x.name === first.sura);
    return idx < 0 ? 0 : idx + 1;
  };

  const chain = records
    .filter((r) => !!r.date)
    .sort(byOldest)
    .map(suraOf)
    .filter((sura) => sura > 0);

  let ascending = 0;
  let descending = 0;
  for (let i = 1; i < chain.length; i++) {
    const from = chain[i - 1];
    const to = chain[i];
    if (from === to || to === 1) continue;
    // Both paths begin with الفاتحة. Prefer the shorter opening move.
    // الناس is next on the halaqa path, البقرة on the mushaf path.
    const movesUp =
      from === 1
        ? pathPositionOf(to, 1, 'ascending') < pathPositionOf(to, 1, 'descending')
        : to > from;
    if (movesUp) ascending++;
    else descending++;
  }
  return ascending > descending ? 'ascending' : 'descending';
}

export interface LohSpan {
  /** 1-based memorization-path positions of the two endpoints. */
  startPos: number;
  endPos: number;
  /** "الحاقة ٣٨" — shown so a wrong endpoint is visible rather than silently
   * inflating or deflating the page count. */
  startLabel: string;
  endLabel: string;
  pages: number;
  /** True when the closing session sits BEFORE the opening one on the path.
   * The span is then meaningless and pages is 0. */
  reversed: boolean;
  /** The order this student was found to be memorizing in. */
  direction: MemorizationDirection;
}

/** "الحاقة ٣٨" for a path position. */
function pathPositionLabel(pos: number, direction: MemorizationDirection): string {
  const at = direction === 'ascending' ? globalAyahToSuraAyah(pos) : ayahAtLohPosition(pos);
  if (!at) return '';
  return `${SURAS[at.sura - 1].name} ${toArabicDigits(at.ayah)}`;
}

/** Assignments carried by a record, with the legacy `loh`-as-assignment shape. */
/** New-memorization assignments on a record, tolerating the legacy shape that
 * carried the sura on `loh` itself. Exported for the overall ranking. */
export function lohAssignmentsOf(r: SessionRecord): SuraAssignment[] {
  if (r.attendance_only) return [];
  if (r.newLoh?.length) return r.newLoh.filter((i) => !!i?.sura);
  const legacy = r.loh as unknown as SuraAssignment | undefined;
  return legacy?.sura ? [legacy] : [];
}

/**
 * How far along the memorization path a student has travelled, measured from
 * the first recorded session to the last.
 *
 * The halaqa memorizes in a fixed order, so a student is a *point* on that
 * path and progress is the distance between where they started and where they
 * are now. Summing individual assignments instead makes the total hostage to
 * bookkeeping: one unrecorded week, one إعادة, or one mistyped sura name drops
 * an ayah, and a single missing ayah voids a whole page.
 *
 * The trade-off is that both endpoints are trusted completely. An out-of-order
 * assignment in the first or last session moves an endpoint and rewrites the
 * total — which is why the labels are part of the result and shown in the UI.
 */
/**
 * Ids of records whose loh assignment has since been recited and graded.
 *
 * A session's `newLoh` is homework for next time. Counting it as memorized
 * would credit a student for pages they have not stood up and recited yet.
 *
 * Any grade counts, including إعادة: the question is whether the assignment
 * was recited, not how well. Quality is already reflected in التقييم.
 *
 * Built from the student's full history, never a filtered slice — the session
 * that grades June's last assignment usually falls in July.
 */
export function gradedAssignmentIds(studentRecords: SessionRecord[]): Set<string> {
  const dated = studentRecords.filter((r) => !!r.date);
  const sources = assignmentSources(dated);
  const out = new Set<string>();
  for (const r of dated) {
    const source = sources.get(r.id);
    if (source && (hasScore(r.loh) || (r.loh?.stars ?? 0) > 0)) out.add(source.id);
  }
  return out;
}

export function computeLohSpan(
  student: Student,
  allRecords: SessionRecord[],
  /** 'all', a 'YYYY-MM' month, or a season's date range to measure within. */
  period: PeriodFilter = 'all',
): LohSpan | null {
  const studentRecords = recordsForStudent(student, allRecords);
  const graded = gradedAssignmentIds(studentRecords);

  const history = studentRecords
    .filter((r) => !!r.date && lohAssignmentsOf(r).length > 0)
    .sort(byOldest);
  // Only the endpoints change with the period. Use the student's whole path
  // through the last recitation, so pending homework cannot reverse it.
  while (history.length && !graded.has(history[history.length - 1].id)) history.pop();
  const recs = history.filter((r) => inPeriod(r.date, period));

  // The span ends at the last assignment actually recited, not the one still
  // pending. The start stays put: that is where the student began, whether or
  // not the opening session was ever graded.
  const lastRecited = [...recs].reverse().find((r) => graded.has(r.id));
  if (!lastRecited) return null;

  const direction = detectMemorizationDirection(history);

  const positions = (r: SessionRecord) =>
    lohAssignmentsOf(r)
      .map((item) => {
        const span = assignmentAyahSpan(item);
        if (!span) return null;
        const a = pathPositionOfGlobal(span[0], direction);
        const b = pathPositionOfGlobal(span[1], direction);
        return a && b ? ([Math.min(a, b), Math.max(a, b)] as const) : null;
      })
      .filter((x): x is readonly [number, number] => x !== null);

  const firstPositions = positions(recs[0]);
  const lastPositions = positions(lastRecited);
  if (!firstPositions.length || !lastPositions.length) return null;

  const startPos = Math.min(...firstPositions.map(([lo]) => lo));
  const endPos = Math.max(...lastPositions.map(([, hi]) => hi));
  const reversed = endPos < startPos;

  return {
    startPos,
    endPos,
    startLabel: pathPositionLabel(startPos, direction),
    endLabel: pathPositionLabel(endPos, direction),
    pages: reversed ? 0 : pagesInPathSpan(startPos, endPos, direction).length,
    reversed,
    direction,
  };
}

export interface WeeklyScale {
  /** Count the bottom of the chart represents. */
  baseline: number;
  /** Count a full-height bar represents. */
  top: number;
  /** True when the baseline is above zero and the reader should be told. */
  truncated: boolean;
}

/** Below this share of the tallest week, the bulk of the weeks already stand
 * out from a zero baseline and cropping would only exaggerate. */
const CROP_THRESHOLD = 0.35;
/** Margin left below the lowest bunched week, as a share of the spread, so
 * that bar keeps a visible height instead of collapsing to nothing. */
const CROP_MARGIN = 0.35;

/**
 * The lower edge of where the weeks actually cluster: the lower-quartile
 * value, by nearest rank.
 *
 * Using the outright minimum here made one quiet week — a holiday, a first
 * partial week — veto cropping for the whole chart, which is how 61 and 70
 * ended up the same height. The quartile ignores a lone low week while still
 * refusing to crop when the low weeks are a real part of the spread.
 */
function clusterFloor(sorted: number[]): number {
  const i = Math.max(0, Math.ceil(sorted.length * 0.25) - 1);
  return sorted[i];
}

/**
 * Vertical scale for the weekly activity chart.
 *
 * Attendance counts cluster — a halaqa of fifty runs 40, 42, 45, 44 — and from
 * a zero baseline those bars are all 89-100% tall and read as identical. This
 * crops the axis so the differences are legible, but only when cropping is
 * honest about it: an identical set, a single week, or a set whose weeks
 * genuinely span most of their range all keep the zero baseline. A week below
 * the crop is drawn at the minimum bar height rather than dropped, and its
 * real count is printed above it either way.
 */
export function computeWeeklyScale(counts: number[]): WeeklyScale {
  if (counts.length === 0) return { baseline: 0, top: 1, truncated: false };
  const sorted = [...counts].sort((a, b) => a - b);
  const max = sorted[sorted.length - 1];
  const min = sorted[0];
  if (max === min) return { baseline: 0, top: Math.max(1, max), truncated: false };
  const floor = clusterFloor(sorted);
  if (floor <= max * CROP_THRESHOLD) return { baseline: 0, top: max, truncated: false };
  const pad = Math.max(1, Math.ceil((max - floor) * CROP_MARGIN));
  const baseline = Math.max(0, floor - pad);
  return { baseline, top: max, truncated: baseline > 0 };
}

/**
 * Under a weekly quota the teacher splits the boys across days, so "average
 * attendance per halaqa DAY" reads a third of the roster on a perfect week.
 * The meaningful figure is per WEEK: how many distinct students came at least
 * once, averaged over the weeks the halaqa met.
 */
export function averageWeeklyAttendance(records: SessionRecord[]): number {
  const byWeek = new Map<string, Set<string>>();
  for (const r of records) {
    const d = r.date;
    if (!d) continue;
    const key = r.studentId || r.student;
    if (!key) continue;
    const w = saturdayOf(d);
    let set = byWeek.get(w);
    if (!set) byWeek.set(w, (set = new Set()));
    set.add(key);
  }
  if (!byWeek.size) return 0;
  let total = 0;
  byWeek.forEach((set) => (total += set.size));
  return total / byWeek.size;
}
