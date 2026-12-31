/**
 * The transports (A08 PR 3 / D167, D174): after the flush lands `notifications` rows, this sends each
 * one onward — a push to every registered device, and an email for the types worth one — and stamps
 * the row so a retried batch never sends twice.
 *
 * ## Shape
 *
 * `flushNotificationQueue` schedules `deliverBatch` with the ids it just inserted. The action loads
 * everything it needs in **one** internal query (`loadForDelivery`: the recipient's channel switches,
 * their live push tokens, their email, and the row resolved to a sentence through the same resolver
 * the inbox uses), does the network calls, and stamps each channel as soon as its sends are done —
 * the push stamps land before the email pass begins, so nothing that fails later can un-stamp them.
 * Actions can't read the database directly, and splitting the reads per row would be the N+1 the
 * inbox avoided.
 *
 * **The email pass** (B08 §5) reads one more thing, only for the rows due an email: what the email
 * shows beyond the sentence (`loadEmailDetails`, a few rows a query — a digest's reports are the
 * costly read). Each email is a HUD email (`lib/notificationEmail` → `lib/hudMail.sendHud`) with a
 * REF of its own, and every send is filed in the send log (`sentEmails`) with the email stamps, in
 * one mutation. `emailedAt` is stamped only when Resend accepted the email.
 *
 * ## What decides whether a row goes anywhere
 *
 * The inbox row already exists — that is the product (D167). Beyond it: `channelPrefs.push`, at
 * least one enabled token, a type that pushes (core's `NOTIFICATION_PUSHES`) and a row the flush didn't
 * mark `quiet` (a favorite's thin ice report, for someone who hasn't asked for those, D502) ⇒ push; `channelPrefs.email` and the type in `NOTIFICATION_EMAIL_ELIGIBLE`
 * and an address on file ⇒ email. A row that qualifies for neither is simply done. The per-type
 * toggle was applied before the row existed (at enqueue and again at flush), so it isn't re-read here.
 *
 * ## Failure posture
 *
 * Never throws past a single row. The transports log and move on (`lib/expoPush`, `lib/resend`
 * both never throw), a dead token is disabled from the ticket or the receipt, and the only thing a
 * crashed batch costs is one delivery attempt — the row is still in the inbox, and the stamps say
 * exactly which channels it reached.
 */

import {
  type CronReportLine,
  describeNotification,
  effectiveChannelPrefs,
  mintRefCode,
  NOTIFICATION_EMAIL_ELIGIBLE,
  NOTIFICATION_RECEIPT_DELAY_MS,
  NOTIFICATIONS_FLUSH_JOB,
  NOTIFICATIONS_RETRY_JOB,
  type NotificationView,
  notificationPushes,
  receiptsOwedUntil,
  SENT_EMAIL_KINDS,
  SENT_EMAIL_OUTCOMES,
  type SentEmailKind,
  SKATE_INVITE_PUSH,
  type Units,
  unitsOf,
} from '@skating/core';
import { type Infer, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  type ActionCtx,
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
} from './_generated/server';
import { reportToRun } from './cronRunReports';
import { canReceiveNotifications } from './lib/auth';
import { clerkEmailForSubject } from './lib/clerkEmail';
import {
  type ExpoPushMessage,
  expoErrorKind,
  getExpoPushReceipts,
  isDeviceNotRegistered,
  sendExpoPush,
} from './lib/expoPush';
import { recipientZone, sendHud } from './lib/hudMail';
import {
  notificationEmailContent,
  notificationSettingsUrl,
  webPathForTarget,
} from './lib/notificationEmail';
import {
  DetailLoader,
  DIGEST_EMAIL_READ_BUDGET,
  type NotificationEmailDetail,
  resolveEmailDetail,
} from './lib/notificationEmailDetail';
import { DIGEST_TIMEZONE } from './lib/notificationQueue';
import { resolveNotifications } from './lib/notificationResolve';
import { profileEmailFields } from './lib/profileEmail';
import { loadBlockedAuthorIds } from './lib/reportVisibility';
import { isSeedProfile } from './lib/seedPeople';
import { recordSentEmail, sentOutcomeOf } from './lib/sentEmails';
import { literals } from './lib/validators';

/** iOS caps a collapse id at 64 bytes; the coalesce key is longer, so it's hashed down. */
const COLLAPSE_ID_MAX = 64;

/** One row, with everything the transports need to send it. */
interface Deliverable {
  notificationId: Id<'notifications'>;
  userId: Id<'profiles'>;
  clerkUserId: string;
  view: NotificationView;
  /** The recipient's zone, so a server-composed sentence with a time in it reads in their clock. */
  timeZone: string;
  /** And their units, for the push and the email both (D608). */
  units: Units;
  collapseKey: string;
  push: { tokenId: Id<'pushTokens'>; token: string; platform: 'ios' | 'android' }[] | null;
  email: { to: string | null; unsubscribeSecret: string | null } | null;
}

