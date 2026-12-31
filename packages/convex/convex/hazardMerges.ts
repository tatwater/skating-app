/**
 * **Corpus's Hazard merges** (Co2; fork 14's cross-lake list) — every automatic hazard merge of one
 * season, across every lake, newest first, with what the console says of each: the lake, the two
 * pins (each with its own type: pins fold by hazard family, so thin ice and open water can fold
 * together), the overlap the bar judged, and whether the pair is still merged. *Unmerge* is the
 * Body console's own write (`hazards.unmerge`, with the merge the page read as `survivorId`), and
 * its Undo the existing re-merge (`lib/undoHandlersCorpus`' `unmerge_hazards`).
 *
 * **Bounded, and never a corpus-wide scan.** A merge is a `merge_hazards` audit row, read through
 * `moderationActions.by_action_time` — the verb, then a season's `[1 July, 1 July)` — so a season is
 * one index range and no other table is walked:
 *
 * - {@link listPage}: up to {@link MERGE_PAGE_SIZE} merge rows after the page's position (its
 *   `createdAt` and creation time: the index's order), each row then read whole — its two pins, its
 *   lake's name (the Bodies library row, never the body's outline), the people, and, for a pair no
 *   longer merged, the newest unmerges on the folded pin. **Bounded by bytes as well as rows**: every
 *   read goes through the request's read budget (`lib/readBudget`, 11 MiB beside the caller's
 *   profile), started only when its worst case still fits and then charged what it really weighs. A
 *   hazard is up to the 1 MiB document limit (its stored union footprint, clipped to its lake, is
 *   uncapped), so ten rows of heavy pins can't all be read: the page stops before the first row it
 *   can't read whole and ends there — or, pinned, says `SplitRequired` after its last row. Worst case
 *   a page reads its 11 MiB and no more: the merge rows at what they weigh, then per row two hazards,
 *   a library row, up to three profiles and up to five unmerge rows, each admitted only within what
 *   is left. The first row always fits (its worst case, every read at the document limit, is 11 MiB
 *   less what the merge rows weighed — so a page always moves on). The state filter runs on the
 *   page it read, so a page can hold fewer rows than it read, even none; the chain reads on
 *   (`isDone` says when the season is through).
 * - {@link seasonCount}: the same range, at most {@link MERGE_COUNT_CAP} + 1 rows, never their pins:
 *   past the cap the count is a floor, said `capped` (*1,000+ merges*), never a wrong number.
 * - {@link item}: one row, read as the list reads it — what the inspector draws, live — and the town
 *   the hazard's center is in (Co43), resolved on this one row, never stored.
 * - {@link shapes}: the two pins' outlines for the inspector's map, apart from the item so a map that
 *   fails to load leaves the pins named.
 *
 * **What a row says when the record is thin**: a row from before the overlap and the lake were
 * recorded (`overlap: null`; its lake from the pins); a folded pin erased since (its author withdrew
 * it): `folded: null`, nothing to unmerge; a skater who deleted their account: `deleted`, the name the
 * tombstone holds. Nothing here says anything about the ice (D3): a merge is two drawings folded into
 * one, and the map draws exactly what was drawn.
 */

import {
  DELETED_DISPLAY_NAME,
  type HazardType,
  hazardCenterPoint,
  isBrowsableSeason,
  SCOPE_ALL,
  type Season,
  seasonEndMs,
  seasonOf,
  seasonStartMs,
} from '@skating/core';
import { v } from 'convex/values';
import type { MultiPolygon, Polygon } from 'geojson';
import type { Doc, Id } from './_generated/dataModel';
import { type QueryCtx, query } from './_generated/server';
import { type PointTown, townAtPoint } from './adminAreas';
import { requireCapability } from './lib/auth';
import { photoOf } from './lib/authorView';
import { drawnFootprintOf, resolveHazardSurvivor } from './lib/hazardMerge';
import {
  CHARGED_QUERY_BUDGET,
  type ReadBudget,
  type RowKind,
  requestBudget,
} from './lib/readBudget';
import { decodePosition, encodePosition, type Position, within } from './lib/recordReads';
import { literals } from './lib/validators';

