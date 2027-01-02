/**
 * Data export (D33, delivery settled in D62/A03) — "give me everything you have about me", as one
 * downloadable JSON bundle.
 *
 * **Photo bytes are embedded, not linked.** D33 said "a JSON bundle … plus their uploaded photo files",
 * and linking would have been far easier. It also fails at the exact moment the feature exists for: a
 * URL into our storage **dies when the account is deleted**, so a link-based export is worthless to
 * anyone who exports *then* deletes — which is the single most likely reason to ask for one. So photos
 * are base64'd into the bundle, under a byte budget, and anything that doesn't fit is reported rather
 * than dropped (the Phase 07 "no silent caps" rule, applied hardest to a file someone will reasonably
 * treat as their complete record).
 *
 * **Delivered by email *and* listed in settings** (founder call). Email is the delivery mechanism; the
 * in-app listing exists because Resend isn't provisioned until the prod cutover — so email-only would
 * ship this whole half of the phase unverifiable — and because a spam-filtered email shouldn't be a
 * dead end. The recipient address comes from **Clerk**, not from us: we deliberately never stored an
 * email address, so the action asks Clerk for it at send time.
 *
 * The bundle is deliberately time-limited (`dataExports.expiresAt`, swept by `storageHygiene`). It is
 * the densest concentration of one person's data anywhere in the system, and leaving it in storage
 * forever would quietly undo the care taken everywhere else. The TTL runs from when the bundle is
 * **ready** rather than requested, and — since export-then-delete is the commonest reason to ask for
 * one — an emailed bundle inside its TTL outlives the account (`accountDeletion.erasePrivate`),
 * unless it holds a track that goes with the account (D485: `holdsAccountBoundTracks`).
 */

import {
  DATA_EXPORT_TTL_DAYS,
  DATA_EXPORT_TTL_MS,
  isAccountBoundTrackProvider,
  mintRefCode,
  STRAVA_GATE_WORDS,
  WATCH_WORDS,
  watchBrandOf,
} from '@skating/core';
import { dataExportEmail, hudBytes, hudDay, hudStamp, hudWhen } from '@skating/email';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  type ActionCtx,
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from './_generated/server';
import { getCurrentProfile, requireProfile } from './lib/auth';
import { clerkEmailForSubject } from './lib/clerkEmail';
import { retainOrphanedBundle } from './lib/exportBundles';
import { recipientZone, sendHud } from './lib/hudMail';
import { refundLimit, takeLimit } from './lib/limits';
import { recordSentEmail, sentOutcomeOf, sentSend } from './lib/sentEmails';
import { deleteStoredBlob } from './lib/storageBlobs';
import { stravaInviteOf } from './lib/stravaGate';
import { answersComeBackIn, exportTicketsOf, supportInboundAddress } from './lib/supportThread';
import { nudgeOf } from './sessionNudges';

/**
 * How long a built bundle stays downloadable — single-sourced in `@skating/core` because both clients
 * state the number in copy, and a promise that disagrees with the sweep is worse than no promise.
 */
const EXPORT_TTL_MS = DATA_EXPORT_TTL_MS;

/**
 * Total embedded-photo budget. Actions have room for far more, but a bundle is also something a person
 * downloads on a phone over cell data — and past a point the useful part (the JSON) is buried in a file
 * that won't open. Photos beyond the budget are counted into `omittedPhotoCount` and named in the
 * bundle, never silently skipped.
 */
const PHOTO_BYTE_BUDGET = 25 * 1024 * 1024;

/** Per-table ceiling on what one bundle carries. Far above any real contributor. */
const ROW_CAP = 5000;
/**
 * Held watch skates' times read at most (B09 §4.2): each row is up to 8,192 numbers, so the bound is
 * on bytes, and far above the skates one person holds inside their 14 days.
 */
const HELD_TIMES_CAP = 60;

/**
 * **Per-table caps for `collectRecords`** (B07-4). Sized so the worst case of all of them together
 * fits one query by the harness's own counting (`vitest.config.ts`): rows read, with one more each to
 * tell a cap was reached, plus one `get` per blocked person — 15,014 documents and 1,110 index
 * ranges at most, the 96 a function is charged to start included (the limits are 32,000 and 4,096),
 * and, at about half a kilobyte a row, near 8 MB of
 * the 16 MiB read limit. Real accounts sit far below: notifications are purged each season, the send
 * log keeps 90 days, sign-in days two seasons, and a moderator's decision is rare. `dataExport.test.ts`
 * builds an account at every cap.
 */
export const RECORD_CAPS = {
  bounties: 1000,
  blockedPeople: 1000,
  notifications: 5000,
  signInDays: 800,
  groupShares: 1000,
  sentEmails: 2000,
  termsReadings: 100,
  pushDevices: 100,
  bountyGateEvents: 1000,
  clientSignals: 500,
  // The moderation decisions (B07-4): verdicts on their content, and the audit rows on their account.
  contentDecisions: 1000,
  accountDecisions: 500,
} as const;

/**
 * What the bundle says when its support part was cut (`lib/supportThread.exportTicketsOf`'s
 * `capped`): older tickets, or some of a thread's messages — the replies sent to them and, since B06,
 * what they emailed back into it (D439) — did not fit.
 */
export const SUPPORT_TICKETS_CAPPED =
  'Your newest support tickets are here; older ones, or some of the replies and what you emailed back, did not fit this bundle.';

// ─────────────────────────────────────────────────────────────────────────────
// The user-facing half
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Ask for an export. One at a time per user: a second request while one is building returns the
 * in-flight row rather than starting a parallel build, because the expensive part is re-reading a whole
 * account and a double-tap shouldn't cost that twice.
 */
export const requestExport = mutation({
  args: {},
  handler: async (ctx) => {
    const profile = await requireProfile(ctx);
    const existing = await ctx.db
      .query('dataExports')
      .withIndex('by_user', (q) => q.eq('userId', profile._id))
      .collect();
    const building = existing.find((e) => e.status === 'building');
    if (building) return building._id;
    const now = Date.now();
    // One a day (B07-2): the build re-reads the whole account and emails when it is ready. A build
    // that fails gives its count back (`finishExport`): the page says "try again" under it, and the
    // failure is ours, not the person's.
    await takeLimit(ctx, profile, 'dataExport');

    const exportId = await ctx.db.insert('dataExports', {
      userId: profile._id,
      status: 'building',
      requestedAt: now,
      expiresAt: now + EXPORT_TTL_MS,
    });
    await ctx.scheduler.runAfter(0, internal.dataExport.buildExport, { exportId });
    return exportId;
  },
});

