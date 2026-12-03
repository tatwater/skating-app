import {
  type HealthTone,
  METRIC_FRESHNESS_TONE,
  METRIC_GROUPS,
  METRIC_HOME,
  METRIC_SPECS,
  METRIC_TREND_DAYS,
  type MetricDigest,
  type MetricFreshness,
  type MetricGroup,
  type MetricKey,
  type MetricWriter,
  metricDayRange,
  ROLLUP_LINK_KINDS,
  type RollupLinkKind,
} from '@skating/core';

import { axisDay } from '../../crons/cronFormat';
import { clock } from '../../runs/runFormat';
import {
  type AnalyticsCatalogRead,
  type AnalyticsTrendRead,
  type CatalogHistoryRead,
  freshnessCountsOf,
  type MetricLatestRow,
  metricFreshness,
  percentWords,
  type TonedPart,
  utcDayWords,
} from '../analyticsModel';
import * as A from '../analyticsWords';
import * as T from './trackingWords';

/**
 * ***What we track*'s model** (B01-8h-1, D398) — pure: no clock of its own, no read. The rows come
 * from `catalog`'s answer and the viewer's `now`, each metric's state from the page model's one rule
 * (`metricFreshness`, core's `metricFreshnessOf` through `freshnessInputOf`) — never a second join.
 * Every UTC day goes through the page's `utcDayWords`, every clock time through the runs' `clock`
 * with the zone passed in, so a test reads the same in any zone. Counts and kinds only: a row is a
 * metric's label, its numbers and where it's drawn, never a `meta` key, a body or a person.
 */

// ── Tone ────────────────────────────────────────────────────────────────────────────────────────

/** How a state is drawn: the ink of its square and its word. Never red. */
export type TrackingTone = 'ok' | 'warn' | 'quiet';

/**
 * Health's palette onto this pane's: amber is `warn`, `ok` and `live` the plain ink, `quiet` the
 * faint one. `red` has no place here (nothing on the page is red but Health's own verdicts): were
 * core ever to give a state red, it reads amber, never red.
 */
const TONE: Readonly<Record<HealthTone, TrackingTone>> = {
  red: 'warn',
  amber: 'warn',
  live: 'ok',
  ok: 'ok',
  quiet: 'quiet',
};

export const toneOf = (state: MetricFreshness): TrackingTone => TONE[METRIC_FRESHNESS_TONE[state]];

// ── A metric's newest value, in one line ────────────────────────────────────────────────────────

/** The scalars that aren't plain counts: the rates (stored as fractions) and an age in hours. */
const SCALAR_UNIT: Readonly<Partial<Record<MetricKey, 'percent' | 'hours'>>> = {
  bounty_weather_reopen_rate: 'percent',
  bounty_cap_hit_rate: 'percent',
  catalog_edh_coverage: 'percent',
  flag_oldest_open_age_h: 'hours',
};

const figure = (x: number) => x.toLocaleString('en-US', { maximumFractionDigits: 1 });

/** A scalar as its figure: a rate as a percent, an age with its hours, a count as is. */
export function scalarWords(metric: MetricKey, x: number): string {
  const unit = SCALAR_UNIT[metric];
  if (unit === 'percent') return `${percentWords(x)} ${T.PERCENT}`;
  if (unit === 'hours') return `${figure(x)} ${T.HOURS}`;
  return figure(x);
}

/**
 * **A digest's one line** (*Newest*): a scalar as its figure; a histogram or a record as its total
 * and how many parts (*58 across 7 bands*, *12 across 3 kinds*); a row saved with no number *Not
 * recorded — its read hit its cap*; a short one a floor (*at least 5,000*). A metric never written
 * is a dash; a record with nothing to sum says it has no one-line figure.
 */
export function newestLine(metric: MetricKey, digest: MetricDigest | null): string {
  if (digest === null) return T.NONE;
  if (digest.notRecorded) return T.NOT_RECORDED;
  const floor = (s: string) => (digest.capped ? T.atLeast(s) : s);
  if (digest.scalar !== null) return floor(scalarWords(metric, digest.scalar));
  if (digest.total === null) return T.NO_FIGURE;
  const total = figure(digest.total);
  const line =
    METRIC_SPECS[metric].shape === 'buckets'
      ? T.acrossBands(total, digest.parts)
      : T.acrossKinds(total, digest.parts);
  return floor(line);
}

// ── Who writes it, when, and where else it's drawn ──────────────────────────────────────────────

const LINKS: ReadonlySet<string> = new Set(ROLLUP_LINK_KINDS);
const isLink = (w: MetricWriter): w is MetricWriter & RollupLinkKind => LINKS.has(w);

