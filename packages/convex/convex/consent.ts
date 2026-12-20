/**
 * **The terms acceptance, Know Before You Go, and the record of both** (D295–D298, B03 §9.5).
 *
 * A skater's way in is Account → Terms → Know Before You Go → Home → Profile, and the profile row is
 * born here, at *Record acceptance* — never before — so "a profile exists ⇒ an acceptance was
 * recorded" holds by construction (D298). Three ideas carry the file:
 *
 * **1. The server stamps every moment, and the client proves nothing by asserting it.** The reader
 * opening (`openTerms`) and its end on screen (`reachTermsEnd`) are server-stamped onto a reading row
 * keyed by the Clerk subject (no profile may exist yet); `acceptTerms` refuses unless that row says the
 * end was reached, then copies its stamps into the record and deletes it. What the client sends about
 * itself — which surface, its user agent — is stored labeled `client_reported` and capped. The words
 * accepted are named by core's committed version and SHA-256 (`isCurrentTerms`,
 * `isCurrentPrivacyNotice`): a client bundling other terms or another notice is refused
 * `client_outdated` — re-reading the same bundled text can't fix it, so the clients stop on a
 * blocking screen (a reload, an update) — and the record stores the server's constants. The
 * questions accept any published version (`isPublishedKnowBeforeYouGo`), so an older phone keeps
 * working after the yearly edit, and the record names the version actually answered.
 *
 * **2. The record is sealed** (D297). One `consentRecords` row per acceptance and per completion, with
 * the identity as attested. After the insert only named fill-once fields change — the IP
 * (`setIp`), the copy's outcome and an email the token lacked (`setCopyOutcome` for an acceptance,
 * `setRecordEmail` for a completion) — plus the finalize
 * stage's sever (`accountDeletion.ts`); `purgeDue` is the only delete. `packages/guards`
 * `consentWriters.test.ts` holds that. Wrong quiz picks have no field anywhere: the client keeps
 * them in memory and the completion says only that all seven were answered.
 *
 * **3. Nothing slow or fallible happens inside the acceptance.** The IP (Clerk's session record) and
 * the emailed copy (Resend) are scheduled actions after the commit; each fills its field once and
 * never throws, and the acceptance never waits on either.
 *
 * The profile's five routing fields (`termsVersion`, `termsAcceptedAt`, `knowBeforeYouGoAt`,
 * `knowBeforeYouGoVersion`, `welcomeStep`) are a denormalization of the newest records, written only
 * here, for `resolveEntryRoute` (core `entryRoute.ts`) to read off `profiles.current`.
 */

import {
  ACCOUNT_NOT_ACTIVE_MESSAGE,
  CONSENT_REFUSAL_MESSAGES,
  type ConsentRefusalCode,
  type CronReport,
  capClientReported,
  cronReportOf,
  isCurrentPrivacyNotice,
  isCurrentTerms,
  isMinor,
  isPublishedKnowBeforeYouGo,
  knowBeforeYouGoDue,
  meetsMinimumAge,
  mintRefCode,
  needsProfileSetup,
  PRIVACY_COUNTS,
  PRIVACY_NOTICE_SHA256,
  PRIVACY_NOTICE_VERSION,
  type StoredName,
  storableAvatarUrl,
  TERMS,
  TERMS_SHA256,
  type TermsDocument,
  termsAcceptanceContext,
  termsEmailSections,
  watchSeasonTitle,
} from '@skating/core';
import { hudStamp, termsCopyEmail as termsCopyContent } from '@skating/email';
import { ConvexError, type Infer, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
  mutation,
  type QueryCtx,
  query,
} from './_generated/server';
import { addToTickRun } from './cronRuns';
import { getCurrentProfile, isLockedOut, requireContributor, requireProfile } from './lib/auth';
import { clerkEmailLookup } from './lib/clerkEmail';
import { sessionIpFor } from './lib/clerkSessions';
import {
  consentSurface,
  copyEmailStatus,
  ipMatch,
  ipUnavailableReason,
  termsReaderVia,
  welcomeStep,
} from './lib/consentValidators';
import { recipientZone, sendHud } from './lib/hudMail';
import { refreshPersonRow } from './lib/peopleRows';
import { profileEmailFields } from './lib/profileEmail';
import { assertMayRename, checkUsername, newProfileDefaults } from './lib/profileIdentity';
import { accountName, profileNameFields, refuseName, sentAsOneField } from './lib/profileName';
import { sendEmailOutcome } from './lib/resend';
import { recordSentEmail, sentOutcomeOf, sentSend } from './lib/sentEmails';
import { answersComeBackIn, supportInboundAddress } from './lib/supportThread';

/** Rows `pruneReadings` and `purgeDue` delete per run; a full page schedules the next at once. */
export const CONSENT_SWEEP_PAGE = 256;

/** How long an unaccepted reading is kept: 30 days after it opened. */
export const READING_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** Records the CLI lookups return at most: the newest, newest first. */
export const LOOKUP_CAP = 200;

/** A refusal the clients show as a toast (D268): the code to branch on, core's words to show. */
function refuse(code: ConsentRefusalCode): never {
  throw new ConvexError({ code, message: CONSENT_REFUSAL_MESSAGES[code] });
}

/** The caller's Clerk identity, or the refusal every unauthenticated call gets. */
async function requireIdentity(ctx: QueryCtx) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new ConvexError('Not authenticated');
  return identity;
}

/**
 * The caller's identity for a reading's write, refused — as `requireProfile` refuses every call —
 * when their profile is banned, being finalized or gone. A reading needs no profile (a new account
 * has none yet), but one that has started finalizing must not gain a row: the `erase` stage may
 * already have drained the subject's readings, and one written after it would outlive the deletion.
 * Reading the profile here also puts the lock's write in this transaction's read set (OCC).
 */
