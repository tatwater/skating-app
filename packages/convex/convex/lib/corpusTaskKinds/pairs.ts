/**
 * **The pair kind: a body's live pairs, as the writer files them** (B01-7b, D320, GR1–GR2). A pair is
 * two bodies that may be one: keyed `dup:<lesser id>:<greater id>`, filed under the lesser
 * (`waterBodyId`) with the greater as `pairedWaterBodyId`. It is live while both bodies are live,
 * either lists the other in `duplicateCandidateIds`, and neither is a skater's drawing still in
 * review (that pair is the Inbox's, D289). A group of three is its pairs.
 *
 * D36's flags are one-sided (match-on-create writes candidates on the drawing only), and no index
 * finds "every body that lists B" — so a body's pairs are read from its own list **and** from the
 * open pair tasks indexed by it on either side: the lister files the pair, and the listed body's
 * sync finds it through the paired index and keeps it while the lister still lists it.
 *
 * Its tab and rank come from the flags as stored (`dedupEvidence`, GR4): no polygon is clipped here.
 * It imports no function module (`importCycles.test.ts`), and nothing from `lib/corpusTasks.ts` at
 * runtime — the writer imports this, so {@link goneBecause} lives here and is re-exported there.
 */

import {
  type CorpusTaskFacet,
  type CorpusTaskLeftReason,
  type DedupReason,
  pairFacetOf,
} from '@skating/core';
import type { Doc, Id } from '../../_generated/dataModel';
import type { QueryCtx } from '../../_generated/server';
import { bodyLibrarySearchText } from '../bodyLibrary';

type BodyId = Id<'waterBodies'>;

/**
 * Why a body asks nothing any more, whatever its reasons say: gone (`deleted`), merged away, or
 * removed. `null` for a body whose questions are live. Dormant bodies still ask: a dormant lake is
 * still in the corpus, and its name is still shown when it wakes. (The writer's rule; it lives here
 * so the pair kind can ask it without importing the writer back.)
 */
export function goneBecause(
  body: Partial<Pick<Doc<'waterBodies'>, 'mergedIntoId' | 'dedupStatus' | 'removedAt'>> | null,
): Exclude<CorpusTaskLeftReason, 'notAsserted'> | null {
  if (body === null) return 'deleted';
  if (body.mergedIntoId !== undefined || body.dedupStatus === 'merged') return 'merged';
  if (body.removedAt !== undefined) return 'removed';
  return null;
}

/** The fields of a body its pairs are read from (the writer's `TaskBody` carries them all). */
export type PairBody = Pick<Doc<'waterBodies'>, 'name'> &
  Partial<
    Pick<
      Doc<'waterBodies'>,
      | 'duplicateCandidateIds'
      | 'dedupEvidence'
      | 'dedupStatus'
      | 'mergedIntoId'
      | 'removedAt'
      | 'source'
      | 'reviewStatus'
      | 'displayScore'
      | 'moderatorAliases'
      | 'nameClaims'
      | 'waterBodyKey'
      | 'externalId'
      | 'osmId'
      | 'nhdId'
      | 'threeDhpId'
      | 'gnisId'
    >
  >;

/** One live pair of a body, as the writer files its task. */
export type PairPlan = {
  /** `dup:<lesser id>:<greater id>`. */
  key: string;
  /** The lesser id: the task's `waterBodyId`. */
  lo: BodyId;
  /** The greater id: the task's `pairedWaterBodyId`. */
  hi: BodyId;
  facet: CorpusTaskFacet<'duplicates'>;
  rankKey: number;
  /** Both bodies' library search texts, the lesser's first: the lane's search finds either name. */
  searchText: string;
};

/** A pair's key: the two ids in order, so either body names the same task. */
export function pairKeyOf(a: BodyId, b: BodyId): string {
  const [lo, hi] = a < b ? [a, b] : [b, a];
  return `dup:${lo}:${hi}`;
}

/** A skater's drawing still in review: its pairs are the Inbox's *Drawn* item's (GR2, D289). */
export function drawingInReview(body: Pick<PairBody, 'source' | 'reviewStatus'>): boolean {
  return body.source === 'user' && body.reviewStatus === 'pending';
}

