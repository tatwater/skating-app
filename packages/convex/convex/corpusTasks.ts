/**
 * **The Corpus tasks' reads** (B01-7a, *The reads, one shape* in the B01 phase doc): the lanes'
 * counts, a lane's page, and one task's item behind `?item=`.
 *
 * Every list reads the stored tasks (`corpusTasks`, written only by `lib/corpusTasks.ts`), never a
 * page of the source tables; every count reads `corpusTaskCounts`, moved with the tasks; every row
 * and item carries `can` — for each verb its handler draws, `null` (allowed) or the sentence the
 * write would refuse with (`lib/corpusRules.ts`, the one rule the writes ask too, D217, D268). Labels
 * are resolved at read (`lib/corpusTaskViews.ts`, which holds the view types re-exported here).
 *
 * All gated on `corpus.read`, and bounded (`lib/corpusTaskViews.ts` says each bound). Each takes the
 * console's read clock (`now`), though no answer here turns on the time yet.
 *
 * 7a's two lanes hold `name-conflict` and `class-conflict` tasks only: a `class-dissent` reason, or a
 * body's stored `classRefusals`, changes nothing these reads return (D307).
 *
 * **Place names is a lane with no task rows** (B01-7c, GR23): `listPage` and `item` route it to its
 * own table's reads (`lib/corpusViews/placeNames.ts`) before any task is read, and answer in the same
 * shapes; its count is `open:placeNames`, moved by its own writer (`lib/placeNameRows.ts`).
 *
 * **The Pre-Season Pass's lanes** (B01-7d) route the same way: Known features — a lane with no task
 * rows (GR44) — to `lib/corpusViews/knownFeatures.ts` (its count its features on the map, capped);
 * Recurrence's read-only tabs (*1 winter*, *Suppressed*, *Promoted*, *Stale*: pattern rows, GR40) to
 * `lib/corpusViews/recurrence.ts`; Promotion candidates' decided tabs (*Promoted*, *Left hidden*: the
 * season's tasks decided so) to `lib/corpusViews/promotion.ts`. `lanes` also answers the season's pass
 * (`lib/corpusPass.ts`' `passOfLanes`, GR38).
 */

import {
  CORPUS_LANE_MAX_PAGE,
  CORPUS_LIST_ORDERS,
  CORPUS_NOT_RECORDED,
  CORPUS_PAGE_SIZE,
  CORPUS_PASS_LANE_TABS,
  CORPUS_PLACE_NAME_TABS,
  CORPUS_TASK_FACETS,
  CORPUS_TASK_LANES,
  type CorpusPassLaneTab,
  type CorpusPlaceNameTab,
  type CorpusTaskLane,
  type CorpusTaskRowLane,
  FEATURE_REF_PREFIX,
  PATTERN_REF_PREFIX,
  PLACE_NAME_REF_PREFIX,
  SEARCH_MIN_CHARS,
} from '@skating/core';
import type { NamedTableInfo, OrderedQuery } from 'convex/server';
import { ConvexError, v } from 'convex/values';
import type { DataModel, Doc, Id } from './_generated/dataModel';
import { type QueryCtx, query } from './_generated/server';
import { requireCapability } from './lib/auth';
import { passOfLanes } from './lib/corpusPass';
import { bodyTasksOf, corpusTasksPending, countKeysOf, readTaskCount } from './lib/corpusTasks';
import {
  type CorpusLanesView,
  type CorpusListPage,
  CorpusReader,
  type CorpusRowView,
  type CorpusTaskItemRead,
  itemOf,
  MAX_PAGE,
  rowOf,
  TASKS_PER_BODY,
  taskOfRef,
} from './lib/corpusTaskViews';
import {
  type KnownFeaturesTab,
  knownFeatureItemOf,
  knownFeaturesCount,
  knownFeaturesPage,
} from './lib/corpusViews/knownFeatures';
import { placeNameItemOf, placeNamesPage } from './lib/corpusViews/placeNames';
import { passSeasonOfTabs, promotionTabTasks } from './lib/corpusViews/promotion';
import {
  patternItemOf,
  type RecurrenceReadOnlyTab,
  recurrenceTabPage,
} from './lib/corpusViews/recurrence';
import { literals } from './lib/validators';

