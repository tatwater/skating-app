/**
 * **The Recurrence lane's rows and items** (B01-7d, board 4.8), behind `lib/corpusTaskViews.ts`'
 * switch: a pattern seen in two or more winters that a season's Pre-Season Pass opened with (its
 * task, kind `pattern`), and — on the lane's read-only tabs (GR40) — the pattern rows themselves:
 * *1 winter* (this season's, seen once, fork 9), *Suppressed*, *Promoted* and *Stale* (corpus-wide,
 * every season, newest first, each through its own index with a lower bound). A read-only row has no
 * task: it carries its own `can` (*Unsuppress* on the Suppressed tab) and no lock.
 *
 * **What a pattern is** (GR50, D3): what was reported in these winters — never what will form. A row
 * draws the lake and its sub-area (GR42; *Black Point to Wood Island* is not drawn: no rule makes it),
 * the family and type, its pins and people, a tick per pin in its winter (`memberReportedAt`, GR41; a
 * row computed before it draws its winters seen or not, `days: null`), the winters seen of the window,
 * the middle half of its first reports, and whether a pin of it is also a Promotion candidate
 * (`linkedSubjectId`, GR37, the opening's snapshot). The item adds the members (at most 50, `capped`)
 * with their authors and confirmations, the representative pin's shape and author, the nearest
 * landmark to it (GR42), the suggested feature type, and when the pattern was computed.
 *
 * **Bounds.** A row reads its pattern (up to a lake's 2,000 member ids and dates, and a shape), its
 * representative pin (for the hazard type) and its lake's name (the library's small row, never the
 * lake's outline, on the read-only tabs); an item adds at most 50 members, their authors, and its
 * lake's landmarks (at most `MAX_LANDMARKS_PER_BODY`). The read-only tabs read one index each, always
 * with a lower bound (each field is optional: none is sparse).
 */

import {
  type BodyFeatureType,
  type CorpusListOrder,
  type HazardType,
  patternRef,
  type RecurrenceFamily,
  SCOPE_ALL,
  type Season,
  seasonOf,
  seasonStartMs,
} from '@skating/core';
import { ConvexError } from 'convex/values';
import type { Doc, Id } from '../../_generated/dataModel';
import type { CorpusCan } from '../corpusRules';
import { patternCan } from '../corpusRules/recurrence';
import { patternOfOnce, pinOfOnce } from '../corpusTaskKinds/pass';
import { TASK_LEFT } from '../corpusTasks';
import type { CorpusPersonRef } from '../corpusTaskViews';
import { nearestLandmarkOf, passSeasonOfTabs, personOf, ringsOfShape } from './promotion';
import type { CorpusReader, LaneViewContext } from './shared';

/** A Recurrence row's tab: its open tasks (`twoOrMore`), or one of the read-only tabs (GR40). */
export type RecurrenceTab = 'twoOrMore' | 'oneWinter' | 'suppressed' | 'promoted' | 'stale';
/** The read-only tabs: pattern rows, no task. */
export type RecurrenceReadOnlyTab = Exclude<RecurrenceTab, 'twoOrMore'>;

/** One winter of the window, as a row's strip draws it. */
export type RecurrenceWinterView = {
  season: Season;
  seen: boolean;
  /**
   * The winter hadn't ended when the pattern was computed (`computedAt` before the next 1 July,
   * UTC): the July run computes in the winter that has just begun, so its last winter is always
   * under way — drawn as not over, never as a winter with nothing in it.
   */
  underway: boolean;
  /** Each pin's day of the season (`memberReportedAt`, GR41); `null`: not recorded. */
  days: number[] | null;
};

/** What every Recurrence row draws, task or not. */
export type RecurrenceFacts = {
  lane: 'recurrence';
  pattern: Id<'hazardRecurrence'>;
  /** The pattern's lake, as named. */
  lake: string;
  /** The pattern's sub-area's name (GR42); `null` with none. */
  place: string | null;
  family: RecurrenceFamily;
  type: HazardType;
  pins: number;
  people: number;
  winters: RecurrenceWinterView[];
  /** Winters seen, of `window`. */
  seen: number;
  window: number;
  /** The middle half of its first reports, as days of the season (P25–P75). */
  firstReported: { p25: number; p75: number };
  /** A pin of it is also a Promotion candidate (GR37, the opening's snapshot). */
  alsoCandidate: boolean;
  tab: RecurrenceTab;
};

