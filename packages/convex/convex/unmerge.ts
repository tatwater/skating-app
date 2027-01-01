/**
 * **The unmerge of a body merge** (`unmerge_waterbody`, B01-5d, D291) — `merge_waterbody`'s inverse,
 * from the change set the merge recorded (`MergeChangeSet` `version: 2`, in `auditSnapshots`).
 *
 * A merge has no forward verb to call back: the rows it moved, the bays it re-clipped and the flags it
 * cleared come back only from what it recorded. So the unmerge restores **fields, never rows** (R10):
 * each field the merge wrote goes back to its before-value while it still holds what the merge wrote,
 * and every other field stays as it is now. Always **through the forward paths' side effects** (D291): each moved row is re-pointed the way the
 * merge re-pointed it (a report re-mirrors its bay join, an ask or a flag re-keys its Inbox item), and
 * everything derived — cells, summaries, library rows, name lists, stored counts, `inboxCounts` — is
 * recomputed by the paths that keep it, never patched.
 *
 * **What it refuses, before any write** (`unmergeRefusalOf`, the one function the offer and the run
 * ask, in one order): a merge recorded before `version: 2` (the dialog's sentence), a record with
 * parts missing, the loser no longer merged into the recorded survivor, the survivor gone or merged
 * into another body since, and the drawer of a merged drawing (D289: never decides their own drawing,
 * an undo included). The engine refuses the rest: undone, overtaken by a later row on the loser, the
 * capability (`corpus.duplicates`).
 *
 * **What it leaves, and says** (the B01-5d ruling, fork 1 (B)): a row that has moved again since the
 * merge — a report now on another body, an ask decided since, a bay or a landmark edited since, a
 * partner whose flag a moderator changed — is left where it is, counted on the unmerge's own audit
 * row (`metadata.left`, by kind, the first rows named), never a whole-unmerge refusal and never a
 * silent skip.
 *
 * **The survivor's lists are taken apart by difference** (fork 5 (A)): an entry that came only from
 * the loser and is still there goes back; one the survivor had before or gained since stays.
 *
 * **The shape** (the brief's *budget*): the first transaction runs the refusals, writes the unmerge's
 * row on the loser (its `undoes:` the merge row, through the engine's `asUndoOf`), restores both
 * bodies and the partners, reopens the drawing's Inbox item, and starts on the moved rows. Each page
 * takes rows by the transaction's live metrics (`batchHasRoom`), at least one a page, and schedules
 * the next (`unmergeRest`) carrying its audit context; a page whose unmerge is no longer current (a
 * row `undoes:` it, or the loser merged again) stops. The change set is an array sliced by offset, so
 * no page calls `.paginate()` at all. The last page recomputes the derived facts and schedules both
 * restamps.
 */

import { bodyLabel, bodySearchTextFor, refitOutcomeOf, sameJson } from '@skating/core';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  internalMutation,
  type MutationCtx,
  mutation,
  type QueryCtx,
  query,
} from './_generated/server';
import {
  type AuditContext,
  asContinuationOf,
  auditContextArgs,
  auditContextOf,
  composed,
  writeAudit,
} from './lib/audit';
import { requireCapability } from './lib/auth';
import { refreshPinnedFacts } from './lib/bodyGeo';
import { linkAuditRow, queueLibraryRefresh, stampChanged } from './lib/bodyLibrary';
import { refreshBodyNames, setNamesAllowance } from './lib/bodyNames';
import { recomputeBodySummary } from './lib/bodySummary';
import { syncWaterBodyCells } from './lib/cellIndex';
import { schedulePassResync } from './lib/corpusPass';
import { keepMissedPairs, syncBodyTasks, syncSubAreaTask } from './lib/corpusTasks';
import { inSnapshotOrder } from './lib/dedupQueue';
import { undoFold } from './lib/foldUndo';
import { markGeoStale } from './lib/geoStale';
import {
  batchHasRoom,
  bodySource,
  fileMember,
  flagSource,
  inboxBatch,
  pageIsFull,
  rekey,
  reopenItem,
  requestSource,
  type TxCost,
} from './lib/inboxItems';
import { OWN_FILING_REFUSAL } from './lib/inboxRules';
import { isListed } from './lib/listing';
import { syncMapRowOfBody } from './lib/mapRows';
import { OPEN_FLAG_STATUSES } from './lib/openFlags';
import { DOC_MAX, ROW_MAX } from './lib/readBudget';
import { mirrorReportSubAreas } from './lib/reportSubAreas';
import { zoomSortKey } from './lib/scoring';
import { unmergeRunningOn } from './lib/unmergeState';
import { putBackRefitRow, scheduleRestamp, syncCellsForParent } from './subAreas';
import {
  type MergeChangeSet,
  type MergeRowAfter,
  regionStatesFields,
  ruleStatesOf,
} from './waterBodies';

// ── The refusals: one function, one order, for the offer and the run ───────────────────────────────

/** The dialog's sentence for a merge recorded before its change set kept everything (`version: 2`). */
export const UNMERGE_PREDATES =
  'This merge was recorded before merges kept everything an unmerge needs, so it can’t be undone here.';
/** A change set whose stored parts, or whose version-2 fields, are not all there. */
export const UNMERGE_PARTS_MISSING =
  'Part of this merge’s record is missing, so it can’t be undone here.';
/** The loser is no longer merged into the survivor the merge chose. */
export const UNMERGE_LOSER_MOVED =
  'This body is no longer merged into the one this merge chose, so there is nothing to unmerge.';
/** The survivor is gone (a hard delete). */
export const UNMERGE_SURVIVOR_GONE =
  'The body this was merged into no longer exists, so it can’t be unmerged.';

/** A body of the pair is still being unmerged from another merge: that one ends first. */
export function unmergeBodyBusy(name: string): string {
  return `“${bodyLabel({ name })}” is still being unmerged from another merge. Let that finish — or resume or abandon it — first.`;
}

/** The survivor has since been merged into another body: that merge is undone first. */
export function unmergeSurvivorMerged(survivorName: string, intoName: string | null): string {
  const into = intoName === null ? 'another body' : `“${bodyLabel({ name: intoName })}”`;
  return `“${bodyLabel({ name: survivorName })}” has since been merged into ${into}. Unmerge it from ${into === 'another body' ? 'that body' : into} first.`;
}

/**
 * What the refusal reads: the change set as stored (`null`: none; `'missing'`: a part of it is not
 * there), and the bodies — the loser, the survivor, and the body the survivor was merged into since,
 * if it was.
 */
export interface UnmergeFacts {
  changeSet: MergeChangeSet | null | 'missing';
  loser: Doc<'waterBodies'> | null;
  survivor: Doc<'waterBodies'> | null;
  /** The body the survivor was merged into since, when it was (its name for the sentence). */
  survivorInto: Doc<'waterBodies'> | null;
}

/**
 * Whether a version-2 change set carries what the unmerge can't do without: the moved rows, the
 * before-images, the lists, the loser's review, and the partners' after-images whenever it has
 * partners. A list of side rows, re-clipped survivor bays or moved skates may be absent when empty.
 */
function isWhole(cs: MergeChangeSet): boolean {
  return (
    Array.isArray(cs.moved) &&
    Array.isArray(cs.dedupBefore) &&
    cs.dedupBefore.length > 0 &&
    Array.isArray(cs.deletedFavorites) &&
    Array.isArray(cs.subAreasBefore) &&
    Array.isArray(cs.landmarksBefore) &&
    Array.isArray(cs.landmarksAfter) &&
    cs.listsBefore !== undefined &&
    cs.loserReview !== undefined &&
    (cs.dedupBefore.length === 1 || Array.isArray(cs.dedupAfter)) &&
    // Which fields the merge wrote to each bay and label it changed (R10): without them the unmerge
    // could only write rows back whole, and wipe what was written to them since.
    (Array.isArray(cs.rowsAfter) ||
      (cs.subAreasBefore.length === 0 &&
        (cs.survivorSubAreasBefore ?? []).length === 0 &&
        cs.landmarksAfter.length === 0))
  );
}

/**
 * **Why this merge can't be unmerged now, or `null`** — the one rule the offer (the handler's
 * `refusal`) and the run (`unmergeBodyImpl`) both ask, on facts each reads its own way, in this order:
 * the record, the loser, the survivor, then who asks.
 */
