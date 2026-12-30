/**
 * **The Corpus tasks' views** (B01-7a): the shapes `convex/corpusTasks.ts` answers in, and the
 * row and item builders that resolve a stored task (`corpusTasks`, written only by
 * `lib/corpusTasks.ts`) into what its lane's list and inspector draw. Every label is resolved at
 * read from the body as stored; **every fact not stored reads `null`, never a guess** — class claims
 * a campaign hasn't recorded, a body's neighbors before its geometry facts are computed, the run of
 * a campaign with no run row. A `class-dissent` reason and a body's `classRefusals` are read by
 * nothing here: 7a files no task for them (D307).
 *
 * **Bounds.** Every read here is one indexed read with a count cap, or a point read; none ranges
 * over an optional field without `eq`. A list row reads its task's body, its geometry facts and its
 * decider; an item adds the facts its inspector draws, each capped below (`ATTACHED_CAP`,
 * `NAMESAKES_CAP`, `RAISED_AGAIN_READ`) or bounded by its helper (`openAsksFor`, the library's own
 * rule). Bodies are the heavy rows: the last merge's queued name and class conflicts weighed 82 KB
 * at the most and 2 MB all together, so a page at {@link MAX_PAGE} reads well inside a
 * transaction's 16 MiB.
 *
 * **B01-7b's lanes** build their own facts in their own modules (`lib/corpusViews/duplicates.ts`,
 * `bays.ts`), behind the switches here; what every lane reads alike is in `lib/corpusViews/shared.ts`
 * (re-exported below), so a lane module never imports this one back. **B01-7c's** do too:
 * `lib/corpusViews/refits.ts` behind the switches, and Place names — which has no task rows (GR23) —
 * in `lib/corpusViews/placeNames.ts`, its row and item variants joined to the unions here so the page
 * reads one shape, and `corpusTasks.ts` routing the lane to it before any task is read. **B01-7d's**
 * likewise: Recurrence's and Promotion candidates' task rows in `lib/corpusViews/recurrence.ts` and
 * `promotion.ts` behind the switches; Recurrence's read-only tabs (pattern rows with no task, GR40)
 * and Known features (a lane with no task rows, GR44: `lib/corpusViews/knownFeatures.ts`) as their own
 * variants of the unions. **A row or item is a task's exactly when it carries `taskId`**
 * ({@link isTaskRowView}): every other variant — a place name, a known feature, a pattern on a
 * read-only tab — has no task, no body, and its own `can` and lock.
 */

import {
  type ClaimSource,
  CORPUS_TASK_LANES,
  type ConsequenceBody,
  type CorpusTaskDecision,
  type CorpusTaskLane,
  classConsequence,
  classConsequenceLine,
  HAZARD_REF_PREFIX,
  NAME_SOURCE_RANK,
  type NameClaim,
  type NameSplit,
  NEIGHBOR_TESTED,
  nameRankWords,
  nameSortKey,
  nameSplit,
  neighborOffset,
  otherNameOf,
  PASS_KIND_LANE,
  PATTERN_REF_PREFIX,
  type PassTaskKind,
  ringInsidePoint,
  SCOPE_ALL,
  SUB_AREA_REF_PREFIX,
  type WaterBodyClass,
} from '@skating/core';
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { campaignRunOf } from './campaignRuns';
import { type CorpusPassView, passTaskOfRef } from './corpusPass';
import {
  type CorpusCan,
  corpusCan,
  drawnEvidenceOf,
  passCanByStanding,
  refitCanByStanding,
} from './corpusRules';
import { bodyTasksOf, refitTaskKeyOf } from './corpusTasks';
import { type BaysItemFacts, type BaysRowFacts, baysItemOf, baysRowOf } from './corpusViews/bays';
import {
  type DuplicatesItemFacts,
  type DuplicatesRowFacts,
  duplicatesItemOf,
  duplicatesRowOf,
  weighedPairCan,
} from './corpusViews/duplicates';
import type { KnownFeatureItemView, KnownFeatureRowView } from './corpusViews/knownFeatures';
import type { PlaceNameItemView, PlaceNameRowView } from './corpusViews/placeNames';
import {
  type PromotionItemFacts,
  type PromotionRowFacts,
  promotionItemOf,
  promotionRowOf,
} from './corpusViews/promotion';
import {
  type RecurrenceItemFacts,
  type RecurrencePatternItemView,
  type RecurrencePatternRowView,
  type RecurrenceRowFacts,
  recurrenceItemOf,
  recurrenceRowOf,
} from './corpusViews/recurrence';
import {
  type RefitsItemFacts,
  type RefitsRowFacts,
  refitsItemOf,
  refitsRowOf,
} from './corpusViews/refits';
import {
  type AttachedView,
  acresOf,
  attachedOf,
  type CorpusReader,
  decidedOf,
  placeOf,
} from './corpusViews/shared';
import { type MentionLoadSpan, mentionLoadOf, nameEmailsOf } from './mentionReads';

