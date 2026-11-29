import { HEALTH_FAMILY_PAGE, healthFamilyOf } from '@skating/core';

/**
 * **Machinery › Health's place in the URL** (B01-8e-2), validated, never trusted (the route's
 * `validateSearch`):
 *
 * - **`job`**: a cron by its registry name (`retry parked notifications`) whose family has no built
 *   page of its own — the runs drawer open on it, on Health (D357: a built family's rows open their
 *   own page, never the drawer). Absent, the drawer is closed.
 *
 * Anything else is dropped, and so is a value of the wrong shape.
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
