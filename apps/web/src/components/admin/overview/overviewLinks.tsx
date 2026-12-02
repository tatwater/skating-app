import {
  HEALTH_FAMILY_PAGE,
  healthFamilyOf,
  healthFamilyPathOf,
  type PeopleLane,
  type RunListing,
} from '@skating/core';
import { createContext, type ReactElement, type ReactNode, useContext } from 'react';

import { familyHref } from '../machinery/family/familySearch';
import { healthHref } from '../machinery/healthSearch';
import type { ImageryRunsTab } from '../machinery/imagerySearch';
import { weatherHref, weatherJobOf } from '../machinery/weatherSearch';
import type { CorpusTask, InboxLane } from './overviewData';

/**
 * Where a Home block can send the operator. Routing is the integrator's: the page is handed a
 * `linkTo` that turns a target into the router's link element (`<Link to=… search=… />`), and every
 * link on Home renders through it. Without one, a plain `<a>` to the console's documented route.
 */
export type OverviewTarget =
  | { kind: 'inbox'; lane?: InboxLane }
  /**
   * A Corpus row; `lane` and `tab` place it past the task's own lane (the Pre-Season Pass's row opens
   * the pass's first lane with an open task, or once done its decisions: B01-7d).
   */
  | { kind: 'corpus'; task?: CorpusTask; lane?: string; tab?: string }
  /**
   * Machinery; with `run`, that run's page on the Machinery page it lists on (`listedIn`; Corpus
   * when absent or `null`: the card's import row, a campaign's pass).
   */
  | { kind: 'machinery'; run?: string; listedIn?: RunListing | null }
  /**
   * One cron, by its registry name, where it is looked after (Ma96): its family's own page where that
   * page is built (Weather with the cron selected, Imagery with its runs open), else Health with the
   * runs drawer open on it.
   */
  | { kind: 'cron'; job: string }
  | { kind: 'people'; list?: 'staff' | 'new' | 'suspended' | 'banned' | 'leaving' }
  | { kind: 'ledger' }
  | { kind: 'body'; id: string }
  | { kind: 'audit'; type: string; id: string };

/** Turns a target into the element a link renders as (its props and children are merged in). */
export type LinkTo = (to: OverviewTarget) => ReactElement;

/** Home's People lists, as People's lanes name them. */
export const PEOPLE_LANE_OF: Readonly<
  Record<NonNullable<Extract<OverviewTarget, { kind: 'people' }>['list']>, PeopleLane>
> = {
  staff: 'staff',
  new: 'newest',
  suspended: 'suspended',
  banned: 'banned',
  leaving: 'leaving',
};

/**
 * Each Corpus task's lane in the Corpus mode's URL (`?lane=`), as the phase plan names them; `null`
 * for a row that isn't a lane (the enrichment row, its own view). The pass's row opens its first lane
 * unless the row names another.
 * The route keeps a lane only once it is built: an unbuilt one lands on the library's default.
 */
export const CORPUS_LANE_OF: Readonly<Record<CorpusTask, string | null>> = {
  duplicates: 'duplicates',
  nameConflicts: 'name-conflicts',
  classConflicts: 'class-conflicts',
  orphanBays: 'orphan-bays',
  chordRefits: 'chord-refits',
  placeNames: 'place-names',
  // The pass's row opens its first lane (B01-7d); the row itself says which (`lane`, `tab`).
  preIcePass: 'recurrence',
  enrichment: null,
};

/**
 * The Corpus library with *Awaiting enrichment* applied (its `curation` facet): where the Overview's
 * *Awaiting enrichment* row sends the operator, as Machinery › Enrichment's *Waiting* does.
 */
export const AWAITING_ENRICHMENT_PATH = '/admin/corpus?curation=enrichment';

/**
 * Machinery's page for a run (`?run=` on the page it lists on: Enrichment for an enrichment run,
 * Summer aerial for an aerial stage row (B05-3), Corpus for a corpus run, a campaign's own pass (`null`) and a run whose listing the caller doesn't
 * know), or Health (B01-8e-2: the mode's landing page, where the card's *Health* link goes). One
 * answer for both link maps, so they can't disagree.
 */
