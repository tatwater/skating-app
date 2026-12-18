/**
 * **The refreshed tables dev's own jobs write** (B07 §5), each with the crons that add or remove its
 * rows. A refresh counts each table right after its import; a count that moved since is explained
 * as dev's own jobs only for a table here, and only while one of its crons runs on this deployment
 * (its `runsOn` mark in `cronJobs.ts`: a `production` cron runs on dev only while dev writes the
 * shared data, before the cutover). Any other difference reads as needing a look
 * (`reviewRefreshCounts` in core).
 *
 * Only rows added or removed move a count, so a cron that only patches rows isn't listed.
 * `devJobTables.test.ts` holds every table to the refresh set and every cron to the registry.
 */

import { cronJobRunsHere } from '../cronJobs';
import type { DeploymentEnv } from './deployment';

const GEOMETRY = [
  'compute body geometry facts',
  'retry parked body geometry',
  'repair body geometry drift',
  'find bodies missing geometry',
] as const;
const LIBRARY = [
  'drain the bodies library queue',
  'turn the bodies library season',
  'repair bodies library drift',
] as const;
const IMAGERY = ['poll for new satellite imagery', 'pump live satellite imagery'] as const;
const WEATHER_ARCHIVE = [
  'append daily weather archive',
  'append daily bay weather archive',
  'repair weather archive gaps',
] as const;

export const DEV_JOB_TABLES: Readonly<Record<string, readonly string[]>> = {
  bodyGeoFacts: GEOMETRY,
  bodyGeoLinks: GEOMETRY,
  bodyGeoMarkQueue: GEOMETRY,
  bodyGeoPins: GEOMETRY,
  bodyLibraryCounts: LIBRARY,
  bodyLibraryQueue: LIBRARY,
  bodyLibraryRows: LIBRARY,
  bodyNameKeys: LIBRARY,
  bodyWeatherCells: ['reconcile weather cell registry'],
  corpusTaskCounts: ['repair corpus tasks drift'],
  corpusTaskJobRuns: ['repair corpus tasks drift'],
  corpusTasks: ['repair corpus tasks drift'],
  imageryAttempts: IMAGERY,
  imageryCounts: IMAGERY,
  imageryFrames: IMAGERY,
  imageryGranules: IMAGERY,
  imageryIngestSeasons: ['watch for the imagery season to open'],
  imageryUnreadable: ['rebuild the live imagery index'],
  importRuns: ['demote inactive bodies at the rollover'],
  rolloverDormantPages: ['demote inactive bodies at the rollover'],
  seasonWatchSeries: ['watch for the imagery season to open'],
  weatherAlerts: ['refresh nws alerts'],
  weatherCache: ['refresh hazard weather', 'prune weather cache'],
  weatherCellDigests: WEATHER_ARCHIVE,
  weatherCellSyncs: ['reconcile weather cell registry'],
  weatherCells: ['reconcile weather cell registry'],
  weatherDays: WEATHER_ARCHIVE,
  weatherForecastCache: ['prune forecast cache'],
  weatherHours: WEATHER_ARCHIVE,
};

/** Whether a job of this deployment's own writes `table`: one of its crons runs here. */
export function devJobsWrite(table: string, env: DeploymentEnv = process.env): boolean {
  const crons = Object.hasOwn(DEV_JOB_TABLES, table) ? DEV_JOB_TABLES[table] : undefined;
  return (crons ?? []).some((name) => cronJobRunsHere(name, env));
}
