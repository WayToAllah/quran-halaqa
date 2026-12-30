// ============================================================================
// Core data model types — deliberately mirror the exact shape of the live
// Firebase data (see PROJECT_CONTEXT.md §4 in the current production repo).
// No shape changes here; this is a 1:1 port so existing data needs zero
// migration transformation for these fields.
// ============================================================================

export interface Student {
  id: string;
  /** Missing on existing documents until the first versioned write. */
  revision?: number;
  name: string;
  age?: string;
  grade?: string;
  school?: string;
  phoneType?: string;
  phonePrimary?: string;
  phoneSecondary?: string;
  /** ISO date (YYYY-MM-DD) the student joined the halaqa. Optional — many
   * legacy students predate this field being collected. */
  joinDate?: string;
  /** Random high-entropy token used in child.html?t={parentToken} links. */
  parentToken?: string;
}

/** A single sura assignment. Two mutually-exclusive shapes:
 *  - per-sura mode: `sura` + optional ayah range (`from`/`to`).
 *  - whole-sura range mode: `range: true` + `sura` (start) + `toSura` (end),
 *    meaning "from sura X through sura Y" with no ayah numbers. Matches the
 *    production {sura, toSura, range:true} shape so records written by the live
 *    index.html app read back identically here. */
export interface SuraAssignment {
  sura: string;
  from?: string;
  to?: string;
  /** End sura for a whole-sura range (only meaningful when `range` is true). */
  toSura?: string;
  /** True when this is a whole-sura range (`sura`..`toSura`), not an ayah range. */
  range?: boolean;
  /**
   * UI-only: the raw text sitting in the sura picker while it still doesn't
   * name a real sura. **Never persisted** — cleanAssignmentRow() rebuilds the
   * saved shape from scratch and simply doesn't copy it.
   *
   * It exists so a half-typed row can be told apart from an untouched blank
   * one. The picker commits `sura: ''` for anything it can't resolve, so a
   * mistyped name ("بقرة" instead of "البقرة") left a row that looked exactly
   * like a row the teacher never touched — and the save filtered it out
   * silently, storing a session short of what was actually assigned.
   */
  draft?: string;
  /** UI-only, same contract as `draft` — for the "إلى سورة" picker in
   * whole-sura range mode. Never persisted. */
  toSuraDraft?: string;
}

/** Evaluation of a *previous* session's assignment. `score` is null/undefined
 * when nothing has been evaluated yet — distinct from a genuine zero grade.
 * Never use a plain truthy check on `.score` (0 is falsy in JS); use hasScore(). */
/** Tally of mistakes recorded via the mistake counter for one evaluation.
 * Present only when the counter was actually used for that evaluation —
 * scores entered by hand carry no `mistakes` field at all (so old records
 * are never backfilled with empty {full:0, tajweed:0}). Ported verbatim
 * from the live index.html's mistakesSummary() contract. */
export interface MistakeTally {
  full: number;
  tajweed: number;
}

/** How the mushaf viewer was left for one evaluation, kept on the record so a
 * session saved without sending (or reopened for edit) still has its red words
 * and the parent link. `rk`/`rx` are the viewer's own restore format, `total`
 * the count it last reported, `link` the red-marked page for the parent. */
export interface MushafMarks {
  rk: string;
  rx: number;
  total: number;
  link?: string;
  /** Earlier red words (from past sessions) the teacher marked fixed this
   *  time, same short format as `rk`. Feeds the student's mushaf book. */
  ok?: string;
  /** Passages marked as one mistake: first-last word per passage,
   *  `s.a.w-s.a.w` joined by `_`. Their words are in `rk` too. */
  sg?: string;
}

export interface ScoreEval {
  score?: number | null;
  stars?: number;
  mistakes?: MistakeTally;
  mushaf?: MushafMarks;
}

export interface TajweedEval {
  sura?: string;
  from?: string;
  to?: string;
  score?: number;
  stars?: number;
  note?: string;
}

export interface SessionRecord {
  id: string;
  /** Missing on existing documents until the first versioned write. */
  revision?: number;
  studentId?: string;
  /** Assignment this session assessed. Omitted on older sessions, which
   * infer the source by date. Null explicitly means there was no source. */
  gradedRecordId?: string | null;
  /** Display-name snapshot at save time; studentId is authoritative for matching. */
  student?: string;
  date: string; // 'YYYY-MM-DD', local (Cairo) time
  loh?: ScoreEval;
  madi?: ScoreEval;
  newLoh?: SuraAssignment[];
  newMadi?: SuraAssignment[];
  tajweed?: TajweedEval;
  note?: string;
  attendance_only?: boolean;
}

// ============================================================================
// Multi-tenant hierarchy (Phase 2 — Firestore). A mosque owns one or more
// halaqat (memorization circles); each halaqa owns its own students/records.
// See /firestore.rules for the access-control rules built on this shape.
// ============================================================================

export interface Mosque {
  id: string;
  name: string;
  createdAt: number;
  /** Who may rename the mosque and manage its members (firestore.rules).
   *  Absent on مسجد التيسير, which predates self-created mosques. */
  ownerUid?: string;
}

export interface MosqueMember {
  role: 'owner' | 'admin' | 'teacher';
  halaqaIds?: string[];
  email?: string;
}