/**
 * A skater's drawing a reviewer rejected: off the map (D48), so it stands in no pair — a merge either
 * way would keep or absorb a body the review turned down (GR2: back in review, or rejected, its pairs
 * leave).
 */
export function drawingRejected(body: Pick<PairBody, 'source' | 'reviewStatus'>): boolean {
  return body.source === 'user' && body.reviewStatus === 'rejected';
}

/**
 * Whether a body can be half of a live pair now: here (not gone), and not a skater's drawing in review
 * or rejected (GR2). A pair is live while both its bodies stand and either lists the other.
 */
export function standsInPairs(body: PairBody): boolean {
  return goneBecause(body) === null && !drawingInReview(body) && !drawingRejected(body);
}

/**
 * What flagged the pair, as stored: `a`'s entry naming `b`, else `b`'s naming `a`; the overlap
 * either measured. `{ reason: null, iou: null }` for a flag written before `dedupEvidence`.
 */
export function pairEvidenceOf(
  a: Pick<PairBody, 'dedupEvidence'> & { _id: BodyId },
  b: Pick<PairBody, 'dedupEvidence'> & { _id: BodyId },
): { reason: DedupReason | null; iou: number | null } {
  const ofA = (a.dedupEvidence ?? []).find((e) => e.otherId === b._id);
  const ofB = (b.dedupEvidence ?? []).find((e) => e.otherId === a._id);
  const entry = ofA ?? ofB;
  const iou = ofA?.iou ?? ofB?.iou;
  return { reason: entry?.reason ?? null, iou: iou ?? null };
}

/** Near-certain pairs rank ahead of every suspected one in *All* (a display score is about 0–2). */
export const NEAR_CERTAIN_RANK = 1_000;

/**
 * A pair's tab, rank and search text: *Near certain* first, then the more prominent body (GR4),
 * from both bodies' stored flags and scores.
 */
export function pairFieldsOf(
  a: PairBody & { _id: BodyId },
  b: PairBody & { _id: BodyId },
): Omit<PairPlan, 'key' | 'lo' | 'hi'> {
  const [lo, hi] = a._id < b._id ? [a, b] : [b, a];
  const evidence = pairEvidenceOf(lo, hi);
  const facet = pairFacetOf({
    nearCertain: lo.dedupStatus === 'near_certain' || hi.dedupStatus === 'near_certain',
    reason: evidence.reason,
  });
  const prominence = Math.max(lo.displayScore ?? 0, hi.displayScore ?? 0);
  const rank = (facet === 'nearCertain' ? -NEAR_CERTAIN_RANK : 0) - prominence;
  return {
    facet,
    // `-0` would be a second spelling of 0.
    rankKey: rank === 0 ? 0 : rank,
    searchText: `${bodyLibrarySearchText(lo)} ${bodyLibrarySearchText(hi)}`,
  };
}

/** The most partners one body's pairs read: a group is at most six bodies (`DEDUP_GROUP_CAP`). */
export const PAIR_PARTNER_SCAN = 16;

/** A body's pairs as one read found them: the live ones, and every partner read (`null`: deleted). */
export type PairState = {
  live: PairPlan[];
  partners: Map<BodyId, Doc<'waterBodies'> | null>;
};

/**
 * **The body's pairs, read once**: its own list's partners and the other side of each open pair task
 * indexed by it (`openPairTasks`, read by the caller through both indexes), each partner read once.
 * A partner past {@link PAIR_PARTNER_SCAN} is not read (a matcher bug, not a merge).
 */
export async function pairStateOf(
  ctx: QueryCtx,
  bodyId: BodyId,
  body: PairBody | null,
  openPairTasks: readonly Doc<'corpusTasks'>[],
  /** Other pair tasks whose other side is a candidate too (a revived body's left pairs). */
  pastPairTasks: readonly Doc<'corpusTasks'>[] = [],
): Promise<PairState> {
  const candidates = new Set<BodyId>(body?.duplicateCandidateIds ?? []);
  for (const task of [...openPairTasks, ...pastPairTasks]) {
    const other = task.waterBodyId === bodyId ? task.pairedWaterBodyId : task.waterBodyId;
    if (other !== undefined) candidates.add(other);
  }
  candidates.delete(bodyId);
  const partners = new Map<BodyId, Doc<'waterBodies'> | null>();
  for (const id of [...candidates].slice(0, PAIR_PARTNER_SCAN)) {
    partners.set(id, await ctx.db.get(id));
  }
  const live: PairPlan[] = [];
  if (body === null) return { live, partners };
  for (const partner of partners.values()) {
    const plan = livePairPlan({ ...body, _id: bodyId }, partner);
    if (plan !== null) live.push(plan);
  }
  return { live, partners };
}