export type { CorpusPassView } from './corpusPass';
export type { BayHolderView, BayParentsView } from './corpusViews/bays';
export type { PairSide } from './corpusViews/duplicates';
export type {
  KnownFeatureItemView,
  KnownFeatureRowView,
  KnownFeatureSource,
  KnownFeaturesTab,
} from './corpusViews/knownFeatures';
export type {
  PlaceNameDecidedState,
  PlaceNameItemView,
  PlaceNameRowView,
} from './corpusViews/placeNames';
export type {
  PatternMemberView,
  RecurrenceItemExtra,
  RecurrencePatternItemView,
  RecurrencePatternRowView,
  RecurrenceReadOnlyTab,
  RecurrenceTab,
  RecurrenceWinterView,
} from './corpusViews/recurrence';
export type { ChordView, OutlineHolds } from './corpusViews/refits';
export type { AttachedView, LaneViewContext, ThumbRing } from './corpusViews/shared';
export { ATTACHED_CAP, acresOf, CorpusReader, decidedOf, placeOf } from './corpusViews/shared';

// ── The views (the briefs' snippets) ──────────────────────────────────────────────────────────────

/** `lanes({ now })`: exact counts from the count rows — no cap, but Known features'. */
export type CorpusLanesView = {
  /**
   * Each lane's open tasks, and each of its tabs' (`CORPUS_TASK_FACETS[lane]` but `notRecorded`, which
   * reads under *All* only and so has no count of its own). Known features' `open` is its features on
   * the map — a record, not a queue — read to a cap (`capped`: a floor, *1,000+*; B01-7d, GR44),
   * with the bodies they sit on (`bodies`, of the features counted).
   */
  lanes: Record<
    CorpusTaskLane,
    { open: number; facets: Record<string, number>; capped?: boolean; bodies?: number }
  >;
  /**
   * The season's Pre-Season Pass as the sidebar and the Overview show it (B01-7d, GR38): core's
   * `passVisibility` with the season, when its run finished computing and the bodies it stepped
   * over; `null` while it isn't read.
   */
  pass: CorpusPassView | null;
  /** The backfill hasn't finished: the counts aren't the corpus's yet. */
  pending: boolean;
};

/** `listPage`: the People and Inbox `endCursor` chain. */
export type CorpusListPage = {
  rows: CorpusRowView[];
  isDone: boolean;
  continueCursor: string;
  splitCursor?: string;
  pageStatus?: string;
  /**
   * A search (`q`) is one bounded read, not a chain: `true` when it stopped at its bound with more
   * that might match — a narrower search finds them (`isDone` is still `true`: there is no next page).
   */
  scanBudgetSpent: boolean;
  pending: boolean;
};

/** A person as a row or item names them: their profile, display name and photo. */
export type CorpusPersonRef = {
  userId: Id<'profiles'>;
  displayName: string;
  profileImageUrl?: string;
};

/** Who decided a task, when and what (the lock's facts). */
export type CorpusDecidedState = {
  at: number;
  by: CorpusPersonRef | null;
  decision: CorpusTaskDecision;
  actionId: Id<'moderationActions'>;
  byMe: boolean;
};

/** A catalog's class claim, as a row or item draws it. */
export type ClassClaimView = {
  source: ClaimSource;
  cls: WaterBodyClass;
  /** The catalog's own class token (`nhd:fcode=46600`); `null` before the campaign that records it. */
  token: string | null;
  /** That catalog's feature's area, in acres; `null` as `token` is. */
  acres: number | null;
};

/** What every lane's row carries: the task, its body's labels, `can` and the lock. */
export type RowBase = {
  taskId: Id<'corpusTasks'>;
  facet: string;
  filedAt: number;
  body: {
    id: Id<'waterBodies'>;
    /** As stored: `''` for an unnamed body (the page says "Unnamed water"). */
    name: string;
    /**
     * The lead town and its state ("Auburn, ME") once the geometry facts are computed by today's
     * rule; else the body's states ("NH, VT"); `''` with neither on file.
     */
    place: string;
    cls: WaterBodyClass;
    acres: number | null;
  };
  can: CorpusCan;
  decided: CorpusDecidedState | null;
};

/**
 * A list row, one variant per lane: a task lane's carries {@link RowBase} (the task, its body, `can`
 * and the lock); Place names' (GR23), Known features' (GR44) and a pattern on Recurrence's read-only
 * tabs (GR40) carry their own `can` and lock, and no task or body.
 */
export type CorpusRowView = CorpusTaskRowView | CorpusOwnRowView;

/** A row with no task (B01-7c, B01-7d): a place name, a known feature, a pattern on a read-only tab. */
export type CorpusOwnRowView = PlaceNameRowView | KnownFeatureRowView | RecurrencePatternRowView;

/** A task lane's row. */
export type CorpusTaskRowView = RowBase &
  (
    | {
        lane: 'nameConflicts';
        shown: string;
        /**
         * The best-ranked catalog name that reads differently from the shown one (core's
         * `otherNameOf`, the writer's rule); `''` when no catalog claim differs.
         */
        other: string;
      }
    | {
        lane: 'classConflicts';
        // `claims: null`: not recorded (a body imported before its campaign carried them).
        claims: ClassClaimView[] | null;
        /**
         * Board 4.3's third line: what choosing one of the catalogs' other classes would do, by core's
         * `classConsequenceLine` — the ladder's own rule (`classConsequence`) over the claimed
         * classes. `null` when every claimed class keeps the body, and when no claims are recorded.
         * (Optional only so a row written before it still types; the read always sends it.)
         */
        consequence?: ClassConsequenceLineView | null;
      }
    | DuplicatesRowFacts
    | BaysRowFacts
    | RefitsRowFacts
    | RecurrenceRowFacts
    | PromotionRowFacts
  );

