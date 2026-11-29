/**
 * **Place names, served from its own table in the frame's shapes** (B01-7c, GR23): `corpusTasks`'
 * `listPage` and `item` dispatch the lane here, and this pages `corpusPlaceNames` — never a task row,
 * which no place name has — so the page reads one API: the same `endCursor` chain, the same row and
 * item unions (a `placeNames` variant each), the same `can` and lock.
 *
 * - **The page**: one of the lane's tabs (`CORPUS_PLACE_NAME_TABS` — *Open*, the default; *Placed*;
 *   *Dismissed*), most mentioned first or fewest (`by_status_messages`, either order), one
 *   `.paginate()`, People's `endCursor` chain. A search (`q`) is one bounded read over `search_name`
 *   within the tab, at most {@link PLACE_NAME_SEARCH_SCAN} matches, best first (`scanBudgetSpent`
 *   past its bound or the page). No decided tail under the open list: the board draws tabs.
 * - **The row and item**: the contract's facts; `can` from `lib/corpusRules/placeNames.ts`; the lock
 *   from the row's own `decidedByUserId` / `decidedAt`, with the dismissal's own audit row for its
 *   undo (a placed name has none of its own: its landmark's row is the landmark's). The item's
 *   *Which lake* cards read each lake whole — the one the emails named and the candidates, at most
 *   `MAX_CANDIDATES` (8) all told; Champlain among them is the proof's bound (GR25). Its spellings
 *   carry their email counts (`lib/mentionReads.ts`, GR27).
 *
 * The `?item=` ref is `placeName:<id>` (core's `placeNameRef`). Bounds: a page reads its rows, each
 * row's setter and decider (once a request, `CorpusReader`) and, for a dismissed row, one audit row;
 * nothing here ranges over an optional field without `eq`.
 */

import type {
  CorpusListOrder,
  CorpusNameDismissReason,
  CorpusNameStatus,
  CorpusPlaceNameTab,
} from '@skating/core';
import type { Doc, Id } from '../../_generated/dataModel';
import type { CorpusCan } from '../corpusRules';
import { placeNameCan } from '../corpusRules/placeNames';
import type { CorpusDecidedState, CorpusPersonRef } from '../corpusTaskViews';
import { isListed } from '../listing';
import { mentionLoadOf, placeNameSpellingCounts } from '../mentionReads';
import type { CorpusReader } from './shared';

/** A search's matches read at most within the tab (`scanBudgetSpent` past it). */
export const PLACE_NAME_SEARCH_SCAN = 100;
/** *Which lake* cards an item reads at most: the load's `MAX_CANDIDATES`. */
export const PLACE_NAME_LAKES_CAP = 8;
/** Audit rows on a place name read to find the dismissal that decided it. */
const DECISION_READ = 5;

/**
 * A placed or dismissed name's lock facts, in the frame's lock shape (`CorpusDecidedState`): its
 * decision `placed` or `dismissed`, and the audit row that decided it — `null` for a decision with
 * none on record (the page draws the lock without an undo).
 */
export type PlaceNameDecidedState = Omit<CorpusDecidedState, 'decision' | 'actionId'> & {
  decision: 'placed' | 'dismissed';
  actionId: Id<'moderationActions'> | null;
};

/**
 * A Place names row (the frame's row for this lane: no task, no body). `can` and `decided` are the
 * frame's, as every lane's row carries them.
 */
export type PlaceNameRowView = {
  lane: 'placeNames';
  id: Id<'corpusPlaceNames'>;
  name: string;
  aliases: string[];
  states: string[];
  messages: number;
  skatedMessages: number;
  /** The lake it is on, and who set it: `setBy` `null` is the load's (*From the emails*). */
  lake: { id: Id<'waterBodies'>; label: string; setBy: CorpusPersonRef | null } | null;
  /** How many lakes the emails met it on (`candidateBodyIds`). */
  candidates: number;
  /** It already answers to landmarks on the map (GR28: *On N lakes* from the stored candidates). */
  alreadyNamed: boolean;
  status: CorpusNameStatus;
  /** A dismissed name's reason and note — the Dismissed tab's rows say why; `null` unless dismissed. */
  dismissed: { reason: CorpusNameDismissReason; note: string | null } | null;
  can: CorpusCan;
  decided: PlaceNameDecidedState | null;
};

/** A Place names item: the row's facts, and what its inspector adds. */
export type PlaceNameItemView = PlaceNameRowView & {
  /**
   * Each spelling with its email count (GR27); `suggested` on the one with strictly the most.
   * `emails: null` before any load of the mention counts (nothing to say, never a zero).
   */
  spellings: { value: string; emails: number | null; suggested: boolean }[];
  /** *Which lake*: each candidate, `suggested` on the lake the emails named (else none). */
  lakes: { id: Id<'waterBodies'>; name: string; states: string[]; suggested: boolean }[];
};

/** What `listPage` asks of the lane. */
export type PlaceNamesPageArgs = {
  /** The tab; `open` is the default. */
  tab: CorpusPlaceNameTab;
  /** The search, already trimmed and floored (`''`: none). */
  q: string;
  /** By mentions: most first (`desc`, the default) or fewest. */
  order: CorpusListOrder;
  cursor: string | null;
  endCursor: string | null;
  pageSize: number;
};

/** One page of the lane, in `listPage`'s shape less `pending` (the dispatcher adds it). */
export type PlaceNamesPage = {
  rows: PlaceNameRowView[];
  isDone: boolean;
  continueCursor: string;
  splitCursor?: string;
  pageStatus?: string;
  scanBudgetSpent: boolean;
};