export function unmergeRefusalOf(
  facts: UnmergeFacts,
  /** Who would unmerge it: the person who drew a merged drawing never decides it (D289). */
  viewerId?: Id<'profiles'>,
): string | null {
  const cs = facts.changeSet;
  if (cs === null) return UNMERGE_PREDATES;
  if (cs === 'missing') return UNMERGE_PARTS_MISSING;
  if (cs.version !== 2) return UNMERGE_PREDATES;
  if (!isWhole(cs)) return UNMERGE_PARTS_MISSING;
  const loser = facts.loser;
  if (loser?.dedupStatus !== 'merged' || loser.mergedIntoId !== cs.survivorId) {
    return UNMERGE_LOSER_MOVED;
  }
  const survivor = facts.survivor;
  if (!survivor) return UNMERGE_SURVIVOR_GONE;
  if (survivor.dedupStatus === 'merged' || survivor.mergedIntoId !== undefined) {
    return unmergeSurvivorMerged(survivor.name, facts.survivorInto?.name ?? null);
  }
  // One unmerge a body at a time (Greptile on #173): each marks both its bodies, and a second would
  // overwrite the first's marker on the body they share — the first's later pages then run unlocked,
  // and a merge in between strands its rows. The other finishes, is resumed or is abandoned first.
  for (const body of [loser, survivor]) {
    if (unmergeRunningOn(body) !== null) return unmergeBodyBusy(body.name);
  }
  if (viewerId !== undefined && cs.loserReview?.decidedItem && loser.createdByUserId === viewerId) {
    return OWN_FILING_REFUSAL;
  }
  return null;
}

/** The most parts of a change set the unmerge reads — far past any merge one transaction can make. */
export const CHANGE_SET_PARTS_MAX = 16;

/**
 * A merge's change set as stored, or `null` when there is none, or `'missing'` when its parts are not
 * all there (`lib/audit`'s `readSnapshot` throws on that; the unmerge says so in words instead).
 */
export async function readChangeSet(
  ctx: QueryCtx | MutationCtx,
  mergeActionId: Id<'moderationActions'>,
): Promise<MergeChangeSet | null | 'missing'> {
  const rows = await ctx.db
    .query('auditSnapshots')
    .withIndex('by_action', (q) => q.eq('actionId', mergeActionId))
    .take(CHANGE_SET_PARTS_MAX + 1);
  return changeSetOf(rows);
}

/** The change set the stored rows of one snapshot make, in part order. */
export function changeSetOf(
  rows: readonly Pick<Doc<'auditSnapshots'>, 'part' | 'payload'>[],
): MergeChangeSet | null | 'missing' {
  const first = rows[0];
  if (!first) return null;
  const payload = first.payload as { chunk?: unknown; of?: unknown } | null;
  if (typeof payload !== 'object' || payload === null || typeof payload.chunk !== 'string') {
    return first.payload as MergeChangeSet;
  }
  const of = payload.of;
  if (typeof of !== 'number' || rows.length !== of) return 'missing';
  const sorted = [...rows].sort((a, b) => a.part - b.part);
  if (sorted.some((row, k) => row.part !== k)) return 'missing';
  try {
    return JSON.parse(
      sorted.map((row) => (row.payload as { chunk: string }).chunk).join(''),
    ) as MergeChangeSet;
  } catch {
    return 'missing';
  }
}

/** The facts the run reads, plainly (the offer reads the same through its charged reader). */
async function factsFor(
  ctx: MutationCtx,
  mergeRow: Doc<'moderationActions'>,
): Promise<UnmergeFacts> {
  const loserId = ctx.db.normalizeId('waterBodies', mergeRow.targetId);
  const loser = loserId ? await ctx.db.get(loserId) : null;
  const changeSet = await readChangeSet(ctx, mergeRow._id);
  const survivorId =
    changeSet !== null && changeSet !== 'missing' ? changeSet.survivorId : undefined;
  const survivor = survivorId ? await ctx.db.get(survivorId) : null;
  const survivorInto = survivor?.mergedIntoId ? await ctx.db.get(survivor.mergedIntoId) : null;
  return { changeSet, loser, survivor, survivorInto };
}

// ── What is left, and where it is said ─────────────────────────────────────────────────────────────

/** The kinds of row the unmerge may leave where it is. */
export type LeftKind =
  | MergeChangeSet['moved'][number]['table']
  | 'gpsActivities'
  | 'deletedFavorites'
  | 'waterBodySubAreas'
  | 'bodyLandmarks'
  | 'partners'
  | 'sideActions';

/** How many left rows the unmerge's row names (every one is counted). */
export const LEFT_NAMED = 20;

/** What the unmerge left, as its row records it: a count by kind, and the first rows named. */
export interface UnmergeLeft {
  count: number;
  byKind: Partial<Record<LeftKind, number>>;
  rows: { kind: LeftKind; id: string }[];
}

const noneLeft = (): UnmergeLeft => ({ count: 0, byKind: {}, rows: [] });

function leave(left: UnmergeLeft, kind: LeftKind, id: string): void {
  left.count++;
  left.byKind[kind] = (left.byKind[kind] ?? 0) + 1;
  if (left.rows.length < LEFT_NAMED) left.rows.push({ kind, id });
}

/**
 * Add a page's left rows to the unmerge's row (`metadata.left`), and mark it `done` on the last page.
 * The pages run one after another, each scheduled by the last at its end, so the row has one writer
 * at a time.
 */
async function recordLeft(
  ctx: MutationCtx,
  unmergeId: Id<'moderationActions'>,
  page: UnmergeLeft,
  next: { cursor: UnmergeCursor | null; pageId?: Id<'_scheduled_functions'> },
): Promise<void> {
  const row = await ctx.db.get(unmergeId);
  if (!row) return;
  const metadata = (row.metadata ?? {}) as UnmergeMeta;
  const left = metadata.left ?? noneLeft();
  const byKind = { ...left.byKind };
  for (const [kind, n] of Object.entries(page.byKind) as [LeftKind, number][]) {
    byKind[kind] = (byKind[kind] ?? 0) + n;
  }
  const { stalled: _cleared, nextPageId: _was, ...rest } = metadata;
  await ctx.db.patch(unmergeId, {
    metadata: {
      ...rest,
      left: {
        count: left.count + page.count,
        byKind,
        rows: [...left.rows, ...page.rows].slice(0, LEFT_NAMED),
      },
      done: next.cursor === null || metadata.done === true,
      // Where the run stands, and the page that carries it on: what `receipt` and `resume` read.
      ...(next.cursor !== null ? { cursor: next.cursor } : {}),
      ...(next.pageId !== undefined ? { nextPageId: next.pageId } : {}),
    },
  });
}

/** What an unmerge's own row holds as it runs (`metadata`). */
interface UnmergeMeta {
  survivorId?: Id<'waterBodies'>;
  mergeActionId?: Id<'moderationActions'>;
  left?: UnmergeLeft;
  done?: boolean;
  /** The phase and offset the next page starts from. */
  cursor?: UnmergeCursor;
  /** The scheduled page carrying the run on — its state says whether the run is still moving. */
  nextPageId?: Id<'_scheduled_functions'>;
  /** A page found a state it couldn't carry on from, and said why. */
  stalled?: { code: UnmergeStallCode; at: number };
  /** Ended by a moderator (`unmerge.abandon`): its markers cleared, its row (the abandoning one). */
  abandoned?: { at: number; byUserId: Id<'profiles'>; actionId: Id<'moderationActions'> };
}

/**
 * A page that can't carry its unmerge on says so on the unmerge's row — never just returns: the run
 * is owed, both bodies stay marked (so neither can be merged meanwhile), and `receipt` reads it stalled
 * until a moderator resumes it.
 */
async function stall(ctx: MutationCtx, unmergeId: Id<'moderationActions'>, code: UnmergeStallCode) {
  const row = await ctx.db.get(unmergeId);
  if (!row) return;
  const metadata = (row.metadata ?? {}) as UnmergeMeta;
  await ctx.db.patch(unmergeId, { metadata: { ...metadata, stalled: { code, at: Date.now() } } });
}

// ── The run ────────────────────────────────────────────────────────────────────────────────────────

/** The phases a run walks, in order; each is the change set's list sliced from an offset. */
export const PHASES = [
  'moved',
  'activities',
  'favorites',
  'bays',
  'landmarks',
  'sides',
  'derived',
] as const;
export type Phase = (typeof PHASES)[number];

/**
 * The most time a page spends taking rows before it stops and schedules the next (B01-5d, R11):
 * Convex fails a function past 1 s, and no transaction metric counts time — the real-backend proof
 * measured an unmerge page of 867 reports in two bays at 772 ms. Half the limit, leaving the first
 * page's own work before its rows, and a row's worst step, room under it. A test seam (`ms`).
 */
export const PAGE_TIME = { ms: 500 };

/** Where a run stands: the phase, and the offset into its list. */
export interface UnmergeCursor {
  phase: Phase;
  from: number;
}

/**
 * **Unmerge a body merge** — `undo.run` on a `merge_waterbody` row, inside the engine's `asUndoOf`
 * (so the row written here `undoes:` the merge). The refusals first, before any write; then the
 * unmerge's row on the loser, both bodies and the partners, the drawing's item, and the first page.
 * Returns the unmerge's row.
 */
