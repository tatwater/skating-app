/**
 * **The Corpus tasks' vocabulary** (B01-7): the lanes, kinds, statuses, decisions and facets a stored
 * task row (`corpusTasks`) can carry. The schema and both sides import it, so a lane can't be one
 * thing on the server and another on the page.
 *
 * B01-7a built two lanes, Name conflicts and Class conflicts; B01-7b adds Duplicates and Orphan bays
 * (D320–D322); B01-7c adds Chord re-fits (a task per bay under review, D324) and Place names, a lane
 * served from its own table that **no task row ever carries** (GR23: {@link CORPUS_TASK_ROW_LANES}).
 * B01-7d adds the Pre-Season Pass's three ({@link PASS_LANES}): Recurrence and Promotion candidates,
 * whose tasks are what a season's pass opened with (GR35), and Known features, served from
 * `bodyFeatures` with no task row, as Place names is (GR44).
 * **Contested as water is left out on purpose, not reserved** (D307, and 7b's ruling
 * that its builder widens core itself as its own first commit): every map keyed by `CorpusTaskLane`
 * is exhaustive, so a reserved id would be a dead entry each had to fill with a placeholder. That
 * commit adds `contested` and its facets, `'class-dissent': 'contested'`, the `dormant` and
 * `removed` decisions, and the type checker then names every map that needs its entry (a widening;
 * the schema follows by import).
 */

import type { ReviewReason } from './confidence';
import { CORPUS_NAME_STATUSES } from './landmarks';

/**
 * The lanes built so far, in core's order. 7b–7d widen the union with theirs (a widening; the schema
 * follows). B01-7c's two come after 7b's: Chord re-fits, then Place names; B01-7d's three after them
 * (the pass group's own order). Where the pass group sits in the sidebar — first while it waits on a
 * person, at the foot once done (D302, amended) — is the sidebar's rule, not this list's.
 */
export const CORPUS_TASK_LANES = [
  'duplicates',
  'nameConflicts',
  'classConflicts',
  'orphanBays',
  'chordRefits',
  'placeNames',
  'recurrence',
  'promotion',
  'knownFeatures',
] as const;
export type CorpusTaskLane = (typeof CORPUS_TASK_LANES)[number];

/**
 * **The lanes a stored task row can carry** (`corpusTasks.lane`'s validator): every lane but Place
 * names (B01-7c, GR23), which pages `corpusPlaceNames` itself — 121 of dev's 238 place names have no
 * lake, and every task is on a body — and Known features (B01-7d, GR44), which pages `bodyFeatures`:
 * a feature is a record drawn every winter until someone demotes it, not a question. So the
 * deployment refuses a task row in either lane outright, and a switch over a stored task's lane has
 * no case for them. A lane added to {@link CORPUS_TASK_LANES} is added here too unless it reads its
 * own table: the check below fails the build until it is.
 */
export const CORPUS_TASK_ROW_LANES = [
  'duplicates',
  'nameConflicts',
  'classConflicts',
  'orphanBays',
  'chordRefits',
  'recurrence',
  'promotion',
] as const;
export type CorpusTaskRowLane = (typeof CORPUS_TASK_ROW_LANES)[number];

/** The lanes served from a table of their own, never from a task row. */
export type CorpusOwnTableLane = Exclude<CorpusTaskLane, CorpusTaskRowLane>;

// Both ways: every row lane is a lane, and every lane but Place names and Known features is a row lane.
const _rowLanesAreLanes: readonly CorpusTaskLane[] = CORPUS_TASK_ROW_LANES;
const _onlyTheseReadTheirOwnTables: CorpusOwnTableLane extends 'placeNames' | 'knownFeatures'
  ? 'placeNames' | 'knownFeatures' extends CorpusOwnTableLane
    ? true
    : false
  : false = true;
void _rowLanesAreLanes;
void _onlyTheseReadTheirOwnTables;

/** Whether a lane's items are task rows (every lane but Place names, GR23, and Known features, GR44). */
export function isTaskRowLane(lane: CorpusTaskLane): lane is CorpusTaskRowLane {
  return (CORPUS_TASK_ROW_LANES as readonly CorpusTaskLane[]).includes(lane);
}

