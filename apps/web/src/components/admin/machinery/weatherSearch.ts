import type { api } from '@skating/convex/api';
import type { FunctionReturnType } from 'convex/server';
import { ID_SHAPE } from '../reads/readArgs';

/**
 * **Machinery › Weather's place in the URL** (B01-8c-2), validated, never trusted (the route's
 * `validateSearch`):
 *
 * - **`job`**: one of the page's seven crons, by its registry name (`append daily weather archive`):
 *   the selected cron. Absent, the page selects the most urgent.
 * - **`run`**: a `cronRuns` id: that run's log opened in the detail.
 *
 * Anything else is dropped, and so is a value of the wrong shape.
 */

/** A cron the page draws, as the server's view types it (`machineryWeather.page`). */
export type WeatherJob = FunctionReturnType<
  typeof api.machineryWeather.page
>['crons'][number]['job'];

/**
 * The page's seven crons, in the registry's order (`cronJobs.WEATHER_PAGE_JOBS`, which the web can't
 * import). Typed against the server's view both ways: a name the server doesn't draw fails to compile
 * here, and so does one it draws that this list leaves out ({@link EVERY_JOB_LISTED}).
 */
export const WEATHER_JOBS = [
  'refresh hazard weather',
  'reconcile weather cell registry',
  'append daily weather archive',
  'append daily bay weather archive',
  'repair weather archive gaps',
  'watch for the imagery season to open',
  'refresh nws alerts',
] as const satisfies readonly WeatherJob[];

/** `true` only when {@link WEATHER_JOBS} lists every cron the server's view can name. */
export const EVERY_JOB_LISTED: Exclude<WeatherJob, (typeof WEATHER_JOBS)[number]> extends never
  ? true
  : false = true;

/** What the page's search holds, every default left out. */
export type WeatherSearch = { job?: WeatherJob; run?: string };

/** The cron `raw` names, or `null`. */
export function weatherJobOf(raw: unknown): WeatherJob | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  return (WEATHER_JOBS as readonly string[]).includes(text) ? (text as WeatherJob) : null;
}

/** A `cronRuns` id `raw` names, or `null`. */
export function cronRunOf(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  return ID_SHAPE.test(text) ? text : null;
}

/** The route's `validateSearch`. */
export function validateWeatherSearch(raw: Record<string, unknown>): WeatherSearch {
  const job = weatherJobOf(raw.job);
  const run = cronRunOf(raw.run);
  return { ...(job !== null && { job }), ...(run !== null && { run }) };
}

/** The page's URL for a cron (and one of its runs): the audit feed's link for a `cronJob` row. */
export function weatherHref(job: WeatherJob, run?: string): string {
  const q = new URLSearchParams({ job });
  if (run !== undefined) q.set('run', run);
  return `/admin/machinery/weather?${q.toString()}`;
}
