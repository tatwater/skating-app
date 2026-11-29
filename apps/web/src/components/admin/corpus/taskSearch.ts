import {
  type CorpusListOrder,
  FEATURE_REF_PREFIX,
  HAZARD_REF_PREFIX,
  PATTERN_REF_PREFIX,
  PLACE_NAME_REF_PREFIX,
  SUB_AREA_REF_PREFIX,
} from '@skating/core';

import { ID_SHAPE } from '../reads/readArgs';
import { anyTaskLaneById, type TaskLaneEntry, type TaskLaneTab } from './taskLanes';

/**
 * **A task lane's place in the URL** — the lane, its tab, the open task and the search — validated,
 * never trusted. `bodiesSearch.ts` (the route's `validateSearch`) imports it for the two fields a
 * task lane adds to the library's search:
 *
 * - **`tab`**: one of the lane's facet tabs (never `notRecorded`, which reads under *All* only), or
 *   `decided` (the lane's decided tasks, newest first) on a lane with a decided tail; Place names'
 *   are its statuses (*Placed*, *Dismissed*; absent is *Open*); a pass lane's are its tabs that are no
 *   facet (B01-7d: Recurrence's *1 winter*, *Suppressed*, *Promoted*, *Stale*; Promotion candidates'
 *   *Promoted*, *Left hidden*; Known features' *Demoted*). Absent is *All*; anything else is dropped.
 * - **`item`**: the task in the inspector — a `corpusTasks` id, `body:<id>` (the body's task in this
 *   lane: the Body console's and the audit feed's way in), `subArea:<id>` (a bay's re-fit, B01-7c),
 *   `placeName:<id>` (a place name, which is no task, GR23), or B01-7d's `pattern:<id>` (a pattern:
 *   its task in a pass, else itself), `hazard:<id>` (a pin's Promotion candidates task) and
 *   `feature:<id>` (a known feature, no task, GR44). Anything else is dropped.
 *
 * - **`dir`**: `asc` on a lane whose server sorts both ways (Place names' *fewest first*, B01-7c);
 *   absent is the server's default (most first). Dropped on every other lane.
 *
 * On a task lane the library's `body`, `state`, `sort` and facets are dropped (and `dir`, but on a
 * lane that sorts both ways); on a library lane `tab` and `item` are (`validateBodiesSearch`).
 */

/** The longest `tab` the URL holds (the schema's cap). */
export const TAB_MAX_CHARS = 24;
/** The longest `item` the URL holds: `placeName:` (the longest prefix) and an id. */
export const ITEM_MAX_CHARS = 80;

/** The lane's decided tasks, as a tab. */
export const DECIDED_TAB = 'decided';

/** A tab: one of the lane's tabs after the first, or its decided tasks. `null` is the first. */
export type TaskTab = TaskLaneTab | typeof DECIDED_TAB;

/** The tab `raw` names on `lane`, or `null` (the first) for none, junk, or another lane's. */
export function taskTabOf(lane: TaskLaneEntry, raw: unknown): TaskTab | null {
  if (typeof raw !== 'string') return null;
  if (raw === DECIDED_TAB) return lane.decidedTail ? DECIDED_TAB : null;
  return lane.tabs.find((t) => t.id === raw)?.id ?? null;
}

/** The body ref an `item` may name: `body:` and a Convex id. */
const BODY_REF = /^body:([0-9a-z]{30,34})$/;
/**
 * The refs to a row by its own id: a bay's re-fit (`subArea:`) and a place name (`placeName:`),
 * B01-7c; a pattern (`pattern:`), a pin (`hazard:`) and a known feature (`feature:`), B01-7d.
 */
const OWN_REFS: readonly RegExp[] = [
  SUB_AREA_REF_PREFIX,
  PLACE_NAME_REF_PREFIX,
  PATTERN_REF_PREFIX,
  HAZARD_REF_PREFIX,
  FEATURE_REF_PREFIX,
].map((prefix) => new RegExp(`^${prefix}[0-9a-z]{30,34}$`));

/** The task `raw` names — a task id, `body:`, or one of {@link OWN_REFS} and an id — or `null`. */
export function taskItemOf(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  return ID_SHAPE.test(text) || BODY_REF.test(text) || OWN_REFS.some((ref) => ref.test(text))
    ? text
    : null;
}

/** Whether a ref names a body (`body:<id>`), which the item read resolves with the lane. */
export const isBodyRef = (ref: string): boolean => BODY_REF.test(ref);

/** Where a task lane is, as the page reads it: every default filled in. */
export interface TaskQuery {
  lane: TaskLaneEntry;
  /** The tab; `null` is *All*. */
  tab: TaskTab | null;
  /** The open task, if any. */
  item: string | null;
  /** The search text; blank is no search. */
  q: string;
  /** The list's order: `desc` (the server's default) on every lane; `asc` only where it sorts both ways. */
  order: CorpusListOrder;
}

/** What a task lane's place is written as (a slice of the route's search). */
export type TaskSearch = { lane: string; tab?: string; item?: string; q?: string; dir?: 'asc' };

/** The order `raw` names on `lane`: `asc` only on a lane that sorts both ways; else the default. */
export function taskOrderOf(lane: TaskLaneEntry, raw: unknown): CorpusListOrder {
  return lane.sortsBothWays && raw === 'asc' ? 'asc' : 'desc';
}

/** The task lane's place, or `null` when the search names no task lane. */
export function taskQueryOf(search: {
  lane?: unknown;
  tab?: unknown;
  item?: unknown;
  q?: unknown;
  dir?: unknown;
}): TaskQuery | null {
  const lane = anyTaskLaneById(typeof search.lane === 'string' ? search.lane : undefined);
  if (lane === null) return null;
  return {
    lane,
    tab: taskTabOf(lane, search.tab),
    item: taskItemOf(search.item),
    q:
      typeof search.q === 'string'
        ? search.q
        : typeof search.q === 'number'
          ? String(search.q)
          : '',
    order: taskOrderOf(lane, search.dir),
  };
}

/** The search that puts the page at `query` — defaults left out, so equal places are equal URLs. */
export function taskSearchFor(query: TaskQuery): TaskSearch {
  const q = query.q.trim();
  return {
    lane: query.lane.id,
    ...(query.tab !== null && { tab: query.tab }),
    ...(query.item !== null && { item: query.item }),
    ...(q !== '' && { q }),
    ...(query.order === 'asc' && query.lane.sortsBothWays && { dir: 'asc' as const }),
  };
}

/** A key for "this list, as it stands" — lane, tab, search and order, not the open task. */
export function taskListKey(query: TaskQuery): string {
  return JSON.stringify([query.lane.id, query.tab, query.q.trim(), query.order]);
}

/**
 * **Where a change of list leaves the open task** (the Inbox's rule): another tab or search closes a
 * task opened from the list — the new list may not hold it — and keeps one that came by a link.
 */
export function placeAfter(
  current: TaskQuery,
  next: TaskQuery,
  openedFromList: boolean,
): TaskQuery {
  const listChanged = taskListKey(next) !== taskListKey(current);
  return listChanged && openedFromList ? { ...next, item: null } : next;
}