/** A Recurrence task row's own facts (the frame adds the task, the lake as its body, `can`, the lock). */
export type RecurrenceRowFacts = RecurrenceFacts & { tab: 'twoOrMore' };

/**
 * **A read-only tab's row** (GR40): a pattern with no task. `ref` is its `?item=` (`pattern:<id>`);
 * `can` holds *Unsuppress* on the Suppressed tab (the rung's `offers`), nothing elsewhere; never a lock.
 */
export type RecurrencePatternRowView = RecurrenceFacts & {
  tab: RecurrenceReadOnlyTab;
  ref: string;
  can: CorpusCan;
  decided: null;
};

/** One pin of a pattern, as the item's *Pins* table draws it. */
export type PatternMemberView = {
  hazard: Id<'hazards'>;
  season: Season;
  reportedAt: number;
  by: CorpusPersonRef | null;
  confirms: number;
  /** The pin the pattern's shape is taken from. */
  representative: boolean;
};

/** What a Recurrence item adds to its row, task or not. */
export type RecurrenceItemExtra = {
  /** At most 50 (`capped`), newest winter first. */
  members: PatternMemberView[];
  membersCapped: boolean;
  /** The shape it would keep: the representative pin's (`[lng, lat]` rings) and its author. */
  representative: {
    hazard: Id<'hazards'>;
    rings: [number, number][][];
    radiusMeters: number | null;
    bufferMeters: number | null;
    by: CorpusPersonRef | null;
  } | null;
  /** The nearest landmark to the representative pin (GR42): *Near Black Point*; `null` with none. */
  nearLandmark: string | null;
  /** The type the pattern suggests (*Suggested*, Review 11 rule 3); `null` with none. */
  suggestedType: BodyFeatureType | null;
  /** When the pattern was computed (*Computed 2 Jul*: the run's, never a person's). */
  computedAt: number;
};

/** A Recurrence task item's own facts. */
export type RecurrenceItemFacts = RecurrenceRowFacts & RecurrenceItemExtra;
/** A read-only tab's item: the pattern, no task. */
export type RecurrencePatternItemView = RecurrencePatternRowView & RecurrenceItemExtra;

/** What `listPage` asks of a read-only tab. */
export type RecurrenceTabPageArgs = {
  tab: RecurrenceReadOnlyTab;
  /** The search, already trimmed and floored (`''`: none). */
  q: string;
  order: CorpusListOrder;
  cursor: string | null;
  endCursor: string | null;
  pageSize: number;
};

/** One page of a read-only tab, in `listPage`'s shape less `pending` (the dispatcher adds it). */
export type RecurrenceTabPage = {
  rows: RecurrencePatternRowView[];
  isDone: boolean;
  continueCursor: string;
  splitCursor?: string;
  pageStatus?: string;
  scanBudgetSpent: boolean;
};

/** Members an item lists at most (*Pins*); past it, `membersCapped`. */
export const MEMBERS_SHOWN = 50;
/** Pattern rows a read-only tab's search scans at most (`scanBudgetSpent` past it). */
export const TAB_SEARCH_SCAN = 100;
const DAY_MS = 86_400_000;

/** A pattern row a task names, or the refusal a task whose pattern is gone answers (drift only). */
async function patternOfTask(
  r: CorpusReader,
  task: Doc<'corpusTasks'>,
): Promise<Doc<'hazardRecurrence'>> {
  const row = await patternOfOnce(r.ctx, task.subjectId);
  // A recompute's delete syncs its task in the same transaction (the guard holds every deleter), so a
  // listed task never names a missing pattern but by drift the repair leaves.
  if (row === null) throw new ConvexError(TASK_LEFT.gone);
  return row;
}

/**
 * **The winters a pattern's strip shows** (B01-7d) — the one rule, the server's: the window the
 * pattern was computed over, oldest first (`computedForSeason − windowSeasons + 1` through
 * `computedForSeason`, the recompute's own range), each seen or not, each marked `underway` when it
 * hadn't ended at `computedAt` (UTC, the season's rule), and — where the pattern stores its members'
 * dates (GR41) — each pin's day of the season; `days: null` on a row computed before them. The
 * board ends on the last completed winter; the record's window ends on the one the run computed in,
 * so that winter is drawn as under way rather than as one with no pins.
 */
