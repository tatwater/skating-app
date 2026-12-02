import { HEALTH_FAMILY_PAGE, healthFamilyOf } from '@skating/core';

import { rowLinkOf } from './health/healthRowLink';

/**
 * **Machinery › Health's place in the URL** (B01-8e-2), validated, never trusted (the route's
 * `validateSearch`):
 *
 * - **`job`**: a cron by its registry name (`retry parked notifications`) whose family has no built
 *   page of its own — the runs drawer open on it, on Health (D357: a built family's rows open their
 *   own page, never the drawer). Absent, the drawer is closed.
 *
 * Anything else is dropped, and so is a value of the wrong shape — except a `job` whose family has
 * a built page, which the route sends to that page with the cron selected (`healthRedirectOf`, Ma105),
 * so an old link to Health's drawer lands where the cron is looked after now.
 */

/** What the page's search holds, every default left out. */
export type HealthSearch = { job?: string };

/** The cron `raw` names, if its runs open in the drawer on Health; else `null`. */
export function healthDrawerJobOf(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  const family = healthFamilyOf(text);
  return family !== null && HEALTH_FAMILY_PAGE[family] !== 'built' ? text : null;
}

/** The route's `validateSearch`. */
export function validateHealthSearch(raw: Record<string, unknown>): HealthSearch {
  const job = healthDrawerJobOf(raw.job);
  return job !== null ? { job } : {};
}

/** The page's URL, with the drawer open on `job` when given. */
export function healthHref(job?: string): string {
  return job === undefined
    ? '/admin/machinery/health'
    : `/admin/machinery/health?${new URLSearchParams({ job }).toString()}`;
}

/**
 * **Where an old drawer link goes now** (Ma105): Health's `?job=` naming a cron whose family has a
 * built page is sent to that page with the cron selected (Health's own row link, `rowLinkOf`); any
 * other search stays on Health (`null`). Read from the raw query, before validation drops the job.
 */
export function healthRedirectOf(searchStr: string): string | null {
  const raw = new URLSearchParams(searchStr).get('job');
  if (raw === null) return null;
  const link = rowLinkOf(raw.trim());
  return link.kind === 'page' ? link.to : null;
}