export type {
  ChordView,
  ClassClaimView,
  ClassRungView,
  CorpusDecidedState,
  CorpusLanesView,
  CorpusListPage,
  CorpusOwnItemView,
  CorpusOwnRowView,
  CorpusPassView,
  CorpusPersonRef,
  CorpusRowView,
  CorpusTaskItemRead,
  CorpusTaskItemView,
  KnownFeatureItemView,
  KnownFeatureRowView,
  NameChoiceView,
  OutlineHolds,
  PlaceNameDecidedState,
  PlaceNameItemView,
  PlaceNameRowView,
  RecurrencePatternItemView,
  RecurrencePatternRowView,
} from './lib/corpusTaskViews';

/**
 * The console's read clock. No answer here turns on the time yet; the page passes it, as it does to
 * every console read, and keys its subscriptions by it.
 */
const nowArg = { now: v.optional(v.number()) };

/** The longest search read; the rest is dropped. */
const SEARCH_MAX_CHARS = 100;
/** A lane's task matches a search reads at most (`scanBudgetSpent` past it). */
export const SEARCH_SCAN = 100;

/** A refusal for a tab the lane doesn't have (the page's search drops one before it gets here). */
export const NO_SUCH_TAB = 'There is no such tab in this lane';
/** A refusal for an order on a lane with one (only Place names sorts both ways). */
export const NO_SUCH_ORDER = 'This lane has one order';
/** A refusal for *By body* on a lane without it (only Known features filters by body, GR44). */
export const NO_BODY_FILTER = 'This lane has no body filter';

/** The lane's tabs with a count and a page of their own: its facets but `notRecorded`. */
const tabsOf = (lane: CorpusTaskLane): readonly string[] =>
  (CORPUS_TASK_FACETS[lane] as readonly string[]).filter((f) => f !== CORPUS_NOT_RECORDED);

// ── The counts ───────────────────────────────────────────────────────────────────────────────────

/**
 * **Every task lane's open count and each tab's**, exact from the count rows (`open:<lane>`,
 * `open:<lane>:<facet>`) — no cap, so *Name conflicts 412* reads 412. One point read per key: two
 * lanes and their tabs. The sidebar, the Overview's Corpus card and Inbox Zero's line read it.
 */
export const lanes = query({
  args: { ...nowArg },
  handler: async (ctx, args): Promise<CorpusLanesView> => {
    const viewer = await requireCapability(ctx, 'corpus.read');
    const out = {} as CorpusLanesView['lanes'];
    for (const lane of CORPUS_TASK_LANES) {
      if (lane === 'knownFeatures') {
        // A record, not a queue (GR44): its features on the map, read to a cap — no count row.
        const { open, capped, bodies } = await knownFeaturesCount(new CorpusReader(ctx, viewer));
        out[lane] = { open, facets: {}, bodies, ...(capped ? { capped } : {}) };
        continue;
      }
      // The writer's own keys (`countKeysOf`): an open task stands in its lane's row and its tab's.
      const keysOf = (facet: string) => countKeysOf({ status: 'open', lane, facet });
      const facets: Record<string, number> = {};
      for (const facet of tabsOf(lane)) {
        facets[facet] = await readTaskCount(ctx, keysOf(facet)[1] ?? '');
      }
      out[lane] = { open: await readTaskCount(ctx, keysOf(CORPUS_NOT_RECORDED)[0] ?? ''), facets };
    }
    return {
      lanes: out,
      pass: await passOfLanes(ctx, args.now ?? Date.now()),
      pending: await corpusTasksPending(ctx),
    };
  },
});

// ── A lane's page ──────────────────────────────────────────────────────────────────────────────────

/** The search: trimmed, at most {@link SEARCH_MAX_CHARS}, and none under the library's minimum. */
function searchOf(q: string | undefined): string {
  const t = (q ?? '').trim().slice(0, SEARCH_MAX_CHARS).trim();
  return t.length >= SEARCH_MIN_CHARS ? t : '';
}

/**
 * The tab asked for, checked against the lane: `null` is *All*. A pass lane's tabs after the first
 * (B01-7d: `CORPUS_PASS_LANE_TABS`) are routed before this, and the pass lanes have no decided tail.
 */
