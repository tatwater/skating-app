import type { RefreshAvailable, RefreshRun } from './refreshModel';

/**
 * Story and test fixtures for the Refresh page: made-up runs and counts, never measured. Only
 * stories and tests reach this file (`fixturesStayInStories.test.ts`).
 */

/** 17 Dec 2026, 14:00 in Chicago. */
export const NOW = Date.UTC(2026, 11, 17, 20, 0);
export const ZONE = 'America/Chicago';
const MIN = 60_000;

/** The refresh set's names, as dev lists them. */
const TABLES = [
  'adminAreaCells',
  'adminAreaOutlines',
  'adminAreas',
  'bathymetryCoverage',
  'bodyFeatures',
  'bodyGeoLinks',
  'bodyLandmarks',
  'bodyLibraryRows',
  'corpusPlaceNames',
  'corpusTasks',
  'imageryFrames',
  'imageryGranules',
  'parkingAreas',
  'putIns',
  'regionStats',
  'seasonWatchSeries',
  'waterBodies',
  'waterBodyCells',
  'waterBodyOutlines',
  'weatherCells',
  'weatherDays',
  'weatherHours',
];

/** A made-up count for `table`, steady from story to story. */
const rows = (table: string, bump = 0) =>
  [...table].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 90_000, 7) + 120 + bump;

/**
 * Each table counted before; what the copy wrote and `after` for the tables the import reached (all,
 * by default). `moved` names tables whose count changed in the moments after the import; the run's
 * `devJobs` and `unexplained` say whose.
 */
export function tableCounts(reached = TABLES.length, moved: readonly string[] = []) {
  return TABLES.map((table, i) => {
    const before = rows(table);
    // A few tables moved on production since the last refresh; most didn't.
    const imported = i % 4 === 0 ? rows(table, 37 + i) : i % 7 === 3 ? before - 12 : before;
    const after = moved.includes(table) ? imported - 3 : imported;
    return i < reached ? { table, before, imported, after } : { table, before };
  });
}

const base = {
  id: 'k17refreshrun0001' as RefreshRun['id'],
  requestedBy: 'Teagan Atwater',
  githubRunUrl: 'https://github.com/tatwater/skating-app/actions/runs/14412345678',
};

export const SUCCEEDED: RefreshRun = {
  ...base,
  state: 'succeeded',
  step: 'rebuilding',
  requestedAt: NOW - 52 * MIN,
  updatedAt: NOW - 9 * MIN,
  finishedAt: NOW - 9 * MIN,
  tables: tableCounts(),
  seed: 'refiled',
};

/** Done, with two tables dev's own jobs changed right after the import. */
export const SUCCEEDED_MOVED: RefreshRun = {
  ...SUCCEEDED,
  tables: tableCounts(TABLES.length, ['bodyGeoLinks', 'weatherHours']),
  devJobs: ['bodyGeoLinks', 'weatherHours'],
  unexplained: [],
};

/**
 * Finished, but needing a look: one table dev's jobs moved, and two whose change no job of dev's
 * explains.
 */
export const SUCCEEDED_LOOK: RefreshRun = {
  ...SUCCEEDED,
  tables: tableCounts(TABLES.length, ['bodyGeoLinks', 'putIns', 'regionStats']),
  devJobs: ['bodyGeoLinks'],
  unexplained: ['putIns', 'regionStats'],
};

export const RUNNING: RefreshRun = {
  ...base,
  state: 'running',
  step: 'importing',
  requestedAt: NOW - 14 * MIN,
  updatedAt: NOW - 2 * MIN,
  tables: tableCounts(0),
};

export const FAILED_CLEARING: RefreshRun = {
  ...base,
  state: 'failed',
  step: 'clearing',
  requestedAt: NOW - 40 * MIN,
  updatedAt: NOW - 31 * MIN,
  finishedAt: NOW - 31 * MIN,
  tables: tableCounts(0),
};

export const FAILED_IMPORTING: RefreshRun = {
  ...base,
  state: 'failed',
  step: 'importing',
  requestedAt: NOW - 40 * MIN,
  updatedAt: NOW - 21 * MIN,
  finishedAt: NOW - 21 * MIN,
  tables: tableCounts(9),
};

/** Pressed a minute ago, and GitHub turned the token down: it has lapsed. */
export const TOKEN_REFUSED: RefreshRun = {
  id: base.id,
  requestedBy: 'Sam Rivera',
  state: 'failed',
  step: 'starting',
  requestedAt: NOW - MIN,
  updatedAt: NOW - MIN,
  finishedAt: NOW - MIN,
  tables: tableCounts(0).map(({ table }) => ({ table })),
  refusal: 'token',
};

/** Pressed twenty minutes ago and never picked up: GitHub didn't start it. */
export const NOT_STARTED: RefreshRun = {
  id: base.id,
  requestedBy: 'Sam Rivera',
  state: 'requested',
  requestedAt: NOW - 20 * MIN,
  updatedAt: NOW - 20 * MIN,
  tables: tableCounts(0).map(({ table }) => ({ table })),
};

export const status = (over: Partial<RefreshAvailable> = {}): RefreshAvailable => ({
  available: true,
  configured: true,
  refilesSeed: true,
  run: SUCCEEDED,
  ...over,
});