/** A class conflict row's consequence line (core's `ClassConsequenceLine`). */
export type ClassConsequenceLineView = {
  kind: 'leaves' | 'waitsForParent';
  cls: WaterBodyClass;
  words: string;
};

/** One name the body could display, with its catalogs, rank and namesakes. */
export type NameChoiceView = {
  value: string;
  /** Every catalog publishing the spelling, rank order; the top one alone when not recorded. */
  sources: ClaimSource[];
  /**
   * `sources` was recorded by a campaign (the claim's `sources` field). `false`: a claim stored before
   * it, or a moderator's — the run shows the one catalog, and nothing says the catalogs agree.
   */
  sourcesRecorded: boolean;
  /** "First: the authority on US names" (core's `nameRankWords`). */
  rankWords: string;
  shown: boolean;
  /**
   * The spelling the emails use most, strictly (B01-7c, GR27): `false` on every name until a load of
   * the mention counts attributes the name to this body and names it (D325).
   */
  suggested: boolean;
  /**
   * The emails' mentions of this spelling for this body (B01-7c, FQ3 (b), D325): the total and the
   * last winter with one (`lastWinter` `null` with a total of 0: *Never, in the 3 winters the emails
   * cover*); `{ unattributed: true }` where another listed body in the state carries the spelling
   * (*The emails can't tell which … they mean*); `null` before any load, or for a body with no
   * state on file (every row is a state's). No count by winter leaves the server.
   */
  emails: { total: number; lastWinter: number | null } | { unattributed: true } | null;
  /** Other bodies in the library with the name, "50+" past fifty. */
  namesakes: { count: number; capped: boolean };
};

/** One rung of *What each class would do*. */
export type ClassRungView = {
  cls: WaterBodyClass;
  now: boolean;
  /** `false` on every rung in 7a: nothing stored names a suggestion. */
  suggested: boolean;
  /**
   * Each catalog's token for this class, where its claim recorded one. A claim stored before the
   * campaign that records tokens has no entry here: `claims` holds it, with `token: null`.
   */
  byCatalog: Partial<Record<ClaimSource, string>>;
  /**
   * Core's `classConsequence`. `lead` is the start of `words` that says the kind ("Refused by the
   * size rules"), its own field so the inspector can brighten it alone (optional only so a fixture
   * written before it still types; the read always sends it).
   */
  consequence: { kind: 'stays' | 'leaves' | 'waitsForParent'; words: string; lead?: string };
};

/** What every lane's item carries: the row's base, and what every inspector draws. */
export type ItemBase = RowBase & {
  /** The campaign that last asserted the reason: the body's `lastCampaignId`'s run; `null` with no run on file. */
  raisedBy: { campaignId: string; at: number } | null;
  /** Asked again after a settle, because its evidence changed (D306). */
  raisedAgain: { previous: CorpusDecidedState } | null;
  /** Each counted to {@link ATTACHED_CAP} (asks to the library's own cap); `capped`: one is a floor. */
  attached: AttachedView;
  /**
   * At most 3 touching bodies, from the stored geometry facts: the nearest with an offset first,
   * then the order the search stored (`neighborsOf`). `null`: the facts aren't computed yet — never "none".
   * (The snippet's `[]`, made nullable so not computed can't read as no neighbors.)
   */
  neighbors: NeighborView[] | null;
  /**
   * What the task's settle would record (D306) as this read found it (`lib/corpusRules`'
   * `drawnEvidenceOf`): every decision that settles sends it back as drawn, and is refused once the
   * task has new information (Co40). `null` for a task whose decisions record none (a re-fit, a pass
   * task). Optional only so a fixture written before it still types; the read always sends it.
   */
  evidence?: string | null;
};

/** A touching body the geometry facts name. */
export type NeighborView = {
  id: Id<'waterBodies'>;
  name: string;
  /**
   * How far it lies and which way, **point to point** (core's `neighborOffset`): from the body's
   * stored `interiorPoint` to a point inside the neighbor's stored ring (core's `ringInsidePoint`,
   * the rule that computes `interiorPoint`), meters and degrees clockwise from north. Never from
   * `centroid`, which may sit on the shore. `null` when either point isn't on file: a body imported
   * before its `interiorPoint`, a ring with no inside. (Optional only so a fixture written before
   * it still types; the read always sends it.)
   */
  offset?: { meters: number; bearingDeg: number } | null;
};

/**
 * An item, one variant per lane: a task lane's carries {@link ItemBase}; Place names' (GR23), Known
 * features' (GR44) and a pattern in no pass (GR40) carry their own facts.
 */
export type CorpusTaskItemView = CorpusTaskLaneItemView | CorpusOwnItemView;

/** An item with no task (B01-7c, B01-7d). */
export type CorpusOwnItemView =
  | PlaceNameItemView
  | KnownFeatureItemView
  | RecurrencePatternItemView;