export function machineryPath(run?: string, listedIn?: RunListing | null): string {
  if (run === undefined) return '/admin/machinery/health';
  // Summer aerial (B05-3): its page opens the build a stage row belongs to (`?run=`).
  const page = listedIn === 'enrichment' || listedIn === 'aerial' ? listedIn : 'corpus';
  return `/admin/machinery/${page}?run=${encodeURIComponent(run)}`;
}

/** Imagery's three crons, as its page's runs drawer names its tabs (`?runs=`). */
export const IMAGERY_TAB_OF: Readonly<Record<string, ImageryRunsTab>> = {
  'poll for new satellite imagery': 'poll',
  'pump live satellite imagery': 'pump',
  'rebuild the live imagery index': 'index',
};

/**
 * Where a cron is looked after (D357): a family with a built page opens it on that cron — Weather's
 * row selected, Imagery's runs drawer on its tab — and every other cron opens the runs drawer on
 * Health (`healthHref`; the Machinery family's own two included, Health being their page). A name no
 * family holds (a cron since removed) lands on Health, drawer closed. One answer for both link maps.
 */
export function cronPath(job: string): string {
  const family = healthFamilyOf(job);
  if (family === null) return healthHref();
  if (HEALTH_FAMILY_PAGE[family] === 'built') {
    const weather = weatherJobOf(job);
    if (weather !== null) return weatherHref(weather);
    const tab = IMAGERY_TAB_OF[job];
    if (tab !== undefined) return `/admin/machinery/imagery?runs=${tab}`;
    // A family on the scaffold (Retention): its page with the cron selected.
    const path = healthFamilyPathOf(family);
    if (path !== null && family !== 'imagery') return familyHref(path, { job });
    // A built family whose page this map doesn't know yet: its own page, never a dead drawer.
    return `/admin/machinery/${family}`;
  }
  return healthHref(job);
}

/** The console's routes (the phase plan's table), for a page that isn't handed a router. */
export function overviewHref(to: OverviewTarget): string {
  switch (to.kind) {
    case 'inbox':
      return to.lane ? `/admin/inbox?lane=${to.lane}` : '/admin/inbox';
    case 'corpus': {
      if (to.lane === undefined && to.task === 'enrichment') return AWAITING_ENRICHMENT_PATH;
      const lane = to.lane ?? (to.task ? CORPUS_LANE_OF[to.task] : null);
      if (lane === null) return '/admin/corpus';
      return `/admin/corpus?lane=${lane}${to.tab === undefined ? '' : `&tab=${to.tab}`}`;
    }
    case 'machinery':
      return machineryPath(to.run, to.listedIn);
    case 'cron':
      return cronPath(to.job);
    case 'people':
      return to.list ? `/admin/people?lane=${PEOPLE_LANE_OF[to.list]}` : '/admin/people';
    case 'ledger':
      return '/admin/machinery/ledger';
    case 'body':
      return `/admin/body/${encodeURIComponent(to.id)}`;
    case 'audit':
      return auditHref(to.type, to.id);
  }
}

/** A feed row's target: the page that holds its history. */
function auditHref(type: string, id: string): string {
  const enc = encodeURIComponent(id);
  switch (type) {
    case 'waterbody':
      return `/admin/body/${enc}`;
    case 'user':
      return `/admin/people/${enc}`;
    case 'report':
    case 'post':
    case 'comment':
    case 'photo':
      return `/admin/reports?item=${enc}`;
    default:
      return `/admin/inbox?item=${enc}`;
  }
}

// A template: the link's content and look are cloned into it by whatever renders through it.
// biome-ignore lint/a11y/useAnchorContent: the content is cloned in
const defaultLinkTo: LinkTo = (to) => <a href={overviewHref(to)} />;

const LinkContext = createContext<LinkTo>(defaultLinkTo);

/** Hands every link under it the page's router. */
export function OverviewLinkProvider({
  linkTo,
  children,
}: {
  linkTo?: LinkTo | undefined;
  children: ReactNode;
}) {
  return <LinkContext.Provider value={linkTo ?? defaultLinkTo}>{children}</LinkContext.Provider>;
}

/** The element a target renders as, through the page's router. */
export function useLinkTo(): LinkTo {
  return useContext(LinkContext);
}