/** The list's state filter: every merge, the pairs still merged, the pairs unmerged since. */
export const HAZARD_MERGE_STATES = ['all', 'merged', 'unmerged'] as const;
export type HazardMergeStateFilter = (typeof HAZARD_MERGE_STATES)[number];

/** Merge rows one page reads (whatever the filter keeps of them). */
export const MERGE_PAGE_SIZE = 10;
/** The most rows the season's count reads: past it, the count is a floor. */
export const MERGE_COUNT_CAP = 1_000;
/** Unmerges on one pin the state read looks through for the one out of this merge. */
const UNMERGE_LOOKBACK = 5;
/** Body merges the lake of a merge whose pins are both erased is followed through, at most. */
const LAKE_HOPS = 4;

/** A person a row names: a skater who drew a pin, or the staffer who unmerged. */
export type MergePerson = {
  name: string;
  /** Their handle; `null` for a deleted account (its handle is reserved, never shown). */
  handle: string | null;
  /** Their account is deleted, or its deletion requested: the tombstone's name. */
  deleted: boolean;
  profileImageUrl?: string;
};

/** One of the merge's two pins, as it stands now. */
export type MergePin = {
  hazardId: Id<'hazards'>;
  type: HazardType;
  /** Who drew it; `null` when no profile is on record. */
  by: MergePerson | null;
  /** When it was first reported. */
  reportedAt: number;
  /** Its own *still here* confirms. */
  confirms: number;
  /** Healed and archived (`leftLakeAt` when), or active. */
  status: 'active' | 'archived';
  leftLakeAt: number | null;
  /** Hidden or removed by a moderator, or withdrawn by its author (`withdrawn`). */
  hidden: boolean;
  withdrawn: boolean;
  /** Its sub-area's name, when it was drawn in one. */
  subArea: string | null;
};

/** Where the pair stands now. */
export type HazardMergeState =
  | { kind: 'merged' }
  /** The folded pin was erased since (its author withdrew it): nothing to unmerge. */
  | { kind: 'erased' }
  | {
      kind: 'unmerged';
      /** Who unmerged it, and when, with their reason — `null` each when no unmerge is found. */
      by: MergePerson | null;
      at: number | null;
      reason: string | null;
    };

/** One automatic merge, as the list and the inspector draw it. */
export type HazardMergeView = {
  actionId: Id<'moderationActions'>;
  mergedAt: number;
  season: Season;
  /**
   * The lake the pins are on now (a body merge or a refile moves them, and the row follows); the
   * row's own record only when both pins are erased, followed through a body merge. `null` when
   * nothing says; its `name` `null` when the lake is no longer listed (removed, or merged away).
   */
  lake: { id: Id<'waterBodies'>; name: string | null } | null;
  /** The overlap the bar judged, 0–1; `null` on a row from before it was recorded. */
  overlap: number | null;
  /**
   * Whose drawing set the merge off — the pin just created, which may be either (the earlier sighting
   * survives); `null` on a row from before it was recorded.
   */
  triggeredBy: 'kept' | 'folded' | null;
  /** The kept pin's id, as the row recorded it — what an Unmerge names, even once it is erased. */
  keptId: Id<'hazards'> | null;
  /** The pin kept (the earlier); `null` once erased. */
  kept: MergePin | null;
  /** The pin folded in; `null` once erased. */
  folded: MergePin | null;
  state: HazardMergeState;
};

/** A page of the list, in the console chain's terms (`reads/pageChain`). */
export type HazardMergePage = {
  rows: HazardMergeView[];
  isDone: boolean;
  continueCursor: string;
  splitCursor?: string | null;
  pageStatus?: 'SplitRecommended' | 'SplitRequired' | null;
};

type MergeMeta = {
  survivorId?: string;
  automatic?: boolean;
  waterBodyId?: string;
  overlap?: unknown;
  triggerId?: string;
};
const metaOf = (row: Doc<'moderationActions'>): MergeMeta => (row.metadata ?? {}) as MergeMeta;

/** An automatic merge's row: the machine's (no actor), naming the pin it kept. */
export function isAutomaticMerge(row: Doc<'moderationActions'>): boolean {
  return (
    row.action === 'merge_hazards' &&
    row.targetType === 'hazard' &&
    row.actorId === undefined &&
    typeof metaOf(row).survivorId === 'string'
  );
}

