import { ROLLOVER_JOBS, type RolloverJob } from '@skating/core';
import { ID_SHAPE } from '../../reads/readArgs';
import { type FamilySearch, familyHref, familySearchValidator } from '../family/familySearch';

/**
 * **Machinery › Rollovers' place in the URL** (B01-8h-2), validated, never trusted (the route's
 * `validateSearch`). The family page's own (`job`, one of its two crons; `run`, a `cronRuns` id: the
 * runs drawer opened on that cron, and that run's log — Health's `?job=` for these crons lands here
 * once the page is built, Ma105) and three more:
 *
 * - `season` — the season a row of *By season* rolls into (`2027` is *Into 2027–28*): its detail;
 * - `walk` — an `importRuns` id: a *By hand* row (a dry run, a standing seed) selected;
 * - `page` — which stored page of the selected walk's going-dormant list is shown (0 the first).
 *
 * What the list selects ({@link selectionOf}): a *By hand* walk when `walk` is set (it wins), else
 * the asked season, else the coming July's (the list's first row and its default). `job` never
 * changes the selection: it opens the runs drawer over it. Anything else is dropped, and so is a
 * value of the wrong shape (a season outside {@link SEASON_MIN}–{@link SEASON_MAX}, a page that isn't
 * a whole number from 0).
 */
export type RolloversSearch = FamilySearch<RolloverJob> & {
  season?: number;
  walk?: string;
  page?: number;
};

export type RolloversSelection =
  | { kind: 'season'; season: number }
  | { kind: 'walk'; runId: string };

/** The seasons a link may name: the app's first winters to well past any July this page will see. */
export const SEASON_MIN = 2020;
export const SEASON_MAX = 2100;

const family = familySearchValidator(ROLLOVER_JOBS);

/** A whole number from a search value (a number, or a string of digits), or `undefined`. */
function wholeOf(raw: unknown): number | undefined {
  const n =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && /^\d+$/.test(raw.trim())
        ? Number(raw)
        : NaN;
  return Number.isSafeInteger(n) && n >= 0 ? n : undefined;
}

/** The route's `validateSearch`. */
export function rolloversSearchValidator(raw: Record<string, unknown>): RolloversSearch {
  const out: RolloversSearch = family(raw);
  const season = wholeOf(raw.season);
  if (season !== undefined && season >= SEASON_MIN && season <= SEASON_MAX) out.season = season;
  if (typeof raw.walk === 'string' && ID_SHAPE.test(raw.walk.trim())) out.walk = raw.walk.trim();
  const page = wholeOf(raw.page);
  if (page !== undefined) out.page = page;
  return out;
}

/** What a search selects in the list; `next` is the coming July's season (core's `rolloverCountdown`). */
export function selectionOf(search: RolloversSearch, next: number): RolloversSelection {
  if (search.walk !== undefined) return { kind: 'walk', runId: search.walk };
  return { kind: 'season', season: search.season ?? next };
}

/** The page's URL with a search. */
export function rolloversHref(path: string, search: RolloversSearch = {}): string {
  const base = familyHref(path, {
    ...(search.job !== undefined ? { job: search.job } : {}),
    ...(search.run !== undefined ? { run: search.run } : {}),
  });
  const extra = new URLSearchParams();
  if (search.season !== undefined) extra.set('season', String(search.season));
  if (search.walk !== undefined) extra.set('walk', search.walk);
  if (search.page !== undefined) extra.set('page', String(search.page));
  const q = extra.toString();
  if (q === '') return base;
  return base.includes('?') ? `${base}&${q}` : `${base}?${q}`;
}