/**
 * Everything `deliverBatch` needs, in one read. A row already stamped for a channel comes back with
 * that channel `null`, which is the idempotency: a batch that ran twice sends nothing twice.
 *
 * Grouped by recipient: a batch is many rows over few people (that's what coalescing is for), so the
 * profile, the block set and the token list are read once per person, and each person's rows go
 * through the resolver in **one** call — its per-call memo is what keeps thirty rows about one lake
 * at one body read, and calling it per row would have thrown that away.
 *
 * Eligibility is re-read here, as it is at the flush: a row is delivered seconds after it is
 * inserted, but "seconds" is long enough to request deletion in, and the Clerk fallback below would
 * otherwise re-cache the address that request just wiped.
 */
export const loadForDelivery = internalQuery({
  args: { notificationIds: v.array(v.id('notifications')) },
  handler: async (ctx, { notificationIds }): Promise<Deliverable[]> => {
    const now = Date.now();
    const byUser = new Map<Id<'profiles'>, Doc<'notifications'>[]>();
    for (const id of notificationIds) {
      const row = await ctx.db.get(id);
      if (!row) continue;
      const rows = byUser.get(row.userId);
      if (rows) rows.push(row);
      else byUser.set(row.userId, [row]);
    }

    const out: Deliverable[] = [];
    for (const [userId, rows] of byUser) {
      const profile = await ctx.db.get(userId);
      // A fake person from the dev seed is never pushed or mailed, whatever their toggles say (D287).
      if (!profile || !canReceiveNotifications(profile) || isSeedProfile(profile)) continue;
      const channels = effectiveChannelPrefs(profile.channelPrefs);
      const blocked = await loadBlockedAuthorIds(ctx, userId);
      // The resolver drops a row whose actors are all blocked — nothing to say, nothing to send.
      const views = await resolveNotifications(ctx, rows, blocked, now);
      const viewById = new Map(views.map((view) => [view.id, view] as const));

      let tokens: NonNullable<Deliverable['push']> | null = null;
      if (channels.push) {
        const live = await ctx.db
          .query('pushTokens')
          .withIndex('by_user', (q) => q.eq('userId', userId))
          .collect();
        tokens = live
          .filter((t) => t.disabledAt === undefined)
          .map((t) => ({ tokenId: t._id, token: t.token, platform: t.platform }));
      }

      for (const row of rows) {
        const view = viewById.get(row._id);
        if (!view) continue;
        // An in-app-only type never rings a phone (D432): a property of the type in core's
        // registry, read here, the one push sender — never decided by the code that wrote the row.
        // A `quiet` row is in the bell only (D502), as the flush settled it.
        const payload = row.payload as { coalesceKey?: string; quiet?: boolean } | null;
        const push =
          tokens &&
          row.pushedAt === undefined &&
          notificationPushes(row.type) &&
          payload?.quiet !== true
            ? tokens
            : null;
        const email =
          channels.email && row.emailedAt === undefined && NOTIFICATION_EMAIL_ELIGIBLE.has(row.type)
            ? {
                to: profile.email ?? null,
                unsubscribeSecret: profile.emailUnsubscribeSecret ?? null,
              }
            : null;
        out.push({
          notificationId: row._id,
          userId,
          clerkUserId: profile.clerkUserId,
          view,
          timeZone: profile.timezone ?? DIGEST_TIMEZONE,
          units: unitsOf(profile),
          collapseKey: payload?.coalesceKey ?? `${userId}:${row.type}`,
          push,
          email,
        });
      }
    }
    return out;
  },
});

/**
 * Rows per {@link loadEmailDetails} call. A digest's detail reads up to a few dozen reports and
 * their authors (`lib/notificationEmailDetail`'s caps); a whole batch of digests in one query would
 * pass a transaction's index-range limit, so the action asks for the detail this many rows at a time.
 */
export const EMAIL_DETAIL_CHUNK = 10;
/** The reads one detail query's digests share (a full chunk's, each at its own budget). */
const EMAIL_DETAIL_READ_BUDGET = EMAIL_DETAIL_CHUNK * DIGEST_EMAIL_READ_BUDGET;
/**
 * Reads of one digest on its own, at most, past the shared one: each reads ten shares' worth of
 * lakes, so this is far past any digest's lakes — a backstop, not a limit a real digest meets.
 */
export const DIGEST_EMAIL_PASSES = 20;

/**
 * **What each due email shows beyond the sentence** (B08 §5), for up to {@link EMAIL_DETAIL_CHUNK}
 * rows: the digest's reports, a bounty's posting time and the reader's last look, the answering
 * report, the recorded skate. Its own query rather than part of {@link loadForDelivery}, which reads
 * the whole batch at once for the push: the detail is the costly read, and only the rows due an
 * email pay it. The row is re-resolved here through the same resolver, under the reader's block set
 * as it stands now. A row that is gone, or whose recipient can't be mailed, comes back `null`.
 */