/**
 * What one task is: `reason`, one intake reason on one body (7a); `pair`, two bodies that may be one
 * (B01-7b, D320) — keyed by both, filed under the lesser id with the greater as its paired body;
 * `refit`, one chord-drawn bay under re-fit review (B01-7c, D324) — keyed `refit:<subAreaId>`, filed
 * under the bay's lake, filed and left by the bay's own sync alone (GR18). B01-7d's two are a
 * season's Pre-Season Pass's ({@link PASS_TASK_KINDS}): `pattern`, a recurrence pattern seen in two
 * or more winters (`pattern:<season>:<recurrenceId>`, Recurrence), and `candidate`, a pin of the last
 * winter ranked for promotion (`candidate:<season>:<hazardId>`, Promotion candidates) — filed by the
 * pass's opening and moved after it only by the pass's own sync, never a body's (GR35).
 */
export const CORPUS_TASK_KINDS = ['reason', 'pair', 'refit', 'pattern', 'candidate'] as const;
export type CorpusTaskKind = (typeof CORPUS_TASK_KINDS)[number];

/** **The Pre-Season Pass's task kinds** (B01-7d, GR35): what its opening files, and only its sync moves. */
export const PASS_TASK_KINDS = [
  'pattern',
  'candidate',
] as const satisfies readonly CorpusTaskKind[];
export type PassTaskKind = (typeof PASS_TASK_KINDS)[number];

/** Whether a task is a pass's (`pattern`, `candidate`): no body's sync files, refreshes or leaves one. */
export function isPassTaskKind(kind: CorpusTaskKind): kind is PassTaskKind {
  return (PASS_TASK_KINDS as readonly CorpusTaskKind[]).includes(kind);
}

/**
 * **The Pre-Season Pass's lanes**, in the group's order (B01-7d): Recurrence and Promotion candidates
 * (its tasks, counted by its meter), then Known features — a record, not a queue, outside the meter
 * (D309, GR44).
 */
export const PASS_LANES = [
  'recurrence',
  'promotion',
  'knownFeatures',
] as const satisfies readonly CorpusTaskLane[];
export type PassLane = (typeof PASS_LANES)[number];

/** Whether a lane is one of the pass group's three. */
export function isPassLane(lane: CorpusTaskLane): lane is PassLane {
  return (PASS_LANES as readonly CorpusTaskLane[]).includes(lane);
}

/** The lane each pass task kind sits in. */
export const PASS_KIND_LANE = {
  pattern: 'recurrence',
  candidate: 'promotion',
} as const satisfies Record<PassTaskKind, PassLane>;

/** `decided`: a person decided it. `left`: the question went away (no person, no tab). */
export const CORPUS_TASK_STATUSES = ['open', 'decided', 'left'] as const;
export type CorpusTaskStatus = (typeof CORPUS_TASK_STATUSES)[number];

/**
 * What a person decided. B01-7b adds a pair's two ends (`merged`: one body kept, the other merged
 * into it; `dismissed`: *Not duplicates*) and an orphan bay's folds (`made_bay`, `made_landmark`,
 * D321), and `folded`: an orphan bay folded into a bay its lake already holds (D323). B01-7c adds a
 * re-fit's four ends (GR22, GR24: `refit_taken`, `kept_as_drawn`, `reclip_kept`, and `redrawn` by a
 * Body console redraw) and a place name's `placed` (its `dismissed` is the pair's word). B01-7d adds
 * the pass's (GR35, GR45): a pattern or a pin `promoted` to a known feature, a pattern `suppressed`,
 * a pin `left_hidden` (it stays off the skater map, and nothing is taken away). The Contested lane
 * adds `dormant` and `removed` (D307). `reclassed_elsewhere` (Co39): an orphan bay answered by a class
 * set to anything but bay outside its own *Not a bay* — the Body console, a Class conflicts decision,
 * an undo — as a Body console redraw answers a re-fit `redrawn`.
 */
export const CORPUS_TASK_DECISIONS = [
  'kept',
  'renamed',
  'reclassed',
  'merged',
  'dismissed',
  'made_bay',
  'made_landmark',
  'folded',
  'refit_taken',
  'kept_as_drawn',
  'reclip_kept',
  'redrawn',
  'placed',
  'promoted',
  'suppressed',
  'left_hidden',
  'reclassed_elsewhere',
] as const;
export type CorpusTaskDecision = (typeof CORPUS_TASK_DECISIONS)[number];