async function requireReader(ctx: QueryCtx) {
  const identity = await requireIdentity(ctx);
  const profile = await ctx.db
    .query('profiles')
    .withIndex('by_clerk_user_id', (q) => q.eq('clerkUserId', identity.subject))
    .unique();
  if (profile !== null && isLockedOut(profile)) throw new ConvexError(ACCOUNT_NOT_ACTIVE_MESSAGE);
  return { identity, profile };
}

/** The caller's reading of the current terms, if they opened them. */
function currentReading(ctx: QueryCtx, clerkUserId: string) {
  return ctx.db
    .query('termsReadings')
    .withIndex('by_clerk_version', (q) =>
      q.eq('clerkUserId', clerkUserId).eq('termsVersion', TERMS.version),
    )
    .first();
}

/**
 * The acceptance of the current terms this profile already has on record, or `null`: a row that is
 * set up (not a canceled deletion's emptied one, which must accept again), at this version, with a
 * terms record naming it. A row at this version with no record (the inbox seed's people, born routed)
 * has none, so it reads and accepts as anyone does. The same test as `acceptTerms`' repeat.
 */
async function acceptedAtThisVersion(ctx: QueryCtx, profile: Doc<'profiles'> | null) {
  if (profile === null || needsProfileSetup(profile) || profile.termsVersion !== TERMS.version) {
    return null;
  }
  const record = await newestRecord(ctx, profile._id, 'terms');
  return record !== null && record.version === TERMS.version ? record : null;
}

/**
 * Drop a subject's readings of the current terms when no acceptance will consume them: on a repeat
 * acceptance, because an acceptance at this version is already on record, so there is nothing left
 * for them to become; and at a canceled deletion (`accountDeletion.cancelDeletion`), because the
 * emptied row must accept again and its record should hold that visit's moments, not ones from before
 * the request. Left alone, a reading would wait for the next acceptance that needs one and stamp it
 * with an earlier visit's moments. There is at most one (`openTerms` writes one per subject and
 * version); bounded all the same. `packages/guards` `consentWriters.test.ts` lists its callers.
 */
export async function discardReadings(ctx: MutationCtx, clerkUserId: string): Promise<void> {
  const rows = await ctx.db
    .query('termsReadings')
    .withIndex('by_clerk_version', (q) =>
      q.eq('clerkUserId', clerkUserId).eq('termsVersion', TERMS.version),
    )
    .take(8);
  for (const row of rows) await ctx.db.delete(row._id);
}

/** A client-reported string as the record stores it, or nothing when it is empty. */
function reported(value: string | undefined) {
  const capped = value === undefined ? '' : capClientReported(value);
  return capped === '' ? undefined : { value: capped, source: 'client_reported' as const };
}

/**
 * A Clerk session id from the client, kept only if it looks like one: it goes into a request path
 * in `lib/clerkSessions`, which checks it again.
 */
function sessionIdArg(value: string | undefined): string | undefined {
  return value !== undefined && /^[A-Za-z0-9_]{1,128}$/.test(value) ? value : undefined;
}

// ─────────────────────────────────────────────────────────────────────────────
// The watch
// ─────────────────────────────────────────────────────────────────────────────

/** The Ice Watch's newest live opening, as the season rule and the season card read it. */
export interface WatchAnchor {
  /** `winter-YYYY-YY`. */
  season: string;
  /** "Winter 2027–28". */
  label: string;
  /** Epoch ms the system recorded the opening (`detectedAt`), the season rule's anchor. */
  openedAt: number;
}

/**
 * The anchor (B03 §9.2, R7): `detectedAt` on the live `imageryIngestSeasons` row with the greatest
 * season — the instant the system knew, not `opensOn`, a backdated observation. A reset moves its row
 * to `imageryIngestSeasonsSuperseded`, which postpones the opening, so a superseded row never anchors:
 * until the next tick re-opens the season, the newest live row is the previous one. `null` before any
 * season has opened.
 */
async function newestWatch(ctx: QueryCtx): Promise<WatchAnchor | null> {
  const row = await ctx.db
    .query('imageryIngestSeasons')
    .withIndex('by_season')
    .order('desc')
    .first();
  if (row === null) return null;
  let label = row.season;
  try {
    label = watchSeasonTitle(row.season);
  } catch {
    // A row whose key isn't a season label still anchors; it just has no friendlier name.
  }
  return { season: row.season, label, openedAt: row.detectedAt };
}

/**
 * The watch the routing rule reads beside `profiles.current` (`resolveEntryRoute`'s `watch`, as
 * `{ openedAt }`; the season card's kicker from `label`). Ungated: it is the same for everyone.
 */
export const watchAnchor = query({
  args: {},
  handler: (ctx): Promise<WatchAnchor | null> => newestWatch(ctx),
});

// ─────────────────────────────────────────────────────────────────────────────
// Reading the terms
// ─────────────────────────────────────────────────────────────────────────────

/** A client whose bundled terms aren't this server's: no re-reading fixes that, only a new build. */
function requireCurrentTerms(claim: { version: string; hash: string }): void {
  if (!isCurrentTerms(claim)) refuse('client_outdated');
}

/**
 * The reader opened (board 10.3): the reading row, stamped now, or the one already open — its first
 * `openedAt` is kept, so reopening the page never moves it. Refuses words other than this build's.
 * An account that has already accepted this version (a second tab or device still on the step) gets
 * the same answer and no row: there is nothing for a reading to become (`discardReadings` says why).
 */
export const openTerms = mutation({
  args: { termsVersion: v.string(), termsHash: v.string(), surface: consentSurface },
  handler: async (ctx, args): Promise<null> => {
    const { identity, profile } = await requireReader(ctx);
    requireCurrentTerms({ version: args.termsVersion, hash: args.termsHash });
    if ((await acceptedAtThisVersion(ctx, profile)) !== null) return null;
    if ((await currentReading(ctx, identity.subject)) !== null) return null;
    await ctx.db.insert('termsReadings', {
      clerkUserId: identity.subject,
      termsVersion: TERMS.version,
      openedAt: Date.now(),
      surface: args.surface,
    });
    return null;
  },
});

