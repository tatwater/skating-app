/**
 * **The pins taken down on one lake** (Bo45; the founder, 2026-12-16, D457) — the Body console's
 * Hazards tab, for staff: the season's hazards a moderator hid or removed, and those their author
 * withdrew that aren't erased yet, newest first. None of them is on the map for skaters, and none is
 * counted among the live ones (`hazards.listForBody` reads visible pins only).
 *
 * **What staff see of each**, as Corpus's Hazard merges and a person's record already decide it: the
 * pin's type, its sub-area, when it was first reported and by whom; how it came down — a decision
 * (hidden or removed, when, by whom and why, from the standing verdict's audit row) or its author's
 * withdrawal (when, and when it is due to be erased) — and **Restore** where `lib/recordRules` offers
 * it (the record sheet's own rule and the write's: `moderation.setModerationStatus`, `visible`). A
 * withdrawn pin is never restored (D248). A pin erased since is gone from the table and shows
 * nothing of itself. Who decided and why need `audit.read`, as History does; the read itself
 * `content.read` (hidden content, read in full).
 *
 * **Bounded in rows and bytes; never a scan of the lake's live pins.** One index range per status
 * (`by_water_body_moderation_first_reported`: the lake, `hidden` or `removed`, the season's
 * `[1 July, 1 July)`), read in turn a chunk at a time (`lib/readBudget.RangeWalk`) on half the
 * request's budget, at most {@link TAKEN_DOWN_CAP} + 1 rows each: a hazard can weigh the 1 MiB
 * document limit, so a lake of heavy pins stops short. The rest of the budget reads each row's
 * standing verdict, its audit row and up to two profiles, row by row, and a row it can't afford
 * ends the list there. Short in any way, the answer says `capped`: what it holds is the newest pins,
 * never a count of all of them. The first row always fits.
 */