/**
 * Why a task left with no decision: a campaign stopped asserting the reason, the body was merged
 * away, removed, or deleted outright by a duplicate resolution. B01-7d's two are a pass task's:
 * `gone` — its pattern or pin went away under it (a recompute dropped the row; the pin was hidden,
 * merged away, or its lake removed; GR35), the pass's total falling — and `ended`, the task of a pass
 * that the next season's pass ended while it was still open (D328).
 */
export const CORPUS_TASK_LEFT_REASONS = [
  'notAsserted',
  'merged',
  'removed',
  'deleted',
  'gone',
  'ended',
] as const;
export type CorpusTaskLeftReason = (typeof CORPUS_TASK_LEFT_REASONS)[number];

/**
 * The lane each filed intake reason sits in. One lane per reason; a lane may hold more than one
 * reason (Duplicates holds both duplicate reasons: an overlap a pair task asks about, and a catalog's
 * own twin, *Catalog twice*). `class-dissent` is the Contested lane's, when it lands (D307).
 */
export const CORPUS_REASON_LANE = {
  'name-conflict': 'nameConflicts',
  'class-conflict': 'classConflicts',
  'duplicate-candidate': 'duplicates',
  'same-source-duplicate': 'duplicates',
  'bay-without-parent': 'orphanBays',
} as const satisfies Partial<Record<ReviewReason, CorpusTaskLane>>;

/** A lane an intake reason sits in (B01-7c's two and B01-7d's three hold none). */
export type CorpusReasonLane = (typeof CORPUS_REASON_LANE)[keyof typeof CORPUS_REASON_LANE];

/** The facet of a task whose facts aren't stored yet. */
export const CORPUS_NOT_RECORDED = 'notRecorded';

/**
 * Each lane's facets, in the board's tab order after *All*. `notRecorded` holds a task whose facts
 * aren't stored yet (no class claims; an orphan bay whose holders aren't measured yet): it reads
 * under *All* only, never as a tab. A re-fit is *held back* (a `kept` review: the campaign kept the
 * drawing) or *applied unseen* (a `refitted` review, or a stale mouth: what the campaign did with no
 * one looking; GR17). Place names have none: its tabs are its rows' statuses
 * ({@link CORPUS_PLACE_NAME_TABS}). Every open Recurrence task is seen in two or more winters
 * (`twoOrMore`, its first tab, fork 9); its other tabs, Promotion candidates' and Known features' are
 * not facets ({@link CORPUS_PASS_LANE_TABS}).
 */
export const CORPUS_TASK_FACETS = {
  duplicates: ['nearCertain', 'suspected', 'catalogTwice'],
  nameConflicts: ['different', 'oneLetter', 'qualifier'],
  classConflicts: ['wetlandOrLake', 'otherPairs', CORPUS_NOT_RECORDED],
  orphanBays: ['partlyInside', 'outsideEverything', CORPUS_NOT_RECORDED],
  chordRefits: ['heldBack', 'appliedUnseen'],
  placeNames: [],
  recurrence: ['twoOrMore'],
  promotion: [],
  knownFeatures: [],
} as const satisfies Record<CorpusTaskLane, readonly string[]>;
export type CorpusTaskFacet<L extends CorpusTaskLane = CorpusTaskLane> =
  (typeof CORPUS_TASK_FACETS)[L][number];

/**
 * **Place names' tabs** (B01-7c, GR23): its rows' own statuses — *Open* (the default), *Placed*,
 * *Dismissed* — not facets, and no decided tail under the open list (board 4.7 draws tabs, no tail).
 */
export const CORPUS_PLACE_NAME_TABS = CORPUS_NAME_STATUSES;
export type CorpusPlaceNameTab = (typeof CORPUS_PLACE_NAME_TABS)[number];

/**
 * **What `?item=` names, beyond a task id** (B01-7c): `subArea:<id>` — the bay's re-fit task (open,
 * else its latest decision), the Body console's and the audit feed's way in — and `placeName:<id>`, a
 * place name, which is its own row and never a task (GR23). `body:<id>` is 7a's. One spelling for the
 * server's read and the page's search.
 */
