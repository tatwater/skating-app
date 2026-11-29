import { type Capability, patternRef, placeNameRef } from '@skating/core';

import { taskLaneById } from '../corpus/taskLanes';
import { type InboxQuery, inboxHref } from '../inbox/inboxSearch';
import { weatherHref, weatherJobOf } from '../machinery/weatherSearch';
import type { FeedTarget } from './overviewData';
import {
  CORPUS_LANE_OF,
  machineryPath,
  type OverviewTarget,
  PEOPLE_LANE_OF,
} from './overviewLinks';

/** The Inbox at a place: a lane, or one item by its source ref (`request:<id>`). */
function inboxPath(place: Partial<Pick<InboxQuery, 'lane' | 'item'>>): string {
  return inboxHref({ lane: 'all', facet: 'all', filter: null, item: null, from: null, ...place });
}

/** A body's console: the Corpus mode's page for one body. */
function bodyConsolePath(id: string): string {
  return `/admin/body/${encodeURIComponent(id)}`;
}

/**
 * Where Home's links go in the app as it stands: the old pages, until each target's mode lands
 * (the same rule as the palette, which opens a body in its Body console and a person in People).
 * Corpus's library and Body console have landed, so a body opens in its Body console; a Corpus task
 * whose lane is built opens that lane (`/admin/corpus?lane=name-conflicts`), and one not yet built
 * still opens its old page, never the library's default (D293).
 * `overviewHref` names the console's own routes; this names the pages that exist.
 *
 * Every Inbox lane lands on its lane in the Inbox; every Corpus task on the old page that does that
 * work (the old pages take no filter, so the task is the page, not a preset on it). People has landed, so its lists open as its
 * lanes and a person on their own page. `null` is a target with no page yet — the caller draws it
 * as text, never a link to a page that 404s.
 */
export function consolePathFor(to: OverviewTarget): string | null {
  switch (to.kind) {
    case 'inbox':
      // Every lane is decided in the Inbox: requests, places asked and drawn bodies since B01-5c,
      // support since B01-5f, the flag lanes (safety, access reports, content flags) since B01-5e —
      // each old page redirects there.
      return inboxPath(to.lane === undefined ? {} : { lane: to.lane });
    case 'corpus': {
      // A built lane is the Corpus mode's own (B01-7a onward); the Pre-Season Pass's row names its
      // own lane and tab (B01-7d: its first lane with an open task, or once done its decisions).
      const lane = to.lane ?? (to.task === undefined ? null : CORPUS_LANE_OF[to.task]);
      if (lane !== null && taskLaneById(lane) !== null) {
        return `/admin/corpus?lane=${lane}${to.tab === undefined ? '' : `&tab=${encodeURIComponent(to.tab)}`}`;
      }
      return '/admin/water/review';
    }
    case 'machinery':
      // Machinery has landed (B01-8a): the mode opens on Corpus until Health lands; an import row
      // opens its run there. `/admin/imports` stays standing for the runs Machinery doesn't list yet.
      return machineryPath(to.run);
    case 'people':
      // People has landed: its lanes are the lists, the default (Everyone) written as no param.
      return to.list === undefined
        ? '/admin/people'
        : `/admin/people?lane=${PEOPLE_LANE_OF[to.list]}`;
    case 'body':
      // A most-reported row opens that body's Body console (the governor's ruling at B01-2).
      return bodyConsolePath(to.id);
    case 'ledger':
      // No page holds the ledger until the Cost Ledger lands; Home draws no link to it while cost is
      // unread.
      return null;
    case 'audit':
      return auditPath(to.type, to.id);
  }
}

/**
 * The Body console tab that holds a thing hung on a body, and its lit address there where the tab
 * lights one: a bay on Shape (`?lit=bay:`), a landmark on Places, a put-in, a lot or an access alert
 * on Access.
 */
function onBodyPath(type: string, id: string, bodyId: string): string {
  const body = bodyConsolePath(bodyId);
  const lit = (kind: string) => `lit=${encodeURIComponent(`${kind}:${id}`)}`;
  switch (type) {
    case 'waterBodySubArea':
      return `${body}?${lit('bay')}`;
    case 'bodyLandmark':
      return `${body}?tab=places&${lit('landmark')}`;
    default:
      return `${body}?tab=access`;
  }
}