/** The writer's longer line in the open row: the rollup's part by name, else the writer. */
export function writerDetail(writer: MetricWriter): string {
  if (isLink(writer)) return T.writtenByPart(T.partName(A.LINK_WORDS[writer]));
  return T.WRITER_DETAIL[writer as 'coverage' | 'counter' | 'catalog'];
}

/** Where else a metric is drawn, or *Only here*. */
export function drawnOnWords(metric: MetricKey): string {
  const on = METRIC_HOME[metric].drawnOn;
  return on.length === 0 ? T.ONLY_HERE : on.map((s) => T.SURFACE_WORDS[s]).join(' · ');
}

/**
 * **When it was last written**: for a six-hourly one, the write itself — its day and clock in the
 * viewer's zone (*Wed 14 Oct · 14:10*; far east, the next morning's day with its clock, never the UTC
 * day beside a local clock); for the others the row's UTC day (*Wed 14 Oct*). A dash when never
 * written.
 */
export function lastWrittenWords(
  row: Pick<MetricLatestRow, 'metric' | 'date' | 'updatedAt'>,
  timeZone?: string,
): string {
  if (row.date === null || row.updatedAt === null) return T.NONE;
  return isLink(METRIC_HOME[row.metric].writer)
    ? `${axisDay(row.updatedAt, timeZone)} · ${clock(row.updatedAt, timeZone)}`
    : utcDayWords(row.date);
}

// ── The table ───────────────────────────────────────────────────────────────────────────────────

export type TrackingRow = {
  metric: MetricKey;
  label: string;
  description: string;
  writtenBy: string;
  writerDetail: string;
  last: string;
  newest: string;
  state: MetricFreshness;
  stateWord: string;
  stateLine: string;
  tone: TrackingTone;
  drawnOn: string;
};

export type TrackingGroup = {
  group: MetricGroup;
  label: string;
  /** The group's count, with its note where it has one (*4 · as they happen*). */
  count: string;
  rows: TrackingRow[];
};

/** One metric's row, its state by the one rule. */
export function trackingRowOf(
  row: MetricLatestRow,
  catalog: AnalyticsCatalogRead,
  now: number,
  timeZone?: string,
): TrackingRow {
  const spec = METRIC_SPECS[row.metric];
  const writer = METRIC_HOME[row.metric].writer;
  const state = metricFreshness(row, catalog.lastRollup, now);
  return {
    metric: row.metric,
    label: spec.label,
    description: spec.description,
    writtenBy: T.WRITER_WORDS[writer],
    writerDetail: writerDetail(writer),
    last: lastWrittenWords(row, timeZone),
    newest: newestLine(row.metric, row.digest),
    state,
    stateWord: T.STATE_WORDS[state],
    stateLine: T.STATE_LINES[state],
    tone: toneOf(state),
    drawnOn: drawnOnWords(row.metric),
  };
}

/**
 * **The table's groups** in the board's order (core's `METRIC_GROUPS`), each its metrics in
 * `catalog`'s order (core's `METRICS`), each with its count. A group with no metric isn't drawn.
 */
export function trackingGroupsOf(
  catalog: AnalyticsCatalogRead,
  now: number,
  timeZone?: string,
): TrackingGroup[] {
  return METRIC_GROUPS.map((group) => {
    const rows = catalog.metrics
      .filter((m) => METRIC_HOME[m.metric].group === group)
      .map((m) => trackingRowOf(m, catalog, now, timeZone));
    const note = T.GROUP_NOTE[group];
    const count = rows.length.toLocaleString('en-US');
    return {
      group,
      label: T.GROUP_WORDS[group],
      count: note === undefined ? count : `${count} · ${note}`,
      rows,
    };
  }).filter((g) => g.rows.length > 0);
}

/**
 * **The head line**: each amber count there is one of (stale, partial, not recorded, failed — the
 * page's own words, as its list row says them), then the quiet *never written*; with no amber and
 * something written, *Everything written on time* — never a word that says the numbers are right,
 * only written.
 */
export function trackingHeadOf(catalog: AnalyticsCatalogRead, now: number): TonedPart[] {
  const c = freshnessCountsOf(catalog, now);
  const amber: TonedPart[] = [
    ...(c.stale > 0 ? [{ text: A.staleCount(c.stale), tone: 'warn' as const }] : []),
    ...(c.partial > 0 ? [{ text: A.partialCount(c.partial), tone: 'warn' as const }] : []),
    ...(c.notRecorded > 0
      ? [{ text: A.notRecordedCount(c.notRecorded), tone: 'warn' as const }]
      : []),
    ...(c.failed > 0 ? [{ text: A.failedCount(c.failed), tone: 'warn' as const }] : []),
  ];
  const never = c.never > 0 ? [{ text: T.neverCount(c.never), tone: null }] : [];
  // *Everything written on time* only when something was written: never over 43 never written.
  const calm = c.fresh > 0 ? [{ text: T.ALL_ON_TIME, tone: null }] : [];
  return [...(amber.length > 0 ? amber : calm), ...never];
}