export function wintersOf(
  row: Pick<
    Doc<'hazardRecurrence'>,
    'computedForSeason' | 'computedAt' | 'windowSeasons' | 'seasonsObserved' | 'memberReportedAt'
  >,
): RecurrenceWinterView[] {
  const out: RecurrenceWinterView[] = [];
  const first = row.computedForSeason - row.windowSeasons + 1;
  for (let season = first; season <= row.computedForSeason; season++) {
    const start = seasonStartMs(season);
    const days =
      row.memberReportedAt === undefined
        ? null
        : row.memberReportedAt
            .filter((at) => seasonOf(at) === season)
            .map((at) => Math.floor((at - start) / DAY_MS))
            .sort((a, b) => a - b);
    out.push({
      season,
      seen: row.seasonsObserved.includes(season),
      underway: row.computedAt < seasonStartMs(season + 1),
      days,
    });
  }
  return out;
}

/** The lake's name from its library row (small), else the lake itself; `''` when gone. */
async function lakeNameOf(r: CorpusReader, waterBodyId: Id<'waterBodies'>): Promise<string> {
  const lib = await r.ctx.db
    .query('bodyLibraryRows')
    .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId).eq('scope', SCOPE_ALL))
    .first();
  if (lib !== null) return lib.name;
  return (await r.body(waterBodyId))?.name ?? '';
}

/** The facts every Recurrence row draws, from the pattern as stored. */
async function patternFactsOf<Tab extends RecurrenceTab>(
  r: CorpusReader,
  row: Doc<'hazardRecurrence'>,
  lake: string,
  tab: Tab,
  alsoCandidate: boolean,
): Promise<RecurrenceFacts & { tab: Tab }> {
  const rep = await pinOfOnce(r.ctx, row.representativeHazardId);
  // The representative pin's own type (a pattern stores its family, not a type) — never a guessed
  // one. A pin can be gone: a withdrawn pin is erased 30 days on (`erasure.ts`), and a pattern kept by
  // a person's decision outlives a body merge that moved its pin off its lake, where the withdrawal's
  // joined check no longer sees it. A list skips such a row ({@link hasRepresentative}); an item
  // reads as gone.
  if (rep === null) throw new ConvexError(TASK_LEFT.gone);
  return {
    lane: 'recurrence',
    pattern: row._id,
    lake,
    place: row.subAreaName ?? null,
    family: row.family,
    type: rep.type,
    pins: row.memberHazardIds.length,
    people: row.distinctAuthorCount,
    winters: wintersOf(row),
    seen: row.seasonsObserved.length,
    window: row.windowSeasons,
    firstReported: {
      p25: row.firstReportedDayOfSeasonP25,
      p75: row.firstReportedDayOfSeasonP75,
    },
    alsoCandidate,
    tab,
  };
}

/** What an item adds to a row: its members, the shape it would keep, the landmark, the run's stamp. */
async function itemExtraOf(
  r: CorpusReader,
  row: Doc<'hazardRecurrence'>,
): Promise<RecurrenceItemExtra> {
  // Newest first: by the stored dates when the row has them, else as the members are listed.
  const order = row.memberHazardIds.map((id, i) => ({ id, at: row.memberReportedAt?.[i] ?? -i }));
  order.sort((a, b) => b.at - a.at);
  const members: PatternMemberView[] = [];
  for (const { id } of order.slice(0, MEMBERS_SHOWN)) {
    const pin = await r.ctx.db.get(id);
    if (pin === null) continue;
    members.push({
      hazard: pin._id,
      season: seasonOf(pin.firstReportedAt),
      reportedAt: pin.firstReportedAt,
      by: await personOf(r, pin.createdByUserId),
      confirms: pin.confirmCount,
      representative: pin._id === row.representativeHazardId,
    });
  }
  const rep = await r.ctx.db.get(row.representativeHazardId);
  return {
    members,
    membersCapped: row.memberHazardIds.length > MEMBERS_SHOWN,
    representative:
      rep === null
        ? null
        : {
            hazard: rep._id,
            rings: ringsOfShape(row),
            radiusMeters: row.radiusMeters ?? null,
            // None of its own on a stretch of shore (D554), which is an outline and nothing round it.
            bufferMeters: row.bufferMeters || null,
            by: await personOf(r, rep.createdByUserId),
          },
    nearLandmark: await nearestLandmarkOf(r.ctx, row.waterBodyId, row),
    suggestedType: row.suggestedFeatureType ?? null,
    computedAt: row.computedAt,
  };
}

