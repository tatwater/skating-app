import { ID_SHAPE } from '../../reads/readArgs';

/**
 * **A family page's place in the URL** (B01-8g, D373), validated, never trusted (the route's
 * `validateSearch`): `job`, one of the family's crons by registry name (the selected cron; absent, the
 * most urgent); `run`, a `cronRuns` id (that run's log opened). Anything else is dropped, and so is a
 * value of the wrong shape. Health's `?job=` for a built family's cron lands here (Ma105).
 */

export type FamilySearch<Job extends string = string> = { job?: Job; run?: string };

/** The route's `validateSearch`, for a family whose crons are `jobs`. */
export function familySearchValidator<Job extends string>(jobs: readonly Job[]) {
  return (raw: Record<string, unknown>): FamilySearch<Job> => {
    const out: FamilySearch<Job> = {};
    if (typeof raw.job === 'string') {
      const job = raw.job.trim();
      if ((jobs as readonly string[]).includes(job)) out.job = job as Job;
    }
    if (typeof raw.run === 'string' && ID_SHAPE.test(raw.run.trim())) out.run = raw.run.trim();
    return out;
  };
}

/** A family page's URL with a cron (and a run) selected. */
export function familyHref(path: string, search: FamilySearch = {}): string {
  const params = new URLSearchParams();
  if (search.job !== undefined) params.set('job', search.job);
  if (search.run !== undefined) params.set('run', search.run);
  const q = params.toString();
  return q === '' ? path : `${path}?${q}`;
}