/** A task lane's item. */
export type CorpusTaskLaneItemView = ItemBase &
  (
    | {
        lane: 'nameConflicts';
        names: NameChoiceView[];
        split: NameSplit;
        /**
         * The mention counts' load span (B01-7c, FQ3 (b)), for *Never, in the 3 winters the emails
         * cover*: its first and last winter and when it was loaded; `null` before any load.
         */
        emailsSpan: { firstWinter: number; lastWinter: number; loadedAt: number } | null;
      }
    | {
        lane: 'classConflicts';
        ladder: ClassRungView[];
        claims: ClassClaimView[] | null;
        /**
         * The body's deepest measure on file: its maximum, else its mean (`measure` says which; always
         * sent, optional only so fixtures written before it still type). `null`: no depth on file.
         */
        depth: { meters: number; source: string; measure?: 'max' | 'mean' } | null;
      }
    | DuplicatesItemFacts
    | BaysItemFacts
    | RefitsItemFacts
    | RecurrenceItemFacts
    | PromotionItemFacts
  );

/** `item({ ref, lane?, now })`: `item: null` is *No such task*. */
export type CorpusTaskItemRead = { item: CorpusTaskItemView | null; pending: boolean };

/**
 * **Whether a row or item is a task's** (B01-7d): it carries `taskId` exactly then. A place name, a
 * known feature and a pattern on a read-only tab carry none (and no body).
 */
export function isTaskRowView(view: CorpusRowView): view is CorpusTaskRowView;
export function isTaskRowView(view: CorpusTaskItemView): view is CorpusTaskLaneItemView;
export function isTaskRowView(view: CorpusRowView | CorpusTaskItemView): boolean {
  return 'taskId' in view;
}

/**
 * **A task lane's row, from a page's** (B01-7c, GR23; B01-7d): a page's rows may be a lane's own
 * rows, which carry no task and no body; a reader that holds a task lane's page narrows each row
 * here. Throws on a row with no task, which a task lane's page never holds (a caller's mistake).
 */
// The defined row's signature last: a callback (`rows.map(taskRowOf)`) takes the last one.
export function taskRowOf(row: CorpusRowView | undefined): CorpusTaskRowView | undefined;
export function taskRowOf(row: CorpusRowView): CorpusTaskRowView;
export function taskRowOf(row: CorpusRowView | undefined): CorpusTaskRowView | undefined {
  if (row !== undefined && !isTaskRowView(row)) {
    throw new Error(`corpusTaskViews: a ${row.lane} row with no task is not a task row`);
  }
  return row;
}

/** **A task lane's item** (B01-7c, GR23), as {@link taskRowOf} narrows a row; `null` stays `null`. */
export function taskLaneItemOf(
  item: CorpusTaskItemView | null | undefined,
): CorpusTaskLaneItemView | null {
  if (item != null && !isTaskRowView(item)) {
    throw new Error(`corpusTaskViews: a ${item.lane} item with no task is not a task`);
  }
  return item ?? null;
}

// ── Bounds ─────────────────────────────────────────────────────────────────────────────────────

/** The most rows a list page asks for. */
export const MAX_PAGE = 100;
/** Other bodies with a name an item counts at most; past it, "50+". */
export const NAMESAKES_CAP = 50;
/** Touching bodies an item names at most. */
export const NEIGHBORS_SHOWN = 3;
/** Earlier decided tasks of the same question an item reads, for *raised again*. */
export const RAISED_AGAIN_READ = 5;
/** Tasks of one body read to resolve a `body:` ref or a search hit. */
export const TASKS_PER_BODY = 10;

// ── Facts ──────────────────────────────────────────────────────────────────────────────────────

/** The body's class claims as stored, or `null` when no campaign recorded them. */
export function classClaimsOf(body: Doc<'waterBodies'>): ClassClaimView[] | null {
  if (body.classClaims === undefined) return null;
  return body.classClaims.map((c) => ({
    source: c.source,
    cls: c.value,
    token: c.token ?? null,
    acres: acresOf(c.areaSqM),
  }));
}

/** What a row and an item share: the task, the body's labels, `can` and the decision. */
async function rowBaseOf(
  r: CorpusReader,
  task: Doc<'corpusTasks'>,
  body: Doc<'waterBodies'>,
  geo: Doc<'bodyGeoFacts'> | null,
): Promise<RowBase> {
  return {
    taskId: task._id,
    facet: task.facet,
    filedAt: task.filedAt,
    body: {
      id: body._id,
      name: body.name,
      place: placeOf(body, geo),
      cls: body.type,
      acres: acresOf(body.surfaceAreaSqM),
    },
    can: await corpusCan(r.ctx, r.viewer, task, body),
    decided: await decidedOf(r, task),
  };
}

/**
 * A list row: the task's labels, resolved at read. `null` for a task whose body is gone (a hard
 * delete the task outlived, decided before it): there is nothing to draw or open.
 */