// ── A metric's 14 days ──────────────────────────────────────────────────────────────────────────

/** One UTC day of a metric's 14: its number, or a gap the day had no row. */
export type TrendDay = {
  date: string;
  /** The day's words (*Wed 14 Oct*). */
  day: string;
  kind: 'written' | 'notWritten' | 'notRecorded';
  /** The number a bar draws (a scalar, or a total), or `null`. */
  value: number | null;
  /** The day's figure in words (a floor when short; *not written*, *not recorded*). */
  figure: string;
  /** The bar's height against the 14's largest, 0–1. */
  height: number;
};

/**
 * **The 14 UTC days ending with `endAt`'s**, oldest first: each day's number from its row (a scalar,
 * else its total), a day with no row a gap said as *not written* (never a zero), a row saved with
 * no number *not recorded*, a row with no one-line figure (coverage by state) said so with no bar.
 * Bars are against the largest of the 14.
 */
export function trendDaysOf(read: AnalyticsTrendRead, endAt: number): TrendDay[] {
  const byDate = new Map(read.days.map((d) => [d.date, d]));
  const days = metricDayRange(endAt, METRIC_TREND_DAYS).map((date) => {
    const row = byDate.get(date);
    if (row === undefined) {
      return { date, kind: 'notWritten' as const, value: null, figure: T.NOT_WRITTEN };
    }
    if (row.digest.notRecorded) {
      return { date, kind: 'notRecorded' as const, value: null, figure: T.dayNotRecorded };
    }
    const value = row.digest.scalar ?? row.digest.total;
    // A row with no one-line figure (a record of mixed counts) is written, but draws no bar.
    const words =
      value === null
        ? T.NO_FIGURE
        : row.digest.scalar !== null
          ? scalarWords(read.metric, value)
          : figure(value);
    return {
      date,
      kind: 'written' as const,
      value,
      figure: row.digest.capped && value !== null ? T.atLeast(words) : words,
    };
  });
  const max = Math.max(0, ...days.map((d) => d.value ?? 0));
  return days.map((d) => ({
    ...d,
    day: utcDayWords(d.date),
    height: d.value === null || max <= 0 ? 0 : Math.max(0, d.value) / max,
  }));
}

// ── The 3DHP catalog's releases ─────────────────────────────────────────────────────────────────

export type CatalogSide = {
  total: number | null;
  derived: number | null;
  share: number | null;
  /** The bodies the measure labeled NHD fallbacks (its `nhdFallback`): never total less derived, which
   *  would count the bodies it couldn't label as NHD's too. */
  nhd: number | null;
};

/** One measured release, as numbers and its release's name (*FY26*). */
export type CatalogRelease = {
  date: string;
  day: string;
  release: string | null;
  archive: CatalogSide;
  live: CatalogSide;
};

const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const obj = (x: unknown): Record<string, unknown> | null =>
  typeof x === 'object' && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : null;
/** A release's name only when it reads as one (*FY26*, *2026-Q3*): nothing else is drawn. */
const RELEASE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,15}$/;

function sideOf(raw: unknown): CatalogSide {
  const s = obj(raw);
  return {
    total: num(s?.total),
    derived: num(s?.elevationDerived),
    share: num(s?.share),
    nhd: num(s?.nhdFallback),
  };
}

/**
 * **The catalog's releases, newest first**, from `analytics.catalogHistory` (oldest first, one row a
 * release): our corpus's elevation-derived bodies of its total and their share (the row's own
 * number first), the live service's, and the release's name. Numbers only; a field of the wrong
 * shape reads as not given, never guessed.
 */
export function catalogReleasesOf(history: CatalogHistoryRead): CatalogRelease[] {
  return [...history].reverse().map((row) => {
    const meta = obj(row.meta);
    const archive = sideOf(meta?.archive);
    const release = typeof meta?.release === 'string' ? meta.release.trim() : '';
    return {
      date: row.date,
      day: utcDayWords(row.date),
      release: RELEASE.test(release) ? release : null,
      archive: { ...archive, share: num(row.scalar) ?? archive.share },
      live: sideOf(meta?.live),
    };
  });
}

/** A side's words in the releases table: *0 of 274,994 · 0 %*, or the share alone, or a dash. */
export function sideWords(side: CatalogSide): string {
  if (side.share === null) return T.NONE;
  const share = percentWords(side.share);
  if (side.derived === null || side.total === null) return T.shareOnly(share);
  return T.ofShare(figure(side.derived), figure(side.total), share);
}
