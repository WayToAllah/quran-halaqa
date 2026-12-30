import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useStudents } from '../../hooks/useStudents';
import { useAllRecords } from '../../hooks/useAllRecords';
import { arabicPlural, toArabicDigits, toArabicOrdinal } from '../../domain/text';
import {
  ATTENDANCE_BADGE_THRESHOLD,
  getAttendanceRanking,
  getDaysAttendedRanking,
  getPersonalAttendanceRanking,
} from '../../domain/attendance';
import {
  computeWeeklyScale,
  computeSummaryStats,
  computeWeeklyBuckets,
  computeScoreDistribution,
  computeTopPages,
  sumMemorizedPages,
  computeFollowUpList,
  averageWeeklyAttendance,
  computeStudentStatsRows,
  sortStudentStatsRows,
  countRecentlyActiveStudents,
  type StatsSortKey,
} from '../../domain/statsScreen';
import { computeOverallRanking } from '../../domain/overallRanking';
import { computeJuzDistribution, FATIHA_JUZ } from '../../domain/juzDistribution';
import { juzLabel } from '../../domain/juz';
import { useTenant } from '../tenant/TenantContext';
import {
  buildAttendanceCardData,
  buildAttendanceCardSvg,
  attendanceCardSize,
} from '../../domain/attendanceCard';
import { buildPagesCardData, buildPagesCardSvg, pagesCardSize } from '../../domain/pagesCard';
import { svgToPngBlob, sharePng, type ShareResult } from './shareCard';
import { pagesLabel } from '../../domain/pages';
import { SearchInput } from '../../ui/SearchInput';
import { useSeasons } from '../../hooks/useSeasons';
import { SeasonsModal } from '../seasons/SeasonsModal';
import { republishPublicStatsFor } from '../../data/publishStats';
import { localDateStr } from '../../domain/dates';
import { policyFromSeasons } from '../../domain/attendancePolicy';
import { appBarHeight } from '../../ui/appBar';
import {
  ALL_SEASONS,
  currentSeasonId,
  filterByPeriod,
  inPeriod,
  intersectRanges,
  rangeKey,
  seasonRange,
  toRange,
  type Season,
} from '../../domain/seasons';

/** Tier badge colors ported from the mockup — same lookup reused across the
 * Record/Log/Stats screens so a score tier always looks the same everywhere. */
const TIER_COLORS: Record<string, { bg: string; color: string; bar: string }> = {
  ممتاز: { bg: '#E7F2EC', color: '#0F3D2E', bar: '#0F3D2E' },
  'جيد جداً': { bg: '#EFF6E8', color: '#3E6B22', bar: '#3E6B22' },
  جيد: { bg: '#FFF8E6', color: '#8A6A15', bar: '#C9A227' },
  مقبول: { bg: '#FBEEE3', color: '#9A5A24', bar: '#9A5A24' },
  إعادة: { bg: '#FBEAE7', color: '#B24A3A', bar: '#B24A3A' },
};

/** Rank-circle colors for the top-3 leaderboard spots, ported from the
 * mockup; ranks 4+ fall back to a neutral tint. */
const RANK_COLORS = [
  { bg: '#FFF3D6', color: '#8A6A15' },
  { bg: '#F1ECDD', color: '#5B5646' },
  { bg: '#FBEEE3', color: '#9A5A24' },
];
const RANK_FALLBACK = { bg: '#F5F1E5', color: '#8A8372' };
function rankStyle(rank: number) {
  return RANK_COLORS[rank - 1] ?? RANK_FALLBACK;
}

type AttendBasis = 'halaqa' | 'personal' | 'days';

/** Row shape shared by all attendance bases; `days`/`ofDays` are the numerator
 * and denominator behind the percentage, whichever basis produced them. */
interface AttendRow {
  id: string;
  name: string;
  rank: number;
  attendPct: number;
  days: number;
  ofDays: number;
  /** Days beyond the weekly quota (0 without one). */
  extra: number;
}

const ATTEND_BASIS_TABS: { key: AttendBasis; label: string }[] = [
  { key: 'halaqa', label: 'كل الحلقة' },
  { key: 'personal', label: 'منذ انضمامه' },
  { key: 'days', label: 'أيام الحضور' },
];

function attendBarColor(pct: number): string {
  if (pct >= 80) return '#0F3D2E';
  if (pct >= 50) return '#C9A227';
  return '#B24A3A';
}

const SORT_TABS: { key: StatsSortKey; label: string }[] = [
  { key: 'attend', label: 'الحضور' },
  { key: 'ayat', label: 'الآيات' },
  { key: 'avg', label: 'التقييم' },
  { key: 'name', label: 'الاسم' },
];

/** Sessions are the secondary line under a leaderboard name, so they read as
 * prose and need the same Arabic count agreement the page total gets. */
const sessionsLabel = (n: number) =>
  arabicPlural(n, { one: 'جلسة واحدة', two: 'جلستين', few: 'جلسات', many: 'جلسة' });

/** "2026-07" → "يوليو ٢٠٢٦". The picker used to show the raw key, which is
 * both untranslated and in Latin digits next to Arabic-Indic ones. */
function monthLabel(month: string): string {
  const d = new Date(`${month}-01T00:00:00`);
  return Number.isNaN(d.getTime())
    ? month
    : d.toLocaleDateString('ar-EG', { month: 'long', year: 'numeric' });
}

const cardCls = 'bg-white border border-hairline rounded-2xl p-[18px]';

/**
 * A stats card with a pinned header.
 *
 * The header carries the title and, when the card has a list, the one control
 * that lengthens or shortens it. There is no separate fold-away chevron: two
 * controls in one header that both open and close something read as a single
 * control misbehaving, and عرض أقل already gives the card a short state.
 *
 * `onShrink` lets the card restore the reader's position when the list
 * shortens — see the layout effect below.
 */