export async function rowOf(
  r: CorpusReader,
  task: Doc<'corpusTasks'>,
): Promise<CorpusTaskRowView | null> {
  if (task.lane === 'chordRefits') {
    const light = await refitRowOf(r, task);
    if (light !== null) return light;
  }
  if (task.lane === 'recurrence' || task.lane === 'promotion') {
    const light = await passRowOf(r, task as Doc<'corpusTasks'> & { lane: typeof task.lane });
    if (light !== null) return light;
  }
  const body = await r.body(task.waterBodyId);
  if (body === null) return null;
  const geo = await r.geo(body._id);
  const base = await rowBaseOf(r, task, body, geo);
  switch (task.lane) {
    case 'nameConflicts':
      return {
        ...base,
        lane: 'nameConflicts',
        shown: body.name,
        other: otherNameOf(body) ?? '',
      };
    case 'classConflicts':
      return {
        ...base,
        lane: 'classConflicts',
        claims: classClaimsOf(body),
        consequence: consequenceLineOf(body),
      };
    case 'duplicates':
      return { ...base, ...(await duplicatesRowOf({ r, task, body, geo })) };
    case 'orphanBays':
      return { ...base, ...(await baysRowOf({ r, task, body, geo })) };
    case 'chordRefits':
      return { ...base, ...(await refitsRowOf({ r, task, lake: body.name })) };
    case 'recurrence':
      return { ...base, ...(await recurrenceRowOf({ r, task, lake: body.name, geo })) };
    case 'promotion':
      return { ...base, ...(await promotionRowOf({ r, task, lake: body.name, geo })) };
  }
}

/**
 * **A Chord re-fits row from its lake's library row** (B01-7c): a page of re-fits across many large
 * lakes would read each lake whole (up to ~1 MiB) for a name, a class, its acres and whether it still
 * stands — past a query's 16 MiB at a couple of dozen lakes. The library row (one small row, scope
 * *All*) holds all four; the re-fits rung reads the bay, never the lake. `null` — the caller reads the
 * lake — where the library has no row (a lake merged away loses its rows; one not yet filed) or files
 * it removed or rejected, so a lake that is gone reads exactly as `corpusCan` would say it. A live
 * lake's row can lag its lake by the library's queue: a row's `can` is a hint, and the write asks the
 * whole rule.
 */
async function refitRowOf(
  r: CorpusReader,
  task: Doc<'corpusTasks'>,
): Promise<CorpusTaskRowView | null> {
  const lib = await r.ctx.db
    .query('bodyLibraryRows')
    .withIndex('by_body', (q) => q.eq('waterBodyId', task.waterBodyId).eq('scope', SCOPE_ALL))
    .first();
  if (lib === null || lib.standing === 'removed' || lib.standing === 'rejected') return null;
  const geo = await r.geo(task.waterBodyId);
  return {
    taskId: task._id,
    filedAt: task.filedAt,
    body: {
      id: task.waterBodyId,
      name: lib.name,
      place: placeOf({ states: lib.states }, geo),
      cls: lib.bodyClass,
      acres: acresOf(lib.areaSqM),
    },
    can: await refitCanByStanding(r.ctx, r.viewer, task, null),
    decided: await decidedOf(r, task),
    ...(await refitsRowOf({ r, task, lake: lib.name })),
  };
}

/**
 * **A pass task's row from its lake's library row** (B01-7d, as {@link refitRowOf}): a page of
 * Promotion candidates or Recurrence tasks spans many lakes, and reading each whole (up to ~1 MiB)
 * for its name, class, acres and standing would pass a query's 16 MiB at a couple of dozen lakes.
 * The library row holds all four; the pass rungs read the pattern or pin and the pass, never the
 * lake. `null` — the caller reads the lake — where the library has no row or files it removed or
 * rejected, so a gone lake reads exactly as `corpusCan` says. A row's `can` is a hint; the write asks
 * the whole rule.
 */
async function passRowOf(
  r: CorpusReader,
  task: Doc<'corpusTasks'> & { lane: 'recurrence' | 'promotion' },
): Promise<CorpusTaskRowView | null> {
  const lib = await r.ctx.db
    .query('bodyLibraryRows')
    .withIndex('by_body', (q) => q.eq('waterBodyId', task.waterBodyId).eq('scope', SCOPE_ALL))
    .first();
  if (lib === null || lib.standing === 'removed' || lib.standing === 'rejected') return null;
  const geo = await r.geo(task.waterBodyId);
  const base = {
    taskId: task._id,
    facet: task.facet,
    filedAt: task.filedAt,
    body: {
      id: task.waterBodyId,
      name: lib.name,
      place: placeOf({ states: lib.states }, geo),
      cls: lib.bodyClass,
      acres: acresOf(lib.areaSqM),
    },
    can: await passCanByStanding(r.ctx, r.viewer, task, null),
    decided: await decidedOf(r, task),
  };
  const view = { r, task, lake: lib.name, geo };
  return task.lane === 'recurrence'
    ? { ...base, ...(await recurrenceRowOf(view)) }
    : { ...base, ...(await promotionRowOf(view)) };
}

/**
 * A class conflict row's consequence line: core's `classConsequenceLine` over the claimed classes,
 * with the body as the ladder reads it (`consequenceBodyOf`); `null` with no claims recorded.
 */
export function consequenceLineOf(body: Doc<'waterBodies'>): ClassConsequenceLineView | null {
  if (body.classClaims === undefined) return null;
  return classConsequenceLine(
    consequenceBodyOf(body),
    body.type,
    body.classClaims.map((c) => c.value),
  );
}