/**
 * The caller's own exports, newest first, with a live download URL for each ready bundle.
 *
 * URLs are resolved per read rather than stored, so a swept bundle can't leave a dead link behind in a
 * cached row — the row disappears with the blob.
 *
 * **An expired row serves no URL**, even while its blob is still being reclaimed. The sweep is hourly
 * and a stuck reclaim keeps its row on purpose (`lib/exportBundles`), so without this the UI would go
 * on offering a download for a bundle that is past its stated lifetime. It doesn't revoke a link
 * someone already has — only deleting the blob does that — but it stops us handing out new ones.
 *
 * Same reasoning for the `ready` check: a `failed` row can now carry a `storageId` — that's how a build
 * that stored its blob and then broke keeps the blob findable — and the bytes behind it are a bundle
 * nobody promised, waiting on the sweep. It's a pointer for cleanup, not an offer.
 */
export const myExports = query({
  args: {},
  handler: async (ctx) => {
    const profile = await getCurrentProfile(ctx);
    if (!profile) return [];
    const rows = await ctx.db
      .query('dataExports')
      .withIndex('by_user', (q) => q.eq('userId', profile._id))
      .collect();

    const now = Date.now();
    return Promise.all(
      rows
        .sort((a, b) => b.requestedAt - a.requestedAt)
        .map(async (row) => ({
          exportId: row._id,
          status: row.status,
          requestedAt: row.requestedAt,
          readyAt: row.readyAt,
          expiresAt: row.expiresAt,
          sizeBytes: row.sizeBytes,
          photoCount: row.photoCount,
          omittedPhotoCount: row.omittedPhotoCount,
          emailedAt: row.emailedAt,
          error: row.error,
          expired: row.expiresAt <= now,
          url:
            row.status === 'ready' && row.storageId !== undefined && row.expiresAt > now
              ? await ctx.storage.getUrl(row.storageId as Id<'_storage'>)
              : null,
        })),
    );
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// Building the bundle
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Everything about one person that belongs in their export, minus the photo bytes (which the action
 * fetches from storage, since a query can't).
 *
 * What's deliberately **not** here: OAuth access/refresh tokens. They're the one thing in the account
 * that is a live credential rather than a record of something the person did, and handing someone a
 * downloadable copy of their own Strava token — in a file that then sits in a Downloads folder — is a
 * worse outcome than the small completeness loss. The *connection* is exported; the secret isn't.
 */
export const collect = internalQuery({
  args: { userId: v.id('profiles') },
  handler: async (ctx, { userId }) => {
    const profile = await ctx.db.get(userId);
    if (!profile) throw new ConvexError('No such profile');

    // The Post is where the author's words live (A10 / D186): the title and the prose, over the
    // Reports that carry the observation. Both go in the bundle, each in its own file.
    const posts = await ctx.db
      .query('posts')
      .withIndex('by_author', (q) => q.eq('authorId', userId))
      .take(ROW_CAP);
    const reports = await ctx.db
      .query('reports')
      .withIndex('by_author', (q) => q.eq('authorId', userId))
      .take(ROW_CAP);
    // What their Posts and Reports said before each edit (A10-3) — theirs, so it goes in the bundle.
    const revisions = await ctx.db
      .query('contentRevisions')
      .withIndex('by_author_replaced_at', (q) => q.eq('authorId', userId))
      .take(ROW_CAP);
    // An erased comment's placeholder (D248) is kept only so replies still hang from something; it
    // holds none of their words and is no longer theirs to export.
    const comments = (
      await ctx.db
        .query('comments')
        .withIndex('by_author', (q) => q.eq('authorId', userId))
        .take(ROW_CAP)
    ).filter((c) => c.erasedAt === undefined);
    const hazards = await ctx.db
      .query('hazards')
      .withIndex('by_author_and_water_body', (q) => q.eq('createdByUserId', userId))
      .take(ROW_CAP);
    const activities = await ctx.db
      .query('gpsActivities')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(ROW_CAP);
    const favorites = await ctx.db
      .query('waterBodyFavorites')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(ROW_CAP);
    const ratings = await ctx.db
      .query('reportRatings')
      .withIndex('by_rater', (q) => q.eq('raterId', userId))
      .take(ROW_CAP);
    const points = await ctx.db
      .query('pointEvents')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(ROW_CAP);
    const confirmations = await ctx.db
      .query('hazardConfirmations')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(ROW_CAP);
    const connections = await ctx.db
      .query('activityConnections')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(ROW_CAP);
    // The Strava gate (D481): whether they were invited to connect, and when.
    const stravaInvite = await stravaInviteOf(ctx, userId);
    // A watch maker's invitation list (B09 §9), and the times of the watch skates still held (B09
    // §4.2): each held skate's times are theirs until it is posted or deleted. A held skate lasts
    // 14 days, so a person has a few; the cap is a bound, and a cut list says so.
    const watchInvites = await ctx.db
      .query('watchInvites')
      .withIndex('by_user_provider', (q) => q.eq('userId', userId))
      .take(ROW_CAP);
    const heldTimes = await ctx.db
      .query('heldTrackTimes')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(HELD_TIMES_CAP + 1);
    // A photo an erasure let go of but could not delete (D248) is kept only as the pointer to its
    // blobs for the orphan sweep; it is no longer theirs to export.
    const photos = (
      await ctx.db
        .query('photos')
        .withIndex('by_uploader', (q) => q.eq('uploaderId', userId))
        .take(ROW_CAP)
    ).filter((p) => p.erasedAt === undefined);
    // The access layer (A06d / D73, D88). Three tables of things a person said and did — a claim that
    // a gate was locked, a verdict on somebody else's, a photo of a pull-off — and an export that
    // omitted them would be quietly incomplete in the one direction that matters, since the whole
    // promise here is "everything about you". The vote rows are included for the same reason
    // `hazardConfirmations` is: a confirmation is a contribution, not bookkeeping.
    const accessAlerts = await ctx.db
      .query('accessAlerts')
      .withIndex('by_author', (q) => q.eq('createdByUserId', userId))
      .take(ROW_CAP);
    const accessAlertVotes = await ctx.db
      .query('accessAlertVotes')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(ROW_CAP);
    const accessPhotos = await ctx.db
      .query('accessPhotos')
      .withIndex('by_uploader', (q) => q.eq('uploaderId', userId))
      .take(ROW_CAP);
    // What they filed for a moderator (D248): their flags and their requests — theirs to take back
    // until decided, so theirs to see. **Only flags a person filed** (`origin: 'user'`): a flag the
    // system filed names a real person in `flaggerId` who filed nothing (the rater whose thumb crossed
    // a threshold), and telling them so is exactly what `content_flag_resolved` refuses to do. A
    // retracted item is in here until it is erased, and nothing of it after.
    const flags = (
      await ctx.db
        .query('contentFlags')
        .withIndex('by_flagger', (q) => q.eq('flaggerId', userId))
        .take(ROW_CAP)
    ).filter((f) => f.origin === 'user');
    const requests = await ctx.db
      .query('waterBodyRequests')
      .withIndex('by_requester_created', (q) => q.eq('requesterId', userId))
      .take(ROW_CAP);
    // What they wrote to support, and the replies that reached them by email (B01-5f): theirs. Never a
    // staff note, a reply that didn't go, or who on staff wrote one (`lib/supportThread`).
    const support = await exportTicketsOf(ctx, profile.clerkUserId);
    // What they accepted and answered, and when (D297): theirs, so it's in the bundle — by the rule
    // below, without the email it holds (a delivery address, as on the profile), the Clerk subject or
    // the profile id (internal join keys).
    const consentRecords = await ctx.db
      .query('consentRecords')
      .withIndex('by_profile', (q) => q.eq('profileId', userId))
      .take(ROW_CAP);

    const {
      // Not exported: the Clerk subject is an internal identifier for a system the user already has
      // access to, and it's the join key an attacker would want most from a leaked bundle.
      clerkUserId: _clerkUserId,
      // Not exported, same rule as the OAuth tokens above: it is a live credential (the one-click
      // unsubscribe link's authorization, A08 PR 3), not a record of anything the person did.
      emailUnsubscribeSecret: _emailUnsubscribeSecret,
      // Not exported either: a delivery address mirrored from Clerk, which the person already has
      // and which a leaked bundle would otherwise pin to every row in it (A08 PR 3 / D174).
      email: _email,
      // Nor its compare form (B06, D430): the same address trimmed and lowercased.
      emailKey: _emailKey,
      // Nor the copy of it a deletion request keeps for the account erase alone (B06).
      deletionEmailKey: _deletionEmailKey,
      // Nor the group reply address and the one waiting on its code (B08-3b, D460): delivery
      // addresses on the account, the same rule as `email`.
      groupReplyEmail: _groupReplyEmail,
      groupReplyPendingEmail: _groupReplyPendingEmail,
      // Nor which staff member moderated them (B07-4): another person's id, as on a flag's resolver.
      moderatedByUserId: _moderatedBy,
      // Nor the reason a moderator wrote down for a suspension or ban (B07-4): staff's own words, never
      // shown to the person, and free to name whoever flagged them. The decision itself and its dates
      // are in `moderationDecisions`; the reason is one to ask support for.
      statusReason: _statusReason,
      ...exportableProfile
    } = profile;

    return {
      profile: exportableProfile,
      posts: posts,
      reports: reports,
      contentRevisions: revisions,
      comments: comments,
      hazards: hazards,
      hazardConfirmations: confirmations,
      gpsActivities: activities,
      waterBodyFavorites: favorites,
      // Nor the automatic flag one was counted on: a moderator's matter, about somebody else's post.
      // And nor whether it was counted: the answer is theirs, and what it came to isn't said anywhere (D730).
      reportRatings: ratings.map(
        ({ countedFlagId: _countedOn, uncounted: _uncounted, ...rating }) => rating,
      ),
      pointEvents: points,
      // Who pinned or retracted an alert is a moderator's (or their own) internal id: dropped, the
      // times kept (B07-4).
      accessAlerts: accessAlerts.map(
        ({ pinnedByUserId: _pinnedBy, retractedByUserId: _retractedBy, ...alert }) => alert,
      ),
      // A moderator's retraction of a live alert of theirs (B07-4): the one decision on their content
      // that leaves no verdict row (`lib/contentVerdicts`), so it is read off the alert — retracted by
      // someone not its author, who can only be a moderator. Merged with `collectRecords`' decisions.
      moderationDecisions: accessAlerts.flatMap((a): ModerationDecision[] =>
        a.retractedByUserId !== undefined &&
        a.retractedByUserId !== userId &&
        a.retractedAt !== undefined
          ? [
              {
                decision: 'A moderator took down your access alert',
                about: 'accessAlert',
                id: a._id,
                at: a.retractedAt,
              },
            ]
          : [],
      ),
      accessAlertVotes: accessAlertVotes,
      accessPhotos: accessPhotos,
      // Which moderator decided is the console's, not theirs: the requester-facing reads leave it
      // out, and so does this.
      // Whose content a flag was about is that person's id, not theirs to carry (B07-4).
      contentFlags: flags.map(
        ({ resolvedByUserId: _resolver, subjectUserId: _subject, ...flag }) => flag,
      ),
      // The catalog's answer to an `admit` is the catalog's polygon, not something they said: named,
      // not copied — a lake outline can be most of a document.
      waterBodyRequests: requests.map(
        ({ candidate, camera, decidedByUserId: _decider, ...rest }) => ({
          ...rest,
          // The link they sent, without what YouTube told us of it.
          ...(camera ? { camera: { ...camera, youTube: undefined } } : {}),
          ...(candidate
            ? {
                candidate: {
                  source: candidate.source,
                  externalId: candidate.externalId,
                  name: candidate.name,
                },
              }
            : {}),
        }),
      ),
      supportTickets: support.tickets,
      consentRecords: consentRecords.map(
        ({
          identity: { email: _email, ...identity },
          clerkUserId: _subject,
          profileId: _p,
          ...r
        }) => ({
          ...r,
          identity,
        }),
      ),
      // The no-silent-caps rule: a person with more tickets, replies or emailed answers than one
      // bundle reads is told — a cut thread loses its answers with its replies (B06, D439).
      ...(support.capped ? { supportTicketsCapped: SUPPORT_TICKETS_CAPPED } : {}),
      // Secrets stripped — see the note above.
      activityConnections: connections.map((c) => ({
        provider: c.provider,
        externalUserId: c.externalUserId,
        scopes: c.scopes,
        connectedAt: c.connectedAt,
      })),
      // The Strava gate (D481): goes with the gate.
      stravaInvite: stravaInvite === null ? null : { invitedAt: stravaInvite.invitedAt },
      watchInvites: watchInvites.map((i) => ({ provider: i.provider, invitedAt: i.invitedAt })),
      heldTrackTimes: heldTimes
        .slice(0, HELD_TIMES_CAP)
        .map((h) => ({ activityId: h.activityId, times: h.times })),
      ...(heldTimes.length > HELD_TIMES_CAP ? { heldTrackTimesCapped: true as const } : {}),
      // Their own photos whatever a moderator decided (B01-5e): a hidden or removed photo is still
      // theirs, so it ships with its bytes and its status; a purged one (its bytes deleted on the
      // removal's clock) ships as a line without bytes — no storage id to fetch.
      photos: photos.map((p) => ({
        photoId: p._id,
        caption: p.caption,
        takenAt: p.takenAt,
        coord: p.coord,
        placeOnMap: p.placeOnMap,
        placedByHand: p.placedByHand,
        keptBack: p.keptBack,
        createdAt: p.createdAt,
        moderationStatus: p.moderationStatus,
        purgedAt: p.purgedAt,
        storageId: p.purgedAt === undefined ? p.storageId : undefined,
      })),
    };
  },
});

/**
 * **The records B07-4 found missing from the bundle**, read in a transaction of their own so the
 * export's first read (`collect`, as it stood before) carries no more than it did. Each table is
 * the person's own record — what they asked for, chose, were sent or did — read by their own index,
 * newest first where it grows with time, and **capped by `RECORD_CAPS`**, sized so the worst case
 * of all of them together fits one query (see the constant); a table that reaches its cap is named
 * in `recordsCapped`, never cut silently.
 *
 * **Nobody else is in it** (B07-4): no other person's id, address or words. A notification is its
 * kind and its times, never its payload (which names whoever acted, by id); a blocked person is the
 * handle the reader can still see, or `null` once that account is leaving or gone.
 *
 * **What moderators decided about them** (B07-4, the founder's ruling): each decision on their
 * account or their content, in words, with what it was about and when — never who decided, who
 * flagged them, or the reason staff wrote down (it was never shown to them, and it can name a
 * flagger). Their content's decisions come from `contentVerdicts`, their account's from the audit
 * rows on it (`accountDecisionWords` says which count).
 */
export const collectRecords = internalQuery({
  args: { userId: v.id('profiles') },
  handler: async (ctx, { userId }) => {
    const profile = await ctx.db.get(userId);
    if (!profile) throw new ConvexError('No such profile');
    const capped: string[] = [];
    const capOf = <T>(name: keyof typeof RECORD_CAPS, rows: T[]): T[] => {
      if (rows.length > RECORD_CAPS[name]) capped.push(name);
      return rows.slice(0, RECORD_CAPS[name]);
    };

    // The bounties they posted: a standing ask, erased when they ask to delete the account.
    const bounties = capOf(
      'bounties',
      await ctx.db
        .query('bounties')
        .withIndex('by_requester_status', (q) => q.eq('requesterId', userId))
        .take(RECORD_CAPS.bounties + 1),
    );
    // Who they blocked: their own choice, named by the handle that person has now.
    const blocks = capOf(
      'blockedPeople',
      await ctx.db
        .query('blocks')
        .withIndex('by_blocker', (q) => q.eq('blockerId', userId))
        .take(RECORD_CAPS.blockedPeople + 1),
    );
    const blockedPeople = await Promise.all(
      blocks.map(async (b) => ({
        username: visibleHandle(await ctx.db.get(b.blockedId)),
        createdAt: b.createdAt,
      })),
    );
    // What Gli told them, in the app and by push or email: the kind and the times.
    const notifications = capOf(
      'notifications',
      await ctx.db
        .query('notifications')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .order('desc')
        .take(RECORD_CAPS.notifications + 1),
    );
    // The days they opened the app (the Metrics' *Signed in* counts).
    const signInDays = capOf(
      'signInDays',
      await ctx.db
        .query('signInDays')
        .withIndex('by_user_day', (q) => q.eq('userId', userId))
        .order('desc')
        .take(RECORD_CAPS.signInDays + 1),
    );
    // Their posts shared to the skating groups (B08-3b): which post, when, and what became of it.
    const groupShares = capOf(
      'groupShares',
      await ctx.db
        .query('groupShares')
        .withIndex('by_author', (q) => q.eq('authorId', userId))
        .order('desc')
        .take(RECORD_CAPS.groupShares + 1),
    );
    // The emails Gli sent them, as the send log keeps them for 90 days: what kind, when, and whether
    // the mail service took it — never the words or the address.
    const sentEmails = capOf(
      'sentEmails',
      await ctx.db
        .query('sentEmails')
        .withIndex('by_profile', (q) => q.eq('profileId', userId))
        .order('desc')
        .take(RECORD_CAPS.sentEmails + 1),
    );
    // A terms reading not yet accepted: when they opened the terms and reached their end.
    const termsReadings = capOf(
      'termsReadings',
      await ctx.db
        .query('termsReadings')
        .withIndex('by_clerk_version', (q) => q.eq('clerkUserId', profile.clerkUserId))
        .take(RECORD_CAPS.termsReadings + 1),
    );
    // The phones Gli can ring: which kind, and when — never the token, a live capability to push to
    // the phone, by the OAuth tokens' rule.
    const pushTokens = capOf(
      'pushDevices',
      await ctx.db
        .query('pushTokens')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .take(RECORD_CAPS.pushDevices + 1),
    );
    // Their attempts to post a bounty, and the gate's answer to each.
    const bountyGateEvents = capOf(
      'bountyGateEvents',
      await ctx.db
        .query('bountyGateEvents')
        .withIndex('by_requester_created', (q) => q.eq('requesterId', userId))
        .order('desc')
        .take(RECORD_CAPS.bountyGateEvents + 1),
    );
    // The one counter a client reports (a report refused for a future skate time).
    const clientSignals = capOf(
      'clientSignals',
      await ctx.db
        .query('clientSignalEvents')
        .withIndex('by_user_created', (q) => q.eq('userId', userId))
        .order('desc')
        .take(RECORD_CAPS.clientSignals + 1),
    );

    // When they last used *Sign out everywhere else* (B08): one row at most.
    const nudge = await nudgeOf(ctx, userId);

    // Each hide, removal or retraction a moderator made on their content, standing or since reversed
    // (`lib/contentVerdicts`): the standing first, then the ended, newest first within each.
    const verdicts = capOf(
      'contentDecisions',
      await ctx.db
        .query('contentVerdicts')
        .withIndex('by_subject_standing', (q) => q.eq('subjectUserId', userId))
        .order('desc')
        .take(RECORD_CAPS.contentDecisions + 1),
    );
    // The audit rows on their account: suspensions, bans and lifts, posting rights, roles and grants.
    const accountRows = capOf(
      'accountDecisions',
      await ctx.db
        .query('moderationActions')
        .withIndex('by_target_time', (q) => q.eq('targetType', 'user').eq('targetId', userId))
        .order('desc')
        .take(RECORD_CAPS.accountDecisions + 1),
    );

    return {
      bounties: bounties.map(({ requesterId: _r, ...b }) => b),
      blockedPeople,
      notifications: notifications.map((n) => ({
        type: n.type,
        createdAt: n.createdAt,
        ...(n.readAt !== undefined ? { readAt: n.readAt } : {}),
        ...(n.pushedAt !== undefined ? { pushedAt: n.pushedAt } : {}),
        ...(n.emailedAt !== undefined ? { emailedAt: n.emailedAt } : {}),
      })),
      signInDays: signInDays.map((d) => ({ day: d.day, firstAt: d.firstAt })),
      ...(nudge !== null ? { signedOutOtherDevicesAt: nudge.at } : {}),
      // The reply address a share went out with is a delivery address (the profile's rule), and its
      // maps are files in storage: counted, not linked.
      groupShares: groupShares.map(({ authorId: _a, replyTo: _to, maps, ...g }) => ({
        ...g,
        mapCount: maps?.length ?? 0,
      })),
      sentEmails: sentEmails.map((e) => ({
        kind: e.kind,
        refCode: e.refCode,
        sentAt: e.sentAt,
        outcome: e.outcome,
      })),
      termsReadings: termsReadings.map(({ clerkUserId: _s, ...r }) => r),
      pushDevices: pushTokens.map((t) => ({
        platform: t.platform,
        ...(t.deviceName !== undefined ? { deviceName: t.deviceName } : {}),
        createdAt: t.createdAt,
        lastSeenAt: t.lastSeenAt,
        ...(t.disabledAt !== undefined ? { disabledAt: t.disabledAt } : {}),
      })),
      bountyGateEvents: bountyGateEvents.map((e) => ({
        waterBodyId: e.waterBodyId,
        decision: e.decision,
        createdAt: e.createdAt,
      })),
      clientSignals: clientSignals.map((c) => ({ signal: c.signal, createdAt: c.createdAt })),
      moderationDecisions: [...contentDecisions(verdicts), ...accountDecisions(accountRows)],
      ...(capped.length > 0 ? { recordsCapped: capped } : {}),
    };
  },
});

/**
 * One decision a moderator made about the person or their content (B07-4): what was decided, in
 * words; what it was about — `account`, or a kind of their content and its id as the bundle's own
 * list of that kind carries it (`photos[].photoId`, every other list's `_id`); when; and, for a
 * suspension, when it was set to end. Nothing else: no one's id, no reason, no note.
 */
export type ModerationDecision = {
  decision: string;
  about: 'account' | Doc<'contentVerdicts'>['targetType'];
  id?: string;
  at: number;
  until?: number;
};

/** What the bundle says about `moderationDecisions` — what it holds and what it leaves out. */
export const MODERATION_DECISIONS_NOTE =
  'moderationDecisions lists what our moderators decided about your account and your posts, and when. It doesn’t say who decided or who flagged anything, and it leaves out the reasons moderators write down for their own records. You can ask us for those at support@skate.report.';

const CONTENT_NOUN: Record<Doc<'contentVerdicts'>['targetType'], string> = {
  report: 'report',
  post: 'post',
  comment: 'comment',
  hazard: 'hazard',
  accessAlert: 'access alert',
  photo: 'photo',
};

/**
 * Each verdict as a decision, and, where a moderator later reversed it, the reversal as one more.
 *
 * A verdict also ends when a later verdict on the same item replaces it (a hide that became a
 * removal); that is not a reversal, and the later verdict is its own entry. It is told apart by the
 * ending action being a verdict on the same item — always in this list when the earlier one is, since
 * the read takes the standing first and then the ended newest first, and the later verdict is either
 * standing or ended later.
 */
export function contentDecisions(verdicts: Doc<'contentVerdicts'>[]): ModerationDecision[] {
  const minted = new Set(verdicts.map((v) => `${v.actionId}|${v.targetType}|${v.targetId}`));
  return verdicts.flatMap((v) => {
    const noun = CONTENT_NOUN[v.targetType];
    const about = { about: v.targetType, id: v.targetId };
    const taken: ModerationDecision = {
      decision:
        v.kind === 'hidden'
          ? `A moderator hid your ${noun}`
          : v.kind === 'removed'
            ? `A moderator removed your ${noun}`
            : `A moderator marked your ${noun} as wrong, after you’d taken it back`,
      ...about,
      at: v.at,
    };
    const replaced =
      v.endedByActionId !== undefined &&
      minted.has(`${v.endedByActionId}|${v.targetType}|${v.targetId}`);
    if (v.endedAt === undefined || replaced) return [taken];
    const undone =
      v.kind === 'hidden'
        ? `hiding your ${noun}`
        : v.kind === 'removed'
          ? `removing your ${noun}`
          : `marking your ${noun} as wrong`;
    return [taken, { decision: `A moderator reversed ${undone}`, ...about, at: v.endedAt }];
  });
}

/** The audit rows on the account that are decisions about the person, in words; the rest left out. */
export function accountDecisions(rows: Doc<'moderationActions'>[]): ModerationDecision[] {
  return rows.flatMap((row) => {
    const decision = accountDecisionWords(row);
    if (decision === null) return [];
    const until = row.action === 'suspend' ? meta(row).suspendedUntil : undefined;
    return [
      {
        decision,
        about: 'account' as const,
        at: row.createdAt,
        ...(typeof until === 'number' ? { until } : {}),
      },
    ];
  });
}

const RIGHT_WORDS: Record<string, string> = {
  reports: 'Posting reports',
  hazards: 'Marking hazards',
  comments: 'Commenting',
  flagging: 'Flagging posts for moderators',
  groups: 'Sharing to the skating groups',
};

const ROLE_WORDS: Record<string, string> = { moderator: 'a moderator', admin: 'an admin' };

/**
 * A decision on the account, in words — `null` for a row that isn't one about the person: a
 * staffer's action on their own account (a test notification, the group archive's deletion), or a
 * role change that changed nothing. Its reason and its metadata's ids never reach the words.
 */
export function accountDecisionWords(row: Doc<'moderationActions'>): string | null {
  const m = meta(row);
  switch (row.action) {
    case 'suspend':
      return 'Your account was suspended';
    case 'ban':
      return 'Your account was banned';
    case 'unban': {
      if (m.lapsed === true) return 'Your suspension ended';
      const prev = (m.prev as { status?: string } | undefined)?.status;
      if (prev === 'banned') return 'Your ban was lifted';
      if (prev === 'suspended') return 'Your suspension was lifted';
      return 'Your account was reinstated';
    }
    case 'set_posting_permission': {
      if (m.permission === 'bounties') {
        if (m.limit === 0) return 'Posting bounties was turned off for you';
        if (typeof m.limit === 'number') return `Your limit on open bounties was set to ${m.limit}`;
        return 'Your limit on open bounties went back to the usual one';
      }
      const right = typeof m.permission === 'string' ? RIGHT_WORDS[m.permission] : undefined;
      if (right === undefined) return null;
      return `${right} was turned ${m.allowed === true ? 'back on' : 'off'} for you`;
    }
    case 'grant_role': {
      const role = typeof m.role === 'string' ? ROLE_WORDS[m.role] : undefined;
      if (role === undefined) return null;
      return m.priorRole === 'member' || m.priorRole === undefined
        ? `You were made ${role}`
        : `Your role was changed to ${role}`;
    }
    case 'revoke_role': {
      const prior = typeof m.priorRole === 'string' ? ROLE_WORDS[m.priorRole] : undefined;
      return prior === undefined ? null : `You stopped being ${prior}`;
    }
    case 'grant_ledger_editor':
      return 'You were given access to edit the cost ledger';
    case 'revoke_ledger_editor':
      return 'Your access to edit the cost ledger was taken away';
    case 'grant_expensive_runs':
      return 'You were given access to start the expensive runs';
    case 'revoke_expensive_runs':
      return 'Your access to start the expensive runs was taken away';
    case 'change_name':
      return 'Your name was changed, as you asked';
    case 'invite_to_strava':
      return STRAVA_GATE_WORDS.exportInvited;
    case 'withdraw_strava_invite':
      return STRAVA_GATE_WORDS.exportWithdrawn;
    case 'invite_to_watch':
      return WATCH_WORDS.exportInvited(watchBrandOf(m.provider));
    case 'withdraw_watch_invite':
      return WATCH_WORDS.exportWithdrawn(watchBrandOf(m.provider));
    default:
      return null;
  }
}

function meta(row: Doc<'moderationActions'>): Record<string, unknown> {
  const m: unknown = row.metadata;
  return typeof m === 'object' && m !== null ? (m as Record<string, unknown>) : {};
}

/** A blocked person as the reader can still see them: their handle, or `null` once leaving or gone. */
function visibleHandle(person: Doc<'profiles'> | null): string | null {
  if (person === null || person.status === 'deleted' || person.status === 'deleting') return null;
  if (person.deletionRequestedAt !== undefined) return null;
  return person.username || null;
}

/**
 * Mark a bundle ready (or failed) — the only writer of the terminal states.
 *
 * Everything unusual about this mutation follows from one invariant, which the PR #29 review pushed on
 * twice: **a stored bundle always has a row pointing at it, unless the blob is provably gone.** The row
 * is the only handle we have, and a Convex storage URL can't be revoked except by deleting the file.
 *
 * - **The missing-row branch is a cleanup path, not a no-op.** `buildExport` stores the blob *before*
 *   calling this, so if the account was deleted in between — finalization erases every `dataExports`
 *   row — the bundle is already in storage with nothing pointing at it. If reclaiming it fails, the
 *   pointer is *re-created* rather than logged at (`lib/exportBundles`), because a log line is not a
 *   record and the operator email that used to stand in for one is unconfigured until the prod cutover.
 * - **A failure carrying a `storageId` records it.** The caller only knows the id while its action is
 *   still running; dropping it on the way to `status: 'failed'` would strand the blob for the full TTL
 *   with nothing able to name it. Recording it also pulls `expiresAt` to now, since a failed export is
 *   never downloadable and there's nothing to keep the bytes for.
 * - **A `ready` row is never un-readied.** `markEmailed` claims this separation and the ordering in
 *   `buildExport` now enforces it; this is the belt to that suspenders, so no future caller can undo it.
 */
export const finishExport = internalMutation({
  args: {
    exportId: v.id('dataExports'),
    /**
     * The owner — needed only when the row is gone, which is exactly when it can't be read off the row.
     * See `retainOrphanedBundle`.
     */
    userId: v.id('profiles'),
    storageId: v.optional(v.string()),
    sizeBytes: v.optional(v.number()),
    photoCount: v.optional(v.number()),
    omittedPhotoCount: v.optional(v.number()),
    /** The bundle holds a track that goes with the account (D485). See the schema's field. */
    holdsAccountBoundTracks: v.optional(v.literal(true)),
    error: v.optional(v.string()),
  },
  handler: async (ctx, { exportId, userId, error, ...rest }) => {
    const row = await ctx.db.get(exportId);
    if (!row) {
      if (rest.storageId === undefined) return; // nothing was stored — nothing to reclaim
      const storageId = rest.storageId as Id<'_storage'>;
      const failure = await deleteStoredBlob(ctx, storageId);
      if (failure === null) {
        console.warn(
          `dataExport: ${exportId} was deleted mid-build; reclaimed its orphaned bundle ${storageId}`,
        );
        return;
      }
      console.error(`dataExport: could not reclaim orphaned bundle ${storageId}: ${failure}`);
      await retainOrphanedBundle(ctx, {
        userId,
        storageId,
        error: `orphaned mid-build; blob could not be reclaimed (${failure})`,
      });
      return;
    }
    if (error !== undefined) {
      if (row.status === 'ready') {
        // A bundle that already landed stays landed — see the header. Nothing to reclaim either: the
        // row holds the same `storageId`, so the sweep can still find the blob.
        console.warn(
          `dataExport: ignoring a late failure on the ready bundle ${exportId}: ${error}`,
        );
        return;
      }
      // The day's export never arrived, so asking again is free (B07-2). Given back here, not judged
      // from the rows when asked again: a failed row holding a blob is swept at once.
      if (row.status === 'building') await refundLimit(ctx, row.userId, 'dataExport');
      await ctx.db.patch(exportId, {
        status: 'failed',
        error,
        ...rest,
        ...(rest.storageId !== undefined ? { expiresAt: Date.now() } : {}),
      });
      return;
    }
    // The stated lifetime runs from when the bundle **exists**, not from when it was asked for. The
    // email promises the TTL and the settings row shows the same date, so a build that took an hour
    // shouldn't quietly sell the full window and deliver an hour less — and a build slow
    // enough to outlast the whole window shouldn't land already-expired, which is the edge the guard
    // in `exportUrl` exists to catch (PR #29 review).
    const readyAt = Date.now();
    await ctx.db.patch(exportId, {
      status: 'ready',
      readyAt,
      expiresAt: readyAt + EXPORT_TTL_MS,
      ...rest,
    });
  },
});

/**
 * Record that the email went out. Separate from `finishExport` so a mail failure can't unready a bundle.
 *
 * A vanished row is a no-op rather than a throw: the account can be deleted between "ready" and this
 * write, and bookkeeping for a bundle that no longer exists is not a build failure (PR #29 review).
 */
export const markEmailed = internalMutation({
  args: {
    exportId: v.id('dataExports'),
    // The send's log row (B08): its REF and what Resend said. `emailedAt` is set only when Resend
    // took it. Absent (a call queued before the deploy) means it was taken.
    sent: v.optional(sentSend),
  },
  handler: async (ctx, { exportId, sent }) => {
    const row = await ctx.db.get(exportId);
    if (row === null) return;
    const now = Date.now();
    if (sent !== undefined) {
      await recordSentEmail(ctx, {
        kind: 'dataExport',
        profileId: row.userId,
        sentAt: now,
        ...sent,
      });
    }
    if (sent === undefined || sent.outcome === 'accepted') {
      await ctx.db.patch(exportId, { emailedAt: now });
    }
  },
});

/**
 * Assemble the bundle: read the account, pull each photo out of storage under a byte budget, store the
 * JSON, then email a link.
 *
 * A failure is recorded on the row rather than thrown into the void — a user who clicked "export my
 * data" and sees nothing can't tell "still working" from "broken", and `status: 'failed'` with a reason
 * is the difference.
 *
 * **The email is outside the try on purpose** (PR #29 review). It used to be inside, which meant a mail
 * failure ran the *build* failure path — and if the account had been deleted in the meantime, that path
 * called `finishExport` without the `storageId` the action was still holding, so its missing-row
 * cleanup had nothing to reclaim and the finished bundle stayed in storage unreferenced. The bundle is
 * already `ready` and listed in settings by then; an unsent email is not a failed export.
 */
export const buildExport = internalAction({
  args: { exportId: v.id('dataExports') },
  handler: async (ctx, { exportId }) => {
    const row = (await ctx.runQuery(internal.dataExport.readExport, {
      exportId,
    })) as Doc<'dataExports'> | null;
    if (!row) return;

    // Held outside the try so the failure path can hand it on: once the blob exists, this variable is
    // the only thing that knows about it until a row records it.
    let storageId: Id<'_storage'> | undefined;
    try {
      const data = await ctx.runQuery(internal.dataExport.collect, { userId: row.userId });
      // B07-4's records, in a read of their own (`collectRecords`): one query can't hold both.
      const records = await ctx.runQuery(internal.dataExport.collectRecords, {
        userId: row.userId,
      });

      let used = 0;
      let omitted = 0;
      const files: { photoId: string; contentType: string | null; base64: string }[] = [];
      for (const photo of data.photos) {
        // A purged photo is a line without bytes (B01-5e): its file went on the removal's clock.
        if (photo.storageId === undefined) continue;
        const blob = await ctx.storage.get(photo.storageId as Id<'_storage'>);
        if (blob === null) continue; // already swept — its metadata still ships below
        const buffer = await blob.arrayBuffer();
        if (used + buffer.byteLength > PHOTO_BYTE_BUDGET) {
          omitted++;
          continue;
        }
        used += buffer.byteLength;
        files.push({
          photoId: photo.photoId,
          contentType: blob.type || null,
          base64: toBase64(buffer),
        });
      }

      const bundle = {
        exportedAt: new Date().toISOString(),
        format: 'skating-data-export/1',
        note: 'Photo files are base64-encoded in `photoFiles`, keyed by the `photoId` used in `photos`.',
        ...(omitted > 0
          ? {
              omittedPhotos: `${omitted} photo file(s) exceeded the ${Math.round(
                PHOTO_BYTE_BUDGET / (1024 * 1024),
              )} MB bundle budget and are listed in \`photos\` without their bytes.`,
            }
          : {}),
        ...data,
        ...records,
        // Both reads' decisions in one list, newest first (B07-4).
        moderationDecisionsNote: MODERATION_DECISIONS_NOTE,
        moderationDecisions: [...data.moderationDecisions, ...records.moderationDecisions].sort(
          (a, b) => b.at - a.at,
        ),
        // No storage id leaves the server (B01-5e): one works like a key to the blob, so the bundle
        // carries each photo's bytes (`photoFiles`) and its facts, never the id the bytes live at.
        photos: data.photos.map(({ storageId: _id, ...photo }) => photo),
        photoFiles: files,
      };

      // Its size is the file's bytes, not the string's UTF-16 units: a name in any non-Latin
      // script, or an emoji, takes more of the first than the second.
      const file = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
      storageId = await ctx.storage.store(file as Blob);

      await ctx.runMutation(internal.dataExport.finishExport, {
        exportId,
        userId: row.userId,
        storageId,
        sizeBytes: file.size,
        photoCount: files.length,
        omittedPhotoCount: omitted,
        ...(data.gpsActivities.some((a) => isAccountBoundTrackProvider(a.provider))
          ? { holdsAccountBoundTracks: true as const }
          : {}),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`dataExport: build failed for ${exportId}: ${message}`);
      await ctx.runMutation(internal.dataExport.finishExport, {
        exportId,
        userId: row.userId,
        error: message,
        ...(storageId !== undefined ? { storageId } : {}),
      });
      return;
    }

    // Best-effort, and deliberately unable to affect the row's state — see the header.
    try {
      await emailBundle(ctx, exportId, row.userId);
    } catch (err) {
      console.error(
        `dataExport: ${exportId} is ready but its email failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  },
});

/** Read one export row from an action. */
export const readExport = internalQuery({
  args: { exportId: v.id('dataExports') },
  handler: (ctx, { exportId }) => ctx.db.get(exportId),
});

/**
 * Resolve a ready bundle's download URL from an action.
 *
 * **The same two gates as `myExports`, deliberately duplicated rather than trusted to context.** This
 * is the resolver behind the *email*, and it had only the `ready` check — so a bundle that finished
 * after its own expiry would have had a fresh URL minted and mailed out, which is the one way to hand
 * someone a link to data we've promised is already gone (PR #29 review). The two paths that mint URLs
 * must agree; a URL is only ever offered for a bundle that is both `ready` and inside its lifetime.
 */
export const exportUrl = internalQuery({
  args: { exportId: v.id('dataExports') },
  handler: async (ctx, { exportId }) => {
    const row = await ctx.db.get(exportId);
    if (row?.status !== 'ready' || row.storageId === undefined) return null;
    if (row.expiresAt <= Date.now()) return null;
    return ctx.storage.getUrl(row.storageId as Id<'_storage'>);
  },
});

/** What the email says about an export (B08): when it was asked for, when it goes, its size, the zone. */
export const exportEmailFacts = internalQuery({
  args: { exportId: v.id('dataExports') },
  handler: async (ctx, { exportId }) => {
    const row = await ctx.db.get(exportId);
    if (row === null) return null;
    const timeZone = (await ctx.db.get(row.userId))?.timezone;
    return {
      requestedAt: row.requestedAt,
      expiresAt: row.expiresAt,
      ...(row.sizeBytes !== undefined ? { sizeBytes: row.sizeBytes } : {}),
      ...(timeZone !== undefined ? { timeZone } : {}),
    };
  },
});

/** The Clerk subject for a profile — needed to look up an email we deliberately never stored. */
export const clerkSubjectFor = internalQuery({
  args: { userId: v.id('profiles') },
  handler: async (ctx, { userId }) => (await ctx.db.get(userId))?.clerkUserId ?? null,
});

/**
 * Email the download link.
 *
 * The address comes from Clerk because **we never stored one** — a deliberate data-minimization choice
 * that costs exactly this one API call. A missing key or a Clerk failure logs and returns: the bundle is
 * already `ready` and listed in settings, so an unsendable email degrades to the in-app path rather
 * than losing the export.
 */
async function emailBundle(
  ctx: ActionCtx,
  exportId: Id<'dataExports'>,
  userId: Id<'profiles'>,
): Promise<void> {
  const url = (await ctx.runQuery(internal.dataExport.exportUrl, { exportId })) as string | null;
  if (url === null) return;

  const to = await clerkEmailFor(ctx, userId);
  if (to === null) {
    console.warn(
      `dataExport: no email address for ${userId} — the bundle is ready and listed in settings`,
    );
    return;
  }

  const facts = await ctx.runQuery(internal.dataExport.exportEmailFacts, { exportId });
  if (facts === null) return;
  const zone = recipientZone(facts.timeZone);
  // Replies go to support when email in is on, so the footer's "reply to this email" is true. On
  // means the support reply's rule (`answersComeBackIn`): an address that isn't one reads as off.
  const support = answersComeBackIn() ? supportInboundAddress() : '';
  const refCode = mintRefCode();
  const outcome = await sendHud(
    dataExportEmail({
      stamp: hudStamp(Date.now(), zone),
      askedFor: hudWhen(facts.requestedAt, zone),
      expires: hudDay(facts.expiresAt, zone),
      ttlDays: DATA_EXPORT_TTL_DAYS,
      ...(facts.sizeBytes !== undefined ? { file: `JSON · ${hudBytes(facts.sizeBytes)}` } : {}),
      downloadUrl: url,
      answerable: support !== '',
    }),
    {
      to,
      ...(support !== '' ? { replyTo: support } : {}),
      context: 'data export',
      refCode,
      kind: 'dataExport',
      meter: ctx,
    },
  );
  await ctx.runMutation(internal.dataExport.markEmailed, {
    exportId,
    sent: { refCode, ...sentOutcomeOf(outcome) },
  });
}

/** Ask Clerk for a user's primary email address. Returns `null` rather than throwing. */
async function clerkEmailFor(ctx: ActionCtx, userId: Id<'profiles'>): Promise<string | null> {
  const subject = (await ctx.runQuery(internal.dataExport.clerkSubjectFor, { userId })) as
    | string
    | null;
  if (subject === null) return null;
  return await clerkEmailForSubject(subject);
}

/**
 * Base64 without Node's Buffer — Convex's default runtime doesn't have it, and pulling in a
 * `"use node"` bundle for one encoder would be a large dependency for a small job. Chunked because
 * `String.fromCharCode(...bytes)` blows the argument limit on anything bigger than a thumbnail.
 */
function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}