function StatsCard({
  title,
  action,
  children,
}: {
  title: string;
  action?: (onShrink: () => void) => ComponentChildren;
  children: ComponentChildren;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const restoreScroll = useRef(false);

  // Shortening a list deletes rows below the header, so the page shrinks under
  // the reader and the same scroll offset now shows a completely different
  // card. Pull this card back up under the app bar, so the header lands where
  // the button they just tapped was.
  //
  // No dependency array on purpose: the state that shortens the list lives in
  // the parent, so the flag is set in its handler and has to be honoured by
  // whichever render happens to come next.
  useLayoutEffect(() => {
    if (!restoreScroll.current) return;
    restoreScroll.current = false;
    const el = cardRef.current;
    if (!el || typeof window.scrollTo !== 'function') return;
    const { top } = el.getBoundingClientRect();
    const barH = appBarHeight();
    if (top < barH) window.scrollTo({ top: window.scrollY + top - barH });
  });

  return (
    <div class={cardCls} data-card ref={cardRef}>
      <div
        data-card-header
        class={
          // Pinned just under the app bar (its measured height, see ui/appBar), and stretched over the card's
          // own padding so rows scroll behind it edge to edge. Without this the
          // header scrolls away and a long leaderboard becomes impossible to
          // shorten from the middle without first scrolling back to the top.
          'sticky top-[var(--app-bar-h,69px)] z-[5] bg-white flex items-center gap-2 ' +
          '-mx-[18px] px-[18px] -mt-[18px] pt-[18px] pb-3.5'
        }
      >
        <span class="flex-1 min-w-0 text-[13.5px] font-extrabold text-ink-dark truncate">
          {title}
        </span>
        {action?.(() => {
          restoreScroll.current = true;
        })}
      </div>
      {children}
    </div>
  );
}

/** How many rows a leaderboard shows before عرض الكل is tapped. */
const PREVIEW_COUNT = 3;

/** Consecutive missed halaqa days before a student is flagged for follow-up. */
const ABSENCE_ALERT_STREAK = 2;

/** آية واحدة / آيتين / ٣ آيات / ١٢ آية */
const AYAT_FORMS = {
  one: 'آية واحدة',
  two: 'آيتين',
  few: 'آيات',
  many: 'آية',
} as const;

/** حلقة واحدة / حلقتين / ٣ حلقات / ١٢ حلقة */
const WEEK_FORMS = { one: 'أسبوع واحد', two: 'أسبوعين', few: 'أسابيع', many: 'أسبوع' };

const HALAQA_FORMS = {
  one: 'حلقة واحدة',
  two: 'حلقتين',
  few: 'حلقات',
  many: 'حلقة',
} as const;

/** يوم واحد / يومين / ٣ أيام / ١٢ يوم */
const DAY_FORMS = {
  one: 'يوم واحد',
  two: 'يومين',
  few: 'أيام',
  many: 'يوم',
} as const;

/**
 * Expand/collapse control for a leaderboard. The visible label stays short for
 * a phone, while the accessible name carries the card it belongs to — without
 * that, every leaderboard on the screen would expose an identically-named
 * button to screen readers and tests.
 */
function ShowAllToggle({
  expanded,
  total,
  cardLabel,
  onToggle,
}: {
  expanded: boolean;
  total: number;
  cardLabel: string;
  onToggle: () => void;
}) {
  if (total <= PREVIEW_COUNT) return null;
  const text = expanded ? 'عرض أقل' : `عرض الكل (${toArabicDigits(total)})`;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={`${text} — ${cardLabel}`}
      aria-expanded={expanded}
      class="shrink-0 px-2.5 py-1 rounded-full text-[11px] font-bold text-forest border border-hairline"
    >
      {text}
    </button>
  );
}

/** الكل + one chip per season (newest first), and a manage chip. With no
 * seasons yet the row is just «موسم جديد», which opens the editor. */
function SeasonChips({
  seasons,
  activeId,
  onSelect,
  onManage,
}: {
  seasons: Season[];
  activeId: string;
  onSelect: (id: string) => void;
  onManage: () => void;
}) {
  const chip = (on: boolean) =>
    'shrink-0 px-3 py-1.5 rounded-full text-[12.5px] font-semibold border ' +
    (on ? 'bg-forest text-parchment border-forest' : 'bg-white text-[#5B5646] border-hairline');
  const options = [...seasons].reverse();
  return (
    <div class="flex gap-1.5 overflow-x-auto" role="tablist" aria-label="المواسم">
      {options.length > 0 &&
        [...options, { id: ALL_SEASONS, name: 'الكل' }].map((x) => (
          <button
            key={x.id}
            role="tab"
            aria-selected={x.id === activeId}
            class={chip(x.id === activeId)}
            onClick={() => onSelect(x.id)}
          >
            {x.name}
          </button>
        ))}
      <button
        type="button"
        class="shrink-0 px-3 py-1.5 rounded-full text-[12.5px] font-semibold border border-dashed border-hairline text-forest bg-white"
        onClick={onManage}
      >
        {options.length ? '⚙︎ المواسم' : '+ موسم جديد'}
      </button>
    </div>
  );
}

