/**
 * Content-flag functions (D32/D3). Any active user can flag a report / comment / photo / user for
 * abuse. `unsafe_false_report` is a **first-class** reason: a dangerously false "ice is great" claim
 * is a safety incident, not mere spam (D3) — it lands in the Inbox's Safety lane (`/admin/inbox`),
 * which reads the stored items (`lib/inboxItems`) and decides through `inboxWrites`.
 */

import {
  accessReportGateMessage,
  addToFlagNote,
  cameraStanding,
  FLAG_NOTE_MAX_CHARS,
  flagRetraction,
  RETRACT_REFUSALS,
  roleMeets,
  SKATE_QUALITY_LABELS,
  SUITABILITY_LABELS,
  tooLongMessage,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id, TableNames } from './_generated/dataModel';
import { type MutationCtx, mutation, query } from './_generated/server';
import { getCurrentProfile, requireProfile } from './lib/auth';
import { resolveSurvivor } from './lib/bodies';
import { queueLibraryRefresh } from './lib/bodyLibrary';
import { CAMERA_REASONS, FLAG_REASONS, FLAG_TARGET_TYPES } from './lib/enums';
import { holdMoved, refreshEraseClock } from './lib/eraseClock';
import { subjectOfTarget } from './lib/flagSubject';
import { fileMember, flagSource, leaveMember } from './lib/inboxItems';
import { offTillWeHear, rightsOf } from './lib/lakeCams/rows';
import { takeLimit } from './lib/limits';
import { flagBodyId, openFlagLike, ownOpenFlags } from './lib/openFlags';
import { photoVisible } from './lib/photoAccess';
import { isSeedProfile } from './lib/seedPeople';
import { type FlaggedReportFacts, flagAlertFor, safetyFlagAlert } from './lib/staffAlerts';
import { recordTextLength } from './lib/textLengths';
import { literals } from './lib/validators';

/** What a person whose flagging is switched off is told. */
export const FLAGGING_RESTRICTED = 'Your flagging has been restricted';

/**
 * What's said when there's nothing there to flag: never there, erased, or a photo they can't see. One
 * sentence for all of them, so it tells nobody which.
 */
export const NOTHING_TO_FLAG = 'That isn’t here any more, so there’s nothing to flag.';

/** What's said when *Not their photo* is given for something that isn't one (D670). */
export const ONLY_A_PHOTO = 'Only a photo can be flagged as not theirs.';

/** What's said when a reason doesn't go with what's flagged: a page out of date, never a person's pick. */
export const NOT_A_REASON_FOR_IT =
  'That reason doesn’t go with this. Reload the page and try again.';
/** “It's back” of a camera that's on, or that comes back by itself. */
export const CAMERA_NOT_OFF = 'Thanks, but we already have that one on, or we check it ourselves.';

const isCameraReason = (reason: Doc<'contentFlags'>['reason']): boolean =>
  (CAMERA_REASONS as readonly string[]).includes(reason);

/** The table each flag target type refers to — used to validate the target actually exists. */
const TARGET_TABLE: Record<(typeof FLAG_TARGET_TYPES)[number], TableNames> = {
  report: 'reports',
  comment: 'comments',
  photo: 'photos',
  user: 'profiles',
  hazard: 'hazards', // Phase 09a (D51) — mods can hide a bad pin
  // A06d (D73). The one user-supplied free-text surface in the access layer, and the only part of it a
  // flag can reach: a bogus "gate locked" on a lake somebody wants to themselves is exactly the abuse
  // this queue exists for. Access **photos** flag as `photo` like every other image, unchanged.
  accessAlert: 'accessAlerts',
  // A06f — the first target that is a *place*. "There is no lawful way onto this water" is a claim
  // many people can independently make about the same lake, and the dedup below (one open flag per
  // person, target and reason) turns that into a free corroboration count: N open rows for that
  // reason is N distinct people.
  waterbody: 'waterBodies',
  post: 'posts', // A10 (D186)
  lakeCam: 'lakeCams', // B10
};

/** What a flag is, as its filer sends it. */
export interface FlagArgs {
  targetType: (typeof FLAG_TARGET_TYPES)[number];
  targetId: string;
  reason: Doc<'contentFlags'>['reason'];
  note?: string;
}

/**
 * Flag content for abuse/safety review (D32). `requireProfile`; the target must exist; deduped to
 * **one open flag per (flagger, target, reason)** (D645): another reason is another flag, and does all
 * its reason does; the same reason again returns the open row, with any new words added to its note.
 * Resolution and the priority lane live in the Inbox's Safety lane. Every person's flag is filed here:
 * {@link flag}'s, and a camera's (`lakeCamsAsks.flag`).
 */
