/**
 * Account deletion (D33, mechanics amended by D62 and its two amendments).
 *
 * Three ideas carry this file.
 *
 * **1. A request makes you a ghost immediately; only the login waits 30 days.** The obvious design —
 * stamp a date, change nothing, decide everything on day 30 — was wrong in both directions, and the
 * founder's correction (2026-07-27) is what this file now implements.
 *
 * It was too *slow* about the person: someone who asks to be deleted should stop existing on the
 * platform then and there. So `requestDeletion` really scrubs the profile, the read gates start
 * returning nothing for them, and nothing that survives names them — **none of which a cancel undoes**.
 *
 * And it was too *permissive* about content: a pending account that could still post would file a
 * report in hour 719 that gets anonymized hours later, its author already gone from under it. So a
 * ghost is read-only (`requireContributor`). That also *used* to be what made the redaction schedule
 * provable — a ghost's newest `skateEndTime` can't postdate its own request, so by finalization
 * everything they hold has aged out — and the argument was true but load-bearing in a place it
 * shouldn't have been. Three bugs came out of resting an irreversible pass on it (see
 * `lib/contentPurge`'s header), so the finalize stage now ignores the age cutoff outright and the
 * argument is a nice property rather than a guarantee anything depends on.
 *
 * The pending state stays its own field rather than a `status` value, because `status` is the security
 * gate `requireProfile` reads and it would take *reads* down with it — and a ghost has to be able to
 * read the app to change their mind. Its mirror image is the `deleting` status, which gates
 * *everything* including the read-only exemptions (see the `lock` stage): once finalization begins, an
 * account that can still write is an account whose private rows can outlive it.
 *
 * **2. Erase the person, keep the observation (D62 second amendment).** D33 said "anonymize, don't
 * erase"; the first D62 amendment replaced that with "erase at 30 days"; this is the correction to
 * *that*, and it lands between the two. The seam is not *how old* something is, it is **what a person
 * typed versus what they observed**:
 *
 * - **Erased** — private artifacts with no community value: OAuth tokens (a Strava connection, a
 *   Google Photos pick in flight), notifications, favorites,
 *   blocks, support tickets, client signal events, unpublished recordings, abandoned photo uploads,
 *   and every bounty (a standing ask nobody is making any more).
 * - **Redacted** — free text on published content, cleared at 30 days: `reports.notes` and the notes
 *   on individual thickness readings, `hazards.description`, photo captions, and comment bodies. See
 *   `lib/contentPurge`.
 * - **Anonymized** — everything else on the public ice record, by a single write: the author pointer
 *   becomes a tombstone and the observation stays exactly as it was.
 *
 * The argument for the middle bucket is that erasing it was taking something from the next skater
 * without giving anything back to the person who left. A coordinate, an ice type, a thickness reading
 * and a date stop being facts about anybody once the name is gone.
 *
 * **3. The track rule is D58's own predicate, reused.** An activity is kept iff it's linked to a
 * visible report. That's gate (1) of the aggregate layer, *publish-is-consent*: an unlinked activity is
 * a recording the person never published, so it goes with the private bucket, while a linked one is
 * already drawn on the lake and is part of the ice record this whole posture exists to preserve.
 * **One exception (D485):** a track from a provider whose tracks are held only while the account
 * exists (`isAccountBoundTrackProvider`, Garmin to start) is erased even on a visible report. A
 * track that arrives through a provider's API is kept under that provider's terms; the report stays,
 * and so do its photos, each where it was placed.
 *
 * This rule is the one that quietly died under the first amendment and is alive again under the
 * second, which is worth knowing when reading `severTracks`. While reports were erased at 30 days, its
 * keep-branch could never fire in production: the purge stage deleted every report first and each
 * deletion took its linked activity with it, so by the time the stage ran there was nothing left to
 * keep. Only `finalizeNow` — which stamps and finalizes in the same instant, leaving content younger
 * than the cutoff — ever reached it, which is also why the tests didn't notice.
 *
 * **The prohibition worth stating out loud:** finalize must NOT set `excludeTracksFromAggregate`.
 * Flipping it on looks like the cautious privacy choice and would silently erase the contribution D62
 * exists to keep. The aggregate layer keeps working — including honoring `showPutIn` clipping — because
 * all four of its gates read data that survives deletion. There is nothing to do here but not break it.
 */

import {
  consentPurgeAt,
  cronReportOf,
  DELETED_DATE_OF_BIRTH,
  DELETION_GRACE_MS,
  type DeletionStage,
  deletedClerkUserId,
  deletedUsername,
  isAccountBoundTrackProvider,
  photoSpotWithheld,
  RETENTION_COUNTS,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id, TableNames } from './_generated/dataModel';
import { internalMutation, type MutationCtx, mutation } from './_generated/server';
import { queueAnalyticsErasure } from './analyticsErasure';
import { discardReadings } from './consent';
import { scheduleLetGo } from './lib/activityConnections';
import { requireProfile } from './lib/auth';
import { redactAgedContent } from './lib/contentPurge';
import {
  type DeletionStagePage,
  openDeletionRecord,
  pruneDeletionRecords,
  recordDeletionStage,
  sealDeletionRecord,
} from './lib/deletionRecords';
import { dropInviteMap } from './lib/deliveredSkates';
import { reclaimExportBlob } from './lib/exportBundles';
import { deleteShareMapFiles } from './lib/groupShares';
import { refreshPersonRow } from './lib/peopleRows';
import { deletePhotoAndBlobs, referencedPhotoIds } from './lib/photoOrphans';
import { deletionRequestEmailFields, profileEmailKeyOf } from './lib/profileEmail';
import { deletedNameFields } from './lib/profileName';
import {
  clearFailure,
  forgetGoneMirrors,
  lapOf,
  type Position,
  positionOf,
  recordFailure,
  saveLap,
} from './lib/recurringWork';
import { hiddenPlacesOf } from './lib/reportVisibility';
import { isSeedProfile } from './lib/seedPeople';
import { eraseStravaInvites } from './lib/stravaGate';
import { eraseTicketsOf } from './lib/supportThread';
import { eraseWatchInvites } from './lib/watchGate';

/**
 * What deleting a fake person from the dev seed is told (D287). Deletion rewrites the Clerk subject
 * that marks a person fake, so the predicate would stop matching them (Clerk, mail and push would no
 * longer skip them) and the seed's clear could no longer find them: they are removed only by the clear.
 */
export const SEED_NOT_DELETED =
  'A test person from the dev seed is removed by the seed’s clear (seed-inbox --clear), never deleted.';

/**
 * Rows touched per invocation. Small on purpose: every stage runs in its own transaction and
 * re-schedules itself, so the ceiling that matters is "one page fits comfortably in a mutation",
 * not "the whole account fits". A prolific author with thousands of rows costs more pages, never a
 * failed deletion.
 */
const PAGE = 200;

/**
 * Tracks read per page of the `tracks` stage. Fewer than {@link PAGE}: one can hold 8,192 points, and a
 * transaction reads 16 MiB at most.
 */
const TRACK_PAGE = 25;

/**
 * Photos the `tracks` stage looks at in one page, before the next report waits for another (D746): three
 * full reports (`REPORT_MAX_PHOTOS`). One report is always done whole, and the track goes with it.
 */
const TRACK_PAGE_PHOTOS = 300;

/**
 * Test seam for the page size. Deliberately a real argument rather than a mocked constant: the path
 * that matters here is the **continuation** — a stage that hits its page limit, re-schedules, and
 * resumes from a cursor — and its failure mode is a deletion that silently stops halfway, leaving
 * private rows behind for a heavy account while reporting success. Being able to force a second page
 * with five rows instead of two hundred is what makes that testable at all.
 */
function pageSizeFor(requested: number | undefined): number {
  return Math.min(Math.max(requested ?? PAGE, 1), PAGE);
}