/** A person as a row names them, or `null` when their profile is gone. */
async function personOf(
  r: CorpusReader,
  id: Id<'profiles'> | undefined,
): Promise<CorpusPersonRef | null> {
  const p = await r.profile(id);
  return p ? { userId: p._id, displayName: p.displayName } : null;
}

/** The dismissal's own audit row (the newest `dismiss_place_name` on the name), for its undo. */
async function dismissalRowOf(
  r: CorpusReader,
  row: Doc<'corpusPlaceNames'>,
): Promise<Id<'moderationActions'> | null> {
  const rows = await r.ctx.db
    .query('moderationActions')
    .withIndex('by_target', (q) => q.eq('targetType', 'corpusPlaceName').eq('targetId', row._id))
    .order('desc')
    .take(DECISION_READ);
  return rows.find((a) => a.action === 'dismiss_place_name')?._id ?? null;
}

/** A decided name's lock facts; `null` while open. */
async function decidedOfName(
  r: CorpusReader,
  row: Doc<'corpusPlaceNames'>,
): Promise<PlaceNameDecidedState | null> {
  if (row.status === 'open') return null;
  return {
    at: row.decidedAt ?? row.updatedAt,
    by: await personOf(r, row.decidedByUserId),
    decision: row.status,
    actionId: row.status === 'dismissed' ? await dismissalRowOf(r, row) : null,
    byMe: row.decidedByUserId === r.viewer._id,
  };
}

/** A place name as a list row draws it. */
export async function placeNameRowOf(
  r: CorpusReader,
  row: Doc<'corpusPlaceNames'>,
): Promise<PlaceNameRowView> {
  return {
    lane: 'placeNames',
    id: row._id,
    name: row.name,
    aliases: row.aliases,
    states: row.states,
    messages: row.messages,
    skatedMessages: row.skatedMessages,
    lake:
      row.waterBodyId === undefined
        ? null
        : {
            id: row.waterBodyId,
            label: row.lakeLabel ?? '',
            setBy: await personOf(r, row.lakeSetByUserId),
          },
    candidates: row.candidateBodyIds?.length ?? 0,
    alreadyNamed: row.alreadyNamed === true,
    status: row.status,
    dismissed:
      row.status === 'dismissed'
        ? { reason: row.dismissReason ?? 'other', note: row.dismissNote ?? null }
        : null,
    can: await placeNameCan(r.ctx, r.viewer, row),
    decided: await decidedOfName(r, row),
  };
}

/** A page of Place names: one tab, by mentions either way, or a search within the tab. */
export async function placeNamesPage(
  r: CorpusReader,
  args: PlaceNamesPageArgs,
): Promise<PlaceNamesPage> {
  const { ctx } = r;
  if (args.q !== '') {
    // One page: a later page of a search reads nothing (there is none).
    if (args.cursor !== null) {
      return { rows: [], isDone: true, continueCursor: '', scanBudgetSpent: false };
    }
    const found = await ctx.db
      .query('corpusPlaceNames')
      .withSearchIndex('search_name', (x) => x.search('searchText', args.q).eq('status', args.tab))
      .take(PLACE_NAME_SEARCH_SCAN + 1);
    const rows: PlaceNameRowView[] = [];
    for (const row of found.slice(0, Math.min(args.pageSize, PLACE_NAME_SEARCH_SCAN))) {
      rows.push(await placeNameRowOf(r, row));
    }
    return {
      rows,
      isDone: true,
      continueCursor: '',
      scanBudgetSpent: found.length > rows.length,
    };
  }
  const page = await ctx.db
    .query('corpusPlaceNames')
    .withIndex('by_status_messages', (q) => q.eq('status', args.tab))
    .order(args.order)
    .paginate({
      cursor: args.cursor,
      numItems: args.pageSize,
      ...(args.endCursor !== null ? { endCursor: args.endCursor } : {}),
    });
  const rows: PlaceNameRowView[] = [];
  for (const row of page.page) rows.push(await placeNameRowOf(r, row));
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
 * *Which lake*: the lake the emails named (the row's lake, when the load set it), then the
 * candidates, each once and listed, at most {@link PLACE_NAME_LAKES_CAP}; `suggested` on the emails'
 * lake. Each read whole (the cards draw its outline from the same read the head map makes).
 */
async function lakesOf(
  r: CorpusReader,
  row: Doc<'corpusPlaceNames'>,
): Promise<PlaceNameItemView['lakes']> {
  const fromEmails =
    row.waterBodyId !== undefined && row.lakeSetByUserId === undefined ? row.waterBodyId : null;
  const ids = [...new Set([...(fromEmails ? [fromEmails] : []), ...(row.candidateBodyIds ?? [])])];
  const lakes: PlaceNameItemView['lakes'] = [];
  for (const id of ids.slice(0, PLACE_NAME_LAKES_CAP)) {
    const body = await r.body(id);
    if (body === null || !isListed(body)) continue;
    lakes.push({
      id: body._id,
      name: body.name,
      states: body.states ?? [],
      suggested: body._id === fromEmails,
    });
  }
  return lakes;
}

/** One place name's item; `null` for no such row. */
export async function placeNameItemOf(
  r: CorpusReader,
  id: Id<'corpusPlaceNames'>,
): Promise<PlaceNameItemView | null> {
  const row = await r.ctx.db.get(id);
  if (row === null) return null;
  const load = await mentionLoadOf(r.ctx);
  return {
    ...(await placeNameRowOf(r, row)),
    spellings: await placeNameSpellingCounts(r.ctx, row, load),
    lakes: await lakesOf(r, row),
  };
}