/**
 * The end marker was on screen (board 10.4), in the page's reader or the full-screen one: stamped
 * once — a second reach changes nothing, so the first stays the evidence. An account that has
 * already accepted this version gets the same answer and no write, as `openTerms` does.
 */
export const reachTermsEnd = mutation({
  args: { termsVersion: v.string(), termsHash: v.string(), via: termsReaderVia },
  handler: async (ctx, args): Promise<null> => {
    const { identity, profile } = await requireReader(ctx);
    requireCurrentTerms({ version: args.termsVersion, hash: args.termsHash });
    if ((await acceptedAtThisVersion(ctx, profile)) !== null) return null;
    const reading = await currentReading(ctx, identity.subject);
    if (reading === null) refuse('terms_not_opened');
    if (reading.reachedEndAt !== undefined) return null;
    await ctx.db.patch(reading._id, { reachedEndAt: Date.now(), reachedEndVia: args.via });
    return null;
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// The acceptance
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The Account step's fields, carried in client memory to the acceptance (nothing is written before).
 * The name comes as its two parts (D476). `displayName` alone is what an older client sends (a phone
 * build or a web tab from before the two fields): cut at its last space and held to the same rule as
 * the parts (`lib/profileName.accountName`), so a one-word name is refused for its missing family
 * name, in words meant for a single field. The parts win when both come.
 */
const accountArgs = v.object({
  givenName: v.optional(v.string()),
  familyName: v.optional(v.string()),
  displayName: v.optional(v.string()),
  username: v.string(),
  /** UTC-midnight epoch ms, as core's `composeDateOfBirth` makes it. */
  dateOfBirth: v.number(),
});

/** The Account step's fields, checked by the same rules as every other profile writer. */
async function checkAccount(
  ctx: MutationCtx,
  account: Infer<typeof accountArgs>,
  clerkUserId: string,
  now: number,
): Promise<{ name: StoredName; username: string; dateOfBirth: number }> {
  // The 18+ gate (D294): core's rule, at the server's clock, before anything else about the account.
  if (!meetsMinimumAge(account.dateOfBirth, now)) refuse('underage');
  const name = accountName(account);
  if (!name.ok) refuseName(name.reason, sentAsOneField(account));
  const verdict = await checkUsername(ctx, account.username, clerkUserId);
  if (!verdict.ok) refuse(verdict.reason === 'taken' ? 'username_taken' : 'username_invalid');
  return { name: name.name, username: verdict.username, dateOfBirth: account.dateOfBirth };
}

/**
 * ***Record acceptance*** (boards 10.3–10.5; D295, D298). One transaction: the profile (created for a
 * new account, re-introduced in place for a canceled deletion's emptied row, or only its terms fields
 * for anyone else), the record, the reading consumed, the People row, then the two actions — the IP
 * and the emailed copy, rendered now from the words the record names — scheduled after the commit.
 *
 * - **No row:** `account` is required; the 18+ gate, the name and username rules; the row is born
 *   with every new account's defaults (`lib/profileIdentity`), the Clerk mirrors, the terms fields and
 *   `welcomeStep: 'home'`.
 * - **A canceled deletion's row** (`needsProfileSetup`): `account` is required and patched in place —
 *   the same row, under the rename cooldown when the handle changes — keeping the visibility it has
 *   (private, after the request) and gaining `welcomeStep: 'home'`. Its old records stay as they
 *   were; this adds one.
 * - **Any other row:** `account` must be absent; only the terms fields change. Inactive or suspended
 *   accounts get `requireProfile`'s refusals, and a pending deletion `deletion_pending` (its way back
 *   is the cancel in Settings). A row that has already accepted this version gets its newest
 *   acceptance back and no record, profile change, email or lookup: a sealed record is one per
 *   acceptance, not per tap. Its only write is discarding a leftover reading of this version
 *   (`discardReadings`). The answer says `repeat: true` then, so a client counts the acceptance once.
 *   A row at this version with no acceptance on record (the inbox seed's people) accepts as an
 *   account from before the terms does: `returning`.
 *
 * Every time is the server's. The client's `surface` and `userAgent` are stored as client-reported.
 */
export const acceptTerms = mutation({
  args: {
    termsVersion: v.string(),
    termsHash: v.string(),
    privacyVersion: v.string(),
    privacyHash: v.string(),
    surface: consentSurface,
    userAgent: v.optional(v.string()),
    clientSessionId: v.optional(v.string()),
    account: v.optional(accountArgs),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    recordId: Id<'consentRecords'>;
    /** `true` when this call recorded nothing: the acceptance already there is returned. */
    repeat: boolean;
  }> => {
    const identity = await requireIdentity(ctx);
    const subject = identity.subject;
    requireCurrentTerms({ version: args.termsVersion, hash: args.termsHash });
    // The notice alone out of step is the same refusal: the build is old, not the terms new.
    if (!isCurrentPrivacyNotice({ version: args.privacyVersion, hash: args.privacyHash })) {
      refuse('client_outdated');
    }
    const now = Date.now();
    const existing = await ctx.db
      .query('profiles')
      .withIndex('by_clerk_user_id', (q) => q.eq('clerkUserId', subject))
      .unique();
    // A row that can't act gets the gate's own refusal (D37): banned, being finalized, suspended.
    if (existing !== null) await requireProfile(ctx);
    if (existing?.deletionRequestedAt !== undefined) refuse('deletion_pending');
    // Live: a row that is neither new nor a canceled deletion's emptied one.
    const live = existing !== null && !needsProfileSetup(existing) ? existing : null;

    // Already accepted at this version: the acceptance there is, unchanged — no second sealed
    // record, no second email, no Clerk lookup. A double tap, a retry after a lost answer, a second
    // tab: each gets the first answer, before the reading is even asked for (the first consumed it),
    // marked `repeat` so a client counts the acceptance once. A leftover reading (one written before
    // the reader stopped writing for an accepted account) is discarded, not kept for later.
    if (live !== null && live.termsVersion === TERMS.version) {
      if (args.account !== undefined) refuse('account_unexpected');
      const accepted = await acceptedAtThisVersion(ctx, live);
      if (accepted !== null) {
        await discardReadings(ctx, subject);
        return { recordId: accepted._id, repeat: true };
      }
    }

    const reading = await currentReading(ctx, subject);
    if (reading?.reachedEndAt === undefined) refuse('terms_not_read');

    let profileId: Id<'profiles'>;
    let attested: { fullName: string; email?: string; dateOfBirth: number };
    const email = identity.email ?? existing?.email;
    const termsFields = { termsVersion: TERMS.version, termsAcceptedAt: now };
    if (live !== null) {
      if (args.account !== undefined) refuse('account_unexpected');
      profileId = live._id;
      attested = { fullName: live.displayName, dateOfBirth: live.dateOfBirth };
      await ctx.db.patch(profileId, termsFields);
    } else {
      if (args.account === undefined) refuse('account_required');
      const account = await checkAccount(ctx, args.account, subject, now);
      attested = { fullName: account.name.displayName, dateOfBirth: account.dateOfBirth };
      const minor = isMinor(account.dateOfBirth, now);
      const defaults = newProfileDefaults(now, minor);
      // The Clerk mirrors — onboarding is the first of the three places a claim is written (with
      // `syncFromClerk` and the webhook, `MirrorClaims` in `profiles.ts`): an unmapped claim leaves
      // a mirror alone, and an avatar past the cap is not stored (the person shows initials).
      const mirrors = {
        ...(identity.pictureUrl !== undefined
          ? { profileImageUrl: storableAvatarUrl(identity.pictureUrl) }
          : {}),
        // The address and its match key as one (D430, `lib/profileEmail`).
        ...(identity.email !== undefined ? profileEmailFields(identity.email) : {}),
      };
      if (existing === null) {
        profileId = await ctx.db.insert('profiles', {
          clerkUserId: subject,
          ...profileNameFields(account.name),
          username: account.username,
          ...mirrors,
          dateOfBirth: account.dateOfBirth,
          ...defaults,
          ...termsFields,
          welcomeStep: 'home',
        });
      } else {
        // Re-introduced: the same row, so its history, reputation and old records stay its own. A new
        // handle is a rename under the cooldown, or this would be the way round it.
        profileId = existing._id;
        const renamed = account.username !== existing.username;
        if (renamed) assertMayRename(existing, now);
        await ctx.db.patch(profileId, {
          ...profileNameFields(account.name),
          username: account.username,
          ...(renamed ? { usernameChangedAt: now } : {}),
          dateOfBirth: account.dateOfBirth,
          ...mirrors,
          // The visibility the row has stays: the deletion request made it private, and someone
          // who asked to be deleted is never made public by a default (D298). The Profile step
          // shows it as it is, and only the skater's own switch changes it. A minor is forced
          // private (D13/D41) — never reached since D294's gate, kept for a lowered minimum.
          ...(minor ? { profileVisibility: 'private' as const } : {}),
          ...termsFields,
          welcomeStep: 'home',
        });
      }
    }
    if (email !== undefined) attested.email = email;

    const context = termsAcceptanceContext(
      live !== null
        ? { profile: 'live', termsVersion: live.termsVersion }
        : { profile: existing === null ? 'none' : 'emptied' },
    );
    const userAgent = reported(args.userAgent);
    const recordId = await ctx.db.insert('consentRecords', {
      kind: 'terms',
      profileId,
      clerkUserId: subject,
      identity: attested,
      version: TERMS.version,
      contentHash: TERMS_SHA256,
      privacyVersion: PRIVACY_NOTICE_VERSION,
      privacyHash: PRIVACY_NOTICE_SHA256,
      context,
      openedAt: reading.openedAt,
      reachedEndAt: reading.reachedEndAt,
      ...(reading.reachedEndVia !== undefined ? { reachedEndVia: reading.reachedEndVia } : {}),
      recordedAt: now,
      surface: { value: args.surface, source: 'client_reported' },
      ...(userAgent !== undefined ? { userAgent } : {}),
      ipStatus: 'pending',
      copyEmail: { status: 'pending' },
    });
    await ctx.db.delete(reading._id);
    await refreshPersonRow(ctx, profileId);
    await scheduleIp(ctx, recordId, identity, args.clientSessionId);
    // The copy is rendered here, from the very `TERMS` the record just named, and travels in the
    // job's arguments: a deployment that changes the terms before the job runs can't change what
    // this skater is sent as the copy they accepted (Greptile on #180). About 9 KB today, no arrays.
    const zone = (await ctx.db.get(profileId))?.timezone;
    await ctx.scheduler.runAfter(0, internal.consent.sendTermsCopy, {
      recordId,
      clerkUserId: subject,
      copy: termsCopyOf(TERMS, now, zone),
    });
    return { recordId, repeat: false };
  },
});

/** Schedule the IP capture for a new record, with every session hint the caller gave. */
async function scheduleIp(
  ctx: MutationCtx,
  recordId: Id<'consentRecords'>,
  identity: { subject: string; sid?: unknown },
  clientSessionId: string | undefined,
): Promise<void> {
  const tokenSessionId = typeof identity.sid === 'string' ? sessionIdArg(identity.sid) : undefined;
  const client = sessionIdArg(clientSessionId);
  await ctx.scheduler.runAfter(0, internal.consent.captureIp, {
    recordId,
    clerkUserId: identity.subject,
    ...(tokenSessionId !== undefined ? { tokenSessionId } : {}),
    ...(client !== undefined ? { clientSessionId: client } : {}),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Know Before You Go
// ─────────────────────────────────────────────────────────────────────────────

/** The caller's newest record of a kind, if any. */
function newestRecord(ctx: QueryCtx, profileId: Id<'profiles'>, kind: 'terms' | 'questions') {
  return ctx.db
    .query('consentRecords')
    .withIndex('by_profile', (q) => q.eq('profileId', profileId).eq('kind', kind))
    .order('desc')
    .first();
}

/**
 * *Continue* on board 10.9: all seven answered (D296). The record — which version, when, the season
 * current at that instant — and the profile's two fields, then the IP (and the caller's Clerk address
 * when neither the token nor the profile had one: `fillRecordEmail`). The answers themselves are not
 * an argument: the client holds them, and a wrong pick has no field anywhere.
 *
 * The account must be set up (a canceled deletion's emptied row is re-introduced first:
 * `account_required`), and the terms come first: the questions are answered under the current
 * terms, by a named person. The call carries the client's terms claim, as the reading and the
 * acceptance do, because which refusal helps depends on it. A profile that hasn't accepted the
 * server's terms, from a client whose bundled terms are the server's too, is told `terms_first` —
 * its gate routes by the same version, so only a profile it hasn't caught up with yet sends it
 * here. From a client whose bundled terms aren't the server's, it is `client_outdated`: an older
 * build whose bundled version matches the profile's stored (now old) acceptance routes itself to
 * the questions, and `terms_first` would only send it back to terms it can't open — the update
 * screen is the way on. Any published version of the questions is taken, and the record names the
 * one answered (`client_outdated` for words nobody published).
 *
 * **One completion per asking.** When the questions aren't due — by `knowBeforeYouGoDue`, the season
 * rule the gate routes by, read here off the same profile and watch — the call returns the newest
 * completion's season and writes nothing: a double tap, a retry after a lost answer, a second tab,
 * or a stale screen never seals a second record. The answer says `repeat: true` then, so a client
 * counts the completion once (the acceptance's repeat says the same).
 */
export const completeKnowBeforeYouGo = mutation({
  args: {
    version: v.string(),
    hash: v.string(),
    /** The client's bundled terms, as `openTerms` takes them: which refusal helps depends on it. */
    termsVersion: v.string(),
    termsHash: v.string(),
    surface: consentSurface,
    userAgent: v.optional(v.string()),
    clientSessionId: v.optional(v.string()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    season: string | null;
    /** `true` when this call recorded nothing: the questions weren't due. */
    repeat: boolean;
  }> => {
    const profile = await requireContributor(ctx);
    // A canceled deletion's emptied row holds the scrubbed placeholder, not a person to attest.
    if (needsProfileSetup(profile)) refuse('account_required');
    if (profile.termsVersion !== TERMS.version) {
      // Current words, an acceptance not yet seen: the terms. Old words: an update, never a loop.
      refuse(
        isCurrentTerms({ version: args.termsVersion, hash: args.termsHash })
          ? 'terms_first'
          : 'client_outdated',
      );
    }
    // Any published version: an older build's words count, and are the ones recorded.
    if (!isPublishedKnowBeforeYouGo({ version: args.version, hash: args.hash })) {
      refuse('client_outdated');
    }
    const watch = await newestWatch(ctx);
    const due = knowBeforeYouGoDue(
      profile.knowBeforeYouGoAt,
      watch === null ? null : { openedAt: watch.openedAt },
    );
    if (due === null) {
      const last = await newestRecord(ctx, profile._id, 'questions');
      return { season: last?.season ?? null, repeat: true };
    }

    const now = Date.now();
    const identity = await requireIdentity(ctx);
    const season = watch?.season ?? null;
    const email = identity.email ?? profile.email;
    const userAgent = reported(args.userAgent);
    const recordId = await ctx.db.insert('consentRecords', {
      kind: 'questions',
      profileId: profile._id,
      clerkUserId: profile.clerkUserId,
      identity: {
        fullName: profile.displayName,
        ...(email !== undefined ? { email } : {}),
        dateOfBirth: profile.dateOfBirth,
      },
      // The words this skater answered — checked against the ledger above, so never a client's guess.
      version: args.version,
      contentHash: args.hash,
      context: profile.knowBeforeYouGoAt === undefined ? 'first_run' : 'season',
      recordedAt: now,
      season,
      surface: { value: args.surface, source: 'client_reported' },
      ...(userAgent !== undefined ? { userAgent } : {}),
      ipStatus: 'pending',
    });
    await ctx.db.patch(profile._id, {
      knowBeforeYouGoAt: now,
      knowBeforeYouGoVersion: args.version,
    });
    await scheduleIp(ctx, recordId, identity, args.clientSessionId);
    // Neither the token nor the mirror had an address: Clerk is asked once, after the commit, as the
    // terms copy asks for its record — or `recordsByEmail` could never find this one once deletion
    // severs its account links.
    if (email === undefined) {
      await ctx.scheduler.runAfter(0, internal.consent.fillRecordEmail, {
        recordId,
        clerkUserId: profile.clerkUserId,
      });
    }
    return { season, repeat: false };
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// Home and Profile
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A welcome step finished, saved or skipped (boards 10.10–10.12): Home → Profile → done. A `from`
 * that isn't the current step is a no-op, so a repeated tap or a stale tab can't skip one.
 */
export const advanceWelcome = mutation({
  args: { from: welcomeStep },
  handler: async (ctx, { from }): Promise<{ welcomeStep: 'home' | 'profile' | null }> => {
    const profile = await requireContributor(ctx);
    if (profile.welcomeStep !== from) return { welcomeStep: profile.welcomeStep ?? null };
    const next = from === 'home' ? ('profile' as const) : undefined;
    await ctx.db.patch(profile._id, { welcomeStep: next });
    return { welcomeStep: next ?? null };
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// The receipt and the emailed copy
// ─────────────────────────────────────────────────────────────────────────────

/** What board 10.5 knows about the copy: `ReceiptCopy` in core. */
export type ReceiptCopyState = 'pending' | 'sent' | 'not_sent';

/**
 * The receipt's line (board 10.5) for the caller's newest acceptance: where the copy went, and
 * whether it did — `accepted` and `unknown` read `sent` (it may have gone; never claim it didn't),
 * `rejected` reads `not_sent`. No times: the stamps are evidence, not interface (D295). `null` before
 * any acceptance.
 */
export const latestTermsReceipt = query({
  args: {},
  handler: async (ctx): Promise<{ email: string | null; copy: ReceiptCopyState } | null> => {
    const profile = await getCurrentProfile(ctx);
    if (profile === null) return null;
    const record = await newestRecord(ctx, profile._id, 'terms');
    if (record === null) return null;
    const status = record.copyEmail?.status ?? 'rejected';
    return {
      email: record.identity.email ?? null,
      copy: status === 'pending' ? 'pending' : status === 'rejected' ? 'not_sent' : 'sent',
    };
  },
});

/** The copy's subject (B08: the library's words). */
export const TERMS_COPY_SUBJECT = 'Your copy of the Gli Terms of Use';

const termsRun = v.union(
  v.object({ kind: v.literal('p'), text: v.string() }),
  v.object({ kind: v.literal('list'), items: v.array(v.string()) }),
);

/**
 * The emailed copy as the acceptance fixes it: the accepted words (version and numbered sections),
 * when, and the skater's zone for the stamp. The send renders it (B08, `@skating/email`'s
 * `termsCopyEmail`); the words never come from the current `TERMS`. The old shape, a rendered
 * `{subject, html, text}`, is still taken, so a copy queued before the deploy still goes.
 */
const termsCopy = v.union(
  v.object({
    version: v.string(),
    acceptedAt: v.number(),
    timeZone: v.optional(v.string()),
    sections: v.array(v.object({ num: v.string(), title: v.string(), runs: v.array(termsRun) })),
  }),
  v.object({ subject: v.string(), html: v.string(), text: v.string() }),
);

/** The copy of `terms` as the acceptance hands it to the send: the words, fixed now. */
export function termsCopyOf(
  terms: TermsDocument,
  acceptedAt: number,
  timeZone?: string,
): {
  version: string;
  acceptedAt: number;
  timeZone?: string;
  sections: ReturnType<typeof termsEmailSections>;
} {
  return {
    version: terms.version,
    acceptedAt,
    ...(timeZone !== undefined ? { timeZone } : {}),
    sections: termsEmailSections(terms),
  };
}

/** The copy's email content, as the send renders it: the stamp in the skater's zone. */
export function termsCopyEmail(
  copy: ReturnType<typeof termsCopyOf>,
  answerable: boolean,
): ReturnType<typeof termsCopyContent> {
  return termsCopyContent({
    stamp: hudStamp(copy.acceptedAt, recipientZone(copy.timeZone)),
    version: copy.version,
    sections: copy.sections,
    answerable,
  });
}

/** What the copy's send needs off its record: the address, and whether it's still owed. */
export const copyTarget = internalQuery({
  args: { recordId: v.id('consentRecords') },
  handler: async (ctx, { recordId }) => {
    const record = await ctx.db.get(recordId);
    if (record === null || record.copyEmail?.status !== 'pending') return null;
    return { email: record.identity.email ?? null, profileId: record.profileId ?? null };
  },
});

/**
 * **The emailed copy** (R8), scheduled by the acceptance with the copy already rendered (`copy`): the
 * words are the ones accepted, fixed at the acceptance, so a deployment that changes `TERMS` while
 * the job waits can't put other words under "the Terms of Use you accepted". This never renders the
 * current terms. The address from the record, else the caller's Clerk account (filled onto the record
 * once); the email under the record id as Resend's idempotency key, so a repeat within Resend's 24
 * hours sends nothing again; then the outcome, filled once. No address — Clerk has none, or couldn't
 * be asked — is `rejected`: definitely not sent. Never throws.
 */
export const sendTermsCopy = internalAction({
  args: { recordId: v.id('consentRecords'), clerkUserId: v.string(), copy: termsCopy },
  handler: async (ctx, { recordId, clerkUserId, copy }): Promise<void> => {
    try {
      const target = await ctx.runQuery(internal.consent.copyTarget, { recordId });
      if (target === null) return;
      let to = target.email;
      let found: string | undefined;
      if (to === null) {
        const lookup = await clerkEmailLookup(clerkUserId);
        if (lookup.kind !== 'found') {
          await ctx.runMutation(internal.consent.setCopyOutcome, { recordId, status: 'rejected' });
          return;
        }
        to = lookup.email;
        found = lookup.email;
      }
      if ('html' in copy) {
        // A copy rendered before B08's deploy: sent as it was rendered, with no REF.
        const outcome = await sendEmailOutcome({
          to,
          ...copy,
          context: 'terms copy',
          idempotencyKey: recordId,
          meter: ctx,
        });
        await ctx.runMutation(internal.consent.setCopyOutcome, {
          recordId,
          status: outcome.kind,
          ...(found !== undefined ? { email: found } : {}),
        });
        return;
      }
      // Replies go to support when email in is on, so the footer's "reply to this email" is true. On
      // means the support reply's rule (`answersComeBackIn`): an address that isn't one reads as off.
      const support = answersComeBackIn() ? supportInboundAddress() : '';
      const refCode = mintRefCode();
      const outcome = await sendHud(termsCopyEmail(copy, support !== ''), {
        to,
        ...(support !== '' ? { replyTo: support } : {}),
        context: 'terms copy',
        idempotencyKey: recordId,
        refCode,
        kind: 'terms',
        meter: ctx,
      });
      await ctx.runMutation(internal.consent.setCopyOutcome, {
        recordId,
        status: outcome.kind,
        ...(found !== undefined ? { email: found } : {}),
        sent: { refCode, ...sentOutcomeOf(outcome) },
      });
    } catch (err) {
      console.error(`consent: the terms copy for ${recordId} threw`, err);
    }
  },
});

/**
 * The copy's outcome, filled once from `pending` (and the address the send found, if the record had
 * none). A record already settled, or gone, is left alone.
 */
export const setCopyOutcome = internalMutation({
  args: {
    recordId: v.id('consentRecords'),
    status: copyEmailStatus,
    email: v.optional(v.string()),
    // The send's log row (B08): its REF and what Resend said. Absent for a copy queued before it.
    sent: v.optional(sentSend),
  },
  handler: async (ctx, { recordId, status, email, sent }): Promise<void> => {
    const record = await ctx.db.get(recordId);
    if (record === null || record.copyEmail?.status !== 'pending' || status === 'pending') return;
    if (sent !== undefined) {
      await recordSentEmail(ctx, {
        kind: 'terms',
        ...sent,
        ...(record.profileId !== undefined ? { profileId: record.profileId } : {}),
        sentAt: Date.now(),
      });
    }
    const fillEmail = email !== undefined && record.identity.email === undefined;
    await ctx.db.patch(recordId, {
      copyEmail: { status, at: Date.now() },
      ...(fillEmail ? { identity: { ...record.identity, email } } : {}),
    });
  },
});

/**
 * **A completion's missing address** (Greptile on #180), scheduled by `completeKnowBeforeYouGo` when
 * neither the token nor the profile's mirror carried one: the caller's Clerk address, filled onto the
 * record once by `setRecordEmail`. Without it a questions record whose token lacked the claim would
 * hold no email, and once deletion severs the account links `recordsByEmail` is the only way to it.
 * Clerk having no address, or no answer (no key, an error), leaves the record as it is. Never throws.
 *
 * The profile's mirror is left alone: it has three writers ordered by Clerk's `updated_at`
 * (`MirrorClaims` in `profiles.ts`), and a lookup carries no such stamp, so its answer written there
 * could land after a webhook that changed the address and put the old one back. A record's address is
 * the attested one at that moment, so it is the record that is filled.
 */
export const fillRecordEmail = internalAction({
  args: { recordId: v.id('consentRecords'), clerkUserId: v.string() },
  handler: async (ctx, { recordId, clerkUserId }): Promise<void> => {
    try {
      const lookup = await clerkEmailLookup(clerkUserId);
      if (lookup.kind !== 'found') return;
      await ctx.runMutation(internal.consent.setRecordEmail, { recordId, email: lookup.email });
    } catch (err) {
      console.error(`consent: the address lookup for ${recordId} threw`, err);
    }
  },
});

/** The address a record lacked, filled once. A record that has one, or is gone, is left alone. */
export const setRecordEmail = internalMutation({
  args: { recordId: v.id('consentRecords'), email: v.string() },
  handler: async (ctx, { recordId, email }): Promise<void> => {
    const record = await ctx.db.get(recordId);
    if (record === null || record.identity.email !== undefined) return;
    await ctx.db.patch(recordId, { identity: { ...record.identity, email } });
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// The IP
// ─────────────────────────────────────────────────────────────────────────────

/**
 * **The record's IP** (R4), scheduled by every record's write: the caller's Clerk session's
 * latest-activity IP (`lib/clerkSessions`), then `setIp`. Never throws, never retries: a record
 * without an IP says why.
 */
export const captureIp = internalAction({
  args: {
    recordId: v.id('consentRecords'),
    clerkUserId: v.string(),
    tokenSessionId: v.optional(v.string()),
    clientSessionId: v.optional(v.string()),
  },
  handler: async (ctx, { recordId, ...who }): Promise<void> => {
    try {
      const found = await sessionIpFor(who);
      await ctx.runMutation(
        internal.consent.setIp,
        found.kind === 'captured'
          ? { recordId, address: found.address, match: found.match }
          : { recordId, unavailable: found.reason },
      );
    } catch (err) {
      console.error(`consent: the IP capture for ${recordId} threw`, err);
    }
  },
});

/** The IP, or why there is none, filled once from `pending`. */
export const setIp = internalMutation({
  args: {
    recordId: v.id('consentRecords'),
    address: v.optional(v.string()),
    match: v.optional(ipMatch),
    unavailable: v.optional(ipUnavailableReason),
  },
  handler: async (ctx, { recordId, address, match, unavailable }): Promise<void> => {
    const record = await ctx.db.get(recordId);
    if (record === null || record.ipStatus !== 'pending') return;
    if (address !== undefined && match !== undefined) {
      await ctx.db.patch(recordId, {
        ipStatus: 'captured',
        ip: { address, source: 'clerk_session_activity', match, fetchedAt: Date.now() },
      });
      return;
    }
    await ctx.db.patch(recordId, {
      ipStatus: 'unavailable',
      ipUnavailable: unavailable ?? 'error',
    });
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// Retention
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Where a pass of the two consent crons stands to its run: the cron's own tick (no `tickAt`) reports
 * to the dispatcher (`cronReport`); a continuation (`tickAt`, the first pass's clock) adds its counts
 * to that tick's run (`cronRuns.addToTickRun`, `passes` + 1), opening it if the tick wrote none.
 */
async function reportConsentPass(
  ctx: MutationCtx,
  job: 'prune terms readings' | 'purge due consent records',
  tickAt: number | undefined,
  counts: Readonly<Record<string, number>>,
  extra: Omit<CronReport, 'worked' | 'counts'> = {},
): Promise<CronReport> {
  const report = cronReportOf(PRIVACY_COUNTS[job], counts, extra);
  if (tickAt !== undefined) {
    await addToTickRun(
      ctx,
      job,
      tickAt,
      { ...(report.counts ?? {}), passes: 1 },
      extra.outcome === 'failed' && extra.detail !== undefined ? { failure: extra.detail } : {},
    );
  }
  return report;
}

/**
 * Why the purge stopped for a person: a whole page of due records, none of which checked out. Shown
 * on its run as is, so in plain words.
 */
export const PURGE_STOPPED =
  'A whole page of due records didn’t check out, so it stopped for a person';

/**
 * The daily prune of readings that never became an acceptance: opened more than 30 days ago. Bounded
 * by `CONSENT_SWEEP_PAGE`; a full page schedules the next pass at once, which adds to this run.
 */
export const pruneReadings = internalMutation({
  args: {
    /** A continuation: the run it adds to (its first pass's clock). */
    tickAt: v.optional(v.number()),
  },
  handler: async (ctx, { tickAt }): Promise<{ deleted: number; cronReport: CronReport }> => {
    const now = Date.now();
    const cutoff = now - READING_TTL_MS;
    const rows = await ctx.db
      .query('termsReadings')
      .withIndex('by_opened', (q) => q.lt('openedAt', cutoff))
      .take(CONSENT_SWEEP_PAGE);
    for (const row of rows) await ctx.db.delete(row._id);
    if (rows.length >= CONSENT_SWEEP_PAGE) {
      await ctx.scheduler.runAfter(0, internal.consent.pruneReadings, { tickAt: tickAt ?? now });
    }
    const cronReport = await reportConsentPass(ctx, 'prune terms readings', tickAt, {
      deleted: rows.length,
    });
    return { deleted: rows.length, cronReport };
  },
});

/**
 * **The six years' end** (D297): the daily purge of severed records whose `purgeAt` has come. The only
 * delete of a record.
 *
 * ⚠ `by_purge` is an index on an optional field, and not sparse: every live record sits in it with
 * `undefined`, which sorts before every number. A bare `lte('purgeAt', now)` would match — and delete —
 * every record of every living account. The range starts at `gte('purgeAt', 1)`, and each row is
 * checked again before it goes: two guards for the one job whose failure is evidence lost for good.
 *
 * A full page whose every row failed the check stops the purge for a person: its run is marked failed
 * with {@link PURGE_STOPPED}, so Health says so rather than the page waiting quietly.
 */
export const purgeDue = internalMutation({
  args: {
    /** A continuation: the run it adds to (its first pass's clock). */
    tickAt: v.optional(v.number()),
  },
  handler: async (ctx, { tickAt }): Promise<{ deleted: number; cronReport: CronReport }> => {
    const now = Date.now();
    const rows = await ctx.db
      .query('consentRecords')
      .withIndex('by_purge', (q) => q.gte('purgeAt', 1).lte('purgeAt', now))
      .take(CONSENT_SWEEP_PAGE);
    let deleted = 0;
    for (const record of rows) {
      if (record.purgeAt === undefined || record.purgeAt > now || record.severedAt === undefined) {
        continue;
      }
      await ctx.db.delete(record._id);
      deleted++;
    }
    const full = rows.length >= CONSENT_SWEEP_PAGE;
    // Again at once only when a full page made progress: a page the re-check skipped whole would
    // otherwise re-read itself in a loop that never ends. Whatever it skipped waits for a person.
    if (full && deleted > 0) {
      await ctx.scheduler.runAfter(0, internal.consent.purgeDue, { tickAt: tickAt ?? now });
    }
    const stopped = full && deleted === 0;
    if (stopped) console.error(`consent.purgeDue: ${PURGE_STOPPED}`);
    const cronReport = await reportConsentPass(
      ctx,
      'purge due consent records',
      tickAt,
      { deleted, skipped: rows.length - deleted },
      stopped ? { outcome: 'failed', detail: PURGE_STOPPED } : {},
    );
    return { deleted, cronReport };
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// The evidence lookups (CLI only: nothing on any screen reads them)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * An account's records, newest first — `pnpm exec convex run consent:recordsFor '{"profileId": …}'`.
 * Past the cap it is the newest `LOOKUP_CAP` that come back: the index orders by kind before time, so
 * each kind is read from its newest end and the two are merged, never the oldest of either.
 */
export const recordsFor = internalQuery({
  args: { profileId: v.id('profiles') },
  handler: async (ctx, { profileId }) => {
    const rows: Doc<'consentRecords'>[] = [];
    for (const kind of ['terms', 'questions'] as const) {
      rows.push(
        ...(await ctx.db
          .query('consentRecords')
          .withIndex('by_profile', (q) => q.eq('profileId', profileId).eq('kind', kind))
          .order('desc')
          .take(LOOKUP_CAP)),
      );
    }
    return rows.sort((a, b) => b.recordedAt - a.recordedAt).slice(0, LOOKUP_CAP);
  },
});

/**
 * The records made under an email, newest first — how a severed record is found once its account is
 * gone. Exact match on the address as it was attested, and on its lowercase form.
 */
export const recordsByEmail = internalQuery({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    const forms = [...new Set([email.trim(), email.trim().toLowerCase()])];
    const rows: Doc<'consentRecords'>[] = [];
    for (const form of forms) {
      rows.push(
        ...(await ctx.db
          .query('consentRecords')
          .withIndex('by_email', (q) => q.eq('identity.email', form))
          // Newest end first (an index orders equal keys by creation): past the cap, the newest.
          .order('desc')
          .take(LOOKUP_CAP)),
      );
    }
    return rows.sort((a, b) => b.recordedAt - a.recordedAt).slice(0, LOOKUP_CAP);
  },
});