/** A Recurrence task row (board 4.8's row): the pattern as it stands, *Also a candidate* as filed. */
export async function recurrenceRowOf({
  r,
  task,
  lake,
}: PassRowContext): Promise<RecurrenceRowFacts> {
  const row = await patternOfTask(r, task);
  return patternFactsOf(r, row, lake, 'twoOrMore', task.linkedSubjectId !== undefined);
}

/**
 * What a pass lane's row is built from (B01-7d): the task, its lake's name and geo facts — read from
 * the lake's library row on the list's path, never the lake itself (`lib/corpusTaskViews.ts`).
 */
export type PassRowContext = {
  r: CorpusReader;
  task: Doc<'corpusTasks'>;
  lake: string;
  geo: Doc<'bodyGeoFacts'> | null;
};

/** A Recurrence task item (board 4.8's inspector). */
export async function recurrenceItemOf(view: LaneViewContext): Promise<RecurrenceItemFacts> {
  const row = await patternOfTask(view.r, view.task);
  return {
    ...(await recurrenceRowOf({ ...view, lake: view.body.name })),
    ...(await itemExtraOf(view.r, row)),
  };
}

/** A pattern on a read-only tab, as its row (no task: its own `can`, no lock). */
async function patternRowOf(
  r: CorpusReader,
  row: Doc<'hazardRecurrence'>,
  tab: RecurrenceReadOnlyTab,
): Promise<RecurrencePatternRowView> {
  return {
    ...(await patternFactsOf(r, row, await lakeNameOf(r, row.waterBodyId), tab, false)),
    ref: patternRef(row._id),
    can: await patternCan(r.ctx, r.viewer, row),
    decided: null,
  };
}

/** The read-only tab a pattern in no pass reads as: promoted, suppressed, stale, else one winter. */
export function readOnlyTabOf(row: Doc<'hazardRecurrence'>): RecurrenceReadOnlyTab {
  if (row.promotedToFeatureId !== undefined) return 'promoted';
  if (row.suppressedAt !== undefined) return 'suppressed';
  if (row.staleSince !== undefined) return 'stale';
  return 'oneWinter';
}

/** Whether a pattern belongs on the *1 winter* tab: seen once, still waiting, not stale (fork 9). */
export function isOneWinter(row: Doc<'hazardRecurrence'>): boolean {
  return (
    row.seasonsObserved.length === 1 &&
    row.suppressedAt === undefined &&
    row.promotedToFeatureId === undefined &&
    row.staleSince === undefined
  );
}

/**
 * The tab's index range, newest first, always with a lower bound (each field is optional, so none of
 * these indexes is sparse): *1 winter* this pass's season's rows (`by_computed_season_and_priority`,
 * highest first, filtered); *Suppressed* and *Stale* `gt(0)`; *Promoted* `gt('')`, in feature order
 * (a feature id carries no time, so *Promoted* is not newest first: named in the phase doc).
 */
/**
 * Whether a pattern is on a read-only tab, as {@link tabRange}'s range and the page's filter hold it:
 * the field each index ranges on, and *1 winter*'s season and filter.
 */
function onTab(row: Doc<'hazardRecurrence'>, tab: RecurrenceReadOnlyTab, season: Season): boolean {
  if (tab === 'suppressed') return row.suppressedAt !== undefined;
  if (tab === 'stale') return row.staleSince !== undefined;
  if (tab === 'promoted') return row.promotedToFeatureId !== undefined;
  return row.computedForSeason === season && isOneWinter(row);
}

async function tabRange(r: CorpusReader, tab: RecurrenceReadOnlyTab) {
  const rows = r.ctx.db.query('hazardRecurrence');
  if (tab === 'suppressed') {
    return rows.withIndex('by_suppressed', (q) => q.gt('suppressedAt', 0)).order('desc');
  }
  if (tab === 'stale')
    return rows.withIndex('by_stale', (q) => q.gt('staleSince', 0)).order('desc');
  if (tab === 'promoted') {
    return rows
      .withIndex('by_promoted', (q) => q.gt('promotedToFeatureId', '' as Id<'bodyFeatures'>))
      .order('desc');
  }
  const season = (await passSeasonOfTabs(r.ctx)) ?? seasonOf(Date.now());
  return rows
    .withIndex('by_computed_season_and_priority', (q) => q.eq('computedForSeason', season))
    .order('desc');
}

/**
 * Whether a pattern's representative pin is still on record — the row draws its type. A pattern a
 * person kept (suppressed or promoted) is never deleted, so one whose pin was erased would otherwise
 * fail its tab's every page, for good; the list leaves it out instead. One cached read (the row's own).
 */