/** The season asked for, or this one for a season no read would browse. */
function seasonAsked(season: number): Season {
  return isBrowsableSeason(season) ? season : seasonOf(Date.now());
}

/** The season's merge rows, newest first: one index range. */
function seasonRange(ctx: QueryCtx, season: Season) {
  return ctx.db
    .query('moderationActions')
    .withIndex('by_action_time', (q) =>
      q
        .eq('action', 'merge_hazards')
        .gte('createdAt', seasonStartMs(season))
        .lt('createdAt', seasonEndMs(season)),
    )
    .order('desc');
}

/** A row's read that its page's budget couldn't admit: the page ends before that row. */
class Cut extends Error {}

/**
 * One request's reads, each id once (a page names the same lake and the same people often), every
 * read admitted by the request's budget at its worst case and charged what it weighs — and a read
 * the budget can't admit throws {@link Cut}, so a row is read whole or not at all.
 */
class Reads {
  private readonly people = new Map<string, MergePerson | null>();
  private readonly names = new Map<string, string | null>();
  constructor(
    private readonly ctx: QueryCtx,
    private readonly budget: ReadBudget,
  ) {}

  private async one<T>(kind: RowKind, read: () => Promise<T>): Promise<T> {
    const got = await this.budget.measured(kind, read);
    if (got === undefined) throw new Cut();
    return got;
  }

  async take<T>(kind: RowKind, n: number, read: (n: number) => Promise<T[]>): Promise<T[]> {
    if (!this.budget.affordsRead(kind, n)) throw new Cut();
    return this.budget.takeWeighed(kind, n, read);
  }

  async person(id: Id<'profiles'> | undefined): Promise<MergePerson | null> {
    if (id === undefined) return null;
    if (this.people.has(id)) return this.people.get(id) ?? null;
    const p = await this.one('profile', () => this.ctx.db.get(id));
    const found = p === null ? null : personOf(p);
    this.people.set(id, found);
    return found;
  }

  /** A lake's name from its Bodies library row (every listed body has one); `null` when unlisted. */
  async lakeName(id: Id<'waterBodies'>): Promise<string | null> {
    if (this.names.has(id)) return this.names.get(id) ?? null;
    const row = await this.one('bodyLibraryRow', () =>
      this.ctx.db
        .query('bodyLibraryRows')
        .withIndex('by_body', (q) => q.eq('waterBodyId', id).eq('scope', SCOPE_ALL))
        .first(),
    );
    const name = row?.name ?? null;
    this.names.set(id, name);
    return name;
  }

  /** Where a body merged away went: followed through `mergedIntoId` (D36), a few hops at most. */
  async survivingLake(id: Id<'waterBodies'>): Promise<Id<'waterBodies'>> {
    let at = id;
    for (let hops = 0; hops < LAKE_HOPS; hops++) {
      const body = await this.one('waterBody', () => this.ctx.db.get(at));
      if (body?.mergedIntoId === undefined) return at;
      at = body.mergedIntoId;
    }
    return at;
  }

  hazard(id: string | undefined): Promise<Doc<'hazards'> | null> {
    const hazardId = id === undefined ? null : this.ctx.db.normalizeId('hazards', id);
    return hazardId === null
      ? Promise.resolve(null)
      : this.one('hazard', () => this.ctx.db.get(hazardId));
  }
}

/** A profile as a row names it: a deleted account by the tombstone's name, with no handle. */
export function personOf(p: Doc<'profiles'>): MergePerson {
  const deleted = p.status === 'deleted' || p.deletionRequestedAt !== undefined;
  return {
    name: deleted ? DELETED_DISPLAY_NAME : p.displayName,
    handle: deleted || p.username === '' ? null : p.username,
    deleted,
    ...photoOf(p),
  };
}

async function pinOf(reads: Reads, h: Doc<'hazards'> | null): Promise<MergePin | null> {
  if (h === null) return null;
  return {
    hazardId: h._id,
    type: h.type,
    by: await reads.person(h.createdByUserId),
    reportedAt: h.firstReportedAt,
    confirms: h.confirmCount,
    status: h.status,
    leftLakeAt: h.leftLakeAt ?? null,
    hidden: h.moderationStatus !== 'visible',
    withdrawn: h.authorDeletedAt !== undefined,
    subArea: h.subAreaName ?? null,
  };
}

