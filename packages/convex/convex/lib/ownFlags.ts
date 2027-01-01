/**
 * **A flag about you is somebody else's to read** (D688). Staff read every flag but the ones about
 * themselves or something they wrote, admins included: of those they are told one thing, that one is
 * waiting, and never who sent it, why, what it's on, or which of their posts it is. A moderator who
 * could read them would know who had complained about them, which is enough to stop somebody
 * complaining.
 *
 * So every staff read of flags leaves the viewer's own out, by one of the two tests here, and the
 * Inbox says separately that one waits. They are left out of the counts too: a lane's figure that was
 * one more than its rows would say which lane, and so what kind.
 *
 * What a skater's app shows, the daily rollups and the writes don't ask this: no viewer reads a flag
 * through them, and who may decide one is `lib/ownContent`'s.
 */

import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { flagSubject, flagSubjectOf } from './flagSubject';

type Flag = Pick<Doc<'contentFlags'>, 'targetType' | 'targetId' | 'subjectUserId'>;

/** Whether `flag` is about `viewerId` or something they wrote. Reads only for a row never stamped. */
export async function flagAbout(
  ctx: QueryCtx,
  flag: Flag,
  viewerId: Id<'profiles'>,
): Promise<boolean> {
  const subject = flagSubject(flag);
  if (subject !== undefined) return subject === viewerId;
  return (await flagSubjectOf(ctx, flag.targetType, flag.targetId)) === viewerId;
}

/**
 * Whether an Inbox item is a flag about `viewerId` or something they wrote. Only a flag's item: one
 * that is their own ask, or their own ticket, names them as its subject too, and stays theirs to see.
 */
export function itemAbout(
  item: Pick<Doc<'inboxItems'>, 'kind' | 'subjectUserId'>,
  viewerId: Id<'profiles'>,
): boolean {
  return item.kind === 'flag' && item.subjectUserId === viewerId;
}

/** The flag decisions' audit rows, by their target. */
type AuditRow = Pick<Doc<'moderationActions'>, 'targetType' | 'targetId'>;

/**
 * `rows` without the decisions on flags about the viewer, for any history staff read. Somebody nobody
 * has flagged, which is nearly everybody, costs one indexed read; otherwise each decision's flag is
 * read, all at once.
 */
export async function withoutOwnFlagRows<R extends AuditRow>(
  ctx: QueryCtx,
  viewerId: Id<'profiles'>,
  rows: R[],
): Promise<R[]> {
  if (!rows.some((r) => r.targetType === 'contentFlag')) return rows;
  const any = await ctx.db
    .query('contentFlags')
    .withIndex('by_subject_status', (q) => q.eq('subjectUserId', viewerId))
    .first();
  if (any === null) return rows;
  const own = await Promise.all(
    rows.map(async (r) => {
      if (r.targetType !== 'contentFlag') return false;
      const id = ctx.db.normalizeId('contentFlags', r.targetId);
      const flag = id === null ? null : await ctx.db.get(id);
      return flag !== null && (await flagAbout(ctx, flag, viewerId));
    }),
  );
  return rows.filter((_, i) => !own[i]);
}
