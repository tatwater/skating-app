/**
 * **Open flags, one definition** (B01, the governor's ruling of 2026-11-13): an undecided flag
 * counts on the Overview's Inbox card, its heads row, Metrics' *Open flags* and *Oldest open flag*,
 * and the `flag_queue_depth` rollup. Every count of open flags reads them through
 * {@link readOpenFlags}, so the places can't disagree again. One status since `reviewing` was
 * narrowed out (D283); the list stays a list so every reader walks it the same way.
 */

import type { Doc, Id, TableNames } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { FLAG_REASONS } from './enums';
import { flagAbout } from './ownFlags';

/** The statuses a flag waits in. `actioned` and `dismissed` are decided. */
export const OPEN_FLAG_STATUSES = ['open'] as const;

/**
 * Every open flag, oldest first, read through `by_status` one status at a time and capped: each
 * status reads at most `cap + 1` rows, and `capped` says the true count is larger than `flags`
 * holds. `flags` is at most `cap` long. For a staff member's own page, `viewerId` leaves out the ones
 * about them or something they wrote (`lib/ownFlags`), after the read, so a capped read may hold fewer.
 */
export async function readOpenFlags(
  ctx: QueryCtx,
  cap: number,
  viewerId?: Id<'profiles'>,
): Promise<{ flags: Doc<'contentFlags'>[]; capped: boolean }> {
  const rows: Doc<'contentFlags'>[] = [];
  let capped = false;
  for (const status of OPEN_FLAG_STATUSES) {
    const page = await ctx.db
      .query('contentFlags')
      .withIndex('by_status', (q) => q.eq('status', status))
      .take(cap + 1);
    capped ||= page.length > cap;
    rows.push(...page);
  }
  rows.sort((a, b) => a.createdAt - b.createdAt);
  const kept = rows.slice(0, cap);
  capped ||= rows.length > cap;
  if (viewerId === undefined) return { flags: kept, capped };
  const own = await Promise.all(kept.map((f) => flagAbout(ctx, f, viewerId)));
  return { flags: kept.filter((_, i) => !own[i]), capped };
}

/**
 * The most open flags one person has on one thing: one for each reason (D645). Held by the two
 * writers that could pass it, `contentFlags.flag` and a merge (`waterBodies.flaggedOnSurvivor`), so
 * a read of one person's open flags on one thing is never longer than this.
 */
export const PERSON_OPEN_FLAGS_MAX = FLAG_REASONS.length;

/** Whose flag, on what, for what: the three things that make two open flags the same one (D645). */
export type SameFlag = Pick<
  Doc<'contentFlags'>,
  'targetType' | 'targetId' | 'flaggerId' | 'reason' | 'origin'
>;

/**
 * The open flag that says what `flag` says: the same person's, on the same thing, for the same
 * reason (D645). `origin` is part of it, because an automatic flag names the person whose thumb
 * crossed the line, who filed nothing: theirs never stands in for one they file. Exact however many
 * flags the target holds: it reads only this person's open ones ({@link PERSON_OPEN_FLAGS_MAX}).
 */
export async function openFlagLike(
  ctx: QueryCtx,
  flag: SameFlag,
): Promise<Doc<'contentFlags'> | null> {
  for (const status of OPEN_FLAG_STATUSES) {
    const found = await ctx.db
      .query('contentFlags')
      .withIndex('by_target_flagger_status_origin', (q) =>
        q
          .eq('targetType', flag.targetType)
          .eq('targetId', flag.targetId)
          .eq('flaggerId', flag.flaggerId)
          .eq('status', status)
          .eq('origin', flag.origin),
      )
      .filter((q) => q.eq(q.field('reason'), flag.reason))
      .first();
    if (found) return found;
  }
  return null;
}

/**
 * One person's own open flags on one thing, in the order they filed them: what they're shown when they
 * go to flag it again, and what they can take back ({@link PERSON_OPEN_FLAGS_MAX} at the most). Never an
 * automatic one that names them, who filed nothing.
 */
export async function ownOpenFlags(
  ctx: QueryCtx,
  on: Pick<Doc<'contentFlags'>, 'targetType' | 'targetId' | 'flaggerId'>,
): Promise<Doc<'contentFlags'>[]> {
  const rows: Doc<'contentFlags'>[] = [];
  for (const status of OPEN_FLAG_STATUSES) {
    rows.push(
      ...(await ctx.db
        .query('contentFlags')
        .withIndex('by_target_flagger_status_origin', (q) =>
          q
            .eq('targetType', on.targetType)
            .eq('targetId', on.targetId)
            .eq('flaggerId', on.flaggerId)
            .eq('status', status)
            .eq('origin', 'user'),
        )
        .take(PERSON_OPEN_FLAGS_MAX)),
    );
  }
  return rows.sort((a, b) => a.createdAt - b.createdAt);
}

/** A point read by id — `ctx.db.get`, or a caller's read that charges a budget first. */
export type PointRead = <T extends TableNames>(id: Id<T>) => Promise<Doc<T> | null>;

/**
 * The body a flag is about, for a row that names where ("Mascoma Lake"): the body itself, or the
 * body the flagged report, post, comment, photo, hazard, access alert or camera is on. `null` for a flag on a
 * person, or on something since deleted. At most three point reads, each through `get` (a caller
 * that charges its reads passes its own).
 */
export async function flagBodyId(
  ctx: QueryCtx,
  flag: Pick<Doc<'contentFlags'>, 'targetType' | 'targetId'>,
  get: PointRead = (id) => ctx.db.get(id),
): Promise<Id<'waterBodies'> | null> {
  const reportBody = async (id: Id<'reports'> | null | undefined) =>
    id ? ((await get(id))?.waterBodyId ?? null) : null;
  switch (flag.targetType) {
    case 'waterbody':
      return ctx.db.normalizeId('waterBodies', flag.targetId);
    case 'report':
      return reportBody(ctx.db.normalizeId('reports', flag.targetId));
    case 'post': {
      const id = ctx.db.normalizeId('posts', flag.targetId);
      const post = id ? await get(id) : null;
      return reportBody(post?.reportIds[0]);
    }
    case 'comment': {
      const id = ctx.db.normalizeId('comments', flag.targetId);
      return reportBody(id ? (await get(id))?.reportId : null);
    }
    case 'photo': {
      const id = ctx.db.normalizeId('photos', flag.targetId);
      return reportBody(id ? (await get(id))?.reportId : null);
    }
    case 'hazard': {
      const id = ctx.db.normalizeId('hazards', flag.targetId);
      return id ? ((await get(id))?.waterBodyId ?? null) : null;
    }
    case 'accessAlert': {
      const id = ctx.db.normalizeId('accessAlerts', flag.targetId);
      return id ? ((await get(id))?.waterBodyId ?? null) : null;
    }
    case 'lakeCam': {
      const id = ctx.db.normalizeId('lakeCams', flag.targetId);
      return id ? ((await get(id))?.waterBodyId ?? null) : null;
    }
    case 'user':
      return null;
  }
}

/** Whether `targetId` has an open flag, for any reason: one indexed read a status. */
export async function hasOpenFlag(
  ctx: QueryCtx,
  targetType: Doc<'contentFlags'>['targetType'],
  targetId: string,
): Promise<boolean> {
  for (const status of OPEN_FLAG_STATUSES) {
    const flag = await ctx.db
      .query('contentFlags')
      .withIndex('by_target_status_reason', (q) =>
        q.eq('targetType', targetType).eq('targetId', targetId).eq('status', status),
      )
      .first();
    if (flag) return true;
  }
  return false;
}
