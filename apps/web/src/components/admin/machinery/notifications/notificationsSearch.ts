import { NOTIFICATIONS_JOBS, type NotificationsJob } from '@skating/core';
import { ID_SHAPE } from '../../reads/readArgs';
import { type FamilySearch, familyHref, familySearchValidator } from '../family/familySearch';

/**
 * **Machinery › Notifications' place in the URL** (B01-8g-2), validated, never trusted (the route's
 * `validateSearch`). The family page's own (`job`, one of its three crons; `run`, a `cronRuns` id:
 * Health's `?job=` for these crons lands here, Ma105) and the page's two more:
 *
 * - `tab` — `staff` for *To staff*, `groups` for *Groups* (B08-3a); absent is *To skaters* (the
 *   flush's tick list);
 * - `mail` — a `staffEmails` id: that staff email selected on *To staff*.
 *
 * `run` on *To skaters* is the selected tick (a flush run); `job` with no `run` opens that cron's
 * runs. Anything else is dropped, and so is a value of the wrong shape.
 */
export type NotificationsTab = 'skaters' | 'staff' | 'groups';

export type NotificationsSearch = FamilySearch<NotificationsJob> & {
  tab?: 'staff' | 'groups';
  mail?: string;
};

const family = familySearchValidator(NOTIFICATIONS_JOBS);

/** The route's `validateSearch`. */
export function notificationsSearchValidator(raw: Record<string, unknown>): NotificationsSearch {
  const out: NotificationsSearch = family(raw);
  const tab = typeof raw.tab === 'string' ? raw.tab.trim() : '';
  if (tab === 'staff' || tab === 'groups') out.tab = tab;
  if (typeof raw.mail === 'string' && ID_SHAPE.test(raw.mail.trim())) out.mail = raw.mail.trim();
  return out;
}

/** The tab a search opens. */
export const tabOf = (search: NotificationsSearch): NotificationsTab => search.tab ?? 'skaters';

/** The page's URL with a search. */
export function notificationsHref(path: string, search: NotificationsSearch = {}): string {
  const base = familyHref(path, {
    ...(search.job !== undefined ? { job: search.job } : {}),
    ...(search.run !== undefined ? { run: search.run } : {}),
  });
  const extra = new URLSearchParams();
  if (search.tab !== undefined) extra.set('tab', search.tab);
  if (search.mail !== undefined) extra.set('mail', search.mail);
  const q = extra.toString();
  if (q === '') return base;
  return base.includes('?') ? `${base}&${q}` : `${base}?${q}`;
}