export async function unmergeBodyImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  args: { mergeRow: Doc<'moderationActions'>; reason: string },
): Promise<Id<'moderationActions'>> {
  const { mergeRow } = args;
  const facts = await factsFor(ctx, mergeRow);
  const why = unmergeRefusalOf(facts, actor._id);
  if (why !== null) throw new ConvexError(why);
  const cs = facts.changeSet as MergeChangeSet;
  const loser = facts.loser as Doc<'waterBodies'>;
  const survivor = facts.survivor as Doc<'waterBodies'>;
  const now = Date.now();
  const unmergeId = await writeAudit(ctx, {
    actorId: actor._id,
    action: 'unmerge_waterbody',
    targetType: 'waterbody',
    targetId: loser._id,
    reason: args.reason,
    metadata: {
      survivorId: survivor._id,
      mergeActionId: mergeRow._id,
      left: noneLeft(),
      done: false,
    },
    createdAt: now,
  });
  // The row is on the loser; linked to the survivor too, so both bodies' History say how it went.
  await linkAuditRow(
    ctx,
    {
      actionId: unmergeId,
      action: 'unmerge_waterbody',
      targetType: 'waterbody',
      targetId: loser._id,
      createdAt: now,
      actorId: actor._id,
    },
    [survivor._id],
  );
  const left = noneLeft();
  // A fold's child goes first (B01-7b, D321): removed when it stands as created, else left and counted.
  const foldLeft = await undoFold(ctx, mergeRow, { actorId: actor._id, unmergeId });
  if (foldLeft !== null) leave(left, foldLeft.kind, foldLeft.id);
  await restoreBodies(ctx, cs, loser, survivor, unmergeId);
  await restorePartners(ctx, cs, left);
  // The drawing's Inbox item reopens (B01-5d): the member its merge closed, then the drawing re-filed,
  // as a return to review does (`moveDrawnReview`), so `inboxCounts` move back with it.
  if (cs.loserReview?.decidedItem) {
    await reopenItem(ctx, mergeRow._id);
    await fileMember(ctx, bodySource(loser._id));
  }
  await runPage(ctx, {
    cs,
    mergeRow,
    unmergeId,
    actorId: actor._id,
    cursor: { phase: 'moved', from: 0 },
    left,
  });
  return unmergeId;
}

/**
 * Rows 1 and 2 of the brief's table: the loser untombstoned with its lists, review status and dedup
 * fields as they stood; the survivor's lists taken apart by difference. Region states, the search
 * string and the pinned facts follow each list, as every writer of them keeps them; the loser's cells
 * follow its listing.
 */
async function restoreBodies(
  ctx: MutationCtx,
  cs: MergeChangeSet,
  loser: Doc<'waterBodies'>,
  survivor: Doc<'waterBodies'>,
  /** The unmerge's row, marked on both bodies until its last page (R10): neither merges meanwhile. */
  unmergeId: Id<'moderationActions'>,
): Promise<void> {
  const lists = cs.listsBefore as NonNullable<MergeChangeSet['listsBefore']>;
  // The survivor: what came only from the loser and is still there goes back; what it had before, or
  // gained since, stays (D291, fork 5 (A)). An alias is the same alias case aside, a link by its URL —
  // the union's own rules (`mergedModeratorLists`).
  const aliasKey = (a: string) => a.toLocaleLowerCase('en-US');
  const before = lists.survivor;
  const fromLoser = lists.loser;
  const pinsGone = new Set(fromLoser.pins.filter((p) => !before.pins.includes(p)));
  const aliasesBefore = new Set(before.aliases.map(aliasKey));
  const aliasesGone = new Set(
    fromLoser.aliases.map(aliasKey).filter((key) => !aliasesBefore.has(key)),
  );
  const urlsBefore = new Set(before.links.map((l) => l.url));
  const urlsGone = new Set(fromLoser.links.map((l) => l.url).filter((u) => !urlsBefore.has(u)));
  const pinsNow = survivor.moderatorTownKeys ?? [];
  const aliasesNow = survivor.moderatorAliases ?? [];
  const linksNow = survivor.referenceLinks ?? [];
  const pins = pinsNow.filter((p) => !pinsGone.has(p));
  const aliases = aliasesNow.filter((a) => !aliasesGone.has(aliasKey(a)));
  const links = linksNow.filter((l) => !urlsGone.has(l.url));
  // The marker rides in this transaction's one write of each body (an outline can weigh near 1 MiB).
  const survivorPatch: Partial<Doc<'waterBodies'>> = { unmergeActionId: unmergeId };
  if (pins.length !== pinsNow.length) {
    Object.assign(survivorPatch, {
      moderatorTownKeys: pins.length > 0 ? pins : undefined,
      ...regionStatesFields(ruleStatesOf(survivor), pins),
    });
  }
  if (aliases.length !== aliasesNow.length) {
    const kept = aliases.length > 0 ? aliases : undefined;
    Object.assign(survivorPatch, {
      moderatorAliases: kept,
      searchText: bodySearchTextFor({ ...survivor, moderatorAliases: kept }),
    });
  }
  if (links.length !== linksNow.length) {
    Object.assign(survivorPatch, { referenceLinks: links.length > 0 ? links : undefined });
  }
  await ctx.db.patch(survivor._id, survivorPatch);
  // Its states move with its pins: the map row follows (B01-3x).
  if (pins.length !== pinsNow.length)
    await syncMapRowOfBody(ctx, { ...survivor, ...survivorPatch });
  if (pins.length !== pinsNow.length) await refreshPinnedFacts(ctx, survivor._id, pins);
  // The aliases its tasks' search text carries may have gone back to the loser.
  await syncBodyTasks(ctx, survivor._id, {
    body: { ...survivor, ...survivorPatch } as Doc<'waterBodies'>,
  });

  // The loser: as it stood, with its own lists, its review status and its duplicate flags.
  const dedup = cs.dedupBefore[0] as MergeChangeSet['dedupBefore'][number];
  const review = cs.loserReview as NonNullable<MergeChangeSet['loserReview']>;
  // Its pins and aliases come back with what follows each (its states, its search string) — only
  // where it had them, as the merge took them only then; its links never left it.
  const restored: Partial<Doc<'waterBodies'>> = {
    dedupStatus: dedup.dedupStatus,
    duplicateCandidateIds: dedup.duplicateCandidateIds ?? undefined,
    mergedIntoId: dedup.mergedIntoId ?? undefined,
    reviewStatus: review.reviewStatus ?? undefined,
    unmergeActionId: unmergeId,
    ...(fromLoser.pins.length > 0
      ? {
          moderatorTownKeys: fromLoser.pins,
          ...regionStatesFields(ruleStatesOf(loser), fromLoser.pins),
        }
      : {}),
    ...(fromLoser.aliases.length > 0
      ? {
          moderatorAliases: fromLoser.aliases,
          searchText: bodySearchTextFor({ ...loser, moderatorAliases: fromLoser.aliases }),
        }
      : {}),
  };
  await ctx.db.patch(loser._id, restored);
  if (fromLoser.pins.length > 0) await refreshPinnedFacts(ctx, loser._id, fromLoser.pins);
  const now = { ...loser, ...restored } as Doc<'waterBodies'>;
  // Its questions are live again: its reasons file their Corpus tasks anew (the merge left them).
  await syncBodyTasks(ctx, loser._id, { body: now });
  await syncWaterBodyCells(ctx, loser._id, {
    bbox: loser.bbox,
    minVisibleZoom: zoomSortKey(now),
    listed: isListed(now),
    shape: now,
  });
}

/** The fields a duplicate flag is, compared as the merge recorded them. */
function dedupFieldsOf(body: Doc<'waterBodies'>): MergeChangeSet['dedupBefore'][number] {
  return {
    id: body._id,
    dedupStatus: body.dedupStatus,
    duplicateCandidateIds: body.duplicateCandidateIds ?? null,
    mergedIntoId: body.mergedIntoId ?? null,
  };
}

/**
 * Row 3: each partner whose flag still reads as the merge left it (`dedupAfter`) goes back to its
 * before-image and re-keys its Inbox item; one a moderator has changed since is left.
 */