/** The body facts a class's consequence is read from — one place, for the ladder and the row. */
function consequenceBodyOf(body: Doc<'waterBodies'>): ConsequenceBody {
  return {
    name: body.name,
    // The area the admission rules read, as the floor's prune reads it.
    surfaceAreaSqM: body.sourceAreaSqM ?? body.surfaceAreaSqM ?? null,
    includedByRequest: body.includedByRequest,
  };
}

// ── Items ──────────────────────────────────────────────────────────────────────────────────────

/**
 * The task a ref names: a task id, or `body:<id>` — the body's open task in `lane` (any lane in core's
 * lane order when absent), else its most recently decided one there, so the audit feed's links and
 * a decided question still open on their lock. A pair task is found through either of its bodies
 * (B01-7b): filed under the lesser id, and indexed by the greater (`by_paired_body_status`). A
 * `subArea:<id>` (B01-7c) is the bay's re-fit task, by its key (`refit:<id>`): open, else its latest
 * decision. `null` for no such task, and for a task that **left** (its question went away with no
 * decision: no list shows it, and nothing on it can be decided). A `placeName:<id>` is no task
 * (GR23): `corpusTasks.item` routes it before it gets here. B01-7d: `pattern:<id>` and `hazard:<id>`
 * are a pass task by its subject (`lib/corpusPass.ts`' `passTaskOfRef`: the current season's open
 * task, else its latest decision), in their kind's lane only; `feature:<id>` is no task (GR44), routed
 * before it gets here.
 */
export async function taskOfRef(
  ctx: QueryCtx,
  ref: string,
  lane: CorpusTaskLane | undefined,
): Promise<Doc<'corpusTasks'> | null> {
  const taskId = ctx.db.normalizeId('corpusTasks', ref);
  if (taskId !== null) {
    const task = await ctx.db.get(taskId);
    return task === null || task.status === 'left' ? null : task;
  }
  if (ref.startsWith(SUB_AREA_REF_PREFIX)) {
    const subAreaId = ctx.db.normalizeId(
      'waterBodySubAreas',
      ref.slice(SUB_AREA_REF_PREFIX.length),
    );
    if (subAreaId === null || (lane !== undefined && lane !== 'chordRefits')) return null;
    return refitTaskOf(ctx, subAreaId);
  }
  for (const [prefix, kind] of PASS_REFS) {
    if (!ref.startsWith(prefix)) continue;
    if (lane !== undefined && lane !== PASS_KIND_LANE[kind]) return null;
    return passTaskOfRef(ctx, kind, ref.slice(prefix.length));
  }
  if (!ref.startsWith('body:')) return null;
  const bodyId = ctx.db.normalizeId('waterBodies', ref.slice('body:'.length));
  if (bodyId === null) return null;
  const inLane = (t: Doc<'corpusTasks'>) => lane === undefined || t.lane === lane;
  // Open tasks oldest first, decided ones newest first, each kind read apart and through both of a
  // body's indexes (B01-7c): a lake's re-fits never crowd its other tasks out of the read.
  const tasksOf = (status: 'open' | 'decided', order: 'asc' | 'desc') =>
    bodyTasksOf(ctx, bodyId, status, { order, take: TASKS_PER_BODY });
  const open = (await tasksOf('open', 'asc')).filter(inLane);
  if (open.length > 0) {
    const order = (t: Doc<'corpusTasks'>) => CORPUS_TASK_LANES.indexOf(t.lane);
    return [...open].sort((a, b) => order(a) - order(b))[0] ?? null;
  }
  const decided = (await tasksOf('decided', 'desc')).filter(inLane);
  return [...decided].sort((a, b) => (b.decidedAt ?? 0) - (a.decidedAt ?? 0))[0] ?? null;
}

/** The pass's refs to a task by its subject (B01-7d): a pattern's, a pin's. */
const PASS_REFS: readonly (readonly [string, PassTaskKind])[] = [
  [PATTERN_REF_PREFIX, 'pattern'],
  [HAZARD_REF_PREFIX, 'candidate'],
];

/** A bay's re-fit task: its open one, else its latest decision (never one that left). */
async function refitTaskOf(
  ctx: QueryCtx,
  subAreaId: Id<'waterBodySubAreas'>,
): Promise<Doc<'corpusTasks'> | null> {
  const key = refitTaskKeyOf(subAreaId);
  const open = await ctx.db
    .query('corpusTasks')
    .withIndex('by_key', (q) => q.eq('key', key).eq('status', 'open'))
    .first();
  if (open !== null) return open;
  // Newest filed first: a bay asked again keeps every earlier decision on its key, and an ascending
  // read would hand back the oldest few once it has more than the read takes.
  const decided = await ctx.db
    .query('corpusTasks')
    .withIndex('by_key', (q) => q.eq('key', key).eq('status', 'decided'))
    .order('desc')
    .take(RAISED_AGAIN_READ);
  return [...decided].sort((a, b) => (b.decidedAt ?? 0) - (a.decidedAt ?? 0))[0] ?? null;
}

/**
 * The merge-or-load run of the campaign that last re-affirmed the body (and so asserted its
 * reasons) — never a by-hand pass that carries the campaign's id after it, so the day is the
 * campaign's, as the Overview's *last campaign* is.
 */