export async function fileFlag(ctx: MutationCtx, args: FlagArgs): Promise<Id<'contentFlags'>> {
  const profile = await requireProfile(ctx);
  // Flagging is a per-person right (D222), switched off from People; staff are exempt.
  if (profile.canFlag === false && !roleMeets(profile.role, 'moderator')) {
    throw new ConvexError(FLAGGING_RESTRICTED);
  }
  // Capped at the write, so a flag row has a known worst case for every read of it.
  const noteTooLong = tooLongMessage('The note', args.note, FLAG_NOTE_MAX_CHARS);
  if (noteTooLong !== null) throw new ConvexError(noteTooLong);

  if (args.reason === 'not_their_photo' && args.targetType !== 'photo') {
    throw new ConvexError(ONLY_A_PHOTO);
  }
  // A camera has its own reasons, and nothing else has them (B10).
  if ((args.targetType === 'lakeCam') !== isCameraReason(args.reason)) {
    throw new ConvexError(NOT_A_REASON_FOR_IT);
  }

  // Validate the target exists (and that targetId is a real id for its table).
  const table = TARGET_TABLE[args.targetType];
  const normalized = ctx.db.normalizeId(table, args.targetId);
  if (!normalized) throw new ConvexError(NOTHING_TO_FLAG);
  let target = await ctx.db.get(normalized as Id<TableNames>);
  if (!target) throw new ConvexError(NOTHING_TO_FLAG);
  // A merged-away body's asks are its survivor's (a merge moves them), so a flag filed through a
  // stale id lands there too — normalized here, once, for every write below.
  let targetId: string = normalized;
  if (args.targetType === 'waterbody') {
    const survivor = await resolveSurvivor(ctx, normalized as Id<'waterBodies'>);
    if (!survivor) throw new ConvexError(NOTHING_TO_FLAG);
    target = survivor;
    targetId = survivor._id;
  }
  // An erased comment's placeholder is nobody's words any more (D248): there is nothing to report.
  if ('erasedAt' in target && target.erasedAt !== undefined) {
    throw new ConvexError(NOTHING_TO_FLAG);
  }
  // A photo the flagger can't see — hidden, removed or purged (B01-5e) — is gone to them, in the
  // same words: no skater learns it exists, and a re-filed flag can't hold a removed photo's bytes.
  if (args.targetType === 'photo') {
    const photo = target as Doc<'photos'>;
    if (!photoVisible(photo) || photo.purgedAt !== undefined) {
      throw new ConvexError(NOTHING_TO_FLAG);
    }
  }

  // A camera no skater is shown (hidden by staff, on no lake, nothing left to open) is gone to them.
  if (
    args.targetType === 'lakeCam' &&
    cameraStanding(rightsOf(target as Doc<'lakeCams'>)) === 'hidden'
  ) {
    throw new ConvexError(NOTHING_TO_FLAG);
  }
  // One that's on isn't back, and one we check comes back by itself.
  if (args.reason === 'its_back' && !offTillWeHear(target as Doc<'lakeCams'>)) {
    throw new ConvexError(CAMERA_NOT_OFF);
  }

  // ── The A06f re-reporting gate ────────────────────────────────────────────────────────────────
  //
  // Once a moderator has ruled that a body *does* have public access, reporting it again takes a
  // note saying what changed. Not a block: land is sold and gates go up, and a body public in 2026
  // may not be in 2029, so a permanent refusal would eventually be wrong and leave the person who
  // just got turned away with nowhere to go. But a settled question that can be re-asked with one
  // tap is a question that never stays settled — one sentence is the whole cost, and it is only
  // charged to the second reporter.
  if (args.targetType === 'waterbody' && args.reason === 'no_public_access') {
    const body = target as Doc<'waterBodies'>;
    if (body.publicAccess?.verdict === 'open' && !args.note?.trim()) {
      throw new ConvexError(accessReportGateMessage(body.publicAccess));
    }
  }

  // The same flag again, while it's open, is the one they have: no second row, no second email. Only
  // the same *reason* makes it the same flag (D645). A person who flagged a report as spam and now
  // says it's dangerously false has said something new, and a dropped one was a safety flag nobody
  // ever read (D3).
  const held = await openFlagLike(ctx, {
    targetType: args.targetType,
    targetId,
    flaggerId: profile._id,
    reason: args.reason,
    origin: 'user',
  });
  if (held) {
    const added = addToFlagNote(held.note, args.note);
    if (added.kind === 'full') throw new ConvexError(added.message);
    if (added.kind === 'added') {
      await ctx.db.patch(held._id, { note: added.note });
      await recordTextLength(ctx, 'flag_note', args.note);
    }
    return held._id;
  }

  // Only a new flag is counted (B07-2): the same one again, while it is open, returned above.
  await takeLimit(ctx, profile, 'flag');

  const flagId = await ctx.db.insert('contentFlags', {
    flaggerId: profile._id,
    targetType: args.targetType,
    targetId,
    reason: args.reason,
    ...(args.note !== undefined ? { note: args.note } : {}),
    status: 'open',
    // Whose it is, for "flagged: the person or their content" (`lib/flagSubject`).
    subjectUserId: subjectOfTarget(args.targetType, args.targetId, target),
    origin: 'user', // a person pressed "report" — the one origin `content_flag_resolved` notifies
    createdAt: Date.now(),
  });
  // The Inbox's item for this question (B01-5): the flag joins it, or starts it.
  await fileMember(ctx, flagSource(flagId));
  // A flag on a body is one of its asks: its library row moves with the minute cron (B01-3b).
  if (args.targetType === 'waterbody') {
    await queueLibraryRefresh(ctx, [targetId as Id<'waterBodies'>]);
  }
  // How long the note is, for the cap's record (counts only; a repeat above recorded what it added).
  await recordTextLength(ctx, 'flag_note', args.note);
  // An open complaint holds withdrawn content back from erasure (D248).
  await holdMoved(ctx, args.targetType, targetId);

  // Safety-priority alert (D38/D3): a dangerously-false "ice is great" flag is a safety incident, not
  // FIFO spam — email the founder to the priority lane. Fire-and-forget; no-ops without Resend keys.
  if (emailsStaff(args.reason, profile)) {
    const subjectId = subjectOfTarget(args.targetType, args.targetId, target);
    await ctx.scheduler.runAfter(0, internal.operatorAlerts.send, {
      ...flagAlertFor(
        subjectId === null ? null : await ctx.db.get(subjectId),
        flagId,
        safetyFlagAlert({
          flagId,
          target: await flaggedFacts(ctx, args.targetType, target),
          flagger: profile.displayName,
          flaggedAt: Date.now(),
          ...(args.note !== undefined ? { note: args.note } : {}),
        }),
      ),
      kind: 'safetyFlag',
    });
  }
  return flagId;
}