async function restorePartners(
  ctx: MutationCtx,
  cs: MergeChangeSet,
  left: UnmergeLeft,
): Promise<void> {
  const after = new Map((cs.dedupAfter ?? []).map((d) => [d.id, d]));
  const flagsBack: Id<'waterBodies'>[] = [];
  await inboxBatch(ctx, async () => {
    for (const before of cs.dedupBefore.slice(1)) {
      const partner = await ctx.db.get(before.id);
      const expected = after.get(before.id);
      if (!partner || !expected || !sameJson(dedupFieldsOf(partner), expected)) {
        leave(left, 'partners', before.id);
        continue;
      }
      // The evidence for what comes back, where a later flag write pruned it (B01-7b): only the
      // entries for restored candidates that are missing, each where the snapshot had it; entries
      // written since stay as they are. A change set from before it was recorded adds none.
      const restoredIds = new Set((before.duplicateCandidateIds ?? []) as string[]);
      const now = partner.dedupEvidence ?? [];
      const evidence = inSnapshotOrder(
        [
          ...now,
          ...(before.dedupEvidence ?? []).filter(
            (e) => restoredIds.has(e.otherId) && !now.some((x) => x.otherId === e.otherId),
          ),
        ],
        (before.dedupEvidence ?? []).map((e) => e.otherId as string),
        (e) => e.otherId,
      );
      // Written as a literal, so the Inbox's writer guard (`inboxWriters.test.ts`) sees the flag write.
      await ctx.db.patch(partner._id, {
        dedupStatus: before.dedupStatus,
        duplicateCandidateIds: before.duplicateCandidateIds ?? undefined,
        mergedIntoId: before.mergedIntoId ?? undefined,
        dedupEvidence: evidence.length > 0 ? evidence : undefined,
      });
      const restored = {
        dedupStatus: before.dedupStatus,
        duplicateCandidateIds: before.duplicateCandidateIds ?? undefined,
        mergedIntoId: before.mergedIntoId ?? undefined,
        dedupEvidence: evidence.length > 0 ? evidence : undefined,
      };
      flagsBack.push(partner._id);
      await rekey(ctx, bodySource(partner._id));
      // Its pairs come back with its flags (B01-7b) — inside the undo's `withReopening`, so a pair
      // the merge decided reopens rather than being filed again (GR7).
      await syncBodyTasks(ctx, partner._id, { body: { ...partner, ...restored } });
    }
    // The loser is back: a body that listed it one-sidedly (and so wasn't a partner the merge
    // cleared) is found through the pairs it left when it was merged away (B01-7b).
    await syncBodyTasks(ctx, cs.loserId, { revived: true });
    // A flag back on a body whose partner was removed since: the pair the merge decided can't reopen,
    // so it is remembered, and asked when the partner is restored.
    for (const id of [cs.loserId, ...flagsBack]) await keepMissedPairs(ctx, id);
  });
}

/** What a page carries: the change set read this transaction, and where the run stands. */
interface PageState {
  cs: MergeChangeSet;
  mergeRow: Doc<'moderationActions'>;
  unmergeId: Id<'moderationActions'>;
  actorId: Id<'profiles'> | undefined;
  cursor: UnmergeCursor;
  left: UnmergeLeft;
}

/** One moved row's worst cost: read whole and written back, plus what its re-point runs. */
function movedCost(table: MergeChangeSet['moved'][number]['table']): TxCost {
  const row =
    table === 'contentFlags'
      ? ROW_MAX.contentFlag
      : table === 'waterBodyFavorites'
        ? ROW_MAX.small
        : DOC_MAX;
  // A report re-mirrors its bay join: a small row per bay it lies in, each read (a range) and written.
  const join = table === 'reports' ? REPORT_JOIN_ROWS : 0;
  return {
    bytesRead: row + join * ROW_MAX.small + ROW_MAX.small,
    documentsRead: 2 + join,
    // The row's range (its patch reads within it), a twin's lookup or the join's query, one a join row.
    databaseQueries: 3 + join,
    documentsWritten: 1 + join,
    bytesWritten: row + join * ROW_MAX.small,
  };
}

/** The bay-join rows one report is assumed to carry at most, for a page's room. */
const REPORT_JOIN_ROWS = 50;

/** A bay or a landmark put back: read whole, replaced whole. */
const SHAPE_COST: TxCost = {
  // Read whole by its get, and again by its patch (the backend reads a row it patches); written whole.
  bytesRead: 2 * DOC_MAX,
  documentsRead: 2,
  databaseQueries: 1,
  documentsWritten: 1,
  bytesWritten: DOC_MAX,
};

/**
 * A bay put back (B01-7c): as {@link SHAPE_COST}, and its re-fit's sync when it asks nothing again —
 * the range of its key, and an open task left with its two count rows read and written.
 */
const BAY_SHAPE_COST: TxCost = {
  bytesRead: SHAPE_COST.bytesRead + 3 * ROW_MAX.small,
  documentsRead: SHAPE_COST.documentsRead + 3,
  databaseQueries: SHAPE_COST.databaseQueries + 3,
  documentsWritten: SHAPE_COST.documentsWritten + 3,
  bytesWritten: SHAPE_COST.bytesWritten + 3 * ROW_MAX.small,
};

/**
 * A bay put back with the side row its merge replaced (`refitRowsBefore`): as {@link BAY_SHAPE_COST},
 * and the row — its range (the row and at most one twin), read again by its replace, and written — up
 * to a document each, plus the twin deleted.
 */
const BAY_REFIT_ROW_COST: TxCost = {
  bytesRead: BAY_SHAPE_COST.bytesRead + 3 * DOC_MAX,
  documentsRead: BAY_SHAPE_COST.documentsRead + 3,
  databaseQueries: BAY_SHAPE_COST.databaseQueries + 1,
  documentsWritten: BAY_SHAPE_COST.documentsWritten + 2,
  bytesWritten: BAY_SHAPE_COST.bytesWritten + DOC_MAX,
};

/** A side row marked undone: it, its undone check, its target, and the row written. */
const SIDE_COST: TxCost = {
  // Its audit row refreshes the body's library row in a nested call (`noteAuditedAction`): the body,
  // its library rows and their counts, read and written — measured per kind (`unmerge.test.ts`).
  bytesRead: 6 * DOC_MAX,
  documentsRead: 80,
  databaseQueries: 60,
  documentsWritten: 30,
  bytesWritten: 3 * DOC_MAX,
};

/** A skate or a re-created favorite: a row read and a row written. */
const SMALL_COST: TxCost = {
  bytesRead: DOC_MAX,
  documentsRead: 3,
  databaseQueries: 3,
  documentsWritten: 1,
  bytesWritten: DOC_MAX,
};

/**
 * The last page's recompute, kept in a page of its own when what's left can't hold it: both bodies'
 * bays re-synced, their names rebuilt, summaries recomputed (a body's reports and hazards read),
 * library rows queued, the geometry marked, two restamps and two recurrences scheduled.
 */
export const DERIVED_COST: TxCost = {
  bytesRead: 8 * DOC_MAX,
  documentsRead: 8_000,
  databaseQueries: 400,
  documentsWritten: 2_002,
  // The recompute's writes, and the marker cleared from both bodies (two documents of up to 1 MiB).
  bytesWritten: 6 * DOC_MAX,
};

/** The page's work: each phase's rows from the cursor while the room holds, then the next page. */
async function runPage(ctx: MutationCtx, state: PageState): Promise<void> {
  const { cs, mergeRow } = state;
  const survivorId = cs.survivorId;
  const loserId = cs.loserId;
  const mergedAt = mergeRow.createdAt;
  let done = 0;
  const started = performance.now();
  /**
   * Whether one more item of `cost` fits this page: always the first; after it, while the page is
   * under its time (`PAGE_TIME`, which no transaction metric counts) and the transaction's live
   * metrics hold the item at its worst (`batchHasRoom`).
   */
  const room = async (cost: TxCost) =>
    done === 0 ||
    (!pageIsFull(done) &&
      performance.now() - started < PAGE_TIME.ms &&
      (await batchHasRoom(ctx, cost)));
  let cursor: UnmergeCursor | null = state.cursor;

  await inboxBatch(ctx, async () => {
    while (cursor !== null) {
      const { phase } = cursor;
      let from = cursor.from;
      let stopped = false;
      if (phase === 'moved') {
        for (; from < cs.moved.length; from++) {
          const m = cs.moved[from] as MergeChangeSet['moved'][number];
          if (!(await room(movedCost(m.table)))) {
            stopped = true;
            break;
          }
          done++;
          if (!(await moveBack(ctx, m, survivorId, loserId, mergedAt))) {
            leave(state.left, m.table, m.id);
          }
        }
      } else if (phase === 'activities') {
        const list = cs.movedActivities ?? [];
        for (; from < list.length; from++) {
          if (!(await room(SMALL_COST))) {
            stopped = true;
            break;
          }
          done++;
          const a = list[from] as NonNullable<MergeChangeSet['movedActivities']>[number];
          if (!(await activityBack(ctx, a, survivorId, loserId))) {
            leave(state.left, 'gpsActivities', a.id);
          }
        }
      } else if (phase === 'favorites') {
        for (; from < cs.deletedFavorites.length; from++) {
          if (!(await room(SMALL_COST))) {
            stopped = true;
            break;
          }
          done++;
          const f = cs.deletedFavorites[from] as MergeChangeSet['deletedFavorites'][number];
          if (!(await favoriteBack(ctx, f, loserId))) leave(state.left, 'deletedFavorites', f.id);
        }
      } else if (phase === 'bays' || phase === 'landmarks') {
        const table = phase === 'bays' ? 'waterBodySubAreas' : 'bodyLandmarks';
        const rows = (cs.rowsAfter ?? []).filter((r) => r.table === table);
        for (; from < rows.length; from++) {
          const after = rows[from] as MergeRowAfter;
          const refitRow = refitRowBeforeOf(cs, after);
          const cost =
            phase === 'landmarks'
              ? SHAPE_COST
              : refitRow === undefined
                ? BAY_SHAPE_COST
                : BAY_REFIT_ROW_COST;
          if (!(await room(cost))) {
            stopped = true;
            break;
          }
          done++;
          if (!(await fieldsBack(ctx, after, beforeOf(cs, after), refitRow, survivorId)))
            leave(state.left, table, after.id);
        }
      } else if (phase === 'sides') {
        const sides = cs.sideActions ?? [];
        for (; from < sides.length; from++) {
          if (!(await room(SIDE_COST))) {
            stopped = true;
            break;
          }
          done++;
          const id = sides[from] as Id<'moderationActions'>;
          if (!(await sideUndone(ctx, cs, id, state))) leave(state.left, 'sideActions', id);
        }
      } else {
        if (!(await room(DERIVED_COST))) {
          stopped = true;
        } else {
          done++;
          await recomputeDerived(ctx, cs, state.actorId, state.unmergeId);
          from = 1;
        }
      }
      if (stopped) {
        cursor = { phase, from };
        break;
      }
      const next = PHASES[PHASES.indexOf(phase) + 1];
      cursor = next === undefined ? null : { phase: next, from: 0 };
    }
  });

  let pageId: Id<'_scheduled_functions'> | undefined;
  if (cursor !== null) {
    const carried: AuditContext = await auditContextOf(ctx);
    pageId = await schedulePage(ctx, {
      unmergeId: state.unmergeId,
      mergeActionId: mergeRow._id,
      cursor,
      actorId: state.actorId,
      carried,
    });
  }
  await recordLeft(ctx, state.unmergeId, state.left, { cursor, ...(pageId ? { pageId } : {}) });
}