export const loadEmailDetails = internalQuery({
  args: {
    notificationIds: v.array(v.id('notifications')),
    /** A digest's first lake to read, for one read again (`unreadFrom` from the read before). */
    digestFrom: v.optional(v.number()),
  },
  handler: async (
    ctx,
    { notificationIds, digestFrom },
  ): Promise<
    Array<{ notificationId: Id<'notifications'>; detail: NotificationEmailDetail | null }>
  > => {
    const now = Date.now();
    const load = new DetailLoader(ctx);
    const blockedBy = new Map<Id<'profiles'>, ReadonlySet<string>>();
    // One budget for the query's digests, split evenly: a digest read alone has all of it.
    const ids = notificationIds.slice(0, EMAIL_DETAIL_CHUNK);
    const digestBudget = Math.floor(EMAIL_DETAIL_READ_BUDGET / Math.max(1, ids.length));
    const out: Array<{
      notificationId: Id<'notifications'>;
      detail: NotificationEmailDetail | null;
    }> = [];
    for (const notificationId of ids) {
      const row = await ctx.db.get(notificationId);
      const profile = row ? await load.get('profiles', row.userId) : null;
      if (!row || !profile || !canReceiveNotifications(profile)) {
        out.push({ notificationId, detail: null });
        continue;
      }
      let blocked = blockedBy.get(row.userId);
      if (!blocked) {
        blocked = await loadBlockedAuthorIds(ctx, row.userId);
        blockedBy.set(row.userId, blocked);
      }
      const [view] = await resolveNotifications(ctx, [row], blocked, now);
      out.push({
        notificationId,
        detail: view
          ? await resolveEmailDetail(load, row, view, blocked, now, digestBudget, digestFrom ?? 0)
          : null,
      });
    }
    return out;
  },
});

// ── What a batch and a receipt check tell their run (D387, N4 (b)) ────────────────────

/** The run a batch or a receipt check reports to: its tick's run, by the run's own start. */
const runValidator = v.object({
  job: v.union(v.literal(NOTIFICATIONS_FLUSH_JOB), v.literal(NOTIFICATIONS_RETRY_JOB)),
  tickAt: v.number(),
});

/**
 * **What a batch or a receipt check adds to its run** (N2: counts and kinds, never a person): its
 * counts (core's `NOTIFICATION_DELIVERY_KEYS`), its lines, and its change to what the run still owes
 * — `-1` for itself, `+1` with `owedUntil` for a receipt check it scheduled.
 */
const recordValidator = v.object({
  run: runValidator,
  counts: v.record(v.string(), v.number()),
  lines: v.array(
    v.object({
      kind: v.union(v.literal('line'), v.literal('warn'), v.literal('fail'), v.literal('stage')),
      text: v.string(),
      loggedAt: v.number(),
    }),
  ),
  owed: v.number(),
  owedUntil: v.optional(v.number()),
});
type DeliveryRecord = Infer<typeof recordValidator>;

/** The line a run gets when a batch or a receipt check reports after the run stopped waiting on it. */
export { LATE_REPORT_LINE } from './lib/foldLanes';

/**
 * **A batch's or a receipt check's report for its tick's run** — the one place delivery writes the
 * record. Since D407 it writes only a report of its own (`cronRunReports.reportToRun`): every batch
 * and check of a tick used to patch the same run row, read the run's last line to append after it
 * and patch the same `delivery` day row, so they conflicted (a local storm of 50 gave up 6 records
 * past Convex's retries, Ma209). Notifications' delivery fold adds the reports, about a second later,
 * by the rules the record had: found by the run's own start, the run's clock left as the tick's, the
 * day given the same counts only when the run took them, and **a report that lands after its run
 * stopped waiting** taking one `unreported` back instead of its `-1` owed, with a line saying so —
 * `owed + unreported` is always the work still out. A report for a run never written is dropped at
 * the fold. Returns whether the report was written.
 */
export async function recordToRun(ctx: MutationCtx, rec: DeliveryRecord): Promise<boolean> {
  return await reportToRun(ctx, {
    job: rec.run.job,
    tickAt: rec.run.tickAt,
    counts: rec.counts,
    lines: rec.lines,
    owed: rec.owed,
    ...(rec.owedUntil !== undefined ? { owedUntil: rec.owedUntil } : {}),
  });
}

/** The record as its own mutation: for a batch or a check with no other write to ride. */
export const recordDelivery = internalMutation({
  args: recordValidator,
  returns: v.boolean(),
  handler: (ctx, rec) => recordToRun(ctx, rec),
});