export interface Halaqa {
  id: string;
  name: string;
  /** Minimum attendance % for the "نجم الحضور" badge (was a hardcoded constant). */
  attendanceBadgeThreshold: number;
  /** Admin-editable rotating intentions (نوايا) shown in the app header. Stored
   * on the halaqa doc (already member-gated) so the teacher can add/edit/remove
   * them from inside the app with no redeploy. Empty/absent → the header shows a
   * default verse instead. */
  niyyat?: string[];
  /** Seasons (مواسم) — see domain/seasons.ts. Each is only a start date; it
   * ends where the next begins. Absent → no seasons, stats show all history. */
  seasons?: { id: string; name: string; from: string; daysPerWeek?: number }[];
}

export interface Badge {
  key: string;
  icon: string;
  label: string;
}

/** Precomputed, publicly-readable per-student stats (denormalized for child.html). */
export interface PublicStats {
  name: string;
  updatedAt: number;
  /** The mosque that published this page. firestore.rules checks writes
   *  against this mosque's members and never lets it change. Absent on pages
   *  written before multi-mosque, which are all مسجد التيسير's. */
  mosqueId?: string;
  halaqaId?: string;
  /** Every word this student has missed, kept across sessions: still-red and
   *  since-fixed (green), in the mushaf viewer's short format. Absent until a
   *  word was marked at all. */
  mushafBook?: { red: string; green: string };
  /** Halaqa-wide day count. Basis of `rank`, NOT of `attendPct`. */
  totalHalaqaDays: number;
  /** Halaqa days since this student's first recorded day — the denominator of
   * `attendPct`. Documents published before this field existed simply carry a
   * stale attendPct until their next republish. */
  enrolledHalaqaDays: number;
  /** Every distinct date this student has a record on — including bonus days
   * that `enrolledHalaqaDays` excludes. Kept for reference/back-compat; it is
   * NOT the numerator of attendPct (that's `attendedDays`). */
  uniqueDays: number;
  /** Halaqa days inside the enrollment window the student actually attended —
   * the numerator of `attendPct`, and a strict subset of `enrolledHalaqaDays`.
   * Optional because documents published before this field existed don't carry
   * it; readers fall back to `uniqueDays`. */
  attendedDays?: number;
  /** attendedDays ÷ enrolledHalaqaDays. Cannot exceed 100 by construction. */
  attendPct: number;
  rank: number | null;
  /** Sessions of actual recitation (attendance-only marks excluded). Published
   * for completeness; the parent page shows `attendedDays`, which is what the
   * percentage is built from. */
  sessionsCount: number;
  totalAyat: number;
  avgLoh: number | null;
  avgMadi: number | null;
  badges: Badge[];
  currentTask: {
    date: string;
    newLoh: SuraAssignment[];
    newMadi: SuraAssignment[];
  } | null;
  recentSessions: Array<{
    date: string;
    /** Explicit source if the recitation no longer matches the adjacent row.
     * Never expose internal document IDs on a parent's page. */
    recited?: { newLoh: SuraAssignment[]; newMadi: SuraAssignment[] } | null;
    /** `marksLink`: the mushaf page with that session's red-marked words, when
     * the teacher marked any. The parent page shows it as a button, so the
     * WhatsApp message no longer has to carry the long link itself. */
    loh: { score: number; mistakes?: MistakeTally; marksLink?: string } | null;
    madi: { score: number; mistakes?: MistakeTally; marksLink?: string } | null;
    newLoh: SuraAssignment[];
    newMadi: SuraAssignment[];
    /** No `tajweed` here on purpose — see the projection in stats.ts. Documents
     * published before it was withdrawn still carry the key; nothing reads it,
     * and each student's next republish drops it. */
    note: string;
  }>;
  /** Every scored session, oldest-first, lightweight (date + two scores only)
   * — powers child.html's progress chart across the whole history. */
  scoreHistory: Array<{ date: string; loh: number | null; madi: number | null }>;
  /** Pre-aggregated per-month figures for child.html's month filter, keyed by
   * 'YYYY-MM'. The chart, badges, and session list stay outside this filter. */
  monthlyStats: Record<
    string,
    {
      attendPct: number;
      attendedDays: number;
      /** The denominator of that month's percentage — enrolled halaqa days
       * inside the month. Optional: documents published before it existed
       * carry the percentage alone, and the parent page then prints no
       * fraction rather than borrowing the all-time denominator. */
      halaqaDays?: number;
      totalAyat: number;
      avgLoh: number | null;
      /** Optional for the same reason. `undefined` (never published) and
       * `null` (published, nothing scored) both render as a dash. */
      avgMadi?: number | null;
      /** Days beyond the weekly quota; only under a season that sets one. */
      extraDays?: number;
    }
  >;
  /** Days beyond the weekly quota, all-time; only once a season sets one. */
  extraDays?: number;
  /** The halaqa's seasons (oldest first), copied in so the parent page can
   * label its chips without reading the halaqa doc. Absent until the halaqa
   * has seasons. */
  seasons?: { id: string; name: string; from: string; daysPerWeek?: number }[];
  /** Same shape as monthlyStats, keyed by season id. */
  seasonStats?: Record<string, PublicStats['monthlyStats'][string]>;
}