export const SUB_AREA_REF_PREFIX = 'subArea:';
export const PLACE_NAME_REF_PREFIX = 'placeName:';

/** The `?item=` ref of a place name. */
export function placeNameRef(id: string): string {
  return `${PLACE_NAME_REF_PREFIX}${id}`;
}

/** The `?item=` ref of a bay's re-fit. */
export function subAreaRef(id: string): string {
  return `${SUB_AREA_REF_PREFIX}${id}`;
}

/**
 * **The pass lanes' tabs after the first** (B01-7d) — none of them a facet:
 *
 * - **Recurrence** (GR40): its first tab is its open tasks (*2 or more winters*, the `twoOrMore`
 *   facet); `oneWinter` (the season's patterns seen once, read-only, fork 9), `suppressed`, `promoted`
 *   and `stale` read the pattern rows themselves, corpus-wide — a pattern there need not be any pass's
 *   task.
 * - **Promotion candidates** (GR35): its first tab is its open tasks (*To decide*); `promoted` and
 *   `leftHidden` are the season's tasks decided so, newest first. No decided tail.
 * - **Known features** (GR44): its first tab is the features on the map; `demoted` the ones taken off.
 */
export const CORPUS_PASS_LANE_TABS = {
  recurrence: ['oneWinter', 'suppressed', 'promoted', 'stale'],
  promotion: ['promoted', 'leftHidden'],
  knownFeatures: ['demoted'],
} as const satisfies Record<PassLane, readonly string[]>;
export type CorpusPassLaneTab<L extends PassLane = PassLane> =
  (typeof CORPUS_PASS_LANE_TABS)[L][number];

/**
 * **What `?item=` names in the pass's lanes** (B01-7d): `pattern:<id>` — a recurrence pattern (its
 * task in a pass, else the pattern itself: the read-only tabs' rows have none); `hazard:<id>` — a pin's
 * Promotion candidates task; `feature:<id>` — a known feature, which is its own row and never a task
 * (GR44). The audit feed's `hazardRecurrence` and `bodyFeature` rows link through them (GR48).
 */
export const PATTERN_REF_PREFIX = 'pattern:';
export const HAZARD_REF_PREFIX = 'hazard:';
export const FEATURE_REF_PREFIX = 'feature:';

/** The `?item=` ref of a recurrence pattern. */
export function patternRef(id: string): string {
  return `${PATTERN_REF_PREFIX}${id}`;
}

/** The `?item=` ref of a pin's Promotion candidates task. */
export function hazardRef(id: string): string {
  return `${HAZARD_REF_PREFIX}${id}`;
}

/** The `?item=` ref of a known feature. */
export function featureRef(id: string): string {
  return `${FEATURE_REF_PREFIX}${id}`;
}

/** Place names' sort, by mentions: most first (the default), or fewest (*click again for fewest*). */
export const CORPUS_LIST_ORDERS = ['desc', 'asc'] as const;
export type CorpusListOrder = (typeof CORPUS_LIST_ORDERS)[number];

/** A list page's rows, unless the caller asks for fewer. */
export const CORPUS_PAGE_SIZE = 50;

/**
 * **The most rows a page of a lane holds, where it is fewer than the frame's** (B01-7d): a Recurrence
 * row reads its pattern, which can carry a lake's 2,000 member ids and dates and a 500-vertex shape —
 * a page of 100 such rows read 10.66 MB on a local backend, 50 read 5.27 (B01-7a's margin of ~3× under
 * the 16 MiB read). The server clamps a page to it and the web asks no more.
 */
export const CORPUS_LANE_MAX_PAGE: Readonly<Partial<Record<CorpusTaskLane, number>>> = {
  recurrence: 50,
};

/** The rows a lane's page asks for: the frame's size, or the lane's own cap where it is lower. */
export function corpusPageSizeOf(lane: CorpusTaskLane): number {
  return Math.min(CORPUS_PAGE_SIZE, CORPUS_LANE_MAX_PAGE[lane] ?? CORPUS_PAGE_SIZE);
}