/** How many accounts one cron tick may start finalizing. Each becomes its own self-continuing job. */
const FINALIZE_PER_TICK = 20;

/**
 * How many *pending* ghosts one tick re-runs the redaction for. Higher than the finalize budget
 * because the work is far cheaper — a pass over an account with nothing left to redact is a handful of
 * empty index reads — and because the population is bounded by construction: it is everyone who asked
 * to be deleted in the last 30 days and hasn't been finalized yet.
 */
const REDACT_PER_TICK = 200;

/**
 * Marks a `providerActivityId` as belonging to a severed track. A prefix rather than a cleared field
 * because the value is required and half of the `(provider, providerActivityId)` dedup pair — a
 * synthetic-but-unique value keeps that index honest while pointing at nothing external.
 */
const SEVERED_PREFIX = 'severed:';

// ─────────────────────────────────────────────────────────────────────────────
// The user-facing half
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Ask to be deleted — which **immediately makes them a ghost** (D62 amendment, founder 2026-07-27).
 * Idempotent: asking twice keeps the original date rather than restarting the clock.
 *
 * This is the sharp edge of the whole feature, so it's worth being plain about what the 30 days are
 * and are not. They are **not** a grace period in which nothing has happened yet. The moment this
 * runs:
 *
 * - the profile is **really scrubbed** — name, avatar, bio, town, home coordinate, isochrones — and
 *   canceling does not put any of it back;
 * - the public profile and profile search **stop returning them entirely**: to everyone else, this
 *   person no longer exists;
 * - every surviving report and comment reads as `Deleted skater`, and a hazard's page says it's by
 *   "a skater" (D730);
 * - the **words** come off anything older than 30 days past its skate — report notes, hazard
 *   descriptions, photo captions, comment bodies — permanently (`lib/contentPurge`).
 *
 * What the window preserves is the **login**, so the decision can be reversed. What survives it
 * entirely is the **observation** — the coordinate, the ice type, the thickness, the date — which is
 * kept for the community rather than for the person leaving. That asymmetry is the design: what you
 * saw stays while it can still keep someone off bad ice; who you were doesn't.
 *
 * Three fields are deliberately *not* scrubbed here:
 *
 * - **`clerkUserId`** — it is the sign-in. Scrubbing it is what finalization does.
 * - **`username`** — reserved, not released (founder call). Invisibility comes from the read gates,
 *   not from mutating the handle, so releasing it would buy nothing and cost someone their name to a
 *   squatter in a window they might well cancel in.
 * - **`dateOfBirth`** — scrubbing it means restoring it as `DELETED_DATE_OF_BIRTH`, which derives to
 *   *adult*. A minor who cancels would come back an adult with an adult's posting rights. The one
 *   place a privacy scrub would create a safety hole, so it waits for finalization, where there is no
 *   coming back.
 */
export const requestDeletion = mutation({
  args: {},
  handler: async (ctx) => {
    const profile = await requireProfile(ctx);
    if (isSeedProfile(profile)) throw new ConvexError(SEED_NOT_DELETED);
    if (profile.deletionRequestedAt !== undefined) {
      return { scheduledFor: profile.deletionRequestedAt + DELETION_GRACE_MS };
    }
    const now = Date.now();
    await ctx.db.patch(profile._id, {
      deletionRequestedAt: now,
      // The wipe. Everything here is identity or private location; none of it is community record.
      // The name's two parts go with it (D476), or they would keep the real name beside the wipe.
      ...deletedNameFields(),
      profileImageUrl: undefined,
      // Which ways in the account has (D648): staff's view of someone no longer here.
      signInMethods: undefined,
      signInMethodsAt: undefined,
      // The Clerk mirror (A08 PR 3) goes at the request, like the avatar, and its match key with it
      // (B06, D430) — the key kept once more for the account erase alone (`deletionEmailKey`).
      ...deletionRequestEmailFields(profile.email),
      // The group reply address (B08-3b) is an address too, chosen or pending.
      groupReplyEmail: undefined,
      groupReplyPendingEmail: undefined,
      groupReplyPendingAt: undefined,
      emailUnsubscribeSecret: undefined,
      // Their answer on usage analytics (B07-4): nothing is counted while they leave, and a cancel
      // asks again with the rest of the re-introduction.
      analyticsConsent: undefined,
      bio: undefined,
      homeTownLabel: undefined,
      homeCoord: undefined,
      cachedIsochrones: undefined,
      cachedIsochronesAt: undefined,
      cachedIsochronesOrigin: undefined,
      outerRadiusMeters: undefined,
      // The travel base is a private location exactly like home (B03 §11).
      travelBase: undefined,
      // Private by default on the way out: belt to the read gates' braces, and the honest setting for
      // a profile with nothing on it.
      profileVisibility: 'private',
    });
    // Nor is anything left to draw zones for (D514).
    await clearFailure(ctx, 'driveTimeZones', profile._id);
    await refreshPersonRow(ctx, profile._id);

    // The words come off now, not at finalize. Scheduled rather than inline because a prolific
    // contributor's history is more than one transaction, and because the request itself must return
    // fast — this is a button press, not a batch job.
    await ctx.scheduler.runAfter(0, internal.accountDeletion.redactGhostContent, {
      userId: profile._id,
    });
    return { scheduledFor: now + DELETION_GRACE_MS };
  },
});

/**
 * Change their mind. An **explicit** action, never an implicit side effect of signing in — someone who
 * logs in once to save a photo before leaving must not silently un-delete themselves.
 *
 * **What this does and does not restore.** It stops the finalization, and it keeps every observation
 * that was still standing. It does *not* undo the wipe: the profile stays empty and the person is
 * routed back through onboarding to introduce themselves again (`needsProfileSetup`), and the text
 * already redacted is gone — their old reports keep their readings and lose their prose. That's not a
 * limitation of the implementation; the words were deleted, and pretending a cancel could recover them
 * would be the one dishonest thing this flow could do.
 *
 * The emptied row must accept the terms again (D298), so any reading of them from before the request
 * is discarded here (`consent.discardReadings`): the re-introduction's record holds the stamps of a
 * reading made after the cancel, never ones left from before it.
 */
export const cancelDeletion = mutation({
  args: {},
  handler: async (ctx) => {
    const profile = await requireProfile(ctx);
    if (profile.deletionRequestedAt === undefined) return { canceled: false };
    // The erase's copy of the address goes with the request it served; the mirror and its key come
    // back by the ordinary sync (`profiles.applyClerkMirrorsTo`, which writes nothing while a request
    // is pending) or the re-introduction's onboarding (`consent.acceptTerms`).
    await ctx.db.patch(profile._id, {
      deletionRequestedAt: undefined,
      deletionEmailKey: undefined,
    });
    await discardReadings(ctx, profile.clerkUserId);
    await refreshPersonRow(ctx, profile._id);
    return { canceled: true };
  },
});

/**
 * Keep a ghost thinning out. Re-runs the redaction until a pass comes back with nothing more to do,
 * threading the continuation token `lib/contentPurge` hands back.
 *
 * Called at the request, and again on every finalize-sweep tick for as long as the account is pending
 * — because content that was three days old when they left is thirty-three days old three weeks later,
 * and "the words are gone" should keep being true rather than describing one instant.
 */