/** How many times a record lost to write conflicts is tried again, and the first wait between. */
export const RECORD_ATTEMPTS = 4;
const RECORD_BACKOFF_MS = 250;

/** A Convex write-conflict failure (it did not commit, so trying again counts nothing twice). */
function isWriteConflict(err: unknown): boolean {
  return /changed while this mutation was being run/.test(String(err));
}

/**
 * **The record, as its own last call from the action** — never folded into the stamps: a record that
 * rode the stamps would take them down with it if it ever lost Convex's own retries (a conflict fails
 * the whole transaction at commit, past any `try` inside it), and a re-run would send twice. Since
 * D407 a record writes only its own report and reads its fold lane's row, so a conflict is rare (the
 * fold going idle beside it). Alone, a record lost to conflicts is tried again here ({@link RECORD_ATTEMPTS}, backing off
 * with jitter: it never committed, so nothing is counted twice); any other failure, or the last, is
 * logged, and the run's `owed` then settles as `unreported`. Never thrown. Returns whether the
 * report was written (its run may still drop it at the fold, when the run was never written).
 */
export async function recordFromAction(ctx: ActionCtx, rec: DeliveryRecord): Promise<boolean> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await ctx.runMutation(internal.notificationDelivery.recordDelivery, rec);
    } catch (err) {
      if (attempt < RECORD_ATTEMPTS && isWriteConflict(err)) {
        const wait = RECORD_BACKOFF_MS * 2 ** (attempt - 1);
        await new Promise((resolve) => setTimeout(resolve, wait + Math.random() * wait));
        continue;
      }
      console.error(`notificationDelivery: could not add a report to "${rec.run.job}"'s run`, err);
      return false;
    }
  }
}

/** One email the batch handed to Resend, as its send-log row is written (B08, D443). */
const sentNotificationEmail = v.object({
  userId: v.id('profiles'),
  kind: literals(SENT_EMAIL_KINDS),
  refCode: v.string(),
  outcome: literals(SENT_EMAIL_OUTCOMES),
  resendId: v.optional(v.string()),
});

/** The notification types that are a send-log kind: the six that email. */
const SENT_KINDS: ReadonlySet<string> = new Set(SENT_EMAIL_KINDS);
const isSentEmailKind = (type: string): type is SentEmailKind => SENT_KINDS.has(type);

/**
 * Stamp what went out. `emailed` is only the rows Resend accepted; `sent` is every email the batch
 * handed to Resend, accepted or not, each filed in the send log under its REF (`lib/sentEmails`) —
 * here rather than a mutation per send, so a batch's email pass costs one write call.
 */
export const markDelivered = internalMutation({
  args: {
    pushed: v.array(v.id('notifications')),
    emailed: v.array(v.id('notifications')),
    now: v.number(),
    sent: v.optional(v.array(sentNotificationEmail)),
  },
  handler: async (ctx, { pushed, emailed, now, sent }) => {
    for (const id of pushed) {
      const row = await ctx.db.get(id);
      if (row && row.pushedAt === undefined) await ctx.db.patch(id, { pushedAt: now });
    }
    for (const id of emailed) {
      const row = await ctx.db.get(id);
      if (row && row.emailedAt === undefined) await ctx.db.patch(id, { emailedAt: now });
    }
    for (const send of sent ?? []) {
      const { userId, ...facts } = send;
      await recordSentEmail(ctx, { ...facts, profileId: userId, sentAt: now });
    }
  },
});

/**
 * A dead address: Expo said `DeviceNotRegistered` in a ticket or a receipt. `sentAt` is when the
 * send that produced the verdict went out: a token the device has re-registered since (`register`
 * refreshes `lastSeenAt` and clears `disabledAt`) is alive again by the app's own testimony, and a
 * receipt from fifteen minutes ago must not overrule it.
 */
export const disableTokens = internalMutation({
  args: { tokenIds: v.array(v.id('pushTokens')), sentAt: v.number() },
  handler: async (ctx, { tokenIds, sentAt }) => {
    const now = Date.now();
    for (const id of tokenIds) {
      const token = await ctx.db.get(id);
      if (!token || token.disabledAt !== undefined || token.lastSeenAt > sentAt) continue;
      await ctx.db.patch(id, { disabledAt: now });
    }
  },
});

/**
 * Mint the unsubscribe secret the first time a person is emailed; idempotent afterwards. Random from
 * the runtime's CSPRNG — the link it goes into is the one thing that can change a setting without
 * a sign-in, so it must not be guessable from anything public.
 *
 * Eligibility is checked again here (and in `cacheEmail`), not only in `loadForDelivery`: this runs
 * from an action, after a network call, and a deletion requested in that gap has already wiped
 * these fields — writing them back would un-scrub a ghost.
 */
