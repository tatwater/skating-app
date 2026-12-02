import type { api } from '@skating/convex/api';
import type {
  CronSchedule,
  FamilyCronGroup,
  FamilyTotals,
  HealthFamily,
  HealthVerdict,
} from '@skating/core';
import type { FunctionReturnType } from 'convex/server';
import type { ReactNode } from 'react';
import type { HealthRunnableJob } from '../machineryTypes';

/**
 * **The cron-family page scaffold's contract** (B01-8g, D373): what a family page (Retention in
 * 8g-1, Notifications in 8g-2, and every family page after them) hands the scaffold, and what the
 * scaffold draws from it. The seams land these shapes; W-A builds the scaffold against them and W-B
 * the Retention page on it. Nothing here is Retention's: a family's own words, groups, sub-lines,
 * stats and sections come in through {@link FamilyPageSpec}.
 *
 * The scaffold's reads (W-A's `useFamilyPage`): the console's one Health summary (already held per
 * tab: every cron's verdict, schedule, last run and work), `machineryFamily.days` (day-keyed) and
 * `machineryFamily.today` (paced at ten minutes, `usePacedRead`). A read failure is a toast, never
 * inline (D268); no dollars, no D-numbers on screen; nothing here says or implies anything about ice
 * (D3).
 */

/** `machineryFamily.days`, as the server types it. */
export type FamilyDaysRead = FunctionReturnType<typeof api.machineryFamily.days>;
/** `machineryFamily.today`, as the server types it. */
export type FamilyTodayRead = FunctionReturnType<typeof api.machineryFamily.today>;
/** One cron of the console's Health summary (`machineryHealth.summary`'s `crons`). */
export type FamilySummaryCron = FunctionReturnType<
  typeof api.machineryHealth.summary
>['crons'][number];

/**
 * **What a cron's action bar draws** — the founder's R1 for Retention: none of its crons can be
 * pressed, so each says *Runs on schedule only* with the reason as its tooltip. A family that has a
 * press (8g-2's *Send a test to me*, Health's six) names it; the scaffold draws a refusal the server
 * gives as a toast.
 */
export type FamilyAction =
  | { kind: 'scheduleOnly'; reason: string }
  | { kind: 'runNow'; job: HealthRunnableJob; label: string }
  | { kind: 'custom'; render: () => ReactNode };

/** What a family's own hooks see of one cron when the scaffold asks them for words. */
export type FamilyCronContext = {
  cron: FamilySummaryCron;
  /** The verdict re-read on the browser's clock (core's `healthState`). */
  verdict: HealthVerdict;
  schedule: CronSchedule;
  /** The last 7 days' and the last 30 days' totals (core's `familyTotalsOf`). */
  week: FamilyTotals;
  month: FamilyTotals;
  now: number;
  timeZone?: string;
};

/**
 * **A family page, as it hands itself to the scaffold.** Generic over its crons' names so a typo is
 * a compile error.
 */
export type FamilyPageSpec<Job extends string = string> = {
  family: HealthFamily;
  /** The page's head (*Retention*) and its kicker (*13 crons · on Convex*). */
  title: string;
  kicker: (crons: number) => string;
  /** The list pane's sections, board order; each title is the family's words. */
  groups: readonly (FamilyCronGroup<Job> & { title: string })[];
  /** A row's sub-line after its schedule (*1 this week*, *none due*), or `null` for none. */
  subLineOf?: (job: Job, at: FamilyCronContext) => string | null;
  /** Which count a row's week of bars draws (its spec's main change: `deleted`, `expired`). */
  barCountOf: (job: Job) => string;
  /** The detail's stat tiles beyond the scaffold's own (*Last run*, *Last 30 days*). */
  statsOf?: (job: Job, at: FamilyCronContext) => ReactNode;
  /** Sections the detail draws above the runs (Retention's *Account deletions*). */
  sectionsOf?: (job: Job, at: FamilyCronContext) => ReactNode;
  /** The runs table's columns from a run's counts (`CronRunsPane`'s `columnsOf`). */
  runColumnsOf?: (job: Job) => readonly { key: string; label: string }[];
  actionOf: (job: Job) => FamilyAction;
  /** Content above the list pane and detail, under the head (Retention's ruler). */
  band?: ReactNode;
};

/** One row of the list pane, as the scaffold draws it. */
export type FamilyCronRowView = {
  job: string;
  title: string;
  verdict: HealthVerdict;
  /** Schedule words, then the family's sub-line. */
  sub: string;
  /** The right column: the last run's age while all is well, else the verdict's word. */
  when: string;
  /** A week of bars, oldest first, each day's count of the row's bar count. */
  bars: readonly { day: number; value: number; tone: 'ok' | 'amber' | 'red' | 'none' }[];
};

/** A section of the list pane. */
export type FamilyCronGroupView = { id: string; title: string; rows: readonly FamilyCronRowView[] };