import {
  isBrowsableSeason,
  type Season,
  seasonEndMs,
  seasonOf,
  seasonStartMs,
} from '@skating/core';
import { v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { type QueryCtx, query } from './_generated/server';
import { type MergePerson, personOf } from './hazardMerges';
import { hasCapability, requireCapability } from './lib/auth';
import {
  CHARGED_QUERY_BUDGET,
  inTurn,
  RangeWalk,
  ReadBudget,
  readAfterTie,
  requestBudget,
} from './lib/readBudget';
import { type RecordCan, recordCan, recordFactsOf } from './lib/recordRules';

/** Taken-down pins one read returns at most: past it, the list says it stopped short. */
export const TAKEN_DOWN_CAP = 20;

/** A moderator's decision that holds the pin down. */
export type TakedownDecision = {
  kind: 'hidden' | 'removed';
  /** When it was made; `null` when no audit row is found for it. */
  at: number | null;
  /** Who made it; `null` when not on record or the viewer can't read History. */
  by: MergePerson | null;
  /** Why, as they wrote it; `null` when the viewer can't read History. */
  reason: string | null;
};

/** One taken-down pin, as the Hazards tab draws it. */
export type TakenDownPin = {
  hazardId: Id<'hazards'>;
  type: Doc<'hazards'>['type'];
  subArea: string | null;
  reportedAt: number;
  /** Who drew it; `null` when no profile is on record. */
  reportedBy: MergePerson | null;
  /** Its own lifecycle, apart from the takedown: still active, or archived by skaters' votes. */
  status: Doc<'hazards'>['status'];
  /** When its author withdrew it, if they did; then when it is due to be erased (`null`: held). */
  withdrawnAt: number | null;
  eraseAt: number | null;
  /** The decision that holds it down, or `null` (a withdrawal alone, or none on record). */
  decision: TakedownDecision | null;
  /** Restore, as the record sheet and the write answer it: `ok`, or why not. */
  restore: RecordCan;
};

export type TakenDownPage = {
  rows: TakenDownPin[];
  /** The read stopped short (its cap, or its budget): the rows are the newest, never all of them. */
  capped: boolean;
  /** Whether who decided and why are shown (`audit.read`). */
  decisionsShown: boolean;
};

type Pin = Doc<'hazards'>;

/** Newest first, as the index reads: `firstReportedAt`, then creation time. */
export const newestFirst = (a: Pin, b: Pin): number =>
  b.firstReportedAt - a.firstReportedAt || b._creationTime - a._creationTime;

/**
 * Two ranges' rows as one list, newest first, kept only as far as every range read: a range that
 * stopped before its end (its cap, or the budget) may hold rows newer than the other's older ones,
 * so nothing older than its last row is listed. At most `cap`; `capped` when anything was left out
 * or a range stopped short.
 */
export function mergedNewestFirst(
  walks: readonly { rows: readonly Pin[]; ended: boolean }[],
  cap: number,
): { rows: Pin[]; capped: boolean } {
  const all = walks.flatMap((w) => w.rows).sort(newestFirst);
  const frontiers = walks.filter((w) => !w.ended).map((w) => w.rows.at(-1));
  const kept = all.filter((r) =>
    frontiers.every((last) => last !== undefined && newestFirst(r, last) <= 0),
  );
  return {
    rows: kept.slice(0, cap),
    capped: frontiers.length > 0 || kept.length > cap,
  };
}

/** One status's season range on the lake, newest first, resumable after its last row. */
function walkOf(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
  status: 'hidden' | 'removed',
  season: Season,
): RangeWalk<Pin> {
  const start = seasonStartMs(season);
  const end = seasonEndMs(season);
  const index = 'by_water_body_moderation_first_reported' as const;
  return new RangeWalk<Pin>('hazard', TAKEN_DOWN_CAP + 1, (last, n) =>
    readAfterTie(
      n,
      last,
      () =>
        ctx.db
          .query('hazards')
          .withIndex(index, (q) =>
            q
              .eq('waterBodyId', waterBodyId)
              .eq('moderationStatus', status)
              .gte('firstReportedAt', start)
              .lt('firstReportedAt', end),
          )
          .order('desc'),
      (l) =>
        ctx.db
          .query('hazards')
          .withIndex(index, (q) =>
            q
              .eq('waterBodyId', waterBodyId)
              .eq('moderationStatus', status)
              .eq('firstReportedAt', l.firstReportedAt)
              .lt('_creationTime', l._creationTime),
          )
          .order('desc'),
      (l) =>
        ctx.db
          .query('hazards')
          .withIndex(index, (q) =>
            q
              .eq('waterBodyId', waterBodyId)
              .eq('moderationStatus', status)
              .gte('firstReportedAt', start)
              .lt('firstReportedAt', l.firstReportedAt),
          )
          .order('desc'),
    ),
  );
}

/** A read the budget refused: the list ends before the row that needed it. */
class Cut extends Error {}

/**
 * **The season's taken-down pins on one lake**, newest first, for staff (`content.read`). See the
 * module's head for what each row says and how the read is bounded.
 */
export const listForBody = query({
  args: { waterBodyId: v.id('waterBodies'), season: v.number() },
  handler: async (ctx, { waterBodyId, season }): Promise<TakenDownPage> => {
    const viewer = await requireCapability(ctx, 'content.read');
    const decisionsShown = hasCapability(viewer, 'audit.read');
    const budget = requestBudget(ctx, CHARGED_QUERY_BUDGET);
    const winter = isBrowsableSeason(season) ? season : seasonOf(Date.now());

    // The ranges on half the budget, each its first row at least; the details on what is left.
    const half = Math.floor(budget.bytes / 2);
    const walkBudget = new ReadBudget(half);
    const walks = (['hidden', 'removed'] as const).map((s) => walkOf(ctx, waterBodyId, s, winter));
    for (const w of walks) await w.first(walkBudget);
    await inTurn(walkBudget, walks);
    budget.spend(half - walkBudget.bytes);
    const merged = mergedNewestFirst(walks, TAKEN_DOWN_CAP);

    const people = new Map<string, MergePerson | null>();
    const person = async (id: Id<'profiles'> | undefined): Promise<MergePerson | null> => {
      if (id === undefined) return null;
      if (people.has(id)) return people.get(id) ?? null;
      const p = await budget.measured('profile', () => ctx.db.get(id));
      if (p === undefined) throw new Cut();
      const found = p === null ? null : personOf(p);
      people.set(id, found);
      return found;
    };

    const rows: TakenDownPin[] = [];
    let cut = false;
    for (const pin of merged.rows) {
      try {
        rows.push(await rowOf(ctx, budget, viewer, pin, person, decisionsShown));
      } catch (err) {
        if (!(err instanceof Cut)) throw err;
        cut = true;
        break;
      }
    }
    return { rows, capped: merged.capped || cut, decisionsShown };
  },
});

/** One pin's row: its standing decision (and its audit row), its author, and Restore's answer. */
async function rowOf(
  ctx: QueryCtx,
  budget: ReadBudget,
  viewer: Doc<'profiles'>,
  pin: Pin,
  person: (id: Id<'profiles'> | undefined) => Promise<MergePerson | null>,
  decisionsShown: boolean,
): Promise<TakenDownPin> {
  if (!budget.affordsRead('verdict')) throw new Cut();
  const verdict = await budget.one('verdict', () =>
    ctx.db
      .query('contentVerdicts')
      .withIndex('by_target_standing', (q) =>
        q.eq('targetType', 'hazard').eq('targetId', pin._id).eq('standing', true),
      )
      .first(),
  );
  const heldAs = verdict === null || verdict.kind === 'retracted' ? null : verdict.kind;
  const decision = await decisionOf(ctx, budget, pin, verdict, heldAs, person, decisionsShown);
  return {
    hazardId: pin._id,
    type: pin.type,
    subArea: pin.subAreaName ?? null,
    reportedAt: pin.firstReportedAt,
    reportedBy: await person(pin.createdByUserId),
    status: pin.status,
    withdrawnAt: pin.authorDeletedAt ?? null,
    eraseAt: pin.authorDeletedAt === undefined ? null : (pin.eraseAt ?? null),
    decision,
    restore: recordCan(viewer, recordFactsOf('hazard', pin, heldAs), 'restore'),
  };
}

/**
 * The decision holding the pin down: the standing verdict's audit row, or — a row from before the
 * verdicts were kept — the newest hide or removal matching the pin's status. A withdrawal with no
 * decision is none. Who and why only for a viewer who reads History.
 */
async function decisionOf(
  ctx: QueryCtx,
  budget: ReadBudget,
  pin: Pin,
  verdict: Doc<'contentVerdicts'> | null,
  heldAs: 'hidden' | 'removed' | null,
  person: (id: Id<'profiles'> | undefined) => Promise<MergePerson | null>,
  decisionsShown: boolean,
): Promise<TakedownDecision | null> {
  const status = pin.moderationStatus === 'visible' ? null : pin.moderationStatus;
  const kind = heldAs ?? (pin.authorDeletedAt === undefined ? status : null);
  if (kind === null) return null;
  const row =
    verdict !== null
      ? await budget.measured('moderationAction', () => ctx.db.get(verdict.actionId))
      : await budget.measured('moderationAction', () =>
          ctx.db
            .query('moderationActions')
            .withIndex('by_target_action', (q) =>
              q
                .eq('targetType', 'hazard')
                .eq('targetId', pin._id)
                .eq('action', kind === 'hidden' ? 'hide' : 'remove'),
            )
            .order('desc')
            .first(),
        );
  if (row === undefined) throw new Cut();
  return {
    kind,
    at: row?.createdAt ?? verdict?.at ?? null,
    by: decisionsShown && row !== null ? await person(row.actorId) : null,
    reason: decisionsShown && row !== null && row.reason.trim() !== '' ? row.reason : null,
  };
}
