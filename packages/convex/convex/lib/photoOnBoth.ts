/**
 * One photo, on a report and on a hazard (founder: "Keep it on both").
 *
 * It is **one row**, named by both `reports.photoIds` and `hazards.photoIds`: a stored file belongs to one
 * photo row (B01-5e), so everything that acts on a photo, a hide, a flag, a purge, an erasure, acts on
 * both places at once. What is here is the rest: its words are the report's, and taking it off the
 * report takes it off the hazard.
 */
import { cleanCaption, PHOTO_CAPTION_MAX_CHARS, tooLongMessage } from '@skating/core';
import { ConvexError } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { hasOpenFlag } from './openFlags';
import { photoHeld, photoVisible } from './photoAccess';
import { withdrawHeldPhoto } from './photoWithdraw';
import { recordTextLength } from './textLengths';

/** A caption as it is stored: cleaned, and refused past its cap in words its author can act on. */
export function captionToStore(text: string | null | undefined): string | undefined {
  const caption = cleanCaption(text);
  const tooLong = tooLongMessage('The caption', caption, PHOTO_CAPTION_MAX_CHARS);
  if (tooLong !== null) throw new ConvexError(tooLong);
  return caption;
}

/** What a report says under its photos, in their order: for the record of an edit. One read a photo. */
export async function photoCaptionsOf(
  ctx: QueryCtx,
  photoIds: readonly Id<'photos'>[],
): Promise<{ photoId: Id<'photos'>; caption: string }[]> {
  const said: { photoId: Id<'photos'>; caption: string }[] = [];
  for (const photoId of photoIds) {
    const caption = (await ctx.db.get(photoId))?.caption;
    if (caption !== undefined) said.push({ photoId, caption });
  }
  return said;
}

/**
 * The captions an edit changes, written. Only of photos on the report as the edit leaves it, and only
 * ones that are up: one a moderator took down is as it was when they judged it. `photoIds` are already
 * known to be the author's (`assertOwnedPhotos`).
 */
export async function saveCaptions(
  ctx: MutationCtx,
  photoIds: readonly Id<'photos'>[],
  captions: readonly { photoId: Id<'photos'>; caption: string | null }[],
  now: number,
): Promise<void> {
  const on = new Set<string>(photoIds);
  for (const [photoId, text] of new Map(captions.map((c) => [c.photoId, c.caption]))) {
    if (!on.has(photoId)) continue;
    const caption = captionToStore(text);
    const photo = await ctx.db.get(photoId);
    if (!photo || !photoVisible(photo) || photo.caption === caption) continue;
    await recordTextLength(ctx, 'photo_caption', caption, now);
    await ctx.db.patch(photoId, { caption });
  }
}

/**
 * How many of its author's hazards are looked at for the photos an edit took off. The first filed after
 * the oldest of those photos was uploaded: a photo is uploaded as its hazard is filed, so it is on one of
 * the next few.
 */
export const HAZARDS_LOOKED_AT = 100;

/** The hazards their uploader filed that show any of `photos`, as far as {@link HAZARDS_LOOKED_AT}. */
async function hazardsWith(
  ctx: QueryCtx,
  uploaderId: Id<'profiles'>,
  photos: readonly Doc<'photos'>[],
): Promise<Doc<'hazards'>[]> {
  if (photos.length === 0) return [];
  const ids = new Set(photos.map((photo) => photo._id));
  const since = Math.min(...photos.map((photo) => photo._creationTime));
  const hazards = await ctx.db
    .query('hazards')
    .withIndex('by_author', (q) => q.eq('createdByUserId', uploaderId).gte('_creationTime', since))
    .take(HAZARDS_LOOKED_AT);
  return hazards.filter((hazard) => hazard.photoIds.some((id) => ids.has(id)));
}

/**
 * Is the photo on a report, a hazard or an access point? One that is isn't deleted by itself: it is taken
 * off there. So an app tidying up after a save whose answer was lost can't take a photo off a hazard that
 * was filed.
 */
export async function photoOnSomething(ctx: QueryCtx, photo: Doc<'photos'>): Promise<boolean> {
  if (photo.reportId !== undefined) return true;
  const access = await ctx.db
    .query('accessPhotos')
    .withIndex('by_photo', (q) => q.eq('photoId', photo._id))
    .first();
  return access !== null || (await hazardsWith(ctx, photo.uploaderId, [photo])).length > 0;
}

/**
 * Photos their author took off a report come off the hazards they were filed on too. A hazard that is
 * itself under review keeps what it shows a moderator: the photo is withdrawn instead, hidden in both
 * places, as leaving out a photo that is itself held does (D248).
 */
export async function takeOffHazards(
  ctx: MutationCtx,
  author: Doc<'profiles'>,
  photoIds: readonly Id<'photos'>[],
  now: number,
): Promise<void> {
  const gone = new Map<Id<'photos'>, Doc<'photos'>>();
  for (const photoId of photoIds) {
    const photo = await ctx.db.get(photoId);
    if (photo && photo.uploaderId === author._id) gone.set(photoId, photo);
  }
  const reviewed = new Map<Id<'photos'>, Doc<'photos'>>();
  for (const hazard of await hazardsWith(ctx, author._id, [...gone.values()])) {
    if (
      (hazard.moderationStatus !== 'visible' && hazard.authorDeletedAt === undefined) ||
      (await hasOpenFlag(ctx, 'hazard', hazard._id))
    ) {
      for (const id of hazard.photoIds) {
        const photo = gone.get(id);
        if (photo) reviewed.set(id, photo);
      }
      continue;
    }
    await ctx.db.patch(hazard._id, { photoIds: hazard.photoIds.filter((id) => !gone.has(id)) });
  }
  for (const photo of reviewed.values()) await withdrawHeldPhoto(ctx, author, photo, now);
}

/**
 * What a photo said on a report that is erased, off the row a hazard keeps: its words and its place were
 * the report's. Not while the photo itself is held, when they are what a moderator has to judge.
 */
export async function forgetReportWords(ctx: MutationCtx, photo: Doc<'photos'>): Promise<void> {
  if (photo.reportId !== undefined || (await photoHeld(ctx, photo))) return;
  await ctx.db.patch(photo._id, { caption: undefined, coord: undefined, placeOnMap: false });
}