export const redactGhostContent = internalMutation({
  args: {
    userId: v.id('profiles'),
    cursor: v.optional(v.string()),
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, { userId, cursor, pageSize }) => {
    const profile = await ctx.db.get(userId);
    if (!profile) return { stopped: 'gone' as const };
    // Canceled between two passes: stop. What is already redacted stays redacted — see
    // `cancelDeletion`.
    if (profile.deletionRequestedAt === undefined && profile.status !== 'deleting') {
      return { stopped: 'canceled' as const };
    }

    // No `final` here, deliberately: this is the ghost-window sweep, where the age cutoff *is* the
    // promise being kept. `final` belongs to the finalize chain's `redact` stage alone.
    const result = await redactAgedContent(ctx, userId, Date.now(), {
      ...(cursor !== undefined ? { cursor } : {}),
      ...(pageSize !== undefined ? { pageSize } : {}),
    });
    if (result.more) {
      await ctx.scheduler.runAfter(0, internal.accountDeletion.redactGhostContent, {
        userId,
        ...(result.cursor !== undefined ? { cursor: result.cursor } : {}),
        ...(pageSize !== undefined ? { pageSize } : {}),
      });
    }
    return result;
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// Finalization
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Cron entry: start finalizing every account whose grace window has run out.
 *
 * **The lower bound is not decoration.** An index on an optional field is *not* sparse in Convex: rows
 * without the field are in it, and `undefined` sorts **before every number**. So the obvious query —
 * `lte('deletionRequestedAt', cutoff)` — matches every profile that never asked to be deleted, and this
 * cron would have queued the entire user table for deletion on its first tick. That is exactly what it
 * did the first time it ran against dev (`due: 2, started: 2`, on a deployment where nobody had
 * requested anything), and only `finalizeAccount`'s own re-check of the stamp stopped it.
 *
 * `gt(0)` excludes `undefined` because it sits below the numbers in that same ordering. The per-row
 * check below is kept as well: two independent guards for a job whose failure mode is deleting
 * everyone, which is not the place to rely on one.
 */
export const finalizeDueDeletions = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const dueAt = now - DELETION_GRACE_MS;
    // **A turn each, from where the last tick stopped** (D258). This read the oldest twenty due
    // accounts every hour, so twenty whose chains kept failing would hold every slot and no account
    // behind them would ever be finalized — a privacy promise broken by somebody else's account. Now
    // each tick takes the next twenty after the saved position and the walk wraps at the end of the
    // due range: every due account is queued once a lap, a failing one only ever takes its own turn.
    const finalizeLap = await lapOf(ctx, 'finalizeDeletions');
    const finalizeFrom = positionOf(finalizeLap);
    // One past the page, to tell a full page from the end of the range: a page that ends the range
    // wraps now, rather than leaving the next tick an empty read.
    const dueRead = await accountsAfter(ctx, finalizeFrom, FINALIZE_PER_TICK + 1, dueAt);
    const due = dueRead.slice(0, FINALIZE_PER_TICK);
    await saveTurn(ctx, 'finalizeDeletions', finalizeLap, dueRead, FINALIZE_PER_TICK, now);

    let started = 0;
    let skipped = 0;
    let overdue = 0;
    for (const profile of due) {
      // Belt to the range query's braces — never queue a profile that hasn't actually asked.
      if (profile.deletionRequestedAt === undefined) {
        skipped++;
        continue;
      }
      // A row can be due *and* already finalized if a previous tick got through the tombstone but the
      // stamp survived; skip rather than re-run the scrub over a tombstone.
      //
      // `deleting` is deliberately **not** skipped: that's an account whose chain started and didn't
      // finish, and re-queueing it is how a lost scheduler tick heals. Every stage is idempotent, so
      // the cost of re-driving one that was merely slow is a few wasted reads.
      if (profile.status === 'deleted') continue;
      await ctx.scheduler.runAfter(0, internal.accountDeletion.finalizeAccount, {
        userId: profile._id,
      });
      started++;
      // More than a day past its date and still not finalized: counted for Machinery (D258), never
      // parked — a deletion is attempted every lap until it is done.
      if (profile.deletionRequestedAt + DELETION_GRACE_MS + OVERDUE_MS < now) {
        await recordFailure(ctx, 'finalizeDeletions', profile._id, 'Overdue', now, { park: false });
        overdue++;
      }
    }
    // Counts of accounts that have since been finalized (or whose deletion was canceled) go.
    await forgetGoneMirrors(ctx, 'finalizeDeletions', OVERDUE_CHECKED, async (key) => {
      const id = ctx.db.normalizeId('profiles', key);
      const p = id ? await ctx.db.get(id) : null;
      return p !== null && p.status !== 'deleted' && p.deletionRequestedAt !== undefined;
    });

    // Ghosts that aren't due yet still keep thinning out. Content three days old at the request is
    // thirty-three days old three weeks later, and "the words are gone" has to keep being true rather
    // than describing the single instant they pressed the button.
    //
    // **The bound is `gt(dueAt)`, and it is the fix for a starvation bug rather than a tidier way to
    // write the same query.** This used to read the whole pending range and drop the due rows with a
    // post-filter — but the range is ordered by request time, so the due accounts are always the
    // *oldest* ones, always at the front, and always the ones filling the page. On a tick with a full
    // page of due accounts every row read here was discarded and not one pending ghost was thinned.
    // Excluding them in-index means the page is spent on rows that can actually use it.
    //
    // The remaining cap is a priority order, not a starvation: the oldest pending ghosts are the ones
    // closest to finalization, which is exactly when their content has to be clean.
    //
    // The same turn-taking as the due accounts above (D258): two hundred ghosts whose redaction kept
    // failing would otherwise hold the page.
    const redactLap = await lapOf(ctx, 'redactGhosts');
    const redactFrom = positionOf(redactLap);
    const pendingRead = await accountsAfter(
      ctx,
      // A saved place an account has since passed into the due range is behind the range's start.
      redactFrom !== undefined && redactFrom.value > dueAt
        ? redactFrom
        : { value: dueAt, creationTime: Number.POSITIVE_INFINITY },
      REDACT_PER_TICK + 1,
      undefined,
    );
    const pending = pendingRead.slice(0, REDACT_PER_TICK);
    await saveTurn(ctx, 'redactGhosts', redactLap, pendingRead, REDACT_PER_TICK, now);
    let redacting = 0;
    for (const profile of pending) {
      if (profile.deletionRequestedAt === undefined) continue;
      if (profile.status === 'deleted') continue;
      await ctx.scheduler.runAfter(0, internal.accountDeletion.redactGhostContent, {
        userId: profile._id,
      });
      redacting++;
    }

    // Finalized chains' records past their 30 days (D378): a few a tick, from the cron's own tick.
    const pruned = await pruneDeletionRecords(ctx, now);

    return {
      due: due.length,
      started,
      skipped,
      redacting,
      pruned,
      // Worked exactly when a chain was handed out or a sealed record deleted (D376): looking at due
      // accounts changes nothing.
      cronReport: cronReportOf(RETENTION_COUNTS['finalize account deletions'], {
        due: due.length,
        started,
        overdue,
        redacting,
        pruned,
      }),
    };
  },
});

/** How far past its date an account is before Machinery counts it overdue. */
const OVERDUE_MS = 24 * 60 * 60 * 1000;
/** Overdue counts a tick checks for an account since finalized, at most. */
const OVERDUE_CHECKED = 10;

/**
 * Up to `n` profiles on `by_deletion_requested_at` after `at` (requested time, then creation), up to
 * `upTo` when given — always bounded below by the position or by `gt(0)`, since the field is optional
 * and the index not sparse.
 */
async function accountsAfter(
  ctx: MutationCtx,
  at: Position | undefined,
  n: number,
  upTo: number | undefined,
): Promise<Doc<'profiles'>[]> {
  const rows: Doc<'profiles'>[] = [];
  if (at !== undefined && Number.isFinite(at.creationTime)) {
    const tied = await ctx.db
      .query('profiles')
      .withIndex('by_deletion_requested_at', (q) =>
        q.eq('deletionRequestedAt', at.value).gt('_creationTime', at.creationTime),
      )
      .take(n);
    rows.push(...tied);
  }
  if (rows.length < n) {
    const rest = await ctx.db
      .query('profiles')
      .withIndex('by_deletion_requested_at', (q) => {
        const from = q.gt('deletionRequestedAt', at?.value ?? 0);
        return upTo !== undefined ? from.lte('deletionRequestedAt', upTo) : from;
      })
      .take(n - rows.length);
    rows.push(...rest);
  }
  return rows;
}

