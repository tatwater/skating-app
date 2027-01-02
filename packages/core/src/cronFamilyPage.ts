/**
 * **A cron family's page, and what its crons say they changed** (B01-8g, D375, D376).
 *
 * Every family is a Machinery page (D357). The family pages after Weather and Imagery share one
 * scaffold: the family's crons grouped as their board groups them, each row's state from Health's one
 * summary read (`healthState`, D356), a week of bars and the last 30 days' totals from the day rollup,
 * and a detail with the cron's runs. This module holds the parts the server and the web must agree on:
 *
 * - **Where a family's page is** ({@link HEALTH_FAMILY_PATH}): the one table the sidebar, Health's row
 *   links and the Overview's `cronPath` read. A family is drawn as built only where
 *   `HEALTH_FAMILY_PAGE` says `built`, and every built family has a path here (a test holds it).
 * - **What a cron reports** ({@link CronCountSpec}): the counts it returns, and which of them mean it
 *   **changed something** — the founder's rule for *worked* (2026-11-30): a tick is a run (a
 *   `cronRuns` row) only when it changed something, never because it looked at a row.
 *   {@link cronReportOf} is the one place a family cron builds its report, so the rule can't be read
 *   two ways.
 * - **The totals window** ({@link FAMILY_TOTAL_DAYS}): the founder's ruling (2026-11-30): a family
 *   page's totals are the last 30 days, never a season.
 */

import type { CronReport } from './cronReport';
import type { HealthFamily } from './healthFamilies';

// ── Where a family's page is ───────────────────────────────────────────────────────────────────────

/**
 * **Each family's page, by path** — the families whose page is built or being built on a known path.
 * Read with `HEALTH_FAMILY_PAGE`: a path here draws no link until that table says `built` (the page
 * lands with its route, D375). Weather and Imagery predate the scaffold and keep their own pages.
 */
export const HEALTH_FAMILY_PATH: Readonly<Partial<Record<HealthFamily, string>>> = {
  weather: '/admin/machinery/weather',
  imagery: '/admin/machinery/imagery',
  retention: '/admin/machinery/retention',
  notifications: '/admin/machinery/notifications',
  analytics: '/admin/machinery/analytics',
  rollovers: '/admin/machinery/rollovers',
  privacy: '/admin/machinery/privacy',
  lists: '/admin/machinery/lists',
  people: '/admin/machinery/people',
  geometry: '/admin/machinery/geometry',
  lakeCams: '/admin/machinery/lake-cams',
};

/** A family's page path, or `null` when none is planned yet. */
export function healthFamilyPathOf(family: HealthFamily): string | null {
  return HEALTH_FAMILY_PATH[family] ?? null;
}

/**
 * A family page's sections: its crons in the board's groups and order (Retention's *Erases a user*,
 * *Deletes for good*, *Marks expired, keeps the row*). Every cron of the family is in exactly one
 * group; a test per family holds the groups to `HEALTH_FAMILY_OF`.
 */
export interface FamilyCronGroup<Job extends string = string> {
  /** A stable id (the web's words key on it). */
  id: string;
  jobs: readonly Job[];
}

// ── What a cron says it changed (D376) ───────────────────────────────────────────────────────────

/**
 * **What a family cron reports.** `keys` are every count its report carries, in the order its runs
 * table draws them; `changed` are the ones that mean the tick changed something (a row deleted,
 * patched, or a chain started that will change rows), so the tick is a run. A count outside `keys` is
 * never summed by the day rollup.
 */
export interface CronCountSpec {
  keys: readonly string[];
  changed: readonly string[];
}

/** Whether a tick's counts say it changed something (any `changed` count above zero). */
export function changedSomething(spec: CronCountSpec, counts: Readonly<Record<string, number>>) {
  return spec.changed.some((k) => (counts[k] ?? 0) > 0);
}

/**
 * **A family cron's report** (core's `CronReport`): `worked` exactly when {@link changedSomething};
 * the counts as given (only finite numbers under the spec's keys are kept). A failed report (`outcome:
 * 'failed'`) is a run whatever it changed (the recorder's rule). Jobs return `{ ...their result,
 * cronReport: cronReportOf(spec, counts) }`.
 */