/** The next page of an unmerge, scheduled now, carrying its audit context. */
function schedulePage(
  ctx: MutationCtx,
  p: {
    unmergeId: Id<'moderationActions'>;
    mergeActionId: Id<'moderationActions'>;
    cursor: UnmergeCursor;
    actorId: Id<'profiles'> | undefined;
    carried: AuditContext;
  },
): Promise<Id<'_scheduled_functions'>> {
  return ctx.scheduler.runAfter(0, internal.unmerge.unmergeRest, {
    unmergeId: p.unmergeId,
    mergeActionId: p.mergeActionId,
    phase: p.cursor.phase,
    from: p.cursor.from,
    ...(p.actorId !== undefined ? { actorId: p.actorId } : {}),
    ...p.carried,
  });
}

/**
 * Row 4–7: one moved row back to the loser, when it is still on the survivor and not decided since —
 * through the merge's own re-point: a report re-mirrors its bay join, an ask or a flag re-keys into
 * the loser's Inbox item. `false` when it is left (on another body, gone, decided since, or a
 * favorite the person now holds on the loser too).
 */
async function moveBack(
  ctx: MutationCtx,
  m: MergeChangeSet['moved'][number],
  survivorId: Id<'waterBodies'>,
  loserId: Id<'waterBodies'>,
  mergedAt: number,
): Promise<boolean> {
  switch (m.table) {
    case 'contentFlags': {
      const flag = await ctx.db.get(m.id as Id<'contentFlags'>);
      if (flag?.targetType !== 'waterbody' || flag.targetId !== survivorId) return false;
      // Decided since: it stands, on the survivor.
      if (!(OPEN_FLAG_STATUSES as readonly string[]).includes(flag.status)) return false;
      await ctx.db.patch(flag._id, { targetId: loserId });
      await rekey(ctx, flagSource(flag._id));
      return true;
    }
    case 'waterBodyRequests': {
      const ask = await ctx.db.get(m.id as Id<'waterBodyRequests'>);
      if (!ask || ask.waterBodyId !== survivorId) return false;
      if (ask.decidedAt !== undefined && ask.decidedAt > mergedAt) return false;
      await ctx.db.patch(ask._id, { waterBodyId: loserId });
      await rekey(ctx, requestSource(ask._id));
      return true;
    }
    case 'corpusPlaceNames': {
      const name = await ctx.db.get(m.id as Id<'corpusPlaceNames'>);
      if (!name || name.waterBodyId !== survivorId || name.status !== 'open') return false;
      await ctx.db.patch(name._id, { waterBodyId: loserId });
      return true;
    }
    case 'waterBodyFavorites': {
      const fav = await ctx.db.get(m.id as Id<'waterBodyFavorites'>);
      if (!fav || fav.waterBodyId !== survivorId) return false;
      // One row per person × body × bay: one they hold on the loser already keeps it.
      const twin = await ctx.db
        .query('waterBodyFavorites')
        .withIndex('by_user_water_body_sub_area', (q) =>
          q.eq('userId', fav.userId).eq('waterBodyId', loserId).eq('subAreaId', fav.subAreaId),
        )
        .first();
      if (twin !== null) return false;
      await ctx.db.patch(fav._id, { waterBodyId: loserId });
      return true;
    }
    case 'reports': {
      const report = await ctx.db.get(m.id as Id<'reports'>);
      if (!report || report.waterBodyId !== survivorId) return false;
      await ctx.db.patch(report._id, { waterBodyId: loserId });
      await mirrorReportSubAreas(ctx, { ...report, waterBodyId: loserId });
      return true;
    }
    default: {
      const row = (await ctx.db.get(m.id as Id<'hazards'>)) as { waterBodyId?: string } | null;
      if (!row || row.waterBodyId !== survivorId) return false;
      await ctx.db.patch(m.id as Id<'hazards'>, { waterBodyId: loserId });
      return true;
    }
  }
}

/**
 * A founding skate back (fork 2), **by value** (R10): both of its body fields go back as recorded —
 * an absent list stays absent — only while both still hold what the merge wrote (the loser's place
 * taken by the survivor, once). A skate re-resolved since keeps what it was given; it's counted.
 */
async function activityBack(
  ctx: MutationCtx,
  a: NonNullable<MergeChangeSet['movedActivities']>[number],
  survivorId: Id<'waterBodies'>,
  loserId: Id<'waterBodies'>,
): Promise<boolean> {
  const row = await ctx.db.get(a.id);
  if (!row) return false;
  // What the merge wrote: the survivor as the body; the list with the loser swapped for it, once.
  const idAfter = survivorId;
  const idsAfter =
    a.waterBodyIds === null || a.waterBodyIds === undefined
      ? undefined
      : [...new Set(a.waterBodyIds.map((id) => (id === loserId ? survivorId : id)))];
  if (row.waterBodyId !== idAfter || !sameJson(row.waterBodyIds, idsAfter)) return false;
  await ctx.db.patch(row._id, {
    waterBodyId: a.waterBodyId ?? undefined,
    waterBodyIds: a.waterBodyIds ?? undefined,
  });
  return true;
}

/**
 * Row 6: a favorite the merge dropped as a duplicate, made again on the loser for the kept row's
 * owner and bay, with its own first `createdAt` (a new id). Left when the kept row is gone — there is
 * nothing to name, and the snapshot names no one.
 */
async function favoriteBack(
  ctx: MutationCtx,
  f: MergeChangeSet['deletedFavorites'][number],
  loserId: Id<'waterBodies'>,
): Promise<boolean> {
  const kept = await ctx.db.get(f.keptFavoriteId);
  if (!kept) return false;
  const twin = await ctx.db
    .query('waterBodyFavorites')
    .withIndex('by_user_water_body_sub_area', (q) =>
      q.eq('userId', kept.userId).eq('waterBodyId', loserId).eq('subAreaId', kept.subAreaId),
    )
    .first();
  if (twin !== null) return true;
  await ctx.db.insert('waterBodyFavorites', {
    userId: kept.userId,
    waterBodyId: loserId,
    ...(kept.subAreaId !== undefined ? { subAreaId: kept.subAreaId } : {}),
    createdAt: f.createdAt,
  });
  return true;
}

/** A row as a snapshot stores it (`snapshotDoc`): its id and creation time renamed. */
type Snap = { id: string; creationTime: number } & Record<string, unknown>;

/** A bay's side row as it stood before the merge (`refitRowsBefore`). */
type RefitRowBefore = NonNullable<MergeChangeSet['refitRowsBefore']>[number];

/** The fields a bay's re-fit question is read from: its side row goes back only with all three. */
const REVIEW_FIELDS = ['mouthReview', 'mouthStale', 'refitSettled'] as const;

/** A side row's before-image as a document's fields (`null`: none), its id and creation time dropped. */
function rowOfSnap(
  snap: RefitRowBefore['row'],
): Omit<Doc<'subAreaRefits'>, '_id' | '_creationTime'> | null {
  if (snap === null) return null;
  const { id: _id, creationTime: _creationTime, ...row } = snap;
  return row;
}

/** The side row the merge replaced or wrote for one bay it changed, or `undefined` when it didn't. */
function refitRowBeforeOf(cs: MergeChangeSet, after: MergeRowAfter): RefitRowBefore | undefined {
  if (after.table !== 'waterBodySubAreas') return undefined;
  return cs.refitRowsBefore?.find((r) => r.subAreaId === after.id);
}