export const flag = mutation({
  args: {
    targetType: literals(FLAG_TARGET_TYPES),
    targetId: v.string(),
    reason: literals(FLAG_REASONS),
    note: v.optional(v.string()),
  },
  handler: (ctx, args) => fileFlag(ctx, args),
});

/**
 * Whether filing this emailed the staff at once: a dangerously false one does. Never for a fake person
 * from the dev seed (D287): seeding must not page anyone.
 */
const emailsStaff = (reason: Doc<'contentFlags'>['reason'], profile: Doc<'profiles'>): boolean =>
  reason === 'unsafe_false_report' && !isSeedProfile(profile);

/**
 * **What the caller has already flagged this thing for**, still undecided (D671): each reason, when, and
 * their words, so *Flag* can say so and offer it back. Theirs alone: nobody else can learn from it that
 * somebody flagged something. Empty signed out, on an id that's nothing, and once a moderator decides.
 */
export const mine = query({
  args: { targetType: literals(FLAG_TARGET_TYPES), targetId: v.string() },
  handler: async (ctx, { targetType, targetId }) => {
    const profile = await getCurrentProfile(ctx);
    const id = ctx.db.normalizeId(TARGET_TABLE[targetType], targetId);
    if (!profile || !id) return [];
    const flags = await ownOpenFlags(ctx, { targetType, targetId: id, flaggerId: profile._id });
    return flags.map((f) => ({
      flagId: f._id,
      reason: f.reason,
      ...(f.note?.trim() ? { note: f.note.trim() } : {}),
      sentAt: f.createdAt,
      canTakeBack: flagRetraction(f) === 'retract',
      // Nothing takes an email back, so whoever takes the flag back is told that one went.
      emailedStaff: emailsStaff(f.reason, profile),
    }));
  },
});

/**
 * Take back a flag you filed, until a moderator decides it (D248, founder ruling 2026-11-13: "if a
 * user reports an access issue ... reports a body as not accessible to the public, or any of those
 * kinds of actions, they should be able to retract them at any time (up until the action is
 * determined/taken)"). An `open` flag is not decided; `actioned` and `dismissed`
 * are. A flag the system filed, or one it has since counted again for others, is not one person's
 * to take back (`flagRetraction`). A retracted flag leaves the queue at once (it reads only `open`),
 * stops holding anything back from erasure, is never resolved after, and is
 * erased 30 days on. A second retraction is a no-op.
 */