async function raisedByOf(
  ctx: QueryCtx,
  body: Doc<'waterBodies'>,
): Promise<{ campaignId: string; at: number } | null> {
  const campaignId = body.lastCampaignId;
  if (campaignId === undefined) return null;
  const run = await campaignRunOf(ctx, campaignId);
  return run === null ? null : { campaignId, at: run.startedAt };
}

/**
 * The decision this question was settled by before a campaign asked it again (D306): the newest
 * other task of the same key a person decided before this one was filed. The settle keeps its task
 * decided, and the campaign files a new one, so the two are rows of one key.
 */
async function raisedAgainOf(
  r: CorpusReader,
  task: Doc<'corpusTasks'>,
): Promise<{ previous: CorpusDecidedState } | null> {
  const earlier = await r.ctx.db
    .query('corpusTasks')
    .withIndex('by_key', (q) => q.eq('key', task.key).eq('status', 'decided'))
    .order('desc')
    .take(RAISED_AGAIN_READ);
  const previous = earlier
    .filter((t) => t._id !== task._id && (t.decidedAt ?? Number.POSITIVE_INFINITY) <= task.filedAt)
    .sort((a, b) => (b.decidedAt ?? 0) - (a.decidedAt ?? 0))[0];
  if (previous === undefined) return null;
  const state = await decidedOf(r, previous);
  return state === null ? null : { previous: state };
}

/**
 * The touching bodies the geometry facts stored, at most {@link NEIGHBORS_SHOWN}; `null` before
 * they're computed. Each with its offset from the body (`NeighborView`), from facts already in hand
 * — the body's `interiorPoint` and the neighbor's stored ring — so no read is added.
 *
 * The offset is computed for every stored neighbor (at most {@link NEIGHBOR_TESTED}) before any is
 * dropped, so the nearest is never cut by the slice: the nearest with an offset is served first (the
 * earlier stored on a tie), the rest follow in the stored order. That order is the search's own: the
 * most prominent first for an answer read from the map's cells (at most twelve, until the geo index's
 * gate is set), and nearest first (a candidate's box to this body's outline, ties by id) for one read
 * from the geo index. With no offset on file, the stored order alone. *Nearest* reads the first.
 */
export function neighborsOf(
  geo: Doc<'bodyGeoFacts'> | null,
  body: Pick<Doc<'waterBodies'>, 'interiorPoint'>,
): NeighborView[] | null {
  if (geo === null || geo.neighbors === undefined) return null;
  const from = body.interiorPoint ?? null;
  const all: NeighborView[] = geo.neighbors.slice(0, NEIGHBOR_TESTED).map((n) => {
    const to = from === null ? null : ringInsidePoint(n.ring);
    return {
      id: n.waterBodyId,
      name: n.name,
      offset: from === null || to === null ? null : neighborOffset(from, to),
    };
  });
  let nearest = -1;
  all.forEach((n, i) => {
    const best = all[nearest]?.offset;
    if (n.offset != null && (best == null || n.offset.meters < best.meters)) nearest = i;
  });
  const first = all[nearest];
  const ordered = first === undefined ? all : [first, ...all.filter((_, i) => i !== nearest)];
  return ordered.slice(0, NEIGHBORS_SHOWN);
}

/** Other bodies in the library with the name (its `*` rows by name key), counted to the cap. */
async function namesakesOf(
  ctx: QueryCtx,
  body: Doc<'waterBodies'>,
  value: string,
): Promise<{ count: number; capped: boolean }> {
  const nameKey = nameSortKey(value);
  if (nameKey === '') return { count: 0, capped: false };
  // One past the cap, and one more for the body's own row.
  const rows = await ctx.db
    .query('bodyLibraryRows')
    .withIndex('by_scope_name', (q) => q.eq('scope', SCOPE_ALL).eq('nameKey', nameKey))
    .take(NAMESAKES_CAP + 2);
  const others = rows.filter((row) => row.waterBodyId !== body._id).length;
  return { count: Math.min(others, NAMESAKES_CAP), capped: others > NAMESAKES_CAP };
}

/**
 * The names the body could display: each distinct spelling once (case and spacing aside), the shown
 * one first, then by the rank of its catalog. A spelling a catalog and a moderator both claim is the
 * catalog's claim (its catalogs are the evidence); one only a moderator claims is the moderator's.
 */
async function namesOf(
  ctx: QueryCtx,
  body: Doc<'waterBodies'>,
  load: MentionLoadSpan | null,
): Promise<NameChoiceView[]> {
  const key = (s: string) => s.trim().toLowerCase();
  const byKey = new Map<string, NameClaim>();
  for (const claim of (body.nameClaims ?? []) as NameClaim[]) {
    const k = key(claim.value);
    if (k === '') continue;
    const held = byKey.get(k);
    if (held === undefined || (held.source === 'user' && claim.source !== 'user')) {
      byKey.set(k, claim);
    }
  }
  const shownKey = key(body.name);
  const claims = [...byKey.values()].sort(
    (a, b) =>
      Number(key(b.value) === shownKey) - Number(key(a.value) === shownKey) ||
      NAME_SOURCE_RANK[a.source] - NAME_SOURCE_RANK[b.source],
  );
  // The email facts (B01-7c, GR27, FQ3 (b)): each name's total and last winter, tied to this body
  // only where no other listed body in its state carries the spelling; *Suggested* on a strict lead.
  const emails = await nameEmailsOf(
    ctx,
    body,
    claims.map((c) => c.value.trim()),
    load,
  );
  const names: NameChoiceView[] = [];
  for (const claim of claims) {
    const recorded = claim.source !== 'user' && (claim.sources?.length ?? 0) > 0;
    const value = claim.value.trim();
    const said = emails.get(value);
    names.push({
      value,
      sources: recorded ? [...(claim.sources as ClaimSource[])] : [claim.source],
      sourcesRecorded: recorded,
      rankWords: nameRankWords(claim.source),
      shown: key(claim.value) === shownKey,
      suggested: said?.suggested ?? false,
      emails: said?.emails ?? null,
      namesakes: await namesakesOf(ctx, body, claim.value),
    });
  }
  return names;
}