/**
 * The pair `a` and `b` make, as the writer files it, or `null` when it isn't live: either body gone,
 * a drawing in review or rejected, or neither listing the other.
 */
export function livePairPlan(
  a: PairBody & { _id: BodyId },
  b: (PairBody & { _id: BodyId }) | null,
): PairPlan | null {
  if (b === null || a._id === b._id) return null;
  if (!standsInPairs(a) || !standsInPairs(b)) return null;
  const either =
    (a.duplicateCandidateIds ?? []).includes(b._id) ||
    (b.duplicateCandidateIds ?? []).includes(a._id);
  if (!either) return null;
  const [lo, hi] = a._id < b._id ? [a._id, b._id] : [b._id, a._id];
  return { key: pairKeyOf(lo, hi), lo, hi, ...pairFieldsOf(a, b) };
}

/**
 * A body's open pair tasks, through both indexes (each `eq` only), at most `scan` each. Its own side
 * reads the pair kind alone (`by_body_kind_status`, B01-7c's GR19), so a lake's re-fits never crowd
 * its pairs out of the scan.
 */
export async function openPairTasksOf(
  ctx: QueryCtx,
  bodyId: BodyId,
  scan = PAIR_PARTNER_SCAN,
): Promise<Doc<'corpusTasks'>[]> {
  const asLo = await ctx.db
    .query('corpusTasks')
    .withIndex('by_body_kind_status', (q) =>
      q.eq('waterBodyId', bodyId).eq('kind', 'pair').eq('status', 'open'),
    )
    .take(scan);
  const asHi = await ctx.db
    .query('corpusTasks')
    .withIndex('by_paired_body_status', (q) =>
      q.eq('pairedWaterBodyId', bodyId).eq('status', 'open'),
    )
    .take(scan);
  return [...asLo, ...asHi].filter((t) => t.kind === 'pair');
}

/** How many of a body's left pairs a revived body's sync reads, through each index. */
export const PAST_PAIR_SCAN = 8;

/**
 * **A body's most recent left pair tasks**, through both indexes: a body coming back (restored,
 * unmerged) can't find a partner that lists it one-sidedly (D36's drawing lists the lake, and no
 * index finds every body that lists another) — but the pair it left when it went names that partner.
 * Its own side reads the pair kind alone (B01-7c's GR19): a lake's left reason and re-fit tasks
 * accumulate, and would push its left pairs past the scan.
 */
export async function leftPairTasksOf(
  ctx: QueryCtx,
  bodyId: BodyId,
): Promise<Doc<'corpusTasks'>[]> {
  const asLo = await ctx.db
    .query('corpusTasks')
    .withIndex('by_body_kind_status', (q) =>
      q.eq('waterBodyId', bodyId).eq('kind', 'pair').eq('status', 'left'),
    )
    .order('desc')
    .take(PAST_PAIR_SCAN);
  const asHi = await ctx.db
    .query('corpusTasks')
    .withIndex('by_paired_body_status', (q) =>
      q.eq('pairedWaterBodyId', bodyId).eq('status', 'left'),
    )
    .order('desc')
    .take(PAST_PAIR_SCAN);
  return [...asLo, ...asHi].filter((t) => t.kind === 'pair');
}

/**
 * The body's live pairs, as the writer files them: `{ key, lo, hi, facet, rankKey, searchText }`.
 * Reads each partner once.
 */
export async function pairsOfBody(ctx: QueryCtx, body: Doc<'waterBodies'>): Promise<PairPlan[]> {
  const open = await openPairTasksOf(ctx, body._id);
  return (await pairStateOf(ctx, body._id, body, open)).live;
}