/**
 * Where the pair stands: merged while the folded pin still points at the kept one; else the newest
 * unmerge out of this merge (`survivorId`, after the merge), or — with none — erased (the folded pin
 * gone) or unmerged by no one on record.
 */
async function stateOf(
  ctx: QueryCtx,
  reads: Reads,
  row: Doc<'moderationActions'>,
  loser: Doc<'hazards'> | null,
): Promise<HazardMergeState> {
  const survivorId = metaOf(row).survivorId;
  if (loser !== null && loser.mergedIntoHazardId === survivorId) return { kind: 'merged' };
  const unmerges = await reads.take('moderationAction', UNMERGE_LOOKBACK, (n) =>
    ctx.db
      .query('moderationActions')
      .withIndex('by_target_action', (q) =>
        q.eq('targetType', 'hazard').eq('targetId', row.targetId).eq('action', 'unmerge_hazards'),
      )
      .order('desc')
      .take(n),
  );
  const out = unmerges.find(
    (u) =>
      u.createdAt >= row.createdAt &&
      (u.metadata as { survivorId?: string } | undefined)?.survivorId === survivorId,
  );
  if (out === undefined) {
    return loser === null
      ? { kind: 'erased' }
      : { kind: 'unmerged', by: null, at: null, reason: null };
  }
  return {
    kind: 'unmerged',
    by: await reads.person(out.actorId),
    at: out.createdAt,
    reason: out.reason.trim() === '' ? null : out.reason,
  };
}

/**
 * The lake a merge is on: its pins' own, as they stand now — a body merge or a refile moves a pin,
 * and the map (`shapes`) draws it there — and the row's record only when both are erased, followed
 * through any body merge since.
 */
async function lakeOf(
  ctx: QueryCtx,
  reads: Reads,
  meta: MergeMeta,
  survivor: Doc<'hazards'> | null,
  loser: Doc<'hazards'> | null,
): Promise<Id<'waterBodies'> | null> {
  const live = survivor?.waterBodyId ?? loser?.waterBodyId;
  if (live !== undefined) return live;
  const recorded =
    typeof meta.waterBodyId === 'string'
      ? ctx.db.normalizeId('waterBodies', meta.waterBodyId)
      : null;
  return recorded === null ? null : reads.survivingLake(recorded);
}

/** One automatic merge row, read whole (or {@link Cut}, when the budget can't). */
async function viewOf(
  ctx: QueryCtx,
  reads: Reads,
  row: Doc<'moderationActions'>,
): Promise<HazardMergeView> {
  return (await pinsAndView(ctx, reads, row)).view;
}

/** {@link viewOf}, with the two pins it read (`null` each once erased). */
async function pinsAndView(
  ctx: QueryCtx,
  reads: Reads,
  row: Doc<'moderationActions'>,
): Promise<{
  view: HazardMergeView;
  survivor: Doc<'hazards'> | null;
  loser: Doc<'hazards'> | null;
}> {
  const meta = metaOf(row);
  const loser = await reads.hazard(row.targetId);
  const survivor = await reads.hazard(meta.survivorId);
  const lakeId = await lakeOf(ctx, reads, meta, survivor, loser);
  const name = lakeId === null ? null : await reads.lakeName(lakeId);
  const kept = await pinOf(reads, survivor);
  const folded = await pinOf(reads, loser);
  const state = await stateOf(ctx, reads, row, loser);
  const view: HazardMergeView = {
    actionId: row._id,
    mergedAt: row.createdAt,
    season: seasonOf(row.createdAt),
    lake: lakeId === null ? null : { id: lakeId, name },
    overlap:
      typeof meta.overlap === 'number' && Number.isFinite(meta.overlap) ? meta.overlap : null,
    triggeredBy:
      meta.triggerId === undefined
        ? null
        : meta.triggerId === row.targetId
          ? 'folded'
          : meta.triggerId === meta.survivorId
            ? 'kept'
            : null,
    keptId:
      typeof meta.survivorId === 'string' ? ctx.db.normalizeId('hazards', meta.survivorId) : null,
    kept,
    folded,
    state,
  };
  return { view, survivor, loser };
}