export function cronReportOf(
  spec: CronCountSpec,
  counts: Readonly<Record<string, number>>,
  extra: Omit<CronReport, 'worked' | 'counts'> = {},
): CronReport {
  const kept: Record<string, number> = {};
  for (const key of spec.keys) {
    const n = counts[key];
    if (typeof n === 'number' && Number.isFinite(n)) kept[key] = n;
  }
  return { ...extra, worked: changedSomething(spec, kept), counts: kept };
}

/**
 * **What *Retry parked recurring work* reports**: the pieces it tried itself, how many went through or
 * failed again, and the people whose drive-time zones it asked a service for again (`askedAgain`: each
 * one's answer comes later). Trying is the whole job, so a run that tried anything is a run, whatever came of it.
 */
export const RECURRING_RETRY_COUNTS: CronCountSpec = {
  keys: ['tried', 'freed', 'failed', 'askedAgain'],
  changed: ['tried', 'askedAgain'],
};

// ── The totals window (the founder's ruling: the last 30 days) ──────────────────────────────────

/** Days a family page totals: the last 30, today included. */
export const FAMILY_TOTAL_DAYS = 30;
/** Days a row's bars draw: the last 7, today included. */
export const FAMILY_BAR_DAYS = 7;

/** One cron's work on one UTC day, as the rollup keeps it (`cronDays.work`) or today reads it. */
export interface FamilyDayWork {
  job: string;
  /** Ticks that changed something (the tick strip's `worked` code). */
  worked: number;
  /** Run rows summed into `counts`. */
  runs: number;
  /** The day's counts, summed over its runs, under its spec's keys only. */
  counts: Readonly<Record<string, number>>;
  /** More runs than the rollup reads in a day: `counts` is a floor. */
  capped: boolean;
}

/** A family's crons on one UTC day. */
export interface FamilyDay {
  /** The UTC midnight. */
  day: number;
  work: readonly FamilyDayWork[];
  /**
   * `false`: the rollup wrote this day before it kept work (a row from before `cronDays.work`), so
   * its empty `work` is missing history, not a recorded zero, and a total over it is a floor.
   * Absent or `true`: recorded.
   */
  recorded?: boolean;
}

/** One cron's totals over a window. */
export interface FamilyTotals {
  worked: number;
  runs: number;
  counts: Record<string, number>;
  /** A day in the window was capped, or a day is missing (not rolled up): the totals are a floor. */
  floor: boolean;
}

const DAY_MS = 86_400_000;

/**
 * **One cron's totals over the last `days` days ending with `today`** (pure): the rolled-up days
 * (`cronDays.work`) and today's live work. A day in the window the rollup hasn't written (recording
 * began later, or a rollup stopped short), or wrote before it kept work (`recorded: false`), makes
 * the totals a floor, never a silent zero; so does a capped day. `today` is the UTC midnight of the window's last day.
 */
export function familyTotalsOf(
  job: string,
  rolled: readonly FamilyDay[],
  live: FamilyDay | null,
  today: number,
  days: number = FAMILY_TOTAL_DAYS,
): FamilyTotals {
  const from = today - (days - 1) * DAY_MS;
  const counts: Record<string, number> = {};
  let worked = 0;
  let runs = 0;
  let floor = false;
  const seen = new Set<number>();
  const add = (d: FamilyDay) => {
    if (d.day < from || d.day > today || seen.has(d.day)) return;
    seen.add(d.day);
    if (d.recorded === false) {
      floor = true;
      return;
    }
    const w = d.work.find((x) => x.job === job);
    if (w === undefined) return;
    worked += w.worked;
    runs += w.runs;
    if (w.capped) floor = true;
    for (const [k, n] of Object.entries(w.counts)) counts[k] = (counts[k] ?? 0) + n;
  };
  if (live !== null) add(live);
  for (const d of rolled) add(d);
  for (let day = from; day <= today; day += DAY_MS) {
    if (!seen.has(day)) {
      floor = true;
      break;
    }
  }
  return { worked, runs, counts, floor };
}