async function hasRepresentative(r: CorpusReader, row: Doc<'hazardRecurrence'>): Promise<boolean> {
  return (await pinOfOnce(r.ctx, row.representativeHazardId)) !== null;
}

/**
 * **A page of a read-only tab** (GR40): pattern rows, no task, one `.paginate()` in the `endCursor`
 * chain; *1 winter* filtered (a page filtered short is how it moves on, as `listQueue`'s was). A
 * search (`q`) is one bounded scan of the tab ({@link TAB_SEARCH_SCAN}) matched on the lake's and the
 * sub-area's names, not a chain.
 */
export async function recurrenceTabPage(
  r: CorpusReader,
  args: RecurrenceTabPageArgs,
): Promise<RecurrenceTabPage> {
  const range = await tabRange(r, args.tab);
  const keep = (row: Doc<'hazardRecurrence'>) => args.tab !== 'oneWinter' || isOneWinter(row);
  if (args.q !== '') {
    if (args.cursor !== null)
      return { rows: [], isDone: true, continueCursor: '', scanBudgetSpent: false };
    // A lake's id (the Body console's Hazards tab links with it): that lake's patterns on the tab,
    // read by the lake (`by_water_body`, at most the scan), not matched against names.
    const lake = r.ctx.db.normalizeId('waterBodies', args.q.trim());
    if (lake !== null) {
      const season = (await passSeasonOfTabs(r.ctx)) ?? seasonOf(Date.now());
      const mine = await r.ctx.db
        .query('hazardRecurrence')
        .withIndex('by_water_body', (q) => q.eq('waterBodyId', lake))
        .take(TAB_SEARCH_SCAN + 1);
      const rows: RecurrencePatternRowView[] = [];
      // A match past a full page says so (`scanBudgetSpent`), as a scan past its bound does.
      let full = false;
      for (const row of mine.slice(0, TAB_SEARCH_SCAN)) {
        if (!onTab(row, args.tab, season) || !(await hasRepresentative(r, row))) continue;
        if (rows.length === args.pageSize) {
          full = true;
          break;
        }
        rows.push(await patternRowOf(r, row, args.tab));
      }
      return {
        rows,
        isDone: true,
        continueCursor: '',
        scanBudgetSpent: full || mine.length > TAB_SEARCH_SCAN,
      };
    }
    const scanned = await range.take(TAB_SEARCH_SCAN + 1);
    const needle = args.q.toLowerCase();
    const rows: RecurrencePatternRowView[] = [];
    let full = false;
    for (const row of scanned.slice(0, TAB_SEARCH_SCAN).filter(keep)) {
      if (!(await hasRepresentative(r, row))) continue;
      const view = await patternRowOf(r, row, args.tab);
      if (!`${view.lake} ${view.place ?? ''}`.toLowerCase().includes(needle)) continue;
      if (rows.length === args.pageSize) {
        full = true;
        break;
      }
      rows.push(view);
    }
    return {
      rows,
      isDone: true,
      continueCursor: '',
      scanBudgetSpent: full || scanned.length > TAB_SEARCH_SCAN,
    };
  }
  const page = await range.paginate({
    cursor: args.cursor,
    numItems: args.pageSize,
    ...(args.endCursor !== null ? { endCursor: args.endCursor } : {}),
  });
  const rows: RecurrencePatternRowView[] = [];
  for (const row of page.page.filter(keep)) {
    if (await hasRepresentative(r, row)) rows.push(await patternRowOf(r, row, args.tab));
  }
  return {
    rows,
    isDone: page.isDone,
    continueCursor: page.continueCursor,
    ...(page.splitCursor ? { splitCursor: page.splitCursor } : {}),
    ...(page.pageStatus ? { pageStatus: page.pageStatus } : {}),
    scanBudgetSpent: false,
  };
}

/**
 * A pattern in no pass, as its item (`?item=pattern:<id>` when `passTaskOfRef` finds no task); `null`
 * for no such row. Its tab is what it reads as ({@link readOnlyTabOf}).
 */
export async function patternItemOf(
  r: CorpusReader,
  id: Id<'hazardRecurrence'>,
): Promise<RecurrencePatternItemView | null> {
  const row = await r.ctx.db.get(id);
  if (row === null) return null;
  return { ...(await patternRowOf(r, row, readOnlyTabOf(row))), ...(await itemExtraOf(r, row)) };
}