/** Whether a row's state is the one the filter keeps (an erased pin reads as still merged). */
export function keptBy(filter: HazardMergeStateFilter, state: HazardMergeState): boolean {
  if (filter === 'all') return true;
  return filter === 'unmerged' ? state.kind === 'unmerged' : state.kind !== 'unmerged';
}

/** A merge row's place in the list's order: its `createdAt`, then the index's creation time. */
const positionOf = (row: Doc<'moderationActions'>): Position => ({
  key: row.createdAt,
  ct: row._creationTime,
});

/**
 * Up to `n` of the season's merge rows after `after`, newest first: the index range in two parts —
 * the rows tied with it on `createdAt` (read only when there is a position), then the older ones —
 * each charged what it weighs.
 */
async function rowsAfter(
  ctx: QueryCtx,
  reads: Reads,
  season: Season,
  after: Position | null,
  n: number,
): Promise<Doc<'moderationActions'>[]> {
  const start = seasonStartMs(season);
  const end = seasonEndMs(season);
  const tied =
    after === null || after.key < start || after.key >= end
      ? []
      : await reads.take('moderationAction', n, (k) =>
          ctx.db
            .query('moderationActions')
            .withIndex('by_action_time', (q) =>
              q
                .eq('action', 'merge_hazards')
                .eq('createdAt', after.key)
                .lt('_creationTime', after.ct),
            )
            .order('desc')
            .take(k),
        );
  if (tied.length >= n) return tied;
  const rest = await reads.take('moderationAction', n - tied.length, (k) =>
    ctx.db
      .query('moderationActions')
      .withIndex('by_action_time', (q) =>
        q
          .eq('action', 'merge_hazards')
          .gte('createdAt', start)
          .lt('createdAt', after === null ? end : Math.min(after.key, end)),
      )
      .order('desc')
      .take(k),
  );
  return [...tied, ...rest];
}

/**
 * **A page of the season's automatic merges**, newest first, kept by the state filter. The console
 * chain's pages (`reads/pageChain`): a page read past is pinned to `(cursor, endCursor]` and keeps
 * that end; one that can't return every row up to it (more than a page's rows joined it, or its rows
 * weigh more than the budget reads) says `SplitRequired`, split after its last row. At most
 * {@link MERGE_PAGE_SIZE} rows read, and never more bytes than the request's budget.
 */
export const listPage = query({
  args: {
    season: v.number(),
    state: literals(HAZARD_MERGE_STATES),
    cursor: v.union(v.string(), v.null()),
    endCursor: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, { season, state, cursor, endCursor }): Promise<HazardMergePage> => {
    await requireCapability(ctx, 'corpus.read');
    const reads = new Reads(ctx, requestBudget(ctx, CHARGED_QUERY_BUDGET));
    const after = decodePosition(cursor);
    const end = decodePosition(endCursor);
    // One past the page: whether more follow.
    const found = await rowsAfter(ctx, reads, seasonAsked(season), after, MERGE_PAGE_SIZE + 1);
    const inRange = found.filter((row) => within(end, positionOf(row)));
    const rows: HazardMergeView[] = [];
    const read: Position[] = [];
    let cut = false;
    for (const row of inRange.slice(0, MERGE_PAGE_SIZE)) {
      if (isAutomaticMerge(row)) {
        let view: HazardMergeView;
        try {
          view = await viewOf(ctx, reads, row);
        } catch (err) {
          if (!(err instanceof Cut)) throw err;
          cut = true;
          break;
        }
        if (keptBy(state, view.state)) rows.push(view);
      }
      read.push(positionOf(row));
    }
    const last = read.at(-1);
    if (end !== null) {
      const whole = !cut && inRange.length <= MERGE_PAGE_SIZE;
      return {
        rows,
        isDone: false,
        continueCursor: endCursor as string,
        ...(!whole && {
          pageStatus: 'SplitRequired' as const,
          ...(last !== undefined && { splitCursor: encodePosition(last) }),
        }),
      };
    }
    const more = cut || found.length > MERGE_PAGE_SIZE;
    const at = last ?? after;
    return {
      rows,
      isDone: !more,
      continueCursor: at === null ? '' : encodePosition(at),
    };
  },
});

/**
 * **How many automatic merges the season holds** — the count line's figure. One range of at most
 * {@link MERGE_COUNT_CAP} + 1 rows; past the cap it is a floor, `capped`, never a number shown as whole.
 */