/**
 * Save where a turn-taking walk stopped: after the last of its `n` rows when `read` (one past the
 * page) shows more behind them, or — the range ended — back to the start.
 */
async function saveTurn(
  ctx: MutationCtx,
  job: 'finalizeDeletions' | 'redactGhosts',
  lap: Doc<'jobPositions'> | null,
  read: readonly Doc<'profiles'>[],
  n: number,
  now: number,
): Promise<void> {
  const last = read[n - 1];
  const at =
    read.length > n && last?.deletionRequestedAt !== undefined
      ? { value: last.deletionRequestedAt, creationTime: last._creationTime }
      : undefined;
  // Nothing to write when nothing moves: no position before, none after.
  if (at === undefined && positionOf(lap) === undefined && lap !== null) return;
  await saveLap(ctx, job, lap, at, now);
}

/**
 * The stages, in order. Named rather than numbered so a log line or a resumed job says what it's doing,
 * and so inserting one later doesn't renumber the rest.
 *
 * Order is not arbitrary at either end.
 *
 * **`lock` is first** (PR #29 review). Each stage is its own transaction, and until this existed the
 * account stayed fully usable across all of them — so a person who asked to be deleted 30 days ago,
 * forgot, and happens to be using the app right now could favorite a lake, file a support ticket or
 * connect Strava *after* the pass that erased those tables, and the row would outlive their deletion.
 * No later stage rescans, so nothing would ever catch it. `lock` closes that by making the profile
 * unable to write before anything is read.
 *
 * **`tombstone` is last.** Every stage before it reads the live profile — `erase` needs
 * `clerkUserId`, which is the only way support tickets can be found — so scrubbing the identity first
 * would strand the remaining private rows behind a key nobody can look up again.
 *
 * **`redact` is second**, and it is emphatically *not* a formality, which is what a previous version of
 * this comment got wrong. The ghost sweep has been clearing this account's text since the request, so
 * usually little is left — but this pass runs with no age cutoff at all (`final: true`), because it is
 * the last one that will ever see these rows. What it skips is kept forever. It sits before `tracks`
 * for a reason that survived the posture change — it erases the *unpublished* recordings, so `tracks`
 * only ever sees activities that are still worth deciding about.
 *
 * **`consent` is next to last** (D297). It severs the consent records from the account, which has to
 * happen once nothing can write another (the lock) and while `by_profile` still finds them — the
 * tombstone keeps the profile id, but this is the stage that reads by it, so it runs before the last
 * write, not after it.
 */
export const STAGES = [
  'lock',
  'redact',
  'erase',
  'tracks',
  'photos',
  'consent',
  'tombstone',
] as const satisfies readonly DeletionStage[];
type Stage = (typeof STAGES)[number];

/**
 * What a stage reports back. `cursor` is threaded only by the stages that *keep* some of what they
 * read — see `severTracks` for why re-`take()`ing would loop forever there.
 */
interface StageResult extends DeletionStagePage {
  more: boolean;
  cursor?: string;
  /** Rows removed by this page — returned so a test or an operator console can watch it converge. */
  deleted?: number;
}

/** A stage result's counts, as its record keeps them (D378): never a row's content. */
function pageOf(result: StageResult): DeletionStagePage {
  const page: DeletionStagePage = {};
  if (result.deleted !== undefined) page.deleted = result.deleted;
  if (result.redacted !== undefined) page.redacted = result.redacted;
  if (result.severed !== undefined) page.severed = result.severed;
  if (result.kept !== undefined) page.kept = result.kept;
  return page;
}

export const finalizeAccount = internalMutation({
  args: {
    userId: v.id('profiles'),
    stage: v.optional(v.union(...STAGES.map((s) => v.literal(s)))),
    cursor: v.optional(v.string()),
    /** See `pageSizeFor` — a test seam for the continuation path, clamped to `PAGE`. */
    pageSize: v.optional(v.number()),
  },
  // Defaults to the *first* stage rather than naming one: an entry point that starts at `erase` skips
  // the lock, which is the whole guarantee.
  handler: async (ctx, { userId, stage = STAGES[0], cursor, pageSize }) => {
    const profile = await ctx.db.get(userId);
    if (!profile) return { stopped: 'gone' as const };
    // A fake person from the dev seed is never finalized (D287): the tombstone would rewrite the
    // subject that marks them fake. The seed's clear removes them.
    if (isSeedProfile(profile)) return { stopped: 'seed' as const };
    // Canceled mid-flight: the user changed their mind between the sweep and this page. Stop, and
    // leave what's already erased erased — those rows are notifications and cached bands, all of which
    // regenerate. Nothing that was anonymized or severed has been touched yet (see the stage order).
    if (profile.deletionRequestedAt === undefined) return { stopped: 'canceled' as const };
    if (profile.status === 'deleted') return { stopped: 'already_deleted' as const };

    const size = pageSizeFor(pageSize);
    const result = await runStage(ctx, profile, stage, cursor, size);
    // The chain's record (D378): every page of every stage, in the page's own transaction. The
    // tombstone records itself and seals the record in its own write (`writeTombstone`), since the
    // seal clears the pointer this would look it up by.
    if (stage !== 'tombstone') {
      await recordDeletionStage(ctx, userId, stage, pageOf(result), !result.more, Date.now());
    }
    if (result.more) {
      // Same stage again — it hit its page limit.
      await ctx.scheduler.runAfter(0, internal.accountDeletion.finalizeAccount, {
        userId,
        stage,
        ...(result.cursor !== undefined ? { cursor: result.cursor } : {}),
        ...(pageSize !== undefined ? { pageSize } : {}),
      });
      return { stage, done: false };
    }

    const next = STAGES[STAGES.indexOf(stage) + 1];
    if (next !== undefined) {
      await ctx.scheduler.runAfter(0, internal.accountDeletion.finalizeAccount, {
        userId,
        stage: next,
        ...(pageSize !== undefined ? { pageSize } : {}),
      });
      return { stage, done: true, next };
    }
    return { stage, done: true, next: null };
  },
});

/** Run one page of one stage. */
async function runStage(
  ctx: MutationCtx,
  profile: Doc<'profiles'>,
  stage: Stage,
  cursor: string | undefined,
  size: number,
): Promise<StageResult> {
  switch (stage) {
    case 'lock':
      // The record opens before the lock's own write (idempotent: a re-driven chain finds its own).
      await openDeletionRecord(ctx, profile, Date.now());
      await lockAccount(ctx, profile);
      return { more: false };
    case 'redact': {
      // **`final: true` — no age cutoff.** This is the last pass that will ever run for this account:
      // `tombstone` clears `deletionRequestedAt`, the row leaves `by_deletion_requested_at`, and no
      // cron can reach it again. So anything an age gate skips here is kept *forever*, which is how
      // the same one-line condition produced three separate bugs — hazards whose `lastConfirmedAt`
      // other people kept pushing forward, every `finalizeNow` invocation, and the hour of
      // future-skate-time overhang. See `lib/contentPurge`'s header.
      //
      // The old reasoning wasn't wrong, only fragile: a ghost can't post, so *usually* everything they
      // hold is already past the line by now. Resting an irreversible pass on "usually" is what this
      // replaces. The observations themselves still stay — `final` governs the cutoff, not the seam —
      // and the `tombstone` stage is what takes their author's name off them.
      const result = await redactAgedContent(ctx, profile._id, Date.now(), {
        final: true,
        pageSize: size,
        ...(cursor !== undefined ? { cursor } : {}),
      });
      return {
        more: result.more,
        ...(result.cursor !== undefined ? { cursor: result.cursor } : {}),
        // Counts for the chain's record: words cleared, and the rows this pass removes outright
        // (unpublished recordings, bounties, abandoned uploads, edit history).
        redacted: sumOf(result.redacted),
        deleted: sumOf(result.erased),
      };
    }
    case 'erase':
      return erasePrivate(ctx, profile, size);
    case 'tracks':
      return severTracks(ctx, profile._id, cursor, size);
    case 'photos':
      return erasePhotos(ctx, profile._id, cursor, size);
    case 'consent':
      return severConsent(ctx, profile._id, size);
    case 'tombstone':
      await writeTombstone(ctx, profile);
      return { more: false };
  }
}