/** The before-image of a row the merge changed (`subAreasBefore`, `survivorSubAreasBefore`, `landmarksBefore`). */
function beforeOf(cs: MergeChangeSet, after: MergeRowAfter): Snap | null {
  const images = (after.table === 'waterBodySubAreas'
    ? [...cs.subAreasBefore, ...(cs.survivorSubAreasBefore ?? [])]
    : cs.landmarksBefore) as unknown as Snap[];
  return images.find((b) => b.id === after.id) ?? null;
}

/** The fields the merge wrote to a row: those it set, and those it removed. */
const fieldsWritten = (after: MergeRowAfter) => [...Object.keys(after.set), ...after.absent];

/**
 * Whether `row` still holds every field as the merge left it — the drift test, by value (R10). A
 * timestamp is no evidence either way: a write that bumps a counter touches no `updatedAt`, and the
 * merge's own `updatedAt` is put back only while it still stands. Fields the merge didn't write
 * aren't asked: a later change to one survives the unmerge.
 */
function holdsMergeValues(row: Record<string, unknown>, after: MergeRowAfter): boolean {
  for (const k of Object.keys(after.set)) {
    if (k === 'updatedAt') continue;
    if (!sameJson(row[k], after.set[k])) return false;
  }
  for (const k of after.absent) {
    if (k === 'updatedAt') continue;
    if (row[k] !== undefined) return false;
  }
  return true;
}

/**
 * Rows 8–10: a bay or a landmark the merge changed, put back **field by field** (R10, D291): each
 * field the merge wrote returns to its before-value; every other field stays exactly as it is now —
 * a report's count of a label, a re-import's mouth note, anything written since that the merge never
 * touched. A field the merge wrote that has changed again since leaves the whole row where it is, and
 * it's counted. The derived facts — cells, the name lists, the stamps — follow in the last page,
 * through their own paths. `false` when the row is left (gone, or changed again since).
 */
async function fieldsBack(
  ctx: MutationCtx,
  after: MergeRowAfter,
  before: Snap | null,
  /** The bay's side row as it stood before the merge, when the merge replaced or wrote it. */
  refitRow?: RefitRowBefore,
  /** The merge's survivor: a row it wrote there for this bay never outlives the unmerge. */
  survivorId?: Id<'waterBodies'>,
): Promise<boolean> {
  const id = ctx.db.normalizeId(after.table, after.id);
  const row = id ? ((await ctx.db.get(id)) as Record<string, unknown> | null) : null;
  if (!id || !row || !before) return false;
  if (!holdsMergeValues(row, after)) return false;
  const patch: Record<string, unknown> = {};
  for (const k of fieldsWritten(after)) {
    // The merge's `updatedAt` goes back only while it still stands; a later stamp is kept.
    if (k === 'updatedAt' && !sameJson(row[k], after.set[k])) continue;
    patch[k] = before[k];
  }
  await ctx.db.patch(id, patch as never);
  // The bay's side row goes back with its review: the row the merge wrote for its own question would
  // otherwise stay behind, and stand later for a review of the same outcome (its figures the undone
  // merge's), while the review put back had none.
  // When the review itself went back, or the row is still one the merge wrote (on the survivor,
  // answered since or not): never left to outlive its unmerge. A review written since on a field the
  // merge didn't touch, with a row of its own (a campaign's stale mouth), keeps that row.
  if (after.table === 'waterBodySubAreas' && refitRow !== undefined) {
    const reviewBack = REVIEW_FIELDS.every((k) => sameJson({ ...row, ...patch }[k], before[k]));
    await putBackRefitRow(
      ctx,
      id as Id<'waterBodySubAreas'>,
      rowOfSnap(refitRow.row),
      (now) =>
        reviewBack || (now !== null && now.cause === 'merge' && now.waterBodyId === survivorId),
    );
  }
  // A bay the merge's re-clip put under review, put back without one, asks nothing again (B01-7c,
  // GR18): its re-fit leaves here. A bay that still asks is re-homed by the last page's re-cell of
  // its lake (`syncCellsForParent`), which has the lake in hand.
  if (after.table === 'waterBodySubAreas') {
    const bay = { ...row, ...patch } as unknown as Doc<'waterBodySubAreas'>;
    if (refitOutcomeOf(bay) === null) {
      await syncSubAreaTask(ctx, id as Id<'waterBodySubAreas'>, { subArea: bay });
    }
  }
  return true;
}

/** Whether a row stands, in every field the merge wrote, as it did before the merge. */
function revertedNow(row: Record<string, unknown>, after: MergeRowAfter, before: Snap): boolean {
  return fieldsWritten(after)
    .filter((k) => k !== 'updatedAt')
    .every((k) => sameJson(row[k], before[k]));
}

/**
 * A row the merge wrote beside its own (an automatic delist, a fold, a retirement) marked undone: one
 * `unmerge_waterbody` row on its target that `undoes:` it, so History reads it as undone and the
 * engine refuses its own undo — once its target stands as it did before the merge. `false` when the
 * target was left (edited since), so the side row's own account of it still holds.
 */
async function sideUndone(
  ctx: MutationCtx,
  cs: MergeChangeSet,
  sideId: Id<'moderationActions'>,
  state: PageState,
): Promise<boolean> {
  const side = await ctx.db.get(sideId);
  if (!side) return true;
  const undone = await ctx.db
    .query('moderationActions')
    .withIndex('by_undoes', (q) => q.eq('undoesActionId', sideId))
    .first();
  if (undone !== null) return true;
  const after = (cs.rowsAfter ?? []).find((r) => r.id === side.targetId);
  const before = after ? beforeOf(cs, after) : null;
  const id = after ? ctx.db.normalizeId(after.table, side.targetId) : null;
  const target = id ? ((await ctx.db.get(id)) as Record<string, unknown> | null) : null;
  // Undone once its target stands, in every field the merge wrote, as before the merge.
  if (!after || !before || !target || !revertedNow(target, after, before)) return false;
  await writeAudit(ctx, {
    ...(state.actorId !== undefined ? { actorId: state.actorId } : {}),
    action: 'unmerge_waterbody',
    targetType: side.targetType,
    targetId: side.targetId,
    reason: composed`Put back by the unmerge`,
    undoesActionId: sideId,
    metadata: { mergeActionId: state.mergeRow._id, unmergeActionId: state.unmergeId },
    createdAt: Date.now(),
  });
  return true;
}

/**
 * Row 13, the last page: what derives from the rows, recomputed for both bodies through the paths
 * that keep it — bays' cells, both name lists, both map cards, the library, the geometry facts, the
 * survivor's *Changed* (forward only: the unmerge stamps it again), two restamps and two recurrences.
 */
async function recomputeDerived(
  ctx: MutationCtx,
  cs: MergeChangeSet,
  actorId: Id<'profiles'> | undefined,
  unmergeId: Id<'moderationActions'>,
): Promise<void> {
  const bodies = [cs.loserId, cs.survivorId];
  for (const id of bodies) {
    const body = await ctx.db.get(id);
    if (!body) continue;
    // The unmerge is done: both bodies may be merged again (their two heavy writes are in
    // `DERIVED_COST`).
    if (body.unmergeActionId === unmergeId) await ctx.db.patch(id, { unmergeActionId: undefined });
    await syncCellsForParent(ctx, id, body);
  }
  // Both rows rebuilt in transactions of their own, as the merge leaves them (`lib/bodyNames`).
  setNamesAllowance(ctx, 0);
  for (const id of bodies) await refreshBodyNames(ctx, id);
  for (const id of bodies) await recomputeBodySummary(ctx, id);
  await markGeoStale(ctx, bodies);
  await queueLibraryRefresh(ctx, bodies);
  if (actorId !== undefined) await stampChanged(ctx, cs.survivorId, Date.now());
  for (const id of bodies) {
    await scheduleRestamp(ctx, id);
    await ctx.scheduler.runAfter(0, internal.recurrence.enqueueBody, { waterBodyId: id });
  }
  // The pass's tasks (B01-7d, GR35): each pin's back on the lake its pin went back to, the loser's
  // patterns asked again while they stand — re-synced in a job of their own.
  await schedulePassResync(ctx, bodies);
}

// ── The later pages ────────────────────────────────────────────────────────────────────────────────

/**
 * **A later page of an unmerge** — the same act, in its own transaction, under the audit context its
 * first page carried (`asContinuationOf`). It re-reads the change set and stops once the unmerge is no
 * longer current: a row `undoes:` it, or the loser has been merged again since (its rows are that
 * merge's now). Internal, so no client can call it with a forged context.
 */