/**
 * A feed row's target: the thing's own page where one opens it by id (a body, a person, a flag's
 * item), else the page where that kind of thing is worked — a hidden report in the Inbox's Decided
 * lane; a bay, landmark, put-in, lot or access alert in its body's console, where the read names the
 * body (`bodyId`, B01-7b) — the old water list that held them is retired. Every type the audit
 * trail writes has one; `null` for a type it doesn't write, and for a thing whose body isn't named.
 */
function auditPath(type: string, id: string, bodyId?: string): string | null {
  switch (type) {
    case 'waterbody':
      return bodyConsolePath(id);
    case 'user':
      return `/admin/people/${encodeURIComponent(id)}`;
    case 'contentFlag':
      // The flag's own item in the Inbox (`inbox.item` resolves a `flag:` ref).
      return inboxPath({ item: `flag:${id}` });
    case 'report':
    case 'post':
    case 'comment':
    case 'photo':
    case 'hazard':
      // A decision on content: the Inbox's Decided lane holds it. The Inbox can't open an item by
      // the content's own id (no `report:` ref), and Reports, which would show the content, isn't
      // built.
      return inboxPath({ lane: 'decided' });
    case 'bodyFeature':
      return '/admin/features';
    case 'hazardRecurrence':
      // A pattern suppressed or unsuppressed: the pattern in Recurrence (B01-7d, GR48) — its task
      // when it is in this season's pass, else the pattern itself.
      return `/admin/corpus?lane=recurrence&item=${encodeURIComponent(patternRef(id))}`;
    case 'waterBodyRequest':
      // The ask's own item in the Inbox (`inbox.item` resolves a `request:` ref).
      return inboxPath({ item: `request:${id}` });
    case 'supportTicket':
      // The ticket's own item in the Inbox (`inbox.item` resolves a `ticket:` ref).
      return inboxPath({ item: `ticket:${id}` });
    case 'corpusPlaceName':
      // The place name's own item in its lane (B01-7c: a place name is its own row, `placeName:`).
      return `/admin/corpus?lane=place-names&item=${encodeURIComponent(placeNameRef(id))}`;
    case 'corpusTask':
      // A pin left hidden from the Pre-Season Pass, or reopened (B01-7d): its task in Promotion
      // candidates, the only lane whose decision writes nothing on its subject.
      return `/admin/corpus?lane=promotion&item=${encodeURIComponent(id)}`;
    case 'importRun':
      // A run marked failed, waited on or asked to stop: its own page in Machinery › Corpus.
      return machineryPath(id);
    case 'imagerySeason':
      // A season's imagery started, paused, polled or retried: Machinery › Imagery (one season).
      return '/admin/machinery/imagery';
    case 'cronJob': {
      // A cron run now by a person (its id the registry name): the page that draws that cron —
      // Machinery › Weather for the weather crons, selected; Machinery's front for any other (Health,
      // which will draw every cron, isn't built).
      const job = weatherJobOf(id);
      return job === null ? '/admin/machinery' : weatherHref(job);
    }
    case 'waterBodySubArea':
    case 'putIn':
    case 'parkingArea':
    case 'accessAlert':
    case 'bodyLandmark':
      return bodyId === undefined ? null : onBodyPath(type, id, bodyId);
    default:
      return null;
  }
}

/** The audit targets only Machinery opens (admins' alone). */
const MACHINERY_TARGETS: ReadonlySet<FeedTarget['type']> = new Set([
  'importRun',
  'imagerySeason',
  'cronJob',
]);

/**
 * Where a feed row opens, or `null` when no page holds its target yet — or the viewer can't open the
 * page that does: a moderator reads the trail's Machinery rows (a run marked failed or waited on)
 * but never opens Machinery, which is admins' alone.
 */
export function feedTargetPath(
  target: FeedTarget,
  can: (capability: Capability) => boolean = () => true,
): string | null {
  if (MACHINERY_TARGETS.has(target.type) && !can('machinery.read')) return null;
  return auditPath(target.type, target.id, target.bodyId);
}