/** The sum of a count record's values. */
function sumOf(counts: Readonly<Record<string, number>>): number {
  let n = 0;
  for (const v of Object.values(counts)) n += v;
  return n;
}

/**
 * Stage 0 — **stop the account writing**, before a single row is read (PR #29 review).
 *
 * The bug this closes is a staging bug rather than a deletion bug, and it's invisible in any single
 * stage: `erase` drains favorites, blocks, tickets, notifications and OAuth connections, commits, and
 * schedules the next stage. Until this stage existed, the profile was still `active` for that whole
 * chain, so a request that arrived in between was accepted normally and its row was never looked at
 * again — a private record that survived a completed deletion, with nothing in the system aware of it.
 * The 30-day window makes that unlikely, not impossible: the person is not locked out during it, so
 * "asked to be deleted a month ago and is using the app right now" is an ordinary state to be in.
 *
 * **Read-only narrows this, and deliberately does not replace it.** `requireContributor` already
 * refuses reports, hazards, photos and new provider connections for a pending account, so the tables
 * still reachable mid-chain are exactly the protective ones the grace window keeps open — a favorite,
 * a block, a support ticket, an export request. Those are erased rows too, and a person tapping
 * "block this user" the second before the sweep runs shouldn't have it silently kept.
 *
 * `deleting` is a real `status` and `requireProfile` rejects it, which is what makes this a lock rather
 * than a note. Convex's OCC is what makes it airtight rather than merely narrow: **every write path
 * resolves the caller through `getCurrentProfile`, so every write reads this row.** A mutation that
 * read the profile as `active` and tries to commit after this patch lands conflicts on that read, and
 * on retry it sees `deleting` and throws.
 *
 * Two consequences worth stating:
 *
 * - **Finalization is no longer cancellable**, because `cancelDeletion` needs an active profile.
 *   That's the correct end state, and it also removes a hole: canceling mid-chain used to leave a
 *   live account whose favorites, blocks and support tickets had already been erased, described in a
 *   comment as things that "regenerate". Notifications regenerate. Blocks do not.
 * - **A crashed job self-heals.** The hourly sweep skips only `deleted`, so an account left in
 *   `deleting` by a lost scheduler tick is re-queued and the chain restarts from here. Every stage is
 *   idempotent, so re-driving one that is merely slow costs a little work and breaks nothing.
 */
async function lockAccount(ctx: MutationCtx, profile: Doc<'profiles'>): Promise<void> {
  if (profile.status === 'deleting') return; // re-driven job, already locked
  await ctx.db.patch(profile._id, { status: 'deleting' });
  await refreshPersonRow(ctx, profile._id);
}

/**
 * Bucket 1 — **erase**. Private artifacts with no community value.
 *
 * Every table here is either indexed by user or (blocks) by both directions of the pair. What's
 * deliberately *absent* is as much the point as what's present: reports, comments, hazards,
 * confirmations, ratings, flags, point events, put-ins and body features are all bucket 2,
 * anonymized by the tombstone rather than deleted, because they're the community's ice record.
 * Bounties are absent for the opposite reason: they *are* bucket 1, but `lib/contentPurge` erases
 * them in the ghost sweep at the request, so by finalization there are none left to erase here.
 *
 * `supportTickets` are erased rather than anonymized: they're private correspondence between one
 * person and the operator, free text likely to carry a name or an email, and not community record.
 * The one exception is a conversation an admin keeps for a legal reason (D458): it is left as it is,
 * stamped as past its account and counted as `kept`. The `moderationActions` audit trail is a
 * separate table and survives regardless.
 *
 * These are pure deletes, so the table shrinks under the query: re-running `.take(PAGE)` walks forward
 * on its own and needs no cursor. The held tickets are the same: the stamp moves each out of the range
 * that read it, so it is counted once, and a re-driven chain keeps that count (`lib/deletionRecords`).
 * The stage reports "more" whenever a page came back full.
 */