function tabOf(lane: CorpusTaskRowLane, tab: string | undefined): string | null {
  if (tab === undefined || tab === '' || tab === 'all') return null;
  if (tab === 'decided' && lane !== 'recurrence' && lane !== 'promotion') return tab;
  if (tabsOf(lane).includes(tab)) return tab;
  throw new ConvexError(NO_SUCH_TAB);
}

/** A pass lane's tab after the first, when `tab` names one (B01-7d); `null` otherwise. */
function passTabOf<L extends 'recurrence' | 'promotion' | 'knownFeatures'>(
  lane: L,
  tab: string | undefined,
): CorpusPassLaneTab<L> | null {
  return (
    (CORPUS_PASS_LANE_TABS[lane] as readonly CorpusPassLaneTab<L>[]).find((t) => t === tab) ?? null
  );
}

/** Known features' tab (GR44): *On the map* by default, or *Demoted*. */
function knownFeaturesTabOf(tab: string | undefined): KnownFeaturesTab {
  if (tab === undefined || tab === '' || tab === 'all' || tab === 'onMap') return 'onMap';
  if (passTabOf('knownFeatures', tab) !== null) return 'demoted';
  throw new ConvexError(NO_SUCH_TAB);
}

/**
 * Place names' tab (B01-7c, GR23): one of its rows' statuses, *Open* by default — never `decided`,
 * which has no tail under this lane's open list.
 */
function placeNameTabOf(tab: string | undefined): CorpusPlaceNameTab {
  if (tab === undefined || tab === '' || tab === 'all') return 'open';
  const found = CORPUS_PLACE_NAME_TABS.find((t) => t === tab);
  if (found === undefined) throw new ConvexError(NO_SUCH_TAB);
  return found;
}

/**
 * The bodies a search names exactly, each once: an id of ours or a catalog's (`by_osm_id`,
 * `by_nhd_id`, `by_three_dhp_id`, `by_water_body_key`, each an `eq` on the real value) — five point
 * reads at most, so a pasted id finds its body whether or not its tasks' search text is yet written.
 */
async function bodiesById(ctx: QueryCtx, q: string): Promise<Id<'waterBodies'>[]> {
  const ids: Id<'waterBodies'>[] = [];
  const add = (id: Id<'waterBodies'> | null | undefined) => {
    if (id && !ids.includes(id)) ids.push(id);
  };
  add(ctx.db.normalizeId('waterBodies', q));
  const bodies = ctx.db.query('waterBodies');
  add((await bodies.withIndex('by_osm_id', (r) => r.eq('osmId', q)).first())?._id);
  add((await bodies.withIndex('by_nhd_id', (r) => r.eq('nhdId', q)).first())?._id);
  add((await bodies.withIndex('by_three_dhp_id', (r) => r.eq('threeDhpId', q)).first())?._id);
  add((await bodies.withIndex('by_water_body_key', (r) => r.eq('waterBodyKey', q)).first())?._id);
  return ids;
}

/**
 * **A search's page, within the lane** — never the whole library first: a task on a common name
 * ("Mud Pond", 150 bodies of it, two asked about) is found because the search reads only the lane's
 * own tasks. First the tasks of a body an exact id names (`bodyTasksOf`, the lane and tab checked
 * in memory, a body's decisions newest first); then the lane's search index over each task's search
 * text (`corpusTasks.search_text`: both names, every other, the ids — the library's rule), filtered by
 * the lane, the status and the tab, at most {@link SEARCH_SCAN} matches, best first, a body's
 * decisions kept together and newest first. One bounded read, not a chain (`isDone`);
 * `scanBudgetSpent` when it stopped at a bound with more that might match.
 */