export function StatsScreen() {
  const { mosqueId, halaqaId } = useTenant();
  const { students, loaded: studentsLoaded } = useStudents(mosqueId, halaqaId);
  const { records, loaded: recordsLoaded } = useAllRecords(mosqueId, halaqaId);

  const { seasons, save: saveSeasons } = useSeasons(mosqueId, halaqaId);
  const today = localDateStr();
  /** null = follow the current season (the default view). */
  const [seasonChoice, setSeasonChoice] = useState<string | null>(null);
  const [seasonsOpen, setSeasonsOpen] = useState(false);
  const activeSeasonId =
    seasonChoice && (seasonChoice === ALL_SEASONS || seasons.some((x) => x.id === seasonChoice))
      ? seasonChoice
      : currentSeasonId(seasons, today);
  const activeSeason = seasons.find((x) => x.id === activeSeasonId) ?? null;
  const seasonWindow = useMemo(
    () => seasonRange(seasons, activeSeasonId),
    [activeSeasonId, seasons.map((x) => `${x.id}:${x.from}`).join('|')],
  );
  // Weekly attendance quotas come from the seasons; without any, every
  // halaqa day is owed (the original rule).
  const policy = useMemo(
    () => policyFromSeasons(seasons),
    [seasons.map((x) => `${x.id}:${x.from}:${x.daysPerWeek ?? ''}`).join('|')],
  );
  const weeklyView = !!activeSeason?.daysPerWeek;
  const [monthFilter, setMonthFilter] = useState('all');
  const [sortKey, setSortKey] = useState<StatsSortKey>('attend');
  const [search, setSearch] = useState('');
  const [cardOpen, setCardOpen] = useState(false);
  const [cardBusy, setCardBusy] = useState(false);
  const [pagesCardOpen, setPagesCardOpen] = useState(false);
  const [cardPng, setCardPng] = useState<Blob | null>(null);
  const [pagesCardPng, setPagesCardPng] = useState<Blob | null>(null);
  const [shareNote, setShareNote] = useState('');
  const [pagesShareNote, setPagesShareNote] = useState('');
  const [pagesCardBusy, setPagesCardBusy] = useState(false);
  const [pagesExpanded, setPagesExpanded] = useState(false);
  const [attendExpanded, setAttendExpanded] = useState(false);
  const [attendBasis, setAttendBasis] = useState<AttendBasis>('halaqa');
  const [overallExpanded, setOverallExpanded] = useState(false);
  const [followUpExpanded, setFollowUpExpanded] = useState(false);
  const [juzNamesOpen, setJuzNamesOpen] = useState(false);
  const [rowsExpanded, setRowsExpanded] = useState(false);

  // Months offered by the picker are the ones inside the selected season.
  const availableMonths = useMemo(() => {
    const months = new Set(
      records
        .filter((r) => inPeriod(r.date, seasonWindow))
        .map((r) => r.date?.slice(0, 7))
        .filter(Boolean) as string[],
    );
    return Array.from(months).sort((a, b) => (a < b ? 1 : -1));
  }, [records, seasonWindow]);

  // A month picked under another season may not exist in this one.
  const activeMonth =
    monthFilter === 'all' || availableMonths.includes(monthFilter) ? monthFilter : 'all';

  /** The season, narrowed further by the month picker. A month that straddles
   * the season's start only counts its days inside the season. */
  const period = useMemo(
    () =>
      activeMonth === 'all' ? seasonWindow : intersectRanges(seasonWindow, toRange(activeMonth)),
    [rangeKey(seasonWindow), activeMonth],
  );
  const periodKey = rangeKey(period);

  const filteredRecords = useMemo(() => filterByPeriod(records, period), [records, periodKey]);

  // Second argument is the UNFILTERED set: an assignment given at the end of
  // the selected month is graded in the next one, and that verdict still has
  // to count against it.
  const summary = useMemo(
    () => computeSummaryStats(filteredRecords, records),
    [filteredRecords, records],
  );
  // Recency is about real-world activity, not the selected month view, so this
  // always reads from the full (unfiltered) records regardless of monthFilter.
  const recentlyActive = useMemo(
    () => countRecentlyActiveStudents(students, records, 30, today),
    [students, records, today],
  );
  const weeklyBuckets = useMemo(() => computeWeeklyBuckets(filteredRecords), [filteredRecords]);
  const scoreDist = useMemo(() => computeScoreDistribution(filteredRecords), [filteredRecords]);
  // Unfiltered on purpose: where a student stands is the end of a path walked
  // over their whole history, not something a month window can answer. Narrowing
  // to one month would move every student who happened not to recite in it.
  const juzDist = useMemo(() => computeJuzDistribution(students, records), [students, records]);
  // Unfiltered records on purpose: a page is cumulative, so which pages are
  // complete is settled over the whole history and only then narrowed to the
  // month the finishing session fell in (computeTopPages does the narrowing).
  // Full ranked lists, sliced at render time. The leaderboards are a preview
  // by default and expand in place — with ~50 students, showing everything up
  // front would bury تفصيل الطلاب under four long lists.
  const topPages = useMemo(
    () => computeTopPages(students, records, Infinity, period),
    [students, records, periodKey],
  );
  // Headline for the pages leaderboard below it. Derived from the same rows so
  // the total and the ranking are always the same computation.
  const totalPages = useMemo(() => sumMemorizedPages(topPages), [topPages]);
  // No minPct filter: students below the نجم الحضور line are the ones a
  // teacher most needs to see. The threshold survives as a visual marker in
  // the expanded list instead of as a filter that hides them.
  const topAttend = useMemo(
    () => getAttendanceRanking(students, filteredRecords, undefined, policy, today).list,
    [students, filteredRecords, policy, today],
  );
  // Second argument is the window, third is the FULL history — the join date
  // has to come from outside the selected month or every veteran restarts at
  // his first day in it and scores a free 100%.
  const topAttendPersonal = useMemo(
    () => getPersonalAttendanceRanking(students, filteredRecords, records, policy, today).list,
    [students, filteredRecords, records, policy, today],
  );
  const topAttendDays = useMemo(
    () => getDaysAttendedRanking(students, filteredRecords, policy, today).list,
    [students, filteredRecords, policy, today],
  );
  /** All three rankings flattened to one row shape so the card renders once. */
  const attendRows = useMemo<AttendRow[]>(() => {
    if (attendBasis === 'personal') {
      return topAttendPersonal.map((x) => ({
        id: x.id,
        name: x.name,
        rank: x.rank,
        attendPct: x.attendPct,
        days: x.attendedDays - x.extraDays,
        ofDays: x.enrolledDays,
        extra: x.extraDays,
      }));
    }
    const source = attendBasis === 'days' ? topAttendDays : topAttend;
    return source.map((x) => ({
      id: x.id,
      name: x.name,
      rank: x.rank,
      attendPct: x.attendPct,
      // Under a weekly quota the percentage divides credited days by days
      // owed, so the row shows those two, and the surplus beside them.
      days: attendBasis !== 'days' && x.creditedDays !== undefined ? x.creditedDays : x.uniqueDays,
      ofDays:
        attendBasis !== 'days' && x.requiredDays !== undefined
          ? x.requiredDays
          : summary.totalHalaqaDays,
      extra: x.extraDays ?? 0,
    }));
  }, [attendBasis, topAttend, topAttendPersonal, topAttendDays, summary.totalHalaqaDays]);
  // Narrowed by the SEASON only, never by the month picker: it sits above the
  // picker and says so on its face. Passes the full `records` plus the window,
  // since a recitation's verdict is settled by the session after it.
  const overall = useMemo(
    () => computeOverallRanking(students, records, seasonWindow, policy, today),
    [students, records, rangeKey(seasonWindow), policy, today],
  );
  const visibleOverall = overallExpanded ? overall : overall.slice(0, PREVIEW_COUNT);

  const studentRows = useMemo(
    () =>
      computeStudentStatsRows(students, filteredRecords, summary.totalHalaqaDays, policy, today),
    [students, filteredRecords, summary.totalHalaqaDays, policy, today],
  );
  const visibleRows = useMemo(() => {
    const q = search.trim();
    const filtered = q ? studentRows.filter((r) => r.name.includes(q)) : studentRows;
    return sortStudentStatsRows(filtered, sortKey);
  }, [studentRows, search, sortKey]);

  // Previewed like every other leaderboard. This is the longest card on the
  // screen — ~50 students at three lines each — and it was the only one that
  // rendered in full by default, so it buried everything under it.
  const visibleStudentRows = rowsExpanded ? visibleRows : visibleRows.slice(0, PREVIEW_COUNT);

  const followUp = useMemo(
    () => computeFollowUpList(students, filteredRecords, ABSENCE_ALERT_STREAK, policy, today),
    [students, filteredRecords, policy, today],
  );
  const visibleFollowUp = followUpExpanded ? followUp : followUp.slice(0, PREVIEW_COUNT);

  const visiblePages = pagesExpanded ? topPages : topPages.slice(0, PREVIEW_COUNT);
  const visibleAttend = attendExpanded ? attendRows : attendRows.slice(0, PREVIEW_COUNT);
  /** Index of the first student under the نجم الحضور line, or -1. Only ever
   * reached in the expanded list, since the preview is the top of the table.
   * Suppressed under the days basis: the order there is by day count, so the
   * percentages don't descend and the line would appear mid-list at random. */
  const firstBelowThreshold =
    attendBasis === 'days'
      ? -1
      : visibleAttend.findIndex((x) => x.attendPct < ATTENDANCE_BADGE_THRESHOLD);

  // Share of the currently active roster that turns up on a typical halaqa
  // day. Denominator is the recently-active count, not every registered
  // student, so students who stopped coming months ago don't permanently
  // depress the figure. `null` when nobody is active — a percentage of zero
  // students says nothing, so the card shows the raw average alone.
  // Under a weekly quota the boys are spread across the week on purpose, so
  // the per-day average would read a third of the roster on a perfect week.
  const avgAttendance = useMemo(
    () => (weeklyView ? averageWeeklyAttendance(filteredRecords) : summary.avgDailyAttendance),
    [weeklyView, filteredRecords, summary.avgDailyAttendance],
  );
  const dailyAttendancePct =
    recentlyActive > 0 ? Math.min(100, Math.round((avgAttendance / recentlyActive) * 100)) : null;

  const weeklyScale = useMemo(
    () => computeWeeklyScale(weeklyBuckets.map((w) => w.count)),
    [weeklyBuckets],
  );
  const busiestWeekIdx = weeklyBuckets.reduce(
    (best, w, i) => (w.count > (weeklyBuckets[best]?.count ?? -1) ? i : best),
    0,
  );
  /** How the selected period reads on a card: a month name, or كل الفترة. */
  const periodLabel = useMemo(() => {
    if (activeMonth !== 'all') return monthLabel(activeMonth);
    return activeSeason ? activeSeason.name : 'كل الفترة';
  }, [activeMonth, activeSeason]);

  const cardData = useMemo(
    () => buildAttendanceCardData(students, filteredRecords, { periodLabel, policy }),
    [students, filteredRecords, periodLabel, policy, today],
  );
  const cardSvg = useMemo(() => buildAttendanceCardSvg(cardData), [cardData]);

  const pagesCardData = useMemo(
    () => buildPagesCardData(students, records, { period, periodLabel }),
    [students, records, periodKey, periodLabel],
  );
  const pagesCardSvg = useMemo(() => buildPagesCardSvg(pagesCardData), [pagesCardData]);

  // The PNG is rasterized as soon as a preview opens, not on the tap.
  // navigator.share only runs while the browser still counts the tap as
  // recent, and awaiting the canvas work first spends that window — which is
  // exactly why sharing used to succeed once and then quietly stop.
  useEffect(() => {
    if (!cardOpen) return;
    let live = true;
    // A live policy change can invalidate the preview while it is open.
    setCardPng(null);
    setCardBusy(true);
    const { width, height } = attendanceCardSize(cardData);
    svgToPngBlob(cardSvg, width, height)
      .then((png) => live && setCardPng(png))
      .catch((err) => console.error('attendance card render failed:', err))
      .finally(() => live && setCardBusy(false));
    return () => {
      live = false;
    };
  }, [cardOpen, cardSvg, cardData]);

  useEffect(() => {
    if (!pagesCardOpen) return;
    let live = true;
    setPagesCardBusy(true);
    const { width, height } = pagesCardSize(pagesCardData);
    svgToPngBlob(pagesCardSvg, width, height)
      .then((png) => live && setPagesCardPng(png))
      .catch((err) => console.error('pages card render failed:', err))
      .finally(() => live && setPagesCardBusy(false));
    return () => {
      live = false;
    };
  }, [pagesCardOpen, pagesCardSvg, pagesCardData]);

  /** Turn a share outcome into what the user should see. A cancel is a
   * choice, not an error, so it says nothing. */
  function shareMessage(result: ShareResult): string {
    if (result === 'unsupported')
      return 'المتصفح ده مش بيدعم مشاركة الصور — جرّب من تطبيق الموبايل';
    if (result === 'failed') return 'المشاركة ماتمّتش، جرّب تاني';
    return '';
  }

  function handleSharePagesCard() {
    if (!pagesCardPng) return;
    setPagesShareNote('');
    sharePng(pagesCardPng, 'نجوم-الحفظ.png', 'نجوم الحفظ').then((r) =>
      setPagesShareNote(shareMessage(r)),
    );
  }

  function handleShareCard() {
    if (!cardPng) return;
    setShareNote('');
    sharePng(cardPng, 'نجوم-الحضور.png', 'نجوم الحضور').then((r) => setShareNote(shareMessage(r)));
  }

  const loaded = studentsLoaded && recordsLoaded;

  if (!loaded) {
    return (
      <div class="p-[18px] space-y-3" dir="rtl">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} class="h-20 rounded-2xl bg-[#F1ECDD] animate-pulse" />
        ))}
      </div>
    );
  }

  return (
    <div class="p-[18px] pb-[100px] space-y-3.5" dir="rtl">
      <div class="text-[19px] font-extrabold text-ink-dark mb-1">إحصائيات</div>

      <SeasonChips
        seasons={seasons}
        activeId={activeSeasonId}
        onSelect={(id) => {
          setSeasonChoice(id);
          setMonthFilter('all');
        }}
        onManage={() => setSeasonsOpen(true)}
      />
      {seasonsOpen && (
        <SeasonsModal
          seasons={seasons}
          recordDates={records.map((r) => r.date ?? '')}
          today={today}
          onClose={() => setSeasonsOpen(false)}
          onSave={async (list) => {
            await saveSeasons(list);
            setSeasonChoice(null);
            // Every parent page carries the season list and per-season
            // figures, so all of them are refreshed, not just one student.
            void republishPublicStatsFor(
              { mosqueId, halaqaId },
              students.map((x) => x.id),
            );
          }}
        />
      )}

      {/* Sits ABOVE the month picker on purpose: the picker has no say over
          it (only the season chips do), and putting it underneath would imply
          otherwise. */}
      <StatsCard
        title="🥇 الترتيب العام"
        action={(onShrink) => (
          <ShowAllToggle
            expanded={overallExpanded}
            total={overall.length}
            cardLabel="الترتيب العام"
            onToggle={() => {
              // Shrinking back to the preview is the direction that moves the
              // page under the reader; growing it does not.
              if (overallExpanded) onShrink();
              setOverallExpanded((v) => !v);
            }}
          />
        )}
      >
        <div class="text-[10.5px] text-taupe font-semibold mt-0.5 mb-3.5">
          حضور ٤٠٪ · تسميع ٣٠٪ · سطور ٣٠٪ —{' '}
          {activeSeason ? `من بداية ${activeSeason.name}` : 'من بداية التسجيل'}
          <br />
          السطور: ٥ سطور في الجلسة (ثلث صفحة) = ١٠٠
        </div>
        {overall.length === 0 ? (
          <div class="text-center text-sm text-taupe py-6">لا توجد بيانات كافية بعد</div>
        ) : (
          <div class="space-y-2">
            {visibleOverall.map((x) => {
              const rc = rankStyle(x.rank);
              return (
                <div
                  key={x.id}
                  class="flex items-center gap-3 py-1.5 border-b border-[#F5F1E5] last:border-0"
                >
                  <div
                    class="w-[26px] h-[26px] rounded-full flex items-center justify-center text-xs font-extrabold shrink-0"
                    style={{ background: rc.bg, color: rc.color }}
                    title={`المركز ${toArabicOrdinal(x.rank)} في الترتيب العام`}
                  >
                    {toArabicDigits(x.rank)}
                  </div>
                  <div class="flex-1 min-w-0">
                    <div class="text-sm font-bold text-ink-dark truncate">{x.name}</div>
                    <div class="text-xs text-taupe">
                      حضور {toArabicDigits(x.attendPct)}٪ · تسميع{' '}
                      {toArabicDigits(Math.round(x.recitationScore))} · سطور{' '}
                      {toArabicDigits(x.linesScore)}
                    </div>
                  </div>
                  <div class="font-extrabold text-forest shrink-0 text-[15px]">
                    {toArabicDigits(x.points.toFixed(1)).replace('.', '٫')}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </StatsCard>

      <div class="relative">
        <select
          class="w-full appearance-none border border-hairline rounded-xl px-4 py-3 pl-10 text-sm font-semibold bg-white text-ink-dark"
          value={activeMonth}
          onChange={(e) => setMonthFilter((e.target as HTMLSelectElement).value)}
        >
          <option value="all">{activeSeason ? `كل ${activeSeason.name}` : 'كل الفترة'}</option>
          {availableMonths.map((m) => (
            <option key={m} value={m}>
              {monthLabel(m)}
            </option>
          ))}
        </select>
        <span class="absolute left-4 top-1/2 -translate-y-1/2 text-taupe text-[11px] pointer-events-none">
          ▾
        </span>
      </div>

      <div class="grid grid-cols-2 gap-2.5">
        {[
          { num: toArabicDigits(summary.totalSessions), lbl: 'جلسة مسجلة', color: '#0F3D2E' },
          { num: toArabicDigits(students.length), lbl: 'إجمالي الطلاب', color: '#C9A227' },
          {
            num: toArabicDigits(recentlyActive),
            lbl: 'طالب نشط (آخر شهر)',
            color: '#0F3D2E',
          },
          {
            num: toArabicDigits(Math.round(avgAttendance)),
            lbl: weeklyView ? 'متوسط الحضور الأسبوعي' : 'متوسط الحضور اليومي',
            color: '#C9A227',
            sub:
              dailyAttendancePct === null
                ? undefined
                : `${toArabicDigits(dailyAttendancePct)}٪ من النشطين`,
          },
          // The two averages sit side by side, and so do the two ayat counts.
          // The two totals pair off on the last row, which is why neither is
          // full-width: an odd card count would strand one of them alone.
          { num: toArabicDigits(summary.avgLoh) + '٪', lbl: 'متوسط اللوح', color: '#0F3D2E' },
          { num: toArabicDigits(summary.avgMadi) + '٪', lbl: 'متوسط الماضي', color: '#C9A227' },
          { num: toArabicDigits(summary.lohAyat), lbl: 'آيات لوح', color: '#0F3D2E' },
          { num: toArabicDigits(summary.madiAyat), lbl: 'آيات ماضي', color: '#C9A227' },
          {
            num: toArabicDigits(summary.totalAyat),
            lbl: 'إجمالي الآيات',
            color: '#0F3D2E',
          },
          // Whole pages of new memorization (اللوح) summed over every student —
          // الماضي and التجويد are revision of ground already held, so they are
          // out by the same rule the leaderboard uses.
          {
            num: toArabicDigits(totalPages),
            lbl: 'إجمالي الصفحات المحفوظة',
            color: '#C9A227',
            sub: 'لوح فقط، لكل الطلاب',
          },
        ].map((c) => (
          <div
            key={c.lbl}
            class="bg-white border border-hairline rounded-2xl py-4 px-3 text-center"
          >
            <div class="text-[24px] font-black leading-none" style={{ color: c.color }}>
              {c.num}
            </div>
            <div class="text-[11px] text-taupe mt-1.5 font-semibold">{c.lbl}</div>
            {c.sub && <div class="text-[10px] text-taupe/70 mt-0.5 font-semibold">{c.sub}</div>}
          </div>
        ))}
      </div>

      <StatsCard title="📈 النشاط الأسبوعي">
        {weeklyScale.truncated && (
          <div class="text-[10px] text-taupe/70 font-semibold -mt-1 mb-1.5">
            المقياس يبدأ من {toArabicDigits(weeklyScale.baseline)}
          </div>
        )}
        {weeklyBuckets.length === 0 ? (
          <div class="text-center text-sm text-taupe py-6">لا يوجد بيانات</div>
        ) : (
          <div class="flex items-end gap-2 h-36">
            {weeklyBuckets.map((w, i) => {
              const span = Math.max(1, weeklyScale.top - weeklyScale.baseline);
              const h = Math.max(6, Math.round(((w.count - weeklyScale.baseline) / span) * 100));
              const label = new Date(w.weekStart + 'T00:00:00').toLocaleDateString('ar-EG', {
                day: 'numeric',
                month: 'numeric',
              });
              return (
                <div
                  key={w.weekStart}
                  class="flex-1 flex flex-col items-center gap-1.5 h-full justify-end"
                >
                  <div class="text-[11px] text-[#5B5646] font-semibold">
                    {toArabicDigits(w.count)}
                  </div>
                  <div
                    class="w-full rounded-t-[6px]"
                    style={{
                      height: `${h}%`,
                      background: i === busiestWeekIdx ? '#C9A227' : '#0F3D2E',
                    }}
                  />
                  <div class="text-[10px] text-taupe font-semibold">{label}</div>
                </div>
              );
            })}
          </div>
        )}
      </StatsCard>

      <StatsCard title="🎯 توزيع مستويات التقييم">
        {scoreDist.every((d) => d.count === 0) ? (
          <div class="text-center text-sm text-taupe py-6">لا يوجد تقييمات مسجلة بعد</div>
        ) : (
          <div class="space-y-2.5">
            {scoreDist.map((d) => {
              const tc = TIER_COLORS[d.label] ?? { bar: '#8A8372' };
              return (
                <div key={d.label} class="flex items-center gap-2.5">
                  <div class="w-16 text-xs text-[#5B5646] font-semibold shrink-0">{d.label}</div>
                  <div class="flex-1 h-2 rounded-full bg-[#F1ECDD] overflow-hidden">
                    <div
                      class="h-full rounded-full"
                      style={{ width: `${d.pct}%`, background: tc.bar }}
                    />
                  </div>
                  <div class="w-6 text-xs text-taupe text-left shrink-0">
                    {toArabicDigits(d.count)}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </StatsCard>

      <StatsCard
        title="🧭 توزيع الطلاب على الأجزاء"
        action={() => (
          <button
            type="button"
            onClick={() => setJuzNamesOpen((v) => !v)}
            aria-expanded={juzNamesOpen}
            aria-label={`${juzNamesOpen ? 'إخفاء الأسماء' : 'عرض الأسماء'} — توزيع الطلاب على الأجزاء`}
            class="shrink-0 px-2.5 py-1 rounded-full text-[11px] font-bold text-forest border border-hairline"
          >
            {juzNamesOpen ? 'إخفاء الأسماء' : 'عرض الأسماء'}
          </button>
        )}
      >
        {juzDist.rows.length === 0 ? (
          <div class="text-center text-sm text-taupe py-6">لا يوجد حفظ مُسمَّع بعد</div>
        ) : (
          <>
            <div class="space-y-2.5">
              {juzDist.rows.map((r) => (
                <div key={r.juz}>
                  <div class="flex items-center gap-2.5">
                    <div class="w-[72px] shrink-0">
                      <div class="text-xs text-[#5B5646] font-bold truncate">{r.name}</div>
                      <div class="text-[10px] text-taupe">
                        {r.juz === FATIHA_JUZ ? 'قبل جزء عمّ' : `الجزء ${toArabicDigits(r.juz)}`}
                      </div>
                    </div>
                    <div class="flex-1 h-2 rounded-full bg-[#F1ECDD] overflow-hidden">
                      <div
                        class="h-full rounded-full"
                        style={{ width: `${r.pct}%`, background: '#0F3D2E' }}
                      />
                    </div>
                    <div class="w-6 text-xs text-taupe text-left shrink-0">
                      {toArabicDigits(r.count)}
                    </div>
                  </div>
                  {juzNamesOpen && (
                    <div class="pr-[82px] pt-1 text-[11px] text-taupe leading-relaxed">
                      {r.students.map((s) => s.name).join(' · ')}
                    </div>
                  )}
                </div>
              ))}
            </div>
            <div class="pt-3 text-[11px] text-taupe">
              موزَّعين على {juzLabel(juzDist.rows.length)}
              {juzDist.notStarted > 0 && ` · ${toArabicDigits(juzDist.notStarted)} لم يُسمِّع بعد`}
            </div>
          </>
        )}
      </StatsCard>

      <StatsCard
        title="🏆 الأكثر حفظاً للصفحات"
        action={(onShrink) => (
          <ShowAllToggle
            expanded={pagesExpanded}
            total={topPages.length}
            cardLabel="الأكثر حفظاً للصفحات"
            onToggle={() => {
              // Shrinking back to the preview is the direction that moves the
              // page under the reader; growing it does not.
              if (pagesExpanded) onShrink();
              setPagesExpanded((v) => !v);
            }}
          />
        )}
      >
        {topPages.length === 0 ? (
          <div class="text-center text-sm text-taupe py-6">لا توجد صفحات مكتملة بعد</div>
        ) : (
          <div class="space-y-2">
            {visiblePages.map((x) => {
              const rc = rankStyle(x.rank);
              return (
                <div
                  key={x.id}
                  class="flex items-center gap-3 py-1.5 border-b border-[#F5F1E5] last:border-0"
                >
                  <div
                    class="w-[26px] h-[26px] rounded-full flex items-center justify-center text-xs font-extrabold shrink-0"
                    style={{ background: rc.bg, color: rc.color }}
                    title={`المركز ${toArabicOrdinal(x.rank)}`}
                  >
                    {toArabicDigits(x.rank)}
                  </div>
                  <div class="flex-1 min-w-0">
                    <div class="text-sm font-bold text-ink-dark truncate">{x.name}</div>
                    <div class="text-xs text-taupe">
                      المركز {toArabicOrdinal(x.rank)} · {pagesLabel(x.pages)}،{' '}
                      {sessionsLabel(x.sessionsCount)}
                      {x.startLabel && x.endLabel && (
                        <>
                          {' · '}
                          {x.startLabel} ← {x.endLabel}
                        </>
                      )}
                    </div>
                  </div>
                  <div class="font-extrabold text-[#C9A227] shrink-0">
                    {toArabicDigits(x.pages)}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </StatsCard>

      <button
        type="button"
        onClick={() => {
          setPagesShareNote('');
          setPagesCardPng(null);
          setPagesCardOpen(true);
        }}
        disabled={pagesCardData.count === 0}
        class="w-full rounded-2xl p-4 font-extrabold text-parchment shadow-[0_8px_20px_rgba(15,61,46,0.28)] disabled:opacity-40 disabled:cursor-not-allowed"
        style={{ background: 'linear-gradient(165deg, #0F3D2E, #0A2E22)' }}
      >
        📖 بطاقة نجوم الحفظ — للمشاركة
      </button>

      <StatsCard
        title="✅ الأكثر حضوراً"
        action={(onShrink) => (
          <ShowAllToggle
            expanded={attendExpanded}
            total={attendRows.length}
            cardLabel="الأكثر حضوراً"
            onToggle={() => {
              // Shrinking back to the preview is the direction that moves the
              // page under the reader; growing it does not.
              if (attendExpanded) onShrink();
              setAttendExpanded((v) => !v);
            }}
          />
        )}
      >
        <div class="flex gap-1.5 mb-3">
          {ATTEND_BASIS_TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              aria-pressed={attendBasis === tab.key}
              class={
                'flex-1 py-1.5 rounded-full text-xs font-bold border ' +
                (attendBasis === tab.key
                  ? 'bg-forest text-parchment border-forest'
                  : 'border-hairline text-taupe')
              }
              onClick={() => setAttendBasis(tab.key)}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div class="text-[11px] text-taupe mb-2.5">
          {weeklyView && attendBasis !== 'days'
            ? `المطلوب ${activeSeason!.daysPerWeek === 1 ? 'يوم واحد' : `${toArabicDigits(activeSeason!.daysPerWeek!)} أيام`} في الأسبوع، أي يوم — الزيادة ما بتعلّيش النسبة`
            : attendBasis === 'halaqa'
              ? 'النسبة من كل أيام الحلقة — مقياس واحد للجميع'
              : attendBasis === 'personal'
                ? 'النسبة من أيام الحلقة بعد انضمام الطالب — زي صفحة ولي الأمر'
                : 'الترتيب بعدد أيام الحضور نفسه — الأكثر التزاماً بالعدد'}
        </div>
        {attendRows.length === 0 ? (
          <div class="text-center text-sm text-taupe py-6">لا يوجد بيانات</div>
        ) : (
          <div class="space-y-2">
            {visibleAttend.map((x, i) => {
              const rc = rankStyle(x.rank);
              const below = x.attendPct < ATTENDANCE_BADGE_THRESHOLD;
              return (
                <div key={x.id}>
                  {i === firstBelowThreshold && (
                    <div class="flex items-center gap-2 py-2">
                      <div class="flex-1 h-px bg-[#F1ECDD]" />
                      <div class="text-[10px] font-bold text-taupe">
                        أقل من {toArabicDigits(ATTENDANCE_BADGE_THRESHOLD)}٪
                      </div>
                      <div class="flex-1 h-px bg-[#F1ECDD]" />
                    </div>
                  )}
                  <div class="flex items-center gap-3 py-1.5 border-b border-[#F5F1E5] last:border-0">
                    <div
                      class="w-[26px] h-[26px] rounded-full flex items-center justify-center text-xs font-extrabold shrink-0"
                      style={{ background: rc.bg, color: rc.color }}
                      title={`المركز ${toArabicOrdinal(x.rank)}`}
                    >
                      {toArabicDigits(x.rank)}
                    </div>
                    <div class="flex-1 min-w-0">
                      <div
                        class={
                          'text-sm font-bold truncate ' +
                          (below && attendBasis !== 'days' ? 'text-[#5B5646]' : 'text-ink-dark')
                        }
                      >
                        {x.name}
                      </div>
                      <div class="text-xs text-taupe">
                        {attendBasis === 'days' ? (
                          <>
                            المركز {toArabicOrdinal(x.rank)} · من {toArabicDigits(x.ofDays)} يوم
                            حلقة
                          </>
                        ) : (
                          <>
                            المركز {toArabicOrdinal(x.rank)} · {toArabicDigits(x.days)} يوم حضور من{' '}
                            {toArabicDigits(x.ofDays)}
                            {x.extra > 0 && (
                              <span class="text-forest font-bold">
                                {' '}
                                · <bdi dir="ltr">+{toArabicDigits(x.extra)}</bdi> زيادة
                              </span>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                    {attendBasis === 'days' ? (
                      <div class="shrink-0 text-center leading-tight">
                        <div class="font-extrabold" style={{ color: attendBarColor(x.attendPct) }}>
                          {arabicPlural(x.days, DAY_FORMS)}
                        </div>
                        <div class="text-[10px] font-bold text-taupe">
                          {toArabicDigits(x.attendPct)}٪
                        </div>
                      </div>
                    ) : (
                      <div
                        class="font-extrabold shrink-0"
                        style={{ color: attendBarColor(x.attendPct) }}
                      >
                        {toArabicDigits(x.attendPct)}٪
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </StatsCard>

      <StatsCard
        title="⚠️ يحتاجون متابعة"
        action={(onShrink) => (
          <ShowAllToggle
            expanded={followUpExpanded}
            total={followUp.length}
            cardLabel="يحتاجون متابعة"
            onToggle={() => {
              // Shrinking back to the preview is the direction that moves the
              // page under the reader; growing it does not.
              if (followUpExpanded) onShrink();
              setFollowUpExpanded((v) => !v);
            }}
          />
        )}
      >
        {followUp.length === 0 ? (
          <div class="text-xs text-taupe text-center py-3">لا يوجد طلاب يحتاجون متابعة حاليًا</div>
        ) : (
          <div class="space-y-2">
            {visibleFollowUp.map((x) => (
              <div
                key={x.id}
                class="flex items-center gap-3 py-1.5 border-b border-[#F5F1E5] last:border-0"
              >
                <div class="flex-1 min-w-0">
                  <div class="text-sm font-bold text-ink-dark truncate">{x.name}</div>
                  <div class="text-xs text-taupe">
                    {x.neverAttended
                      ? 'لم يحضر ولا مرة'
                      : x.unit === 'week'
                        ? `لم يكمّل الحضور المطلوب آخر ${arabicPlural(x.absenceStreak, WEEK_FORMS)} · آخر حضور ${x.lastAttended}`
                        : `غاب آخر ${arabicPlural(x.absenceStreak, HALAQA_FORMS)} · آخر حضور ${x.lastAttended}`}
                  </div>
                </div>
                <div
                  class="w-[26px] h-[26px] rounded-full flex items-center justify-center text-xs font-extrabold shrink-0"
                  style={{ background: '#FBEAEA', color: '#B3261E' }}
                  title={`${toArabicDigits(x.absenceStreak)} ${x.unit === 'week' ? 'أسبوع' : 'حلقة'} متتالية`}
                >
                  {toArabicDigits(x.absenceStreak)}
                </div>
              </div>
            ))}
          </div>
        )}
      </StatsCard>

      <button
        type="button"
        onClick={() => {
          setShareNote('');
          setCardPng(null);
          setCardOpen(true);
        }}
        disabled={cardData.count === 0}
        class="w-full rounded-2xl p-4 font-extrabold text-parchment shadow-[0_8px_20px_rgba(15,61,46,0.28)] disabled:opacity-40 disabled:cursor-not-allowed"
        style={{ background: 'linear-gradient(165deg, #0F3D2E, #0A2E22)' }}
      >
        🌟 بطاقة نجوم الحضور — للمشاركة
      </button>

      <StatsCard
        title="تفصيل الطلاب"
        action={(onShrink) => (
          <ShowAllToggle
            expanded={rowsExpanded}
            total={visibleRows.length}
            cardLabel="تفصيل الطلاب"
            onToggle={() => {
              // Shrinking back to the preview is the direction that moves the
              // page under the reader; growing it does not.
              if (rowsExpanded) onShrink();
              setRowsExpanded((v) => !v);
            }}
          />
        )}
      >
        <SearchInput
          compact
          class="mb-3"
          value={search}
          onChange={setSearch}
          placeholder="ابحث عن طالب…"
          label="ابحث عن طالب في تفصيل الطلاب"
        />
        <div class="flex gap-1.5 mb-3.5">
          {SORT_TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              class={
                'flex-1 py-1.5 rounded-full text-xs font-bold border ' +
                (sortKey === tab.key
                  ? 'bg-forest text-parchment border-forest'
                  : 'border-hairline text-taupe')
              }
              onClick={() => setSortKey(tab.key)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {visibleRows.length === 0 ? (
          <div class="text-center text-sm text-taupe py-6">
            {/* No esc() here: JSX escapes text content already, so escaping
                first would print &amp; back at the user. */}
            {search ? `لا يوجد نتائج لـ "${search}"` : 'لا يوجد بيانات مطابقة'}
          </div>
        ) : (
          <div class="divide-y divide-[#F5F1E5]">
            {visibleStudentRows.map((row) => (
              <div key={row.id} class="py-3">
                <div class="flex items-center justify-between mb-1.5">
                  <div class="text-sm font-bold text-ink-dark">{row.name}</div>
                  <div
                    class="text-sm font-extrabold"
                    style={{ color: attendBarColor(row.attendPct) }}
                  >
                    {toArabicDigits(row.attendPct)}٪
                  </div>
                </div>
                <div class="h-1.5 rounded-full bg-[#F1ECDD] overflow-hidden mb-1.5">
                  <div
                    class="h-full rounded-full"
                    style={{
                      width: `${row.attendPct}%`,
                      background: attendBarColor(row.attendPct),
                    }}
                  />
                </div>
                <div class="text-[11px] text-taupe">
                  {sessionsLabel(row.sessionsCount)} · {arabicPlural(row.ayat, AYAT_FORMS)} ·{' '}
                  {row.avg === null ? 'لم يُقيَّم' : `متوسط ${toArabicDigits(row.avg)}٪`}
                </div>
              </div>
            ))}
          </div>
        )}
      </StatsCard>

      {pagesCardOpen && (
        <div
          class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-4"
          onClick={() => setPagesCardOpen(false)}
        >
          <div
            class="w-full max-w-sm bg-white rounded-2xl p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div class="font-extrabold text-ink-dark">بطاقة نجوم الحفظ</div>
            {pagesShareNote && (
              <div class="text-xs font-semibold text-[#B3261E]">{pagesShareNote}</div>
            )}
            <div
              class="rounded-xl overflow-hidden border border-hairline"
              dangerouslySetInnerHTML={{ __html: pagesCardSvg }}
            />
            <div class="flex gap-2">
              <button
                type="button"
                onClick={handleSharePagesCard}
                disabled={pagesCardBusy || !pagesCardPng}
                class="flex-1 py-2.5 rounded-xl text-white font-bold text-sm disabled:opacity-50"
                style={{ background: '#25D366' }}
              >
                {pagesCardBusy ? '⏳ جارٍ التحضير…' : '📲 مشاركة واتساب'}
              </button>
              <button
                type="button"
                onClick={() => setPagesCardOpen(false)}
                class="py-2.5 px-4 rounded-xl bg-[#F1ECDD] text-[#5B5646] font-bold text-sm"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}

      {cardOpen && (
        <div
          class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-4"
          onClick={() => setCardOpen(false)}
        >
          <div
            class="w-full max-w-sm bg-white rounded-2xl p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div class="font-extrabold text-ink-dark">بطاقة نجوم الحضور</div>
            {shareNote && <div class="text-xs font-semibold text-[#B3261E]">{shareNote}</div>}
            <div
              class="rounded-xl overflow-hidden border border-hairline"
              dangerouslySetInnerHTML={{ __html: cardSvg }}
            />
            <div class="flex gap-2">
              <button
                type="button"
                onClick={handleShareCard}
                disabled={cardBusy || !cardPng}
                class="flex-1 py-2.5 rounded-xl text-white font-bold text-sm disabled:opacity-50"
                style={{ background: '#25D366' }}
              >
                {cardBusy ? '⏳ جارٍ التحضير…' : '📲 مشاركة واتساب'}
              </button>
              <button
                type="button"
                onClick={() => setCardOpen(false)}
                class="py-2.5 px-4 rounded-xl bg-[#F1ECDD] text-[#5B5646] font-bold text-sm"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