export const retract = mutation({
  args: { flagId: v.id('contentFlags') },
  handler: async (ctx, { flagId }) => {
    const profile = await requireProfile(ctx);
    const flag = await ctx.db.get(flagId);
    if (!flag) throw new ConvexError('Flag not found');
    if (flag.flaggerId !== profile._id) throw new ConvexError(RETRACT_REFUSALS.notYours);
    const rule = flagRetraction(flag);
    if (rule === 'already') return flagId;
    if (rule !== 'retract') throw new ConvexError(RETRACT_REFUSALS[rule]);
    const now = Date.now();
    await ctx.db.patch(flagId, { status: 'retracted', retractedAt: now });
    // Withdrawn, so no longer a question: it leaves its Inbox item (deleted if it was the last).
    await leaveMember(ctx, flagSource(flagId), { now });
    // One fewer ask of a body, in its library row: the filing queued the same.
    const body =
      flag.targetType === 'waterbody' ? ctx.db.normalizeId('waterBodies', flag.targetId) : null;
    if (body) await queueLibraryRefresh(ctx, [body]);
    await holdMoved(ctx, flag.targetType, flag.targetId, now);
    await refreshEraseClock(ctx, 'contentFlag', flagId, now);
    return flagId;
  },
});

/**
 * The bodies *this viewer* has an open `no_public_access` report on (A06f).
 *
 * **What it powers: you see your own claim.** An unconfirmed report changes nothing on anyone else's
 * map — otherwise one account could dim any lake in the corpus until a human got to it — but the
 * person who filed it sees the lake faded immediately, as though it were already confirmed. That is
 * honest rather than merely optimistic: the fade reflects a fact about *their* claim, and it is the
 * only feedback that a report went anywhere.
 *
 * Bounded by how many lakes one person has been turned away from, so it needs no cap. Returns `[]`
 * rather than throwing when signed out — the map renders for anonymous visitors.
 */
export const myAccessFlags = query({
  args: {},
  handler: async (ctx) => {
    const profile = await getCurrentProfile(ctx);
    if (!profile) return [];
    const rows = await ctx.db
      .query('contentFlags')
      .withIndex('by_flagger', (q) => q.eq('flaggerId', profile._id))
      .collect();
    return rows
      .filter(
        (row) =>
          row.status === 'open' &&
          row.targetType === 'waterbody' &&
          row.reason === 'no_public_access',
      )
      .map((row) => row.targetId);
  },
});

/**
 * What a safety flag's alert says about what was flagged (B08): a report's lake, place, time, calls
 * and author; anything else by its kind, its lake and whoever it's by. A handful of point reads.
 */
async function flaggedFacts(
  ctx: MutationCtx,
  targetType: (typeof FLAG_TARGET_TYPES)[number],
  target: Doc<TableNames>,
): Promise<FlaggedReportFacts | { what: string; author?: string }> {
  if (targetType !== 'report') {
    const what = `A ${targetType.replace(/_/g, ' ')}`;
    if (targetType === 'user') {
      return { what: `${what} · ${(target as Doc<'profiles'>).displayName}` };
    }
    const bodyId = await flagBodyId(ctx, { targetType, targetId: target._id });
    const lake = bodyId ? await resolveSurvivor(ctx, bodyId) : null;
    const by = subjectOfTarget(targetType, target._id, target);
    const person = by ? await ctx.db.get(by) : null;
    return {
      what: lake?.name ? `${what} · ${lake.name}` : what,
      ...(person ? { author: person.displayName } : {}),
    };
  }
  const report = target as Doc<'reports'>;
  const [body, author] = await Promise.all([
    ctx.db.get(report.waterBodyId),
    ctx.db.get(report.authorId),
  ]);
  const says = [
    report.skateQuality ? SKATE_QUALITY_LABELS[report.skateQuality] : null,
    report.suitability ? SUITABILITY_LABELS[report.suitability] : null,
  ].filter((x): x is string => x !== null);
  return {
    lake: body?.name ?? 'A lake',
    ...(report.subAreaName ? { subArea: report.subAreaName } : {}),
    at: report.skateStartTime ?? report.skateEndTime,
    ...(says.length > 0 ? { says: says.join(' · ') } : {}),
    author: author?.displayName ?? 'Someone',
  };
}