async function searchPage(
  ctx: QueryCtx,
  r: CorpusReader,
  args: {
    lane: CorpusTaskRowLane;
    tab: string | null;
    q: string;
    pageSize: number;
    /** A tab narrower than lane and status (Promotion candidates' decided tabs: season, decision). */
    keep?: (t: Doc<'corpusTasks'>) => boolean;
  },
): Promise<{ rows: CorpusRowView[]; spent: boolean }> {
  const status = args.tab === 'decided' ? ('decided' as const) : ('open' as const);
  const facet = args.tab === 'decided' ? null : args.tab;
  const inTab = (t: Doc<'corpusTasks'>) =>
    t.lane === args.lane &&
    t.status === status &&
    (facet === null || t.facet === facet) &&
    (args.keep === undefined || args.keep(t));
  const newestFirst = (a: Doc<'corpusTasks'>, b: Doc<'corpusTasks'>) =>
    (b.decidedAt ?? 0) - (a.decidedAt ?? 0);

  const tasks: Doc<'corpusTasks'>[] = [];
  for (const waterBodyId of await bodiesById(ctx, args.q)) {
    // Each kind read apart (B01-7c): a lake's re-fits can't crowd its other tasks out. Its own
    // tasks only, as before: a pair it is the greater of is found by the search text.
    const own = await bodyTasksOf(ctx, waterBodyId, status, {
      order: 'desc',
      take: TASKS_PER_BODY,
      paired: false,
    });
    tasks.push(...own.filter(inTab).sort(newestFirst));
  }
  const found = await ctx.db
    .query('corpusTasks')
    .withSearchIndex('search_text', (x) => {
      const inLane = x.search('searchText', args.q).eq('lane', args.lane).eq('status', status);
      return facet === null ? inLane : inLane.eq('facet', facet);
    })
    .take(SEARCH_SCAN + 1);
  const capped = found.length > SEARCH_SCAN;
  // Best first by body, a body's own tasks together (newest decision first), each task once.
  const byBody = new Map<Id<'waterBodies'>, Doc<'corpusTasks'>[]>();
  for (const task of found.slice(0, SEARCH_SCAN)) {
    byBody.set(task.waterBodyId, [...(byBody.get(task.waterBodyId) ?? []), task]);
  }
  const seen = new Set(tasks.map((t) => t._id));
  for (const group of byBody.values()) {
    for (const task of group.filter(inTab).sort(newestFirst)) {
      if (!seen.has(task._id)) tasks.push(task);
      seen.add(task._id);
    }
  }

  const rows: CorpusRowView[] = [];
  for (const task of tasks) {
    if (rows.length === args.pageSize) return { rows, spent: true };
    const row = await rowOf(r, task);
    if (row !== null) rows.push(row);
  }
  return { rows, spent: capped };
}

/**
 * **A lane's page**: *All* (every open task, the `notRecorded` ones included), one tab's open tasks
 * (a facet, never `notRecorded`), or `decided` — the tasks a person decided, newest first, never one
 * that left. Ranked by the task's `rankKey` (the body's prominence), one `.paginate()` on the lane's
 * own index, People's `endCursor` chain: a page read past is pinned to `(cursor, endCursor]`, so a
 * decision on page one moves nothing on page two. `q` searches the lane's own tasks instead (by
 * either name, id or external id; {@link searchPage}). A task whose body is gone is not drawn.
 *
 * Place names (B01-7c, GR23) pages its own table in the same chain: its tab one of its statuses
 * (*Open* by default), by mentions in `order` (most first, or fewest), its search over its own index.
 */