export const unmergeRest = internalMutation({
  args: {
    unmergeId: v.id('moderationActions'),
    mergeActionId: v.id('moderationActions'),
    phase: v.union(...PHASES.map((p) => v.literal(p))),
    from: v.number(),
    actorId: v.optional(v.id('profiles')),
    ...auditContextArgs,
  },
  handler: async (ctx, args) => {
    if (UNMERGE_FAULT.phase === args.phase) throw new Error('unmerge: an injected page failure');
    const undone = await ctx.db
      .query('moderationActions')
      .withIndex('by_undoes', (q) => q.eq('undoesActionId', args.unmergeId))
      .first();
    if (undone !== null) return stall(ctx, args.unmergeId, 'undone');
    const mergeRow = await ctx.db.get(args.mergeActionId);
    if (!mergeRow) return stall(ctx, args.unmergeId, 'recordGone');
    const cs = await readChangeSet(ctx, mergeRow._id);
    if (cs === null || cs === 'missing') {
      return stall(ctx, args.unmergeId, 'recordUnreadable');
    }
    const loser = await ctx.db.get(cs.loserId);
    if (!loser || loser.dedupStatus === 'merged') {
      return stall(ctx, args.unmergeId, 'mergedAgain');
    }
    await asContinuationOf(ctx, { undoOf: args.undoOf, via: args.via }, () =>
      runPage(ctx, {
        cs,
        mergeRow,
        unmergeId: args.unmergeId,
        actorId: args.actorId,
        cursor: { phase: args.phase, from: args.from },
        left: noneLeft(),
      }),
    );
  },
});

/** A test seam: a page of this phase throws, as a failed scheduled page does (never set outside tests). */
export const UNMERGE_FAULT: { phase: Phase | null } = { phase: null };

// ── The receipt ────────────────────────────────────────────────────────────────────────────────────

/** What an unmerge has done so far, as the receipt and History read it. */
export interface UnmergeReceipt {
  /** The unmerge's own row (`unmerge_waterbody` on the loser). */
  unmergeActionId: Id<'moderationActions'>;
  /** Every page has landed (the last recomputed the derived facts and cleared both bodies' marker). */
  done: boolean;
  /**
   * Not done, and nothing is carrying it on — what happened, as a code the web words (never a guessed
   * cause), with the scheduler's own error text when a page failed. `unmerge.resume` carries it on.
   */
  stalled: (UnmergeStall & { notReached: UnmergeNotReached | null }) | null;
  /** Ended by a moderator before it finished (`unmerge.abandon`): when, and the abandoning row. */
  abandoned: { at: number; actionId: Id<'moderationActions'> } | null;
  /** What it left where it was, counted (by kind) and the first rows named — final once `done`. */
  left: UnmergeLeft;
}

/** The receipt's fields from an unmerge's row. */
async function receiptOf(ctx: QueryCtx, row: Doc<'moderationActions'>): Promise<UnmergeReceipt> {
  const metadata = (row.metadata ?? {}) as UnmergeMeta;
  const stall = await stalledOf(ctx, metadata);
  return {
    unmergeActionId: row._id,
    done: metadata.done === true,
    // While stalled, what the choice between Resume and Abandon turns on: how much is still as the
    // merge left it, in the shape the abandon records — read only then, the change set bounded at
    // `CHANGE_SET_PARTS_MAX` parts; `null` when it can't be read.
    stalled:
      stall === null
        ? null
        : {
            ...stall,
            notReached:
              row.undoesActionId === undefined
                ? null
                : notReachedOf(await readChangeSet(ctx, row.undoesActionId), metadata.cursor),
          },
    abandoned: metadata.abandoned
      ? { at: metadata.abandoned.at, actionId: metadata.abandoned.actionId }
      : null,
    left: metadata.left ?? noneLeft(),
  };
}

/**
 * What stopped an unmerge, as the scheduler's record of its next page says (`pageFailed`, with the
 * scheduler's error text; `pageCanceled`; `pageMissing`, no record of it; `pageStopped`, it finished
 * without carrying the run on), or as a page recorded on stopping itself (`undone`, `recordGone`,
 * `recordUnreadable`, `mergedAgain`).
 */
export type UnmergeStallCode =
  | 'pageFailed'
  | 'pageCanceled'
  | 'pageMissing'
  | 'pageStopped'
  | 'undone'
  | 'recordGone'
  | 'recordUnreadable'
  | 'mergedAgain';
/**
 * A stall as the receipt says it: what happened, the scheduler's error text when a page failed, and
 * whether a resume can finish the work (`resumable`, from {@link resumabilityOf}).
 */
export type UnmergeStall = { code: UnmergeStallCode; error?: string; resumable: boolean };

/**
 * **Whether resuming can finish an unmerge stalled this way** — the one answer `receipt` serves and
 * `resume` refuses by. A page that failed, was canceled, is missing or stopped short left the run's
 * state intact: re-scheduling from its cursor carries it on. A page that stopped itself did so on a
 * state no later page can carry on from — the unmerge undone, the merge's record gone or unreadable,
 * the body merged again (its rows are that merge's now) — and a resumed page would stop the same way.
 */
export function resumabilityOf(
  code: UnmergeStallCode,
): { resumable: true } | { resumable: false; why: string } {
  switch (code) {
    case 'pageFailed':
    case 'pageCanceled':
    case 'pageMissing':
    case 'pageStopped':
      return { resumable: true };
    case 'undone':
      return { resumable: false, why: UNMERGE_CANT_RESUME.undone };
    case 'recordGone':
      return { resumable: false, why: UNMERGE_CANT_RESUME.recordGone };
    case 'recordUnreadable':
      return { resumable: false, why: UNMERGE_CANT_RESUME.recordUnreadable };
    case 'mergedAgain':
      return { resumable: false, why: UNMERGE_CANT_RESUME.mergedAgain };
  }
}

/** Why a stall can't be resumed, in the sentence `resume` refuses with. */
export const UNMERGE_CANT_RESUME = {
  undone:
    'This unmerge was undone partway, so it can’t be carried on. Abandon it to release both bodies.',
  recordGone:
    'The merge’s record is gone, so this unmerge can’t be carried on. Abandon it to release both bodies.',
  recordUnreadable:
    'The merge’s record can’t be read whole, so this unmerge can’t be carried on. Abandon it to release both bodies.',
  mergedAgain:
    'The body was merged again partway, so this unmerge can’t be carried on. Abandon it to release both bodies.',
} as const;

/** A stall with its resumability. */
const stallOf = (code: UnmergeStallCode, error?: string): UnmergeStall => ({
  code,
  ...(error ? { error } : {}),
  resumable: resumabilityOf(code).resumable,
});

/** The unmerge row of a merge, if one exists. */
async function unmergeRowOfMerge(
  ctx: QueryCtx,
  mergeActionId: Id<'moderationActions'>,
): Promise<Doc<'moderationActions'> | null> {
  const rows = await ctx.db
    .query('moderationActions')
    .withIndex('by_undoes', (q) => q.eq('undoesActionId', mergeActionId))
    .take(16);
  return rows.find((r) => r.action === 'unmerge_waterbody' && r.targetType === 'waterbody') ?? null;
}

/**
 * Whether a not-done unmerge is stalled, and why — read from the scheduler's own record of its next
 * page, which is authoritative: a page pending or running carries it on; one that failed, was
 * canceled, or finished without moving the cursor on (it stalled itself, saying why) doesn't.
 */
async function stalledOf(ctx: QueryCtx, metadata: UnmergeMeta): Promise<UnmergeStall | null> {
  if (metadata.done === true || metadata.abandoned) return null;
  if (metadata.stalled) return stallOf(metadata.stalled.code);
  const page = metadata.nextPageId ? await ctx.db.system.get(metadata.nextPageId) : null;
  const state = page?.state;
  if (!state) return stallOf('pageMissing');
  switch (state.kind) {
    case 'pending':
    case 'inProgress':
      return null;
    case 'failed':
      return stallOf('pageFailed', state.error);
    case 'canceled':
      return stallOf('pageCanceled');
    default:
      return stallOf('pageStopped');
  }
}

/**
 * **The unmerge of a merge, as it stands** — the receipt's answer to "what did that undo leave?"
 * (`undo.run` answers nothing of its own). Keyed by the merge's row, which the receipt already holds;
 * `null` until an unmerge of it exists. Live: a paged unmerge's count grows as its pages land, `done`
 * turns true with the last, and `stalled` says when nothing is carrying it on. History reads the same
 * fields off the unmerge's row (`metadata.left`, `metadata.done`, `metadata.stalled`).
 */
export const receipt = query({
  args: { mergeActionId: v.id('moderationActions') },
  handler: async (ctx, { mergeActionId }): Promise<UnmergeReceipt | null> => {
    await requireCapability(ctx, 'audit.read');
    const row = await unmergeRowOfMerge(ctx, mergeActionId);
    return row ? receiptOf(ctx, row) : null;
  },
});

/**
 * **The unmerge still running on either of a pair of bodies**, by the bodies alone — for a merge
 * refused with `unmerging` (the Drawn lever, the Shape tab's preview), whose place says the body is
 * still being unmerged and, when that unmerge is stalled, offers its Resume. The bodies' marker
 * (`unmergeActionId`) names the unmerge's row; its `undoes:` is the merge `receipt` and `resume` are
 * keyed by. `null` when neither body is marked. Only the first two ids passed are read, one read each;
 * held to `audit.read`, as `receipt` is (a query takes a read capability; `resume` checks its own).
 */