async function erasePrivate(
  ctx: MutationCtx,
  profile: Doc<'profiles'>,
  size: number,
): Promise<StageResult> {
  const userId = profile._id;
  let deleted = 0;
  let full = false;

  /** Delete one page from one table, remembering whether that page was full. */
  async function drain(rows: { _id: Id<TableNames> }[]): Promise<void> {
    for (const row of rows) await ctx.db.delete(row._id);
    deleted += rows.length;
    if (rows.length >= size) full = true;
  }

  // Their provider connections, each revoked at the provider as it goes (D482): a departing
  // athlete stops counting against Strava's cap, and their tokens die there as well as here.
  {
    const connections = await ctx.db
      .query('activityConnections')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(size);
    for (const row of connections) await scheduleLetGo(ctx, row);
    await drain(connections);
  }
  // Their Strava invitation (D481, the gate): goes with them.
  await drain(await eraseStravaInvites(ctx, userId, size));
  // Their watch makers' invitations (B09 §9), and the times of any watch skate still held (B09
  // §4.2): the skates themselves go in the tracks stage, account-bound, whatever their report.
  await drain(await eraseWatchInvites(ctx, userId, size));
  await drain(
    await ctx.db
      .query('heldTrackTimes')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(size),
  );
  // A photo settlement owed to them, and their place in its queue (D248): the photos it names go
  // with their own photos stage.
  await drain(
    await ctx.db
      .query('photoSettlementQueue')
      .withIndex('by_uploader', (q) => q.eq('uploaderId', userId))
      .take(size),
  );
  await drain(
    await ctx.db
      .query('photoSettlements')
      .withIndex('by_uploader', (q) => q.eq('uploaderId', userId))
      .take(size),
  );
  // Their shares to the skating groups (B08-3b), each with the maps it stored: the reply address
  // a share went out with is theirs.
  {
    const shares = await ctx.db
      .query('groupShares')
      .withIndex('by_author', (q) => q.eq('authorId', userId))
      .take(size);
    for (const share of shares) {
      const kept = await deleteShareMapFiles(ctx, share.maps ?? []);
      // A file storage won't delete: this page rolls back with its pointer intact, the chain stops,
      // and the finalize tick re-drives it later (every stage is idempotent), rather than dropping
      // the only pointer to a map of their skate, or looping on it at once.
      if (kept.length > 0)
        throw new Error('A group share’s map could not be deleted; retried later');
    }
    await drain(shares);
  }
  // A *From Google Photos* in flight holds a live one-hour token (A10-8, D207).
  await drain(
    await ctx.db
      .query('photoPickerSessions')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(size),
  );
  await drain(
    await ctx.db
      .query('notifications')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(size),
  );
  await drain(
    await ctx.db
      .query('notificationQueue')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(size),
  );
  // The device addresses (A08 PR 3): a token is a capability to ring this person's phone, and a
  // tombstone must not keep one.
  await drain(
    await ctx.db
      .query('pushTokens')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(size),
  );
  await drain(
    await ctx.db
      .query('waterBodyFavorites')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(size),
  );
  // Both directions: a block they made, and a block someone made against them. The second one matters
  // more than it looks — leaving it would go on filtering a tombstone's content for the blocker
  // forever, over a person who no longer exists.
  await drain(
    await ctx.db
      .query('blocks')
      .withIndex('by_blocker', (q) => q.eq('blockerId', userId))
      .take(size),
  );
  await drain(
    await ctx.db
      .query('blocks')
      .withIndex('by_blocked', (q) => q.eq('blockedId', userId))
      .take(size),
  );
  await drain(
    await ctx.db
      .query('clientSignalEvents')
      .withIndex('by_user_created', (q) => q.eq('userId', userId))
      .take(size),
  );
  // The days they opened the app (B01): a behavioral record of one person, with no community value.
  // Past days' *Signed in* counts drop by one each, which is the honest cost of erasing it.
  await drain(
    await ctx.db
      .query('signInDays')
      .withIndex('by_user_day', (q) => q.eq('userId', userId))
      .take(size),
  );
  // When they were last in the console (B01, staff only): one row, and nobody's business after.
  await drain(
    await ctx.db
      .query('consolePresence')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(size),
  );
  // When they last signed out their other devices (B08): one row.
  await drain(
    await ctx.db
      .query('sessionNudges')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(size),
  );
  // A terms reading that never became an acceptance (D295): the opened and read-to-the-end stamps,
  // keyed by the Clerk subject — which the tombstone is about to scrub, so it goes here. (An accepted
  // reading was consumed by its acceptance; what it proved lives on in the consent record.)
  await drain(
    await ctx.db
      .query('termsReadings')
      .withIndex('by_clerk_version', (q) => q.eq('clerkUserId', profile.clerkUserId))
      .take(size),
  );

  // Export bundles. An assembled export is every report, every track and every photo of the person in
  // one file — the densest concentration of one person's data anywhere in the system — so the default
  // here is to reclaim the row *and* the blob.
  //
  // **The carve-out: a bundle they can still reach outlives the account** (founder call). Deleting is
  // the moment someone most wants their own record, and the account going away is exactly what makes a
  // link the only way back to it — `myExports` needs a sign-in, and after this stage there isn't one.
  // So a bundle that is still inside its TTL *and* was actually emailed is left alone, and the hourly
  // hygiene sweep reclaims it when it expires like any other.
  //
  // `emailedAt` is doing real work in that condition rather than decorating it. With Resend
  // unprovisioned nothing is sent, and keeping an un-emailed bundle would retain the densest artifact
  // in the system while leaving no way on earth to fetch it — the worst of both. Unreachable ⇒ reclaim
  // now.
  //
  // A row whose blob **couldn't** be reclaimed is kept rather than dropped (`lib/exportBundles`): the
  // row is the only pointer to that bundle, and losing it here would be the worst version of this
  // failure — a full copy of a deleted person's data, in storage, unfindable. Its `expiresAt` is
  // pulled to now so the hygiene sweep retries on its next tick instead of waiting out the TTL.
  const now = Date.now();
  const exports = await ctx.db
    .query('dataExports')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .take(size);
  const reclaimed: Doc<'dataExports'>[] = [];
  // Not a bundle holding a track that goes with the account (D485): that track is erased at
  // finalization, so a copy of it in our storage goes too, emailed or not.
  for (const row of exports) {
    const theirs = row.expiresAt > now && row.emailedAt !== undefined;
    if (theirs && row.holdsAccountBoundTracks !== true) continue; // still theirs to download
    if (await reclaimExportBlob(ctx, row)) {
      reclaimed.push(row);
      // A bundle the expired-export sweep counted as stuck goes here, not there: its count goes too
      // (D258), or nothing would ever clear it.
      await clearFailure(ctx, 'expiredExports', row._id);
    } else if (row.expiresAt > now) {
      await ctx.db.patch(row._id, { expiresAt: now });
    }
  }
  await drain(reclaimed);

  // Support tickets have no by-user index — they're looked up by status and by Clerk subject — so they
  // come off the Clerk-subject index. That's the identifier the tombstone is about to scrub, which is
  // one concrete reason the stage order isn't arbitrary: `erase` runs first, while it still resolves.
  // Each ticket goes with every staff note and reply on it (B01-5f), messages first, `size` rows a pass,
  // and leaves its Inbox item. **And every ticket emailed from the account's addresses** (B06, §10.3),
  // with its emailed answers and its ledger rows: the addresses come from the consent records, which
  // still name the account here (the `consent` stage severs them later), and from the mirrored
  // address's key the request kept when it scrubbed the mirror (`deletionEmailKey`).
  const addresses = await accountAddresses(ctx, profile);
  // A conversation kept for a legal reason is left as it is (D458), stamped as past its account and
  // counted as `kept` on the stage's record.
  const tickets = await eraseTicketsOf(ctx, profile.clerkUserId, size, addresses);
  deleted += tickets.deleted;
  if (tickets.more) full = true;

  return { more: full, deleted, ...(tickets.kept > 0 ? { kept: tickets.kept } : {}) };
}

/** How many of an account's consent records, of each kind, its addresses are read from (newest first). */
export const ADDRESS_RECORDS_PER_KIND = 25;

/**
 * **The addresses the account's emailed tickets are erased by** (B06, §10.3, §12.3 item 8): the
 * distinct addresses the newest {@link ADDRESS_RECORDS_PER_KIND} of each kind of its consent records
 * attested (each terms acceptance and Know Before You Go completion keeps the email it was made
 * under); the mirrored address held when deletion was requested (`deletionEmailKey`, kept by the
 * request as it scrubbed the mirror — so an address switched to after the newest consent record is
 * covered); and the mirror itself while it is still set (an account finalized with no request
 * before it, `finalizeNow`). What it can't reach: an address the account held for a while and gave
 * up before the request, when none of those consent records attested it. Read from the newest end of
 * `by_profile` as
 * `consent.recordsFor` reads it: a record is a few kilobytes of capped fields (a name, an address,
 * two hashes, a client-reported user agent cut at its writer), so the read is bounded by count.
 * Each is keyed by the one rule an account's address is keyed by (`lib/profileEmail.profileEmailKeyOf`,
 * as `profiles.emailKey` is written): trimmed and lowercased, so two spellings of one address are one
 * door, and a blank or implausible one dropped — it keys to nothing, so it erases no emailed ticket
 * (a sender's address is always a parsed, plausible one); the tickets filed by Clerk subject still go.
 */
async function accountAddresses(ctx: MutationCtx, profile: Doc<'profiles'>): Promise<string[]> {
  const out = new Set<string>();
  const add = (email: string | undefined) => {
    const key = profileEmailKeyOf(email);
    if (key !== undefined) out.add(key);
  };
  add(profile.email);
  add(profile.deletionEmailKey);
  for (const kind of ['terms', 'questions'] as const) {
    const records = await ctx.db
      .query('consentRecords')
      .withIndex('by_profile', (q) => q.eq('profileId', profile._id).eq('kind', kind))
      .order('desc')
      .take(ADDRESS_RECORDS_PER_KIND);
    for (const record of records) add(record.identity.email);
  }
  return [...out];
}