export const listPage = query({
  args: {
    lane: literals(CORPUS_TASK_LANES),
    /** A facet of the lane (never `notRecorded`) or `decided`; absent: *All*, open. */
    tab: v.optional(v.string()),
    /** The task's body by name, id or external id. */
    q: v.optional(v.string()),
    cursor: v.optional(v.union(v.string(), v.null())),
    /** Where the page ended when first read: the page then reads exactly `(cursor, endCursor]`. */
    endCursor: v.optional(v.union(v.string(), v.null())),
    pageSize: v.optional(v.number()),
    /** Place names' sort by mentions: most first (`desc`, the default) or fewest. Others have one. */
    order: v.optional(literals(CORPUS_LIST_ORDERS)),
    /** Known features' *By body* (B01-7d, GR44): one lake's features. Refused on every other lane. */
    body: v.optional(v.id('waterBodies')),
    ...nowArg,
  },
  handler: async (ctx, args): Promise<CorpusListPage> => {
    const viewer = await requireCapability(ctx, 'corpus.read');
    const asked = args.pageSize ?? CORPUS_PAGE_SIZE;
    const pageSize = Math.min(
      Math.max(1, Math.floor(Number.isFinite(asked) ? asked : 1)),
      MAX_PAGE,
      // A lane's own cap (B01-7d: Recurrence's pattern rows are heavy).
      CORPUS_LANE_MAX_PAGE[args.lane] ?? MAX_PAGE,
    );
    const pending = await corpusTasksPending(ctx);
    const r = new CorpusReader(ctx, viewer);

    if (args.lane === 'placeNames') {
      const page = await placeNamesPage(r, {
        tab: placeNameTabOf(args.tab),
        q: searchOf(args.q),
        order: args.order ?? 'desc',
        cursor: args.cursor ?? null,
        endCursor: args.endCursor ?? null,
        pageSize,
      });
      return { ...page, pending };
    }
    if (args.lane === 'knownFeatures') {
      // A lane with no task rows (B01-7d, GR44): its own table, in the same chain.
      if ((args.order ?? 'desc') !== 'desc') throw new ConvexError(NO_SUCH_ORDER);
      const page = await knownFeaturesPage(r, {
        tab: knownFeaturesTabOf(args.tab),
        body: args.body ?? null,
        q: searchOf(args.q),
        cursor: args.cursor ?? null,
        endCursor: args.endCursor ?? null,
        pageSize,
      });
      return { ...page, pending };
    }
    if (args.body !== undefined) throw new ConvexError(NO_BODY_FILTER);
    if ((args.order ?? 'desc') !== 'desc') throw new ConvexError(NO_SUCH_ORDER);
    const lane = args.lane;
    if (lane === 'recurrence') {
      // Recurrence's read-only tabs read the pattern rows themselves (B01-7d, GR40).
      const readOnly: RecurrenceReadOnlyTab | null = passTabOf('recurrence', args.tab);
      if (readOnly !== null) {
        const page = await recurrenceTabPage(r, {
          tab: readOnly,
          q: searchOf(args.q),
          order: 'desc',
          cursor: args.cursor ?? null,
          endCursor: args.endCursor ?? null,
          pageSize,
        });
        return { ...page, pending };
      }
    }
    if (lane === 'promotion') {
      // Promotion candidates' decided tabs: the season's tasks decided so (B01-7d).
      const decided = passTabOf('promotion', args.tab);
      if (decided !== null) {
        const q = searchOf(args.q);
        if (q !== '') {
          // A search within the tab: the lane's decided tasks, held to the tab's season and decision.
          if ((args.cursor ?? null) !== null) {
            return { rows: [], isDone: true, continueCursor: '', scanBudgetSpent: false, pending };
          }
          const season = await passSeasonOfTabs(ctx);
          const decision = decided === 'promoted' ? 'promoted' : 'left_hidden';
          const { rows, spent } =
            season === null
              ? { rows: [], spent: false }
              : await searchPage(ctx, r, {
                  lane,
                  tab: 'decided',
                  q,
                  pageSize,
                  keep: (t) => t.season === season && t.decision === decision,
                });
          return { rows, isDone: true, continueCursor: '', scanBudgetSpent: spent, pending };
        }
        const page = await promotionTabTasks(r, {
          tab: decided,
          cursor: args.cursor ?? null,
          endCursor: args.endCursor ?? null,
          pageSize,
        });
        const rows: CorpusRowView[] = [];
        for (const task of page.tasks) {
          const row = await rowOf(r, task);
          if (row !== null) rows.push(row);
        }
        return {
          rows,
          isDone: page.isDone,
          continueCursor: page.continueCursor,
          ...(page.splitCursor ? { splitCursor: page.splitCursor } : {}),
          ...(page.pageStatus ? { pageStatus: page.pageStatus } : {}),
          scanBudgetSpent: false,
          pending,
        };
      }
    }
    const tab = tabOf(lane, args.tab);

    const q = searchOf(args.q);
    if (q !== '') {
      // One page: a later page of a search reads nothing (there is none).
      if ((args.cursor ?? null) !== null) {
        return { rows: [], isDone: true, continueCursor: '', scanBudgetSpent: false, pending };
      }
      const { rows, spent } = await searchPage(ctx, r, { lane, tab, q, pageSize });
      return { rows, isDone: true, continueCursor: '', scanBudgetSpent: spent, pending };
    }

    const tasks = ctx.db.query('corpusTasks');
    let ranged: OrderedQuery<NamedTableInfo<DataModel, 'corpusTasks'>>;
    if (tab === 'decided') {
      // `eq` on lane and status: the open and left rows (no `decidedAt`) are never in the range.
      ranged = tasks
        .withIndex('by_lane_status_decided', (x) => x.eq('lane', lane).eq('status', 'decided'))
        .order('desc');
    } else if (tab !== null) {
      ranged = tasks.withIndex('by_status_lane_facet_rank', (x) =>
        x.eq('status', 'open').eq('lane', lane).eq('facet', tab),
      );
    } else {
      ranged = tasks.withIndex('by_status_lane_rank', (x) =>
        x.eq('status', 'open').eq('lane', lane),
      );
    }
    const endCursor = args.endCursor ?? null;
    const page = await ranged.paginate({
      cursor: args.cursor ?? null,
      numItems: pageSize,
      ...(endCursor !== null ? { endCursor } : {}),
    });
    const rows: CorpusRowView[] = [];
    for (const task of page.page) {
      const row = await rowOf(r, task);
      if (row !== null) rows.push(row);
    }
    return {
      rows,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
      ...(page.splitCursor ? { splitCursor: page.splitCursor } : {}),
      ...(page.pageStatus ? { pageStatus: page.pageStatus } : {}),
      scanBudgetSpent: false,
      pending,
    };
  },
});

