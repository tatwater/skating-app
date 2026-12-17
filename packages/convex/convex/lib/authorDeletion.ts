/**
 * An author's deletion is final (D248, founder ruling 2026-11-13): "Any author-deleted content
 * should not be able to come back, no moderator should be able to restore it." Posts, Reports and
 * Comments carry `authorDeletedAt`, set by the author's own delete and never cleared; every restore
 * path reads it through here, and every refusal is worded here, so a writer, an undo and History
 * give the same answer.
 */
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { authorOf } from './ownContent';
import { photoWithdrawalRow } from './photoAccess';
import { ROW_MAX, type RowKind, type WaveCost } from './readBudget';

type ContentDoc = Doc<'reports'> | Doc<'posts'> | Doc<'comments'> | Doc<'hazards'>;

/** The reason an author's own takedown carries — there is no free text to ask for. */
export const AUTHOR_DELETE_REASON = 'Deleted by the author';

/** A restore of something its author deleted (founder ruling, 2026-11-13). */
export const AUTHOR_DELETED_RESTORE = "Its author deleted this, so it can't be restored.";
/** Anything else a moderator tries on it: it is already down, and stays as its author left it. */
export const AUTHOR_DELETED_ALREADY = 'Its author deleted this, so it stays as they left it.';
/** The same refusal, for an undo. */
export const AUTHOR_DELETED_UNDO = "Its author deleted this since, so undoing can't bring it back.";
/** An undo of a verdict recorded on content already deleted: the reversal is an overturn (D248). */
export const AUTHOR_DELETED_OVERTURN =
  'Its author had deleted this. Overturn the verdict to take it off their record.';

/** The tables whose rows an author can withdraw, by audit target type. */
export const WITHDRAWABLE_TABLE = {
  report: 'reports',
  post: 'posts',
  comment: 'comments',
  // Since 2026-11-13: an author may withdraw a hazard no other skater has said is there.
  hazard: 'hazards',
} as const;
export type Withdrawable = keyof typeof WITHDRAWABLE_TABLE;

export function isWithdrawable(targetType: string): targetType is Withdrawable {
  return Object.hasOwn(WITHDRAWABLE_TABLE, targetType);
}

/** When its author deleted it, if they did — `undefined` for anything they haven't (or can't). */
export function authorDeletedAtOf(target: ContentDoc): number | undefined {
  return 'authorDeletedAt' in target ? target.authorDeletedAt : undefined;
}

/** What {@link contentFactsOn} reads a row through: as is, or charged to a page's budget. */
export type FactsRead = <T>(kind: RowKind, get: () => Promise<T>) => Promise<T>;
const asIs: FactsRead = (_kind, get) => get();

/** The row kind {@link contentFactsOn} reads for a target type, or `null` when it reads nothing. */
function contentKindOf(targetType: string): RowKind | null {
  if (isWithdrawable(targetType)) return targetType;
  return targetType === 'accessAlert' || targetType === 'photo' ? targetType : null;
}

/**
 * What {@link contentFactsOn} reads at worst for a target type: its item, and for a photo the
 * uploader's withdrawal row too (an audit row, up to the document limit). `null`: it reads nothing.
 */
export function contentFactsCost(targetType: string): WaveCost | null {
  const kind = contentKindOf(targetType);
  if (kind === null) return null;
  return kind === 'photo'
    ? { bytes: ROW_MAX.photo + ROW_MAX.moderationAction, reads: 2 }
    : { bytes: ROW_MAX[kind], reads: 1 };
}

/**
 * An audit row's target as the undo engine weighs it, in one read: when its author deleted it
 * (`undefined` for a target no author can withdraw, or one they haven't), and who wrote it (`null`
 * for a target with no author, or gone) — a moderator never decides their own (D269). Its reads go
 * through `read` (a page charges them to its budget, at most {@link contentFactsCost}).
 */
export async function contentFactsOn(
  ctx: QueryCtx,
  targetType: string,
  targetId: string,
  read: FactsRead = asIs,
): Promise<{ authorDeletedAt: number | undefined; authorId: Id<'profiles'> | null }> {
  if (targetType === 'photo') {
    // A photo (B01-5e): its uploader is its author (D269), and their withdrawal of a held photo is on
    // its audit rows, not its document (`lib/photoAccess.photoWithdrawnAt`).
    const photoId = ctx.db.normalizeId('photos', targetId);
    const photo = photoId ? await read('photo', () => ctx.db.get(photoId)) : null;
    if (!photo) return { authorDeletedAt: undefined, authorId: null };
    const withdrawn = await read('moderationAction', () => photoWithdrawalRow(ctx, photo._id));
    return { authorDeletedAt: withdrawn?.createdAt, authorId: photo.uploaderId };
  }
  const table = isWithdrawable(targetType)
    ? WITHDRAWABLE_TABLE[targetType]
    : targetType === 'accessAlert'
      ? 'accessAlerts'
      : null;
  const kind = contentKindOf(targetType);
  if (table === null || kind === null) return { authorDeletedAt: undefined, authorId: null };
  const id = ctx.db.normalizeId(table, targetId);
  const target = id ? await read(kind, () => ctx.db.get(id)) : null;
  if (!target) return { authorDeletedAt: undefined, authorId: null };
  return {
    authorDeletedAt: isWithdrawable(targetType)
      ? authorDeletedAtOf(target as ContentDoc)
      : undefined,
    authorId: authorOf(target),
  };
}

/** Why content its author deleted can't be moved to `status` — by a verdict, or by an undo. */
export function authorDeletedRefusal(
  status: 'visible' | 'hidden' | 'removed',
  asUndo: boolean,
): string {
  if (status !== 'visible') return AUTHOR_DELETED_ALREADY;
  return asUndo ? AUTHOR_DELETED_UNDO : AUTHOR_DELETED_RESTORE;
}