/**
 * Bucket 3 — **keep, severed from identity**. The D62 rule, which is D58's gate (1) reused:
 *
 * > a `gpsActivities` row is kept iff it is linked to a **visible** report.
 *
 * A kept row keeps its `path`, its times and its lake — that's the contribution to the aggregate map
 * the founder asked to preserve, and it keeps drawing correctly because every gate the aggregate layer
 * checks reads data that survives (the linked report, its `showPutIn`, and this profile's
 * `excludeTracksFromAggregate`, which finalize deliberately does not touch).
 *
 * What it loses is the handles that point back at a person: `providerActivityId` is a key into a
 * possibly-public Strava activity, and `photoUrls` are provider-CDN links. Both are re-identification
 * vectors that say nothing about ice. `providerActivityId` is replaced rather than cleared because it's
 * a required field and half of a uniqueness pair — a synthetic value keeps the dedup index honest.
 *
 * **Except a track that goes with the account (D485).** A row whose provider is in
 * `ACCOUNT_BOUND_TRACK_PROVIDERS` is deleted even when its report is visible. The report stays as
 * "Deleted skater", without a track: `getForReport`, the aggregate layer, the feed's silhouette, the
 * group-share map and the bay stamp all already read a missing track as no track. Its photos keep
 * the positions they were posted with, except one held back near a hidden launch
 * (`releaseReportTrack`).
 *
 * Every deleted row that its report still names is let go of by the report too, so no surviving
 * report points at a row that isn't there. Another row's `supersededByActivityId` may still name it.
 * The readers that draw or link (`listTracksForBody`, `linkActivityToReport`) treat a missing winner
 * as no winner; the owner's own lists (`listMine`, the dedup's candidates, the sweep's due rows) read
 * any pointer as superseded, which costs nothing here because the owner is gone. A deletion on a
 * live account (the Garmin build's decline, expiry and disconnect) has to settle those first
 * (`backlog/partnerships.md`).
 */
async function severTracks(
  ctx: MutationCtx,
  userId: Id<'profiles'>,
  cursor: string | undefined,
  size: number,
): Promise<StageResult> {
  // **Paginated, not `.take()`.** This stage keeps some of what it reads, so the query doesn't shrink
  // under it the way the pure-delete stages do — re-taking the first page would re-read the same kept
  // rows forever and never reach row PAGE + 1.
  const page = await ctx.db
    .query('gpsActivities')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .paginate({ cursor: cursor ?? null, numItems: Math.min(size, TRACK_PAGE) });

  let deleted = 0;
  let severed = 0;
  let photosRead = 0;
  for (const activity of page.page) {
    const report =
      activity.linkedReportId !== undefined ? await ctx.db.get(activity.linkedReportId) : null;

    // The D62 rule, which is D58 gate (1): kept iff linked to a *visible* report — unless the track
    // is one that goes with the account (D485), which is erased on a visible report too.
    const accountBound = isAccountBoundTrackProvider(activity.provider);
    if (report?.moderationStatus !== 'visible' || accountBound) {
      if (report?.activityId === activity._id) {
        const photos = report.showPutIn === false ? report.photoIds.length : 0;
        if (photosRead > 0 && photosRead + photos > TRACK_PAGE_PHOTOS) {
          // From the same place again: what this page erased is gone by then, and what it severed is
          // passed over.
          return { more: true, ...(cursor !== undefined ? { cursor } : {}), deleted, severed };
        }
        photosRead += photos;
        await releaseReportTrack(ctx, report, activity);
      }
      // A watch skate's invitation map goes with it (B09 §5.2).
      await dropInviteMap(ctx, activity);
      await ctx.db.delete(activity._id);
      deleted++;
      continue;
    }
    if (activity.providerActivityId.startsWith(SEVERED_PREFIX)) continue; // idempotent re-run
    await ctx.db.patch(activity._id, {
      providerActivityId: `${SEVERED_PREFIX}${activity._id}`,
      photoUrls: undefined,
    });
    severed++;
  }

  const counts = { deleted, severed };
  return page.isDone
    ? { more: false, ...counts }
    : { more: true, cursor: page.continueCursor, ...counts };
}

/**
 * **A report lets go of a track that is being erased**: its `activityId` is cleared, so it reads as a
 * report with no track rather than one pointing at a row that isn't there. `source` stays
 * `activity`: the report was filed from a track, and that stays true.
 *
 * Its photos keep their places, for a track that goes with the account (D485) as for any other. A
 * photo the track placed was given that position when it was posted: it is the photo's own `coord`
 * from then on, and the map draws it from the photo row, never from the track.
 *
 * **Except a spot held back near a hidden launch** (D746), which was held back by the track's ends. Once
 * they're gone nothing could tell it from the rest, so it comes off the photo for good, here, in the
 * transaction that erases the track. Nothing worked out from the track is kept: only that it was done.
 * A second run finds no track and does nothing.
 */
async function releaseReportTrack(
  ctx: MutationCtx,
  report: Doc<'reports'>,
  track: Doc<'gpsActivities'>,
): Promise<void> {
  if (report.showPutIn !== false) {
    await ctx.db.patch(report._id, { activityId: undefined });
    return;
  }
  const hidden = await hiddenPlacesOf(ctx, report, track);
  for (const photoId of report.photoIds) {
    const photo = await ctx.db.get(photoId);
    if (photo === null || !photoSpotWithheld(photo, hidden)) continue;
    await ctx.db.patch(photoId, { coord: undefined, placeOnMap: false });
  }
  await ctx.db.patch(report._id, { activityId: undefined, trackPhotosChecked: true });
}

/**
 * Photos: **erase the unattached, keep the published.** A photo referenced by a report or hazard is
 * part of the public record the tombstone anonymizes; one that isn't is an abandoned upload, and
 * deleting it here is the same job the orphan-GC cron does on a schedule.
 *
 * Whether a photo is referenced is decided by `lib/photoOrphans`, shared with the GC cron so the two
 * destructive paths can't drift apart on the definition. When that helper can't determine the answer it
 * returns `null` and the page is kept — an orphan the cron sweeps later is cheaper than a hole in a
 * public report.
 */
async function erasePhotos(
  ctx: MutationCtx,
  userId: Id<'profiles'>,
  cursor: string | undefined,
  size: number,
): Promise<StageResult> {
  // Paginated rather than re-`take()`n, for the same reason as `severTracks`: referenced photos stay
  // put, so the query doesn't shrink under a repeated first-page read.
  const page = await ctx.db
    .query('photos')
    .withIndex('by_uploader', (q) => q.eq('uploaderId', userId))
    .paginate({ cursor: cursor ?? null, numItems: size });

  const next = page.isDone ? { more: false } : { more: true as const, cursor: page.continueCursor };
  if (page.page.length === 0) return { ...next, deleted: 0, kept: 0 };

  const referenced = await referencedPhotoIds(ctx, userId);
  if (referenced === null) {
    // Keeping the page is the safe direction and stays the answer: "couldn't determine" must never
    // become "delete it", because a photo torn out of a surviving public report is unrecoverable.
    //
    // What this is *not* allowed to mean is that the person's prose survives with it. The `redact`
    // stage runs before this one and clears captions independently of the reference scan (see
    // `lib/contentPurge`'s `sweepPhotos`), so a capped scan here leaves blobs and nothing else.
    //
    // And those don't outlive the account either, which is the part that used to be untrue: this pass
    // being terminal for the *deletion chain* is not the same as being terminal for the photos.
    // `photoReconcile` keys off `uploaderId` alone, so the orphan cron escalates a tombstone's capped
    // uploader exactly as it would a live one — reports survive a deletion, so their scan stays just
    // as capped, and the complete pass is what finally reclaims these.
    console.error(
      `accountDeletion: reference scan for ${userId} hit its cap at finalization — keeping this page of photos rather than guessing. Captions are already cleared by the redact stage; the blobs need an operator to reconcile.`,
    );
    return { ...next, deleted: 0, kept: page.page.length };
  }

  let deleted = 0;
  let kept = 0;
  for (const photo of page.page) {
    if (referenced.has(photo._id)) {
      kept++;
      continue;
    }
    const result = await deletePhotoAndBlobs(ctx, photo);
    if (result === 'deleted') {
      deleted++;
      continue;
    }
    // Held (B01-5e; D248): moderated, flagged or under a decision — the row and its bytes outlive the
    // account as evidence (a removal's bytes follow its purge clock; once nothing holds it the orphan
    // walk finds it like any other). Or the blob outlived the attempt, so the row stays as the only
    // pointer to it (`lib/photoOrphans`) and the orphan cron retries daily. Either way, what the row
    // does *not* get to do is stay a record of a person:
    // the caption, the timestamp and — the one that matters — the GPS coordinate come off now, leaving
    // a row that is nothing but two storage ids and the job of reclaiming them.
    await ctx.db.patch(photo._id, {
      caption: undefined,
      takenAt: undefined,
      coord: undefined,
      placeOnMap: false,
      placedByHand: undefined,
    });
    kept++;
  }
  return { ...next, deleted, kept };
}