// ── One task ────────────────────────────────────────────────────────────────────────────────────────

/**
 * **One task behind `?item=`**: `ref` a task id, `body:<id>` — the body's task in `lane` (open, else
 * its latest decision), so the audit feed's links and the Body console resolve to the task that holds
 * them — or `subArea:<id>`, a bay's re-fit (B01-7c). `placeName:<id>` (or any id with `lane:
 * 'placeNames'`) is a place name, read from its own table (GR23). B01-7d: `feature:<id>` (or any id
 * with `lane: 'knownFeatures'`) is a known feature, from its own table (GR44); `pattern:<id>` is the
 * pattern's open task in a pass, else the pattern itself (a read-only tab's row, GR40); `hazard:<id>` a
 * pin's Promotion candidates task. `item: null` is *No such task*: no task, one that left with no
 * decision, or one whose body is gone. `pending` while the backfill runs (*Not yet*).
 */
export const item = query({
  args: { ref: v.string(), lane: v.optional(literals(CORPUS_TASK_LANES)), ...nowArg },
  handler: async (ctx, args): Promise<CorpusTaskItemRead> => {
    const viewer = await requireCapability(ctx, 'corpus.read');
    const pending = await corpusTasksPending(ctx);
    const ref = args.ref.trim();
    const r = new CorpusReader(ctx, viewer);
    if (ref.startsWith(PLACE_NAME_REF_PREFIX) || args.lane === 'placeNames') {
      const raw = ref.startsWith(PLACE_NAME_REF_PREFIX)
        ? ref.slice(PLACE_NAME_REF_PREFIX.length)
        : ref;
      const id = ctx.db.normalizeId('corpusPlaceNames', raw);
      return { item: id === null ? null : await placeNameItemOf(r, id), pending };
    }
    if (ref.startsWith(FEATURE_REF_PREFIX) || args.lane === 'knownFeatures') {
      const raw = ref.startsWith(FEATURE_REF_PREFIX) ? ref.slice(FEATURE_REF_PREFIX.length) : ref;
      const id = ctx.db.normalizeId('bodyFeatures', raw);
      return { item: id === null ? null : await knownFeatureItemOf(r, id), pending };
    }
    const task = await taskOfRef(ctx, ref, args.lane);
    // A pattern's ref is its task only while that task is open (the Hazards tab's link, GR49); a
    // pattern decided since — suppressed, promoted, in this pass or an earlier one — is the pattern
    // itself, as its read-only tab's row opens it, so the Suppressed tab's *Unsuppress* is drawn.
    const patternDecided = ref.startsWith(PATTERN_REF_PREFIX) && task?.status !== 'open';
    if (task !== null && !patternDecided) return { item: await itemOf(r, task), pending };
    if (ref.startsWith(PATTERN_REF_PREFIX) && (args.lane ?? 'recurrence') === 'recurrence') {
      // A pattern in no open task: the pattern itself, as its read-only tab's row opens it (GR40).
      const id = ctx.db.normalizeId('hazardRecurrence', ref.slice(PATTERN_REF_PREFIX.length));
      return { item: id === null ? null : await patternItemOf(r, id), pending };
    }
    return { item: null, pending };
  },
});