export const ensureUnsubscribeSecret = internalMutation({
  args: { userId: v.id('profiles') },
  handler: async (ctx, { userId }): Promise<string | null> => {
    const profile = await ctx.db.get(userId);
    if (!profile || !canReceiveNotifications(profile)) return null;
    if (profile.emailUnsubscribeSecret) return profile.emailUnsubscribeSecret;
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    const secret = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    await ctx.db.patch(userId, { emailUnsubscribeSecret: secret });
    return secret;
  },
});

/** Cache an address looked up from Clerk, so the next send doesn't pay the call again. */
export const cacheEmail = internalMutation({
  args: { userId: v.id('profiles'), email: v.string() },
  handler: async (ctx, { userId, email }) => {
    const profile = await ctx.db.get(userId);
    if (profile && profile.email === undefined && canReceiveNotifications(profile)) {
      // The address and its match key as one (D430, `lib/profileEmail`).
      await ctx.db.patch(userId, profileEmailFields(email));
    }
  },
});

/** The web link base for emails and push payloads — unset on a fresh dev, in which case no links. */
function webAppUrl(): string {
  return (process.env.WEB_APP_URL ?? '').replace(/\/$/, '');
}

/** The one-click unsubscribe link: the Convex `.site` host, the user, the secret. */
function unsubscribeUrl(userId: Id<'profiles'>, secret: string): string {
  const site = (process.env.CONVEX_SITE_URL ?? '').replace(/\/$/, '');
  return `${site}/unsubscribe?u=${encodeURIComponent(userId)}&t=${encodeURIComponent(secret)}`;
}

/** A stable ≤64-byte collapse id from the coalesce key (FNV-1a, hex). */
function collapseId(key: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  const prefix = key.replace(/[^A-Za-z0-9:_-]/g, '').slice(0, COLLAPSE_ID_MAX - 9);
  return `${prefix}:${h.toString(16)}`.slice(0, COLLAPSE_ID_MAX);
}

/** `kind=n …` in the order first seen (`ok=4 DeviceNotRegistered=1`). */
function kindList(tally: ReadonlyMap<string, number>): string {
  return [...tally].map(([k, n]) => `${k}=${n}`).join(' ');
}

/** One more of `key` in `tally`. */
function bump(tally: Map<string, number>, key: string): void {
  tally.set(key, (tally.get(key) ?? 0) + 1);
}

/**
 * Send a batch of freshly-inserted notifications over every channel they qualify for. Scheduled by
 * the flush (and the retry); safe to run twice.
 *
 * **Its run** (D387, N4 (b)): a batch scheduled by a tick carries `run`, and at its end
 * reports what it sent — Expo's tickets, Resend's answers, dead devices — to that tick's run and day
 * (`recordToRun`, a report the delivery fold adds, D407), owing the run its receipt check in turn.
 * The record is the batch's last call, on its own (`recordFromAction`), so a record lost to a write
 * conflict never takes a stamp with it.
 */