/**
 * **The consent record: severed, then kept six years** (D297). The one thing finalization neither
 * erases nor pseudonymizes. Each record made by this account loses both of its pointers back to it —
 * the profile id and the Clerk subject — so it can't tie the tombstone's surviving reports to a
 * person (D62's promise), and gets its `purgeAt`: this instant plus six calendar years
 * (`consentPurgeAt`), after which `consent.purgeDue` deletes it. The identity snapshot inside it stays:
 * that is what makes it worth keeping, and the Privacy Notice says so.
 *
 * Severing takes a record out of the `by_profile` range it was read from, so re-`take()`ing walks
 * forward on its own and a re-driven stage finds only what is left. Nothing earlier — not a pending
 * deletion, a cancel or a re-onboarding — touches a record; this is the only sever
 * (`packages/guards` `consentWriters.test.ts`).
 */
async function severConsent(
  ctx: MutationCtx,
  userId: Id<'profiles'>,
  size: number,
): Promise<StageResult> {
  const severedAt = Date.now();
  const purgeAt = consentPurgeAt(severedAt);
  const records = await ctx.db
    .query('consentRecords')
    .withIndex('by_profile', (q) => q.eq('profileId', userId))
    .take(size);
  for (const record of records) {
    await ctx.db.patch(record._id, {
      profileId: undefined,
      clerkUserId: undefined,
      severedAt,
      purgeAt,
    });
  }
  return { more: records.length >= size, severed: records.length };
}

/**
 * Bucket 2 — **anonymize**, which is a single write. Every `v.id('profiles')` pointer in the app keeps
 * pointing here; what changes is that "here" no longer identifies anyone. Reports, comments, hazards,
 * ratings, flags and point events are untouched, which is the whole D33 posture: the ice record
 * belongs to the community even when the person leaves. (Bounties are not on that list: a standing
 * ask with nobody asking is erased at the request — see `lib/contentPurge`.)
 *
 * The two sentinels are per-row-unique by construction (see `@skating/core`), because
 * `by_clerk_user_id` and `by_username` are read with `.unique()` and a shared constant would break
 * authentication app-wide on the *second* deleted account.
 *
 * Ends by scheduling the Clerk delete and queuing the PostHog one (`analyticsErasure`), both
 * fire-and-forget by design: Convex is the security
 * boundary (`requireProfile` already rejects `status: 'deleted'`), so a Clerk call that fails retries
 * and then pages a human rather than rolling back a deletion the user asked for.
 */
async function writeTombstone(ctx: MutationCtx, profile: Doc<'profiles'>): Promise<void> {
  const clerkUserId = profile.clerkUserId;
  const now = Date.now();
  // Finalized: no longer overdue (D258).
  await clearFailure(ctx, 'finalizeDeletions', profile._id);
  // The request cleared this too; an account finalized at once never made one.
  await clearFailure(ctx, 'driveTimeZones', profile._id);
  // The chain's record (D378), in the tombstone's own transaction: its last stage, then sealed — kept
  // 30 days, and its one pointer to this account cleared, so nothing in it leads back to them.
  await recordDeletionStage(ctx, profile._id, 'tombstone', {}, true, now);
  await sealDeletionRecord(ctx, profile._id, now);
  await ctx.db.patch(profile._id, {
    status: 'deleted',
    deletedAt: now,
    deletionRequestedAt: undefined,
    ...deletedNameFields(),
    username: deletedUsername(profile._id),
    usernameChangedAt: undefined,
    clerkUserId: deletedClerkUserId(profile._id),
    dateOfBirth: DELETED_DATE_OF_BIRTH,
    homeCoord: undefined,
    homeTownLabel: undefined,
    bio: undefined,
    profileImageUrl: undefined,
    signInMethods: undefined,
    signInMethodsAt: undefined,
    email: undefined,
    emailKey: undefined,
    deletionEmailKey: undefined,
    emailUnsubscribeSecret: undefined,
    cachedIsochrones: undefined,
    outerRadiusMeters: undefined,
    cachedIsochronesAt: undefined,
    cachedIsochronesOrigin: undefined,
    travelBase: undefined,
    feedFilterPrefs: undefined,
    riskAckVersion: undefined,
    riskAckAt: undefined,
    // The way in's routing state (D295–D298): the records keep what was accepted, severed above.
    termsVersion: undefined,
    termsAcceptedAt: undefined,
    knowBeforeYouGoAt: undefined,
    knowBeforeYouGoVersion: undefined,
    welcomeStep: undefined,
    // Their answer on usage analytics (B07-4): nobody is left to have given it.
    analyticsConsent: undefined,
    // A moderator's free-text reason for a past suspension or ban, denormalized onto the profile —
    // prose about this person, frequently naming another one ("repeatedly abusive to @someone in
    // comments"). It is on the same side of the D62 seam as everything else here, and it was missed
    // because it is the one PII field on `profiles` that the *operator* wrote rather than the user.
    // Nothing is lost: `moderationActions` is a separate table with a required `reason`, and that
    // audit trail deliberately survives deletion.
    statusReason: undefined,
    // NOT touched, deliberately (D62): `excludeTracksFromAggregate`. Setting it here would look like
    // the careful privacy choice and would silently pull every track this person contributed off the
    // map — the exact opposite of what keeping published tracks is for.
  });
  // Out of every People lane but Deleted, with the counts.
  await refreshPersonRow(ctx, profile._id);

  await ctx.scheduler.runAfter(0, internal.clerkAdmin.deleteUser, { clerkUserId });
  // And their usage record at PostHog, by the id it knew them by (B07-4): queued here, in the
  // tombstone's transaction, so a lost tick still leaves the work findable (`analyticsErasure`).
  await queueAnalyticsErasure(ctx, clerkUserId);
}

/**
 * Operator escape hatch: finalize one account now, skipping the remaining grace window. Exists for the
 * support case where someone asks to be removed immediately, and it deliberately still runs the *same*
 * staged job rather than a second, less-tested path.
 *
 * **This is the compliance lever, so it has to redact the most rather than the least.** It used to do
 * the opposite: it stamps and finalizes in the same instant, so the `redact` stage's age cutoff sat
 * thirty days in the past and *nothing* the person held was due — the one path meaning "remove me right
 * now" left their most recent month of prose up permanently, since no later sweep can reach a tombstone.
 * The stage is unconditional now (`final: true`), which fixes this here without a second code path.
 *
 * The reason it went unnoticed is worth keeping: every finalization test reached the chain through
 * *this* function, so no test ever had content that aged. That's the same blind spot that hid the dead
 * kept-tracks branch, found in the same review.
 */
export const finalizeNow = internalMutation({
  args: { userId: v.id('profiles') },
  handler: async (ctx, { userId }) => {
    const profile = await ctx.db.get(userId);
    if (!profile) throw new ConvexError('No such profile');
    if (isSeedProfile(profile)) throw new ConvexError(SEED_NOT_DELETED);
    if (profile.deletionRequestedAt === undefined) {
      await ctx.db.patch(userId, { deletionRequestedAt: Date.now() });
      await refreshPersonRow(ctx, userId);
    }
    await ctx.scheduler.runAfter(0, internal.accountDeletion.finalizeAccount, { userId });
  },
});
