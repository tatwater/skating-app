/**
 * What people ask about a camera: a flag, and "it's my camera" (Phase B10). Its functions, by name and
 * shape: `plans/phases/B10-lake-cams.md` §1.4.
 *
 * Both reuse the Inbox, so an ask keeps its lanes, its limits, its undo and its erasure. An owner's is
 * kept easy: no proof, and a banned or half-made account may still send it, as any word to support may.
 * Their address goes on the ticket and never on the camera.
 */

import { cameraStanding, MAX_CAMERA_ASK_CHARS, tooLongMessage } from '@skating/core';
import { ConvexError, v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { mutation, query } from './_generated/server';
import { fileFlag } from './contentFlags';
import { requireCapability } from './lib/auth';
import { CAMERA_OWNER_WANTS, CAMERA_REASONS } from './lib/enums';
import { openFlagsOn } from './lib/inboxFlags';
import { flagLane } from './lib/inboxItems';
import { rightsOf } from './lib/lakeCams/rows';
import { mapRowFor } from './lib/mapRows';
import { fileTicket } from './lib/supportFiling';
import { literals } from './lib/validators';

/** Flag a camera: one rule with every other flag (`contentFlags.fileFlag`). */
export const flag = mutation({
  args: {
    cameraId: v.id('lakeCams'),
    reason: literals(CAMERA_REASONS),
    note: v.optional(v.string()),
  },
  handler: (ctx, { cameraId, reason, note }) =>
    fileFlag(ctx, {
      targetType: 'lakeCam',
      targetId: cameraId,
      reason,
      ...(note !== undefined ? { note } : {}),
    }),
});

/**
 * The open flag on a camera to read first, for staff coming to it from Machinery: somebody's home, else the
 * oldest. Found by the camera and not its lake, since one flagged *not this lake* is moved to another.
 */
export const openFlag = query({
  args: { cameraId: v.id('lakeCams') },
  handler: async (ctx, { cameraId }): Promise<Id<'contentFlags'> | null> => {
    await requireCapability(ctx, 'inbox.read');
    const flags = await openFlagsOn(ctx, 'lakeCam', cameraId);
    return (flags.find((f) => flagLane(f) === 'safety') ?? flags[0])?._id ?? null;
  },
});

/** Said to an owner whose camera staff deleted or hid while they were writing. */
export const CAMERA_ALREADY_GONE = 'We’ve already taken that camera off Gli, the link too.';

/**
 * "It's my camera": a support ticket that names the camera. Taken whoever sends it, and for a camera
 * already down to its link, so an owner is never turned away for asking twice.
 */
export const itsMyCamera = mutation({
  args: {
    cameraId: v.id('lakeCams'),
    /** Anything else they'd like us to know. May be empty. */
    message: v.string(),
    /** `link_only`: the picture goes and the link to their page stays. `nothing`: both go. */
    wants: literals(CAMERA_OWNER_WANTS),
    /** Where to answer them. Absent or blank: their account's own address. */
    replyTo: v.optional(v.string()),
  },
  handler: async (ctx, { cameraId, message, wants, replyTo }) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError('Sign in to contact support');
    const tooLong = tooLongMessage('What you wrote', message, MAX_CAMERA_ASK_CHARS);
    if (tooLong !== null) throw new ConvexError(tooLong);
    const camera = await ctx.db.get(cameraId);
    if (camera === null || cameraStanding(rightsOf(camera)) === 'hidden') {
      throw new ConvexError(CAMERA_ALREADY_GONE);
    }
    const lake = camera.waterBodyId ? await mapRowFor(ctx, camera.waterBodyId) : null;
    return await fileTicket(ctx, identity.subject, {
      category: 'other',
      body: askBody(camera, lake?.name ?? null, wants, message),
      lakeCam: { id: cameraId, wants },
      ...(replyTo !== undefined ? { replyTo } : {}),
    });
  },
});

/** The ask in the owner's own voice: it's what staff read, and what our answer quotes back to them. */
function askBody(
  camera: Doc<'lakeCams'>,
  lake: string | null,
  wants: 'link_only' | 'nothing',
  message: string,
): string {
  const shown = camera.source.kind === 'youtube' ? 'video' : 'picture';
  const ask =
    wants === 'nothing'
      ? 'Please take it off Gli completely, the link too.'
      : `Please take its ${shown} down. A link to my site is fine.`;
  const which = lake === null ? `“${camera.name}”` : `“${camera.name}” on ${lake}`;
  return [`${which} is my camera. ${ask}`, message.trim()]
    .filter((part) => part !== '')
    .join('\n\n');
}