export const deliverBatch = internalAction({
  args: { notificationIds: v.array(v.id('notifications')), run: v.optional(runValidator) },
  handler: async (ctx, { notificationIds, run }) => {
    const rows: Deliverable[] = await ctx.runQuery(internal.notificationDelivery.loadForDelivery, {
      notificationIds,
    });
    const now = Date.now();
    const base = webAppUrl();

    // ── Push ─────────────────────────────────────────────────────────────────────────────────────
    const messages: ExpoPushMessage[] = [];
    const messageOwners: { notificationId: Id<'notifications'>; tokenId: Id<'pushTokens'> }[] = [];
    for (const row of rows) {
      if (!row.push || row.push.length === 0) continue;
      try {
        const { title, detail, target } = describeNotification(row.view, {
          timeZone: row.timeZone,
          units: row.units,
          now,
          surface: 'push',
        });
        // A watch skate's invitation carries its two actions (*Add a report*, *Not now*).
        const invite = row.view.type === 'activity_detected' && row.view.credit !== undefined;
        for (const device of row.push) {
          messages.push({
            to: device.token,
            title,
            ...(detail ? { body: detail } : {}),
            data: {
              notificationId: row.notificationId,
              target,
              ...(base
                ? { url: `${base}${webPathForTarget(target, row.view) ?? '/notifications'}` }
                : {}),
            },
            collapseId: collapseId(row.collapseKey),
            channelId: 'default',
            ...(invite ? { categoryId: SKATE_INVITE_PUSH.categoryId } : {}),
            sound: 'default',
          });
          messageOwners.push({ notificationId: row.notificationId, tokenId: device.tokenId });
        }
      } catch (err) {
        // One row's sentence failing to compose (an `Intl` zone this runtime rejects, say) costs that
        // row's push, not the batch's.
        console.warn(`notificationDelivery: could not compose ${row.notificationId}`, err);
      }
    }
    const pushed = new Set<Id<'notifications'>>();
    const deadTokens = new Set<Id<'pushTokens'>>();
    const receiptsToCheck: { id: string; tokenId: Id<'pushTokens'> }[] = [];
    // Expo's tickets by kind (`ok`, or the error's code), for the run (N2: kinds, never a token).
    const tickets = new Map<string, number>();
    let pushOk = 0;
    let pushErrors = 0;
    let deadVerdicts = 0;
    if (messages.length > 0) {
      const sent = await sendExpoPush(messages);
      sent.forEach((ticket, i) => {
        const owner = messageOwners[i];
        if (!owner) return;
        if (ticket.status === 'ok') {
          pushed.add(owner.notificationId);
          receiptsToCheck.push({ id: ticket.id, tokenId: owner.tokenId });
          pushOk++;
          bump(tickets, 'ok');
        } else if (isDeviceNotRegistered(ticket)) {
          deadTokens.add(owner.tokenId);
          deadVerdicts++;
          bump(tickets, expoErrorKind(ticket));
        } else {
          // Anything else here is ours to fix, not the device's — `InvalidCredentials` is what a
          // missing FCM key looks like, and a batch that silently pushed nothing would hide it.
          // Its class, never its message, which can name the token.
          console.warn(`Expo push ticket error: ${expoErrorKind(ticket)}`);
          pushErrors++;
          bump(tickets, expoErrorKind(ticket));
        }
      });
    }
    const pushLines: CronReportLine[] = [];
    if (messages.length > 0) {
      pushLines.push({
        kind: pushErrors > 0 ? 'warn' : 'line',
        text: `push ${messages.length} ${messages.length === 1 ? 'message' : 'messages'} → expo tickets ${kindList(tickets)}`,
        loggedAt: now,
      });
    }
    if (deadTokens.size > 0) {
      pushLines.push({ kind: 'line', text: `tokens retired ${deadTokens.size}`, loggedAt: now });
    }
    const pushCounts = {
      pushMessages: messages.length,
      pushOk,
      pushErrors,
      deadTokens: deadVerdicts,
    };
    const receiptsOwed = receiptsToCheck.length > 0;
    // The batch's record, once its counts are all known.
    const recordOf = (
      emailCounts: Record<string, number>,
      emailLines: CronReportLine[],
    ): DeliveryRecord | undefined => {
      if (run === undefined) return undefined;
      const lines = [...pushLines, ...emailLines];
      return {
        run,
        counts: { ...pushCounts, ...emailCounts },
        lines:
          lines.length > 0
            ? lines
            : [
                {
                  kind: 'line',
                  text: `nothing to send for ${rows.length} inbox ${rows.length === 1 ? 'row' : 'rows'}`,
                  loggedAt: now,
                },
              ],
        // This batch reported (-1); the receipt check it schedules next is owed in its place (+1).
        owed: receiptsOwed ? 0 : -1,
        ...(receiptsOwed ? { owedUntil: receiptsOwedUntil(Date.now()) } : {}),
      };
    };
    // The push stamps go down before the email pass starts: the sends above have happened, and a
    // throw anywhere below must not leave them unstamped for a re-run to send twice.
    if (pushed.size > 0) {
      await ctx.runMutation(internal.notificationDelivery.markDelivered, {
        pushed: [...pushed],
        emailed: [],
        now,
      });
    }
    if (deadTokens.size > 0) {
      await ctx.runMutation(internal.notificationDelivery.disableTokens, {
        tokenIds: [...deadTokens],
        sentAt: now,
      });
    }

    // ── Email ────────────────────────────────────────────────────────────────────────────────────
    const emailed: Id<'notifications'>[] = [];
    // Every email handed to Resend, for its send-log row (B08): stamped with the email stamps.
    const sends: Infer<typeof sentNotificationEmail>[] = [];
    // Resend's answers by notification type (a kind): sent and failed.
    const mailSent = new Map<string, number>();
    const mailFailed = new Map<string, number>();
    // Rows due an email that had no address or no unsubscribe link, so never reached Resend.
    const mailSkipped = new Map<string, number>();
    // Rows due an email with nothing left to say by the time it was written: counted as skipped,
    // under a line of their own.
    const mailEmpty = new Map<string, number>();
    const addressCache = new Map<Id<'profiles'>, string | null>();
    const secretCache = new Map<Id<'profiles'>, string | null>();
    // What each email shows beyond the sentence (B08 §5), a few rows a query: a chunk that fails
    // costs its rows' emails, counted failed below, never the batch.
    const due = rows.filter((row) => row.email !== null);
    const details = new Map<Id<'notifications'>, NotificationEmailDetail | null>();
    for (let i = 0; i < due.length; i += EMAIL_DETAIL_CHUNK) {
      const chunk = due.slice(i, i + EMAIL_DETAIL_CHUNK).map((row) => row.notificationId);
      try {
        const got = await ctx.runQuery(internal.notificationDelivery.loadEmailDetails, {
          notificationIds: chunk,
        });
        for (const { notificationId, detail } of got) details.set(notificationId, detail);
      } catch (err) {
        console.warn('notificationDelivery: could not read the email details for a chunk', err);
      }
    }
    // A digest that listed nothing before its share of the reads ran out is read again on its own
    // (the whole query's budget), from the first lake it never read, until it lists one or has read
    // every lake. Rare: only a digest with nothing to show so far pays for it.
    for (const row of due) {
      let detail = details.get(row.notificationId);
      for (let pass = 0; pass < DIGEST_EMAIL_PASSES; pass++) {
        if (detail?.type !== 'nearby_report_digest' || detail.unreadFrom === undefined) break;
        try {
          const [alone] = await ctx.runQuery(internal.notificationDelivery.loadEmailDetails, {
            notificationIds: [row.notificationId],
            digestFrom: detail.unreadFrom,
          });
          const next = alone?.detail ?? null;
          // Never backwards: a later read that starts no further on can't loop.
          if (
            next?.type === 'nearby_report_digest' &&
            next.unreadFrom !== undefined &&
            next.unreadFrom <= detail.unreadFrom
          ) {
            break;
          }
          detail = next;
          details.set(row.notificationId, detail);
        } catch (err) {
          console.warn('notificationDelivery: could not read a digest again on its own', err);
          break;
        }
      }
    }
    for (const row of due) {
      if (!row.email) continue;
      try {
        if (!details.has(row.notificationId)) {
          // Its chunk's read failed: nothing to say it with.
          bump(mailFailed, row.view.type);
          continue;
        }
        let to = row.email.to ?? addressCache.get(row.userId) ?? null;
        if (to === null && !addressCache.has(row.userId)) {
          // No mirror yet (the JWT template didn't carry an email, or the row predates the field):
          // one Clerk lookup, cached onto the profile for every send after this one.
          to = await clerkEmailForSubject(row.clerkUserId);
          addressCache.set(row.userId, to);
          if (to) {
            await ctx.runMutation(internal.notificationDelivery.cacheEmail, {
              userId: row.userId,
              email: to,
            });
          }
        }
        if (!to) {
          bump(mailSkipped, row.view.type);
          continue;
        }
        let secret = row.email.unsubscribeSecret ?? secretCache.get(row.userId) ?? null;
        if (secret === null && !secretCache.has(row.userId)) {
          secret = await ctx.runMutation(internal.notificationDelivery.ensureUnsubscribeSecret, {
            userId: row.userId,
          });
          secretCache.set(row.userId, secret);
        }
        if (!secret) {
          bump(mailSkipped, row.view.type);
          continue;
        }
        const unsubscribe = unsubscribeUrl(row.userId, secret);
        const content = notificationEmailContent(
          row.view,
          details.get(row.notificationId) ?? null,
          {
            webAppUrl: base,
            settingsUrl: notificationSettingsUrl(base),
            unsubscribeUrl: unsubscribe,
            timeZone: recipientZone(row.timeZone),
            units: row.units,
            now: Date.now(),
          },
        );
        // Nothing left to say (a digest whose every report has gone since): like a row the resolver
        // drops, it sends nothing and stays unstamped.
        if (content === null || !isSentEmailKind(row.view.type)) {
          bump(mailEmpty, row.view.type);
          continue;
        }
        const refCode = mintRefCode();
        const outcome = await sendHud(content, {
          to,
          context: `notification ${row.view.type}`,
          meter: ctx,
          headers: {
            'List-Unsubscribe': `<${unsubscribe}>`,
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
          },
          refCode,
          kind: row.view.type,
        });
        sends.push({ userId: row.userId, kind: row.view.type, refCode, ...sentOutcomeOf(outcome) });
        if (outcome.kind === 'accepted') {
          emailed.push(row.notificationId);
          bump(mailSent, row.view.type);
        } else bump(mailFailed, row.view.type);
      } catch (err) {
        console.warn(`notificationDelivery: email for ${row.notificationId} failed`, err);
        bump(mailFailed, row.view.type);
      }
    }
    const emailFailed = [...mailFailed.values()].reduce((a, n) => a + n, 0);
    const emailSkipped = [...mailSkipped.values(), ...mailEmpty.values()].reduce(
      (a, n) => a + n,
      0,
    );
    const emailLines: CronReportLine[] = [
      ...[...mailSent].map(
        ([type, n]): CronReportLine => ({
          kind: 'line',
          text: `email ${type} sent ${n}`,
          loggedAt: now,
        }),
      ),
      ...[...mailFailed].map(
        ([type, n]): CronReportLine => ({
          kind: 'warn',
          text: `email ${type} failed ${n}`,
          loggedAt: now,
        }),
      ),
      ...[...mailEmpty].map(
        ([type, n]): CronReportLine => ({
          kind: 'line',
          text: `email ${type} nothing left to send ${n}`,
          loggedAt: now,
        }),
      ),
      ...[...mailSkipped].map(
        ([type, n]): CronReportLine => ({
          kind: 'warn',
          text: `email ${type} skipped ${n} (no address or unsubscribe link)`,
          loggedAt: now,
        }),
      ),
    ];
    if (sends.length > 0) {
      await ctx.runMutation(internal.notificationDelivery.markDelivered, {
        pushed: [],
        emailed,
        now,
        sent: sends,
      });
    }
    const emailLeg = rows.some((row) => row.email !== null);
    const record = recordOf(
      emailLeg ? { emailed: emailed.length, emailFailed, emailSkipped } : {},
      emailLines,
    );
    const reported = record !== undefined && (await recordFromAction(ctx, record));
    // The receipt check, scheduled only now: it carries the run only when this batch's report, which
    // owes the run that check (+1), was written — so a check whose debt was never registered can
    // never pay off the batch's own (a lost record then settles as `unreported`, as it should). A
    // ticket's dead device is already retired above; only a receipt's verdict waits for this, and a
    // batch killed in its email pass loses that one check (the device's next push finds it again).
    if (receiptsToCheck.length > 0) {
      await ctx.scheduler.runAfter(
        NOTIFICATION_RECEIPT_DELAY_MS,
        internal.notificationDelivery.checkPushReceipts,
        {
          tickets: receiptsToCheck,
          sentAt: now,
          ...(run !== undefined && reported ? { run } : {}),
        },
      );
    }
    return {
      rows: rows.length,
      pushMessages: messages.length,
      pushed: pushed.size,
      emailed: emailed.length,
      deadTokens: deadTokens.size,
    };
  },
});

