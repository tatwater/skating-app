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
 * has flagged, which is nearly everybody, costs two one-row reads; otherwise each decision's flag is
 * read, all at once. A flag not yet stamped with its person could be about anybody, so one of those
 * anywhere asks for the full look too.
 */
export async function withoutOwnFlagRows<R extends AuditRow>(
  ctx: QueryCtx,
  viewerId: Id<'profiles'>,
  rows: R[],
): Promise<R[]> {
  if (!rows.some((r) => r.targetType === 'contentFlag')) return rows;
  const first = (subject: Id<'profiles'> | undefined) =>
    ctx.db
      .query('contentFlags')
      .withIndex('by_subject_status', (q) => q.eq('subjectUserId', subject))
      .first();
  const [theirs, unstamped] = await Promise.all([first(viewerId), first(undefined)]);
  if (theirs === null && unstamped === null) return rows;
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

/** The viewer's own flags looked up at most before a count: far past what one person gathers. */
export const OWN_FLAG_IDS = 200;

/**
 * `rows` without the decisions on flags about the viewer, for a count over more rows than could each
 * have its flag read: a colleague's figure that was one more than their list would say that one had
 * been decided, and who decided it. `read` is the caller's, so its own budget pays.
 */
export async function countedWithoutOwnFlags<R extends AuditRow>(
  ctx: QueryCtx,
  viewerId: Id<'profiles'>,
  rows: R[],
  read: (
    take: (n: number) => Promise<Doc<'contentFlags'>[]>,
  ) => Promise<readonly Doc<'contentFlags'>[]>,
): Promise<R[]> {
  if (!rows.some((r) => r.targetType === 'contentFlag')) return rows;
  const flags = await read((n) =>
    ctx.db
      .query('contentFlags')
      .withIndex('by_subject_status', (q) => q.eq('subjectUserId', viewerId))
      .take(n),
  );
  const own = new Set<string>(flags.map((f) => f._id));
  return rows.filter((r) => r.targetType !== 'contentFlag' || !own.has(r.targetId));
}

/** Whether a staff email's stored `ref` names a flag about the viewer: its kind and hour say enough. */
export async function refAbout(
  ctx: QueryCtx,
  ref: string | undefined,
  viewerId: Id<'profiles'>,
): Promise<boolean> {
  if (ref === undefined || !ref.startsWith('flag:')) return false;
  const id = ctx.db.normalizeId('contentFlags', ref.slice('flag:'.length));
  const flag = id === null ? null : await ctx.db.get(id);
  return flag !== null && (await flagAbout(ctx, flag, viewerId));
}

/**
 * An audit row's `metadata` as a screen is sent it. An undone hide records the flags it left closed,
 * by id and why: a record for whoever reads the table, drawn nowhere, and on a viewer's own post it
 * would say that somebody flagged it.
 */
export function sentMetadata(
  metadata: Doc<'moderationActions'>['metadata'],
): Pick<Doc<'moderationActions'>, 'metadata'> {
  if (metadata === undefined) return {};
  if (metadata === null || typeof metadata !== 'object' || !('flagsLeftClosed' in metadata)) {
    return { metadata };
  }
  const { flagsLeftClosed: _, ...rest } = metadata;
  return { metadata: rest };
}
