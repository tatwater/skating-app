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
 * - {@link listPage}: one `.paginate()` of {@link MERGE_PAGE_SIZE} rows (pinned pages from the
 *   console's chain), each row then read whole: its two pins, its lake (one read a page per lake),
 *   the people (one read a page per person), and — only for a pair no longer merged — the newest
 *   unmerge on the folded pin. The state filter runs on the page it read, so a page can hold fewer
 *   rows than it read, even none; the chain reads on (`isDone` says when the season is through).
 *   Worst case a page: 10 audit rows, 20 hazards, 10 bodies, 30 profiles and 10 index reads — about
 *   80 reads; its weight is the bodies' outlines (a body row is up to 1 MiB, so ten distinct large
 *   lakes in one page is the ceiling: under the 16 MiB a query may read).
 * - {@link seasonCount}: the same range, at most {@link MERGE_COUNT_CAP} + 1 rows, never their pins:
 *   past the cap the count is a floor, said `capped` (*1,000+ merges*), never a wrong number.
 * - {@link item}: one row, read as the list reads it — what the inspector draws, live.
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
  isBrowsableSeason,
  type Season,
  seasonEndMs,
  seasonOf,
  seasonStartMs,
} from '@skating/core';
import { v } from 'convex/values';
import type { MultiPolygon, Polygon } from 'geojson';
import type { Doc, Id } from './_generated/dataModel';
import { type QueryCtx, query } from './_generated/server';
import { requireCapability } from './lib/auth';
import { drawnFootprintOf } from './lib/hazardMerge';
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