/**
 * The receipt pass, 15 minutes after a send: the only place APNs/FCM-level failures surface. A
 * `DeviceNotRegistered` receipt disables the token — unless the device has registered again since
 * the send, which is the newer word; everything else is logged and forgotten — a transient failure
 * on a one-off notification isn't worth a retry queue. With a `run` (D387), what it found
 * is added to its tick's run, settling what the run owed for it (its last call, on its own).
 */
export const checkPushReceipts = internalAction({
  args: {
    tickets: v.array(v.object({ id: v.string(), tokenId: v.id('pushTokens') })),
    /** When the send these tickets came from went out. */
    sentAt: v.number(),
    run: v.optional(runValidator),
  },
  handler: async (ctx, { tickets, sentAt, run }) => {
    const receipts = await getExpoPushReceipts(tickets.map((t) => t.id));
    const dead = new Set<Id<'pushTokens'>>();
    const kinds = new Map<string, number>();
    let errors = 0;
    let ok = 0;
    let otherErrors = 0;
    let deadVerdicts = 0;
    let missing = 0;
    for (const ticket of tickets) {
      const receipt = receipts[ticket.id];
      if (!receipt) {
        missing++;
        continue;
      }
      if (receipt.status === 'ok') {
        ok++;
        bump(kinds, 'ok');
        continue;
      }
      errors++;
      bump(kinds, expoErrorKind(receipt));
      if (isDeviceNotRegistered(receipt)) {
        dead.add(ticket.tokenId);
        deadVerdicts++;
      } else {
        console.warn(`Expo push receipt error: ${expoErrorKind(receipt)}`);
        otherErrors++;
      }
    }
    const now = Date.now();
    const record: DeliveryRecord | undefined =
      run === undefined
        ? undefined
        : {
            run,
            counts: {
              receiptsChecked: tickets.length,
              receiptsOk: ok,
              receiptErrors: otherErrors,
              deadTokens: deadVerdicts,
            },
            lines: [
              {
                kind: otherErrors > 0 ? 'warn' : 'line',
                text: [
                  `receipts ${tickets.length} checked`,
                  kindList(kinds),
                  missing > 0 ? `not ready=${missing}` : '',
                ]
                  .filter((part) => part !== '')
                  .join(' '),
                loggedAt: now,
              },
              ...(dead.size > 0
                ? [{ kind: 'line' as const, text: `tokens retired ${dead.size}`, loggedAt: now }]
                : []),
            ],
            owed: -1,
          };
    if (dead.size > 0) {
      await ctx.runMutation(internal.notificationDelivery.disableTokens, {
        tokenIds: [...dead],
        sentAt,
      });
    }
    if (record !== undefined) await recordFromAction(ctx, record);
    return { checked: tickets.length, errors, deadTokens: dead.size };
  },
});