/** The ladder's classes, in the board's order; `unclassified` only where it is the body's or a claim's. */
const LADDER: readonly WaterBodyClass[] = ['lakePond', 'wetland', 'reservoir', 'river', 'bay'];

/** *What each class would do*: a rung per class, its catalogs' tokens and core's consequence. */
export function ladderOf(body: Doc<'waterBodies'>): ClassRungView[] {
  const claims = body.classClaims ?? [];
  const classes: WaterBodyClass[] = [...LADDER];
  if (body.type === 'unclassified' || claims.some((c) => c.value === 'unclassified')) {
    classes.push('unclassified');
  }
  const consequenceBody = consequenceBodyOf(body);
  return classes.map((cls) => {
    const byCatalog: Partial<Record<ClaimSource, string>> = {};
    for (const c of claims) {
      if (c.value === cls && c.token !== undefined) byCatalog[c.source] = c.token;
    }
    return {
      cls,
      now: body.type === cls,
      suggested: false,
      byCatalog,
      consequence: classConsequence(consequenceBody, cls),
    };
  });
}

/** The body's deepest measure on file, with its source. */
function depthOf(
  body: Doc<'waterBodies'>,
): { meters: number; source: string; measure: 'max' | 'mean' } | null {
  if (body.maxDepthM !== undefined && body.maxDepthSource !== undefined) {
    return { meters: body.maxDepthM, source: body.maxDepthSource, measure: 'max' };
  }
  if (body.meanDepthM !== undefined && body.meanDepthSource !== undefined) {
    return { meters: body.meanDepthM, source: body.meanDepthSource, measure: 'mean' };
  }
  return null;
}

/** How the item's two names differ: the tab the task was filed under, else core's rule over them. */
function splitOf(task: Doc<'corpusTasks'>, body: Doc<'waterBodies'>): NameSplit {
  if (task.facet === 'different' || task.facet === 'oneLetter' || task.facet === 'qualifier') {
    return task.facet;
  }
  return nameSplit(body.name, otherNameOf(body) ?? '');
}

/** An item as its inspector draws it; `null` for a task whose body is gone. */
export async function itemOf(
  r: CorpusReader,
  task: Doc<'corpusTasks'>,
): Promise<CorpusTaskLaneItemView | null> {
  const body = await r.body(task.waterBodyId);
  if (body === null) return null;
  const geo = await r.geo(body._id);
  const base = {
    ...(await rowBaseOf(r, task, body, geo)),
    raisedBy: await raisedByOf(r.ctx, body),
    raisedAgain: await raisedAgainOf(r, task),
    attached: await attachedOf(r.ctx, body._id),
    neighbors: neighborsOf(geo, body),
    evidence: drawnEvidenceOf(
      task,
      body,
      task.kind === 'pair' && task.pairedWaterBodyId !== undefined
        ? await r.body(task.pairedWaterBodyId)
        : null,
    ),
  };
  switch (task.lane) {
    case 'nameConflicts': {
      // The mention counts' last load (B01-7c): `null` before any, and every email fact with it.
      const load = await mentionLoadOf(r.ctx);
      return {
        ...base,
        lane: 'nameConflicts',
        names: await namesOf(r.ctx, body, load),
        split: splitOf(task, body),
        emailsSpan:
          load === null
            ? null
            : {
                firstWinter: load.firstWinter,
                lastWinter: load.lastWinter,
                loadedAt: load.loadedAt,
              },
      };
    }
    case 'classConflicts':
      return {
        ...base,
        lane: 'classConflicts',
        ladder: ladderOf(body),
        claims: classClaimsOf(body),
        depth: depthOf(body),
      };
    case 'duplicates':
      return {
        ...base,
        ...(await duplicatesItemOf({ r, task, body, geo })),
        // The item weighs each merge its `can` allows; a row leaves that to the write.
        can: await weighedPairCan({ r, task, body }, base.can),
      };
    case 'orphanBays':
      return { ...base, ...(await baysItemOf({ r, task, body, geo })) };
    case 'chordRefits':
      return { ...base, ...(await refitsItemOf({ r, task, body, geo })) };
    case 'recurrence':
      return { ...base, ...(await recurrenceItemOf({ r, task, body, geo })) };
    case 'promotion':
      return { ...base, ...(await promotionItemOf({ r, task, body, geo })) };
  }
}