export const runningOn = query({
  args: { waterBodyIds: v.array(v.id('waterBodies')) },
  handler: async (
    ctx,
    { waterBodyIds },
  ): Promise<(UnmergeReceipt & { mergeActionId: Id<'moderationActions'> }) | null> => {
    // A query takes a read capability only (`requireCapability`'s query overload): `receipt`'s
    // `audit.read`, the same role as `resume`'s `corpus.duplicates`. The Resume it offers is drawn for
    // `corpus.duplicates` alone, and `resume` refuses anyone else.
    await requireCapability(ctx, 'audit.read');
    for (const id of waterBodyIds.slice(0, 2)) {
      const body = await ctx.db.get(id);
      const running = body ? unmergeRunningOn(body) : null;
      const row = running ? await ctx.db.get(running) : null;
      if (!row || row.undoesActionId === undefined) continue;
      return { mergeActionId: row.undoesActionId, ...(await receiptOf(ctx, row)) };
    }
    return null;
  },
});

/** Why a resume is refused. */
export const UNMERGE_RESUME_DONE = 'This unmerge has finished.';
export const UNMERGE_RESUME_RUNNING = 'This unmerge is still running.';
export const UNMERGE_RESUME_NONE = 'This merge has not been unmerged.';
export const UNMERGE_ABANDONED = 'This unmerge was abandoned.';

/**
 * **Carry a stalled unmerge on** (R10): re-schedules its next page from the cursor its row recorded,
 * as the act it continues (its first page's actor and its `undoes:` link). Idempotent: refused while a
 * page is pending or running — so two resumes make one continuation — and once the unmerge is done.
 */
export const resume = mutation({
  args: { mergeActionId: v.id('moderationActions') },
  handler: async (
    ctx,
    { mergeActionId },
  ): Promise<{ unmergeActionId: Id<'moderationActions'> }> => {
    await requireCapability(ctx, 'corpus.duplicates');
    const row = await unmergeRowOfMerge(ctx, mergeActionId);
    if (!row) throw new ConvexError(UNMERGE_RESUME_NONE);
    const metadata = (row.metadata ?? {}) as UnmergeMeta;
    if (metadata.done === true) throw new ConvexError(UNMERGE_RESUME_DONE);
    if (metadata.abandoned) throw new ConvexError(UNMERGE_ABANDONED);
    const stall = await stalledOf(ctx, metadata);
    if (stall === null) throw new ConvexError(UNMERGE_RESUME_RUNNING);
    const can = resumabilityOf(stall.code);
    if (!can.resumable) throw new ConvexError(can.why);
    const cursor = metadata.cursor ?? { phase: 'moved', from: 0 };
    const pageId = await schedulePage(ctx, {
      unmergeId: row._id,
      mergeActionId,
      cursor,
      actorId: row.actorId,
      carried: { undoOf: mergeActionId },
    });
    const { stalled: _cleared, ...rest } = metadata;
    await ctx.db.patch(row._id, { metadata: { ...rest, nextPageId: pageId } });
    return { unmergeActionId: row._id };
  },
});

/** Why an abandon is refused. */
export const UNMERGE_ABANDON_REASON = 'Say why this unmerge is abandoned.';

/**
 * What an abandoned unmerge never reached: the phase and offset it stopped at, and how many rows of
 * each phase from there on stay as the merge left them — `null` when the merge's record can't be read.
 */
export type UnmergeNotReached = {
  phase: Phase;
  from: number;
  remaining: Partial<Record<Exclude<Phase, 'derived'>, number>>;
};

function notReachedOf(
  cs: MergeChangeSet | null | 'missing',
  cursor: UnmergeCursor | undefined,
): UnmergeNotReached | null {
  if (cs === null || cs === 'missing') return null;
  const at = cursor ?? { phase: 'moved' as const, from: 0 };
  const lists: Record<Exclude<Phase, 'derived'>, number> = {
    moved: cs.moved.length,
    activities: (cs.movedActivities ?? []).length,
    favorites: cs.deletedFavorites.length,
    bays: (cs.rowsAfter ?? []).filter((r) => r.table === 'waterBodySubAreas').length,
    landmarks: (cs.rowsAfter ?? []).filter((r) => r.table === 'bodyLandmarks').length,
    sides: (cs.sideActions ?? []).length,
  };
  const reached = PHASES.indexOf(at.phase);
  const remaining: Partial<Record<Exclude<Phase, 'derived'>, number>> = {};
  for (const phase of Object.keys(lists) as Exclude<Phase, 'derived'>[]) {
    const i = PHASES.indexOf(phase);
    const n = i < reached ? 0 : i === reached ? Math.max(0, lists[phase] - at.from) : lists[phase];
    if (n > 0) remaining[phase] = n;
  }
  return { phase: at.phase, from: at.from, remaining };
}

/**
 * **End a stalled unmerge** (B01-5d, R11): the exit for an unmerge that can't — or won't — be carried
 * on, so no body stays locked by a dead one. Refused while a page runs, once it's done, or once
 * abandoned; asks a reason. In one transaction: both bodies' marker cleared (each only if it is this
 * unmerge's), both bodies' derived facts recomputed through their paths (cells, names, the map card,
 * the library, the geometry, the stamps) since the last page never ran, and an `unmerge_waterbody` row
 * on the loser that records it (`metadata.abandons`): the stall, what was put back (`left` and the
 * phases before the cursor) and what wasn't (`notReached`: each phase's rows from the cursor on, still
 * as the merge left them). Allowed for every stall, a resumable one included — a page that fails the
 * same way each time would otherwise lock both bodies for good. Returns the abandoning row.
 */
export const abandon = mutation({
  args: { mergeActionId: v.id('moderationActions'), reason: v.string() },
  handler: async (
    ctx,
    { mergeActionId, reason },
  ): Promise<{ actionId: Id<'moderationActions'> }> => {
    const actor = await requireCapability(ctx, 'corpus.duplicates');
    const why = reason.trim();
    if (why.length === 0) throw new ConvexError(UNMERGE_ABANDON_REASON);
    const row = await unmergeRowOfMerge(ctx, mergeActionId);
    if (!row) throw new ConvexError(UNMERGE_RESUME_NONE);
    const metadata = (row.metadata ?? {}) as UnmergeMeta;
    if (metadata.done === true) throw new ConvexError(UNMERGE_RESUME_DONE);
    if (metadata.abandoned) throw new ConvexError(UNMERGE_ABANDONED);
    const stall = await stalledOf(ctx, metadata);
    if (stall === null) throw new ConvexError(UNMERGE_RESUME_RUNNING);
    const loserId = ctx.db.normalizeId('waterBodies', row.targetId);
    const bodies = [loserId, metadata.survivorId].filter(
      (id): id is Id<'waterBodies'> => id !== null && id !== undefined,
    );
    for (const id of bodies) {
      const body = await ctx.db.get(id);
      if (!body) continue;
      if (body.unmergeActionId === row._id) await ctx.db.patch(id, { unmergeActionId: undefined });
      await syncCellsForParent(ctx, id, body);
    }
    setNamesAllowance(ctx, 0);
    for (const id of bodies) {
      if (!(await ctx.db.get(id))) continue;
      await refreshBodyNames(ctx, id);
      await recomputeBodySummary(ctx, id);
      await scheduleRestamp(ctx, id);
    }
    await markGeoStale(ctx, bodies);
    await queueLibraryRefresh(ctx, bodies);
    const notReached = notReachedOf(await readChangeSet(ctx, mergeActionId), metadata.cursor);
    const actionId = await writeAudit(ctx, {
      actorId: actor._id,
      action: 'unmerge_waterbody',
      targetType: 'waterbody',
      targetId: row.targetId,
      reason: why,
      metadata: {
        abandons: row._id,
        mergeActionId,
        stalled: { code: stall.code, ...(stall.error ? { error: stall.error } : {}) },
        left: metadata.left ?? noneLeft(),
        notReached,
      },
      createdAt: Date.now(),
    });
    await ctx.db.patch(row._id, {
      metadata: { ...metadata, abandoned: { at: Date.now(), byUserId: actor._id, actionId } },
    });
    return { actionId };
  },
});

/**
 * Test-only: each restored row's step and the cost its page reserves for it, so a test can measure a
 * row of each kind against its reservation (`unmerge.test.ts`, "each restored row costs no more").
 */
export const UNMERGE_ROW_STEPS = {
  moveBack,
  activityBack,
  favoriteBack,
  fieldsBack,
  beforeOf,
  sideUndone,
  movedCost,
  SHAPE_COST,
  BAY_SHAPE_COST,
  BAY_REFIT_ROW_COST,
  refitRowBeforeOf,
  SIDE_COST,
  SMALL_COST,
};