/** A person a row names: a skater who drew a pin, or the staffer who unmerged. */
export type MergePerson = {
  id: Id<'profiles'>;
  name: string;
  /** Their handle; `null` for a deleted account (its handle is reserved, never shown). */
  handle: string | null;
  /** Their account is deleted, or its deletion requested: the tombstone's name. */
  deleted: boolean;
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
  /** The lake both pins were on; `null` when neither the row nor a pin says (both erased). */
  lake: { id: Id<'waterBodies'>; name: string } | null;
  /** The overlap the bar judged, 0–1; `null` on a row from before it was recorded. */
  overlap: number | null;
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

/** One request's reads, each id once: a page names the same lake and the same people often. */
class Reads {
  private readonly people = new Map<string, Promise<MergePerson | null>>();
  private readonly bodies = new Map<string, Promise<Doc<'waterBodies'> | null>>();
  constructor(private readonly ctx: QueryCtx) {}

  person(id: Id<'profiles'> | undefined): Promise<MergePerson | null> {
    if (id === undefined) return Promise.resolve(null);
    let found = this.people.get(id);
    if (found === undefined) {
      found = this.ctx.db.get(id).then((p) => (p === null ? null : personOf(p)));
      this.people.set(id, found);
    }
    return found;
  }

  body(id: Id<'waterBodies'>): Promise<Doc<'waterBodies'> | null> {
    let found = this.bodies.get(id);
    if (found === undefined) {
      found = this.ctx.db.get(id);
      this.bodies.set(id, found);
    }
    return found;
  }

  hazard(id: string | undefined): Promise<Doc<'hazards'> | null> {
    const hazardId = id === undefined ? null : this.ctx.db.normalizeId('hazards', id);
    return hazardId === null ? Promise.resolve(null) : this.ctx.db.get(hazardId);
  }
}

/** A profile as a row names it: a deleted account by the tombstone's name, with no handle. */
export function personOf(p: Doc<'profiles'>): MergePerson {
  const deleted = p.status === 'deleted' || p.deletionRequestedAt !== undefined;
  return {
    id: p._id,
    name: deleted ? DELETED_DISPLAY_NAME : p.displayName,
    handle: deleted || p.username === '' ? null : p.username,
    deleted,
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
  const unmerges = await ctx.db
    .query('moderationActions')
    .withIndex('by_target_action', (q) =>
      q.eq('targetType', 'hazard').eq('targetId', row.targetId).eq('action', 'unmerge_hazards'),
    )
    .order('desc')
    .take(UNMERGE_LOOKBACK);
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

/** One automatic merge row, read whole. */
async function viewOf(
  ctx: QueryCtx,
  reads: Reads,
  row: Doc<'moderationActions'>,
): Promise<HazardMergeView> {
  const meta = metaOf(row);
  const [loser, survivor] = await Promise.all([
    reads.hazard(row.targetId),
    reads.hazard(meta.survivorId),
  ]);
  const lakeId =
    (typeof meta.waterBodyId === 'string'
      ? ctx.db.normalizeId('waterBodies', meta.waterBodyId)
      : null) ??
    loser?.waterBodyId ??
    survivor?.waterBodyId ??
    null;
  const body = lakeId === null ? null : await reads.body(lakeId);
  const [kept, folded, state] = await Promise.all([
    pinOf(reads, survivor),
    pinOf(reads, loser),
    stateOf(ctx, reads, row, loser),
  ]);
  return {
    actionId: row._id,
    mergedAt: row.createdAt,
    season: seasonOf(row.createdAt),
    lake: lakeId === null ? null : { id: lakeId, name: body?.name ?? '' },
    overlap:
      typeof meta.overlap === 'number' && Number.isFinite(meta.overlap) ? meta.overlap : null,
    kept,
    folded,
    state,
  };
}

/** Whether a row's state is the one the filter keeps (an erased pin reads as still merged). */
export function keptBy(filter: HazardMergeStateFilter, state: HazardMergeState): boolean {
  if (filter === 'all') return true;
  return filter === 'unmerged' ? state.kind === 'unmerged' : state.kind !== 'unmerged';
}

/**
 * **A page of the season's automatic merges**, newest first, kept by the state filter. Pinned pages
 * from the console's chain (`endCursor`); one `.paginate()`; at most {@link MERGE_PAGE_SIZE} rows read.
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
    const page = await seasonRange(ctx, seasonAsked(season)).paginate({
      cursor,
      numItems: MERGE_PAGE_SIZE,
      ...(endCursor !== undefined && endCursor !== null && { endCursor }),
      maximumRowsRead: MERGE_PAGE_SIZE * 4,
    });
    const reads = new Reads(ctx);
    const rows: HazardMergeView[] = [];
    for (const row of page.page) {
      if (!isAutomaticMerge(row)) continue;
      const view = await viewOf(ctx, reads, row);
      if (keptBy(state, view.state)) rows.push(view);
    }
    return {
      rows,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
      ...(page.splitCursor !== undefined && { splitCursor: page.splitCursor }),
      ...(page.pageStatus !== undefined && { pageStatus: page.pageStatus }),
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

/** **One merge, as the inspector draws it** — live, so an unmerge from anywhere redraws it. */
export const item = query({
  args: { actionId: v.string() },
  handler: async (ctx, { actionId }): Promise<HazardMergeView | null> => {
    await requireCapability(ctx, 'corpus.read');
    const row = await mergeRow(ctx, actionId);
    return row === null ? null : viewOf(ctx, new Reads(ctx), row);
  },
});

type Outline = Polygon | MultiPolygon;

/** A pin's two outlines: what its skater drew, and what the map draws for it now. */
export type MergePinShape = { drawn: Outline | null; shown: Outline | null };

/**
 * **The merge's map** — each pin's own drawing and what the map draws for it now (the kept pin's
 * union while merged; a pin's own outline once apart), and the lake they're on. Two hazard reads;
 * the lake's shore is the console's `waterBodies.get`. `null` for an id that names no merge.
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
    const reads = new Reads(ctx);
    const [loser, survivor] = await Promise.all([
      reads.hazard(row.targetId),
      reads.hazard(metaOf(row).survivorId),
    ]);
    const shapeOf = (h: Doc<'hazards'> | null): MergePinShape | null => {
      if (h === null) return null;
      const drawn = drawnFootprintOf(h);
      return { drawn, shown: (h.clippedFootprint as Outline | undefined) ?? drawn };
    };
    return {
      lakeId: survivor?.waterBodyId ?? loser?.waterBodyId ?? null,
      kept: shapeOf(survivor),
      folded: shapeOf(loser),
    };
  },
});
