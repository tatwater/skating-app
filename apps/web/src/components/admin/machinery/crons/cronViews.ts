import type { api } from '@skating/convex/api';
import type { FunctionArgs, FunctionReturnType } from 'convex/server';

/**
 * **The crons' reads, as the cron pieces hold them** — derived from the published functions
 * (`packages/convex/convex/machineryCrons.ts`, a contract), so the card, the strip and the drawer
 * can't drift from what the server returns.
 */

/** `machineryCrons.jobs`: one cron's card — its schedule, its verdict and the verdict's inputs. */
export type CronJobView = FunctionReturnType<typeof api.machineryCrons.jobs>[number];

/** A cron's last run, as its card reads it. */
export type CronLastRun = CronJobView['lastRun'];

/** `machineryCrons.work`: what a cron has failing or parked, and why. */
export type CronWorkView = FunctionReturnType<typeof api.machineryCrons.work>[number];
/** Pieces of a cron's work that fail the same way. */
export type CronWorkGroup = CronWorkView['groups'][number];

/** `machineryCrons.strip`: a cron's ticks over a range, oldest first. */
export type CronStripView = FunctionReturnType<typeof api.machineryCrons.strip>;
/** One tick: when, its outcome's code (core's `CRON_TICK_CODES`), and how long (`null`: a mutation job). */
export type CronTickView = CronStripView['ticks'][number];

/** `machineryCrons.runsPage`: a page of a cron's runs, newest first. */
export type CronRunsPage = FunctionReturnType<typeof api.machineryCrons.runsPage>;
export type CronRunsArgs = FunctionArgs<typeof api.machineryCrons.runsPage>;
/** One run: a tick that did work or failed. */
export type CronRunView = CronRunsPage['page'][number];
/** The runs list's read filter: every run, or the failed ones. */
export type CronRunsFilter = CronRunsArgs['filter'];

/**
 * `machineryWeather.page`: a weather cron's last run, whole — a runs-list row with its chain and its
 * failures by cause (`WeatherRunView`, the contract the server widens every run view to).
 */
export type WeatherRunView = NonNullable<
  FunctionReturnType<typeof api.machineryWeather.page>['crons'][number]['lastRun']
>;
/** A chained run's progress (D349): `open` branches still running (0 = closed), its steps so far. */
export type RunChainView = NonNullable<WeatherRunView['chain']>;
/** One cause's tally on a run: a count, and the first sample (redacted on the server). */
export type CronCauseTallyView = WeatherRunView['causes'][number];
/** A failure cause's name (core's `CRON_FAILURE_CAUSES`). */
export type CronCauseName = CronCauseTallyView['cause'];

/**
 * **A row of the runs list, as the cron pieces draw it**: a run with its chain and causes, which
 * every run view carries since B01-8c-2 (`chain: null` is a run that isn't chained, `causes: []` a
 * run that counted no failure).
 */
export type CronRunRow = CronRunView;

/** `machineryCrons.runLog`: a page of one run's lines, newest first. */
export type CronRunLogPage = FunctionReturnType<typeof api.machineryCrons.runLog>;
/** One line of a run's log. */
export type CronLogLineView = CronRunLogPage['page'][number];

/** The runs list's page (the read's bound): 25. */
export const CRON_RUNS_PAGE = 25;
/** A run log's page (the read's bound): 200. */
export const CRON_LOG_PAGE = 200;
