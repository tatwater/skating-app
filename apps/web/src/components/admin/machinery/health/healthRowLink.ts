import {
  HEALTH_FAMILY_PAGE,
  HEALTH_FAMILY_PATH,
  type HealthFamily,
  healthFamilyOf,
} from '@skating/core';

import { familyHref } from '../family/familySearch';
import type { IMAGERY_RUNS_TABS } from '../imagerySearch';
import { type WeatherJob, weatherHref } from '../weatherSearch';

/**
 * **Where a Health row goes** — kept apart from Health's model so the route's `beforeLoad` (the old
 * drawer links' redirect, `healthSearch`) reads it without pulling the page's model, its cards and
 * the kit into the app's eagerly loaded route tree. Core and the small search modules only.
 */

export type HealthRowLink =
  | { kind: 'page'; family: HealthFamily | 'onYourMachine'; to: string }
  | { kind: 'drawer'; job: string };

/** The built pages, by family: core's one table of where a family's page is (D375). */
const BUILT_PAGE: Partial<Record<HealthFamily, string>> = HEALTH_FAMILY_PATH;

/** The imagery crons, by the page's runs tab (the page's order: poll, pump, index). */
const IMAGERY_TAB_OF: Readonly<Record<string, (typeof IMAGERY_RUNS_TABS)[number]>> = {
  'poll for new satellite imagery': 'poll',
  'pump live satellite imagery': 'pump',
  'rebuild the live imagery index': 'index',
};

/**
 * A cron's link: its built page with it selected, else the runs drawer here. Built or not is core's
 * `HEALTH_FAMILY_PAGE`, the table `validateHealthSearch` reads: a built family's `?job=` is dropped
 * there, so its rows must never link the drawer (the Overview's `cronPath` answers the same way).
 */
export function rowLinkOf(job: string): HealthRowLink {
  const family = healthFamilyOf(job);
  if (family === null || HEALTH_FAMILY_PAGE[family] !== 'built') return { kind: 'drawer', job };
  if (family === 'weather') {
    return { kind: 'page', family, to: weatherHref(job as WeatherJob) };
  }
  const tab = family === 'imagery' ? IMAGERY_TAB_OF[job] : undefined;
  if (tab !== undefined) {
    return { kind: 'page', family, to: `/admin/machinery/imagery?runs=${tab}` };
  }
  // A family on the scaffold (Retention): its page with the cron selected.
  const path = BUILT_PAGE[family];
  if (path !== undefined && family !== 'imagery') {
    return { kind: 'page', family, to: familyHref(path, { job }) };
  }
  // A built family (or cron) this map doesn't know yet: its own page, never a dead drawer.
  return { kind: 'page', family, to: BUILT_PAGE[family] ?? `/admin/machinery/${family}` };
}

/** A family's page, when built. */
export const familyPageOf = (family: HealthFamily): string | null =>
  HEALTH_FAMILY_PAGE[family] === 'built' ? (BUILT_PAGE[family] ?? null) : null;