export const seasonCount = query({
  args: { season: v.number() },
  handler: async (ctx, { season }): Promise<{ count: number; capped: boolean }> => {
    await requireCapability(ctx, 'corpus.read');
    const rows = await seasonRange(ctx, seasonAsked(season)).take(MERGE_COUNT_CAP + 1);
    const capped = rows.length > MERGE_COUNT_CAP;
    const count = rows.slice(0, MERGE_COUNT_CAP).filter(isAutomaticMerge).length;
    return { count, capped };
  },
});

/** The automatic merge row an id names, or `null` (another verb, a person's merge, junk). */
async function mergeRow(ctx: QueryCtx, actionId: string): Promise<Doc<'moderationActions'> | null> {
  const id = ctx.db.normalizeId('moderationActions', actionId);
  const row = id === null ? null : await ctx.db.get(id);
  return row !== null && isAutomaticMerge(row) ? row : null;
}

/** One merge as the inspector draws it: the list's row, and the town the hazard is in. */
export type HazardMergeItem = HazardMergeView & {
  /**
   * The town that contains the hazard's center (the founder, 2026-12-17): the kept pin's own drawing
   * — its point, the middle of its line, a point inside its area (core's `hazardCenterPoint`) — or
   * the folded pin's once the kept one is erased. Never the lake's town: a lake can lie in several.
   * `null` when there is no usable point, no town contains it, or the read's budget ran out first.
   */
  town: PointTown | null;
};

/**
 * **One merge, as the inspector draws it** — live, so an unmerge from anywhere redraws it. The town
 * is resolved here, on the one row, so nothing is stored or backfilled: a cell read per ladder rung
 * and a boundary or two (`adminAreas.townAtPoint`), within the request's budget after the row.
 */
export const item = query({
  args: { actionId: v.string() },
  handler: async (ctx, { actionId }): Promise<HazardMergeItem | null> => {
    await requireCapability(ctx, 'corpus.read');
    const row = await mergeRow(ctx, actionId);
    if (row === null) return null;
    const budget = requestBudget(ctx, CHARGED_QUERY_BUDGET);
    const { view, survivor, loser } = await pinsAndView(ctx, new Reads(ctx, budget), row);
    const center = hazardCenterPoint((survivor ?? loser)?.geometry);
    const town = center === null ? null : await townAtPoint(ctx, center, budget);
    return { ...view, town: town ?? null };
  },
});

type Outline = Polygon | MultiPolygon;

/** A pin's two outlines: what its skater drew, and what the map draws for it now. */
export type MergePinShape = { drawn: Outline | null; shown: Outline | null };

/**
 * **The merge's map** — each pin's own drawing and what the map draws for it now (the kept pin's
 * union while merged; a pin's own outline once apart), and the lake they're on. Two hazard reads,
 * and one more for each hazard the kept one is under; the lake's shore is the console's
 * `waterBodies.get`. `null` for an id that names no merge.
 */
export const shapes = query({
  args: { actionId: v.string() },
  handler: async (
    ctx,
    { actionId },
  ): Promise<{
    lakeId: Id<'waterBodies'> | null;
    kept: MergePinShape | null;
    folded: MergePinShape | null;
  } | null> => {
    await requireCapability(ctx, 'corpus.read');
    const row = await mergeRow(ctx, actionId);
    if (row === null) return null;
    const reads = new Reads(ctx, requestBudget(ctx, CHARGED_QUERY_BUDGET));
    const [loser, survivor] = await Promise.all([
      reads.hazard(row.targetId),
      reads.hazard(metaOf(row).survivorId),
    ]);
    const shapeOf = (h: Doc<'hazards'> | null, onMap = h): MergePinShape | null => {
      if (h === null) return null;
      const drawn = drawnFootprintOf(h);
      return { drawn, shown: (onMap?.clippedFootprint as Outline | undefined) ?? drawn };
    };
    // One that was kept and folded into another since is on the map as that one.
    const onMap = survivor && (await resolveHazardSurvivor(ctx, survivor._id));
    return {
      lakeId: survivor?.waterBodyId ?? loser?.waterBodyId ?? null,
      kept: shapeOf(survivor, onMap ?? survivor),
      folded: shapeOf(loser),
    };
  },
});
