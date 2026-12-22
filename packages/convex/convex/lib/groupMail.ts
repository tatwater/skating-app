/**
 * **The group archive** (B08 §9; D447, D452): what Gli's member address receives, kept for admins
 * and read by no feature. The registered functions are `convex/groupMail.ts` (the pipeline and the
 * July clear) and `convex/machineryGroups.ts` (the console's reads and writes); this is what they run.
 *
 * - **Accept** ({@link acceptGroupMail}, the webhook's one call for mail to `GROUP_MEMBER_EMAIL`):
 *   one row per provider email id — a row that exists is a retry, answered `duplicate` with nothing
 *   scheduled — matched to a group by its recipients, counted on the day counter, metered once per
 *   email (`meterReceivedEmail`: support may have counted it), and its fetch and the fetch's watch
 *   scheduled. Past its group's own day cap (core's `GROUP_MAIL_PER_DAY`, the unmatched mail its own)
 *   it is counted `capped` and recorded by its id alone (`status: 'capped'`, no sender), so a
 *   redelivery is still a duplicate; nothing is fetched. What accept lets in is spent from the
 *   group's admission budget (`admitted`), which is never given back.
 * - **Store** ({@link storeGroupMail}, from the fetch): the row re-read (still `pending`, or nothing
 *   happens), matched again by its headers ({@link groupByHeaders}: `List-Id`, then `Sender`), and
 *   filled with what core's `archivedEmail` kept. A match that moved moves its displayed count with
 *   it, but not its admission, so a cross-post can't reopen the group it left; and a message whose
 *   headers name a group already at its cap that day is kept as `capped` (its words dropped) instead.
 * - **The watch** ({@link watchGroupMail}): a fetch that died is tried again, five minutes and the
 *   email's jitter apart, `GROUP_MAIL_FETCH_ATTEMPTS` in all, then the row is kept as `failed` (and
 *   counted so). A fetch the provider rate-limited is put off without spending a try
 *   ({@link deferGroupMailFetch}), by support's rule (core's `rateLimitDeferral`) and support's shape
 *   (a generation on the row and on every job, so the jobs a put-off replaced do nothing). Unlike
 *   support's, nothing is held in a sender's order: the archive files nothing into a conversation.
 * - **Deleting**: by address ({@link deletionStep}) and at the July switchover
 *   ({@link clearArchivePass}), each a bounded page that its caller schedules again while it comes
 *   back full. A deletion by address touches only rows whose sender is known to be that address
 *   (`stored`, and `failed` rows holding nothing but their `From`), never a `pending` one (its
 *   sender is the group's until fetched); it then waits for the messages that arrived before it and
 *   are still being fetched, since one may turn out to be that person's, and makes its last pass
 *   once none are. What it deletes stays as a tombstone (`deleted`: the email id and its time), so a
 *   redelivered webhook is a duplicate and never brings the message back. Neither rewrites the day
 *   counter, except the July clear, which deletes it too, tombstones and all.
 *
 * **Logs carry outcomes and classes only** — never an address, a name, a subject or a word.
 */

import {
  type ArchivedEmail,
  GROUP_MAIL_DELETE_RECHECK_MS,
  GROUP_MAIL_FETCH_ATTEMPTS,
  GROUP_MAIL_PENDING_MAX_MS,
  GROUP_MAIL_PER_DAY,
  INBOUND_RETRY_MS,
  inboundJitterMs,
  listIdKey,
  listIdOf,
  parseEmailAddress,
  rateLimitDeferral,
  recipientAddresses,
  SKATING_GROUPS_MAX,
} from '@skating/core';
import { type Infer, v } from 'convex/values';
import { internal } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { meterReceivedEmail } from './apiMeter';
import { inboxOf } from './authEmail';
import { MAX_EVENT_RECIPIENTS } from './resendWebhook';

const DAY_MS = 86_400_000;

/** A day counter's key: the UTC midnight of `at` (stored day counts are UTC, D427). */
export function groupMailDayOf(at: number): number {
  return Math.floor(at / DAY_MS) * DAY_MS;
}

/**
 * The member address this deployment archives mail for (`GROUP_MEMBER_EMAIL`), bare and lowercased;
 * `null` when it is unset or isn't one plausible address — then nothing is archived.
 */
export function groupMemberAddress(): string | null {
  const raw = process.env.GROUP_MEMBER_EMAIL?.trim() ?? '';
  if (raw === '') return null;
  return parseEmailAddress(raw)?.email ?? null;
}

// ── The groups ───────────────────────────────────────────────────────────────────────────────────

/** Every group: the table is held to `SKATING_GROUPS_MAX` rows, so this is one bounded page. */
export function allGroups(ctx: QueryCtx): Promise<Doc<'skatingGroups'>[]> {
  return ctx.db.query('skatingGroups').take(SKATING_GROUPS_MAX);
}

/** The first group (in the table's order) whose posting address is among `recipients`, or `null`. */
export function groupByRecipients(
  groups: readonly Doc<'skatingGroups'>[],
  recipients: readonly string[],
): Doc<'skatingGroups'> | null {
  const addressed = new Set(recipientAddresses(recipients, MAX_EVENT_RECIPIENTS));
  return groups.find((g) => addressed.has(g.address)) ?? null;
}

/** The group whose address a `List-Id` header names, or `null`. */
export function groupByListId(
  groups: readonly Doc<'skatingGroups'>[],
  header: string | undefined,
): Doc<'skatingGroups'> | null {
  const key = listIdKey(header);
  if (key === null) return null;
  return groups.find((g) => listIdOf(g.address) === key) ?? null;
}

/**
 * The group whose posting address the `Sender` header is, or `null`: Google Groups sends each copy
 * of a post with its own group's address there. The whole address, in any case; never a domain or a
 * part of one.
 */
export function groupBySender(
  groups: readonly Doc<'skatingGroups'>[],
  header: string | undefined,
): Doc<'skatingGroups'> | null {
  const email = header === undefined ? null : (parseEmailAddress(header)?.email ?? null);
  if (email === null) return null;
  return groups.find((g) => g.address === email) ?? null;
}

/**
 * The group a fetched message's own headers name, and by which: `List-Id`, then `Sender`; `null` when
 * neither names one, and the recipients' match stands.
 *
 * **Both outrank the recipients.** They say which group sent this copy; the recipients say only where
 * its author addressed it. A post to two groups arrives as two copies with the same `to`, which would
 * both match whichever group comes first in the table, and a group that was blind-copied is in
 * neither `to` nor `cc`. All three are the sender's word (nothing here is authenticated), so none is
 * safer than another to trust, and none decides more than which group an archived message is filed and
 * counted under.
 */
export function groupByHeaders(
  groups: readonly Doc<'skatingGroups'>[],
  headers: { listId?: string; sender?: string },
): { group: Doc<'skatingGroups'>; by: 'listId' | 'sender' } | null {
  const byList = groupByListId(groups, headers.listId);
  if (byList !== null) return { group: byList, by: 'listId' };
  const bySender = groupBySender(groups, headers.sender);
  return bySender !== null ? { group: bySender, by: 'sender' } : null;
}

// ── The day counter ──────────────────────────────────────────────────────────────────────────────

type DayField = 'count' | 'admitted' | 'failed' | 'capped';

/** Add each delta to one day's fields for one group (`null`: unmatched); never below zero. */
async function bumpDay(
  ctx: MutationCtx,
  day: number,
  groupId: Id<'skatingGroups'> | null,
  by: Partial<Record<DayField, number>>,
): Promise<void> {
  const row = await ctx.db
    .query('groupMailDays')
    .withIndex('by_day_group', (q) => q.eq('day', day).eq('groupId', groupId))
    .unique();
  if (row === null) {
    const start: Partial<Record<DayField, number>> = {};
    for (const [field, n] of Object.entries(by) as [DayField, number][]) {
      if (n > 0) start[field] = n;
    }
    if (Object.keys(start).length === 0) return;
    await ctx.db.insert('groupMailDays', { day, groupId, ...start, count: start.count ?? 0 });
    return;
  }
  const next: Partial<Record<DayField, number>> = {};
  for (const [field, n] of Object.entries(by) as [DayField, number][]) {
    // A row from before `admitted` existed spent its admission as its count.
    const was = field === 'admitted' ? (row.admitted ?? row.count) : (row[field] ?? 0);
    next[field] = Math.max(0, was + n);
  }
  await ctx.db.patch(row._id, next);
}

/**
 * Whether one group's day (`null`: the unmatched) is at its cap: its admission budget (what accept
 * let in, never given back) or the messages now counted under it (cross-posts moved in) at
 * `GROUP_MAIL_PER_DAY`.
 */
async function atDayCap(
  ctx: MutationCtx,
  day: number,
  groupId: Id<'skatingGroups'> | null,
): Promise<boolean> {
  const row = await ctx.db
    .query('groupMailDays')
    .withIndex('by_day_group', (q) => q.eq('day', day).eq('groupId', groupId))
    .unique();
  if (row === null) return false;
  return Math.max(row.admitted ?? row.count, row.count) >= GROUP_MAIL_PER_DAY;
}

// ── Accept ───────────────────────────────────────────────────────────────────────────────────────

/** What the webhook hands accept: the provider's id, the bare sender and every recipient value. */
export const acceptGroupMailArgs = {
  emailId: v.string(),
  from: v.string(),
  recipients: v.array(v.string()),
};
export type AcceptGroupMailArgs = Infer<ReturnType<typeof v.object<typeof acceptGroupMailArgs>>>;

export type AcceptGroupMailOutcome = 'duplicate' | 'capped' | 'pending' | 'echo';

/**
 * **Gli's own posts coming back** (B08-3b, D459): a group sends a member's post to every member,
 * Gli included, so each shared post returns through the archive. One is recognized by its sender:
 * its `From` (accept) or its original sender (`X-Original-Sender`, read at the fetch, which a group
 * that rewrites `From` keeps) being this deployment's own member address. Nothing of it is kept but
 * its id, as a tombstone, so a redelivery is still a duplicate; it is never counted toward a day's
 * cap. (One whose `From` a group rewrote, arriving on a day already at its cap, is kept as `capped`
 * by id alone, like any other message then: accept can't know its original sender before a fetch.)
 */
export function isOwnEcho(sender: string | null | undefined): boolean {
  const member = groupMemberAddress();
  if (member === null || !sender) return false;
  return (parseEmailAddress(sender)?.email ?? null) === member;
}

/** When the watch of `round` looks, from its fetch's scheduling: five minutes and the jitter. */
function watchAfter(emailId: string, round: number): number {
  return INBOUND_RETRY_MS + inboundJitterMs(emailId, `archive:${round}`);
}

/** A job's generation against the row's: absent on both (every job before a put-off) is `0`. */
const genOf = (row: Doc<'groupMail'>) => row.fetchGen ?? 0;

/** One round's fetch and its watch, as generation `gen`, `wait` from now. */
async function scheduleRound(
  ctx: MutationCtx,
  row: Pick<Doc<'groupMail'>, '_id' | 'emailId'>,
  round: number,
  gen: number,
  wait: number,
): Promise<void> {
  const g = gen !== 0 ? { gen } : {};
  await ctx.scheduler.runAfter(wait, internal.groupMail.ingest, { mailId: row._id, round, ...g });
  await ctx.scheduler.runAfter(wait + watchAfter(row.emailId, round), internal.groupMail.watch, {
    mailId: row._id,
    round,
    ...g,
  });
}

/**
 * **Accept one message, once.** The row is the idempotency key's record, written before anything is
 * fetched, in the same transaction as its count and its meter, so a retried webhook counts once.
 */
export async function acceptGroupMail(
  ctx: MutationCtx,
  args: AcceptGroupMailArgs,
): Promise<AcceptGroupMailOutcome> {
  const known = await ctx.db
    .query('groupMail')
    .withIndex('by_email_id', (q) => q.eq('emailId', args.emailId))
    .first();
  if (known !== null) return 'duplicate';
  const now = Date.now();
  const day = groupMailDayOf(now);
  const group = groupByRecipients(await allGroups(ctx), args.recipients);
  const groupId = group?._id ?? null;
  const matched = group !== null ? { groupId: group._id, matchedBy: 'recipient' as const } : {};
  // Received mail is billed whether or not it is kept (B06 plan §7): metered before the cap.
  await meterReceivedEmail(ctx, args.emailId, now, 'supportInbound');
  const from = parseEmailAddress(args.from)?.email ?? null;
  if (isOwnEcho(from)) {
    await ctx.db.insert('groupMail', {
      emailId: args.emailId,
      receivedAt: now,
      status: 'deleted',
      attempts: 0,
    });
    return 'echo';
  }
  if (await atDayCap(ctx, day, groupId)) {
    // By its id alone, so a redelivery (even after midnight) is a duplicate; never its sender.
    await ctx.db.insert('groupMail', {
      emailId: args.emailId,
      receivedAt: now,
      status: 'capped',
      attempts: 0,
      ...matched,
    });
    await bumpDay(ctx, day, groupId, { capped: 1 });
    return 'capped';
  }
  const mailId = await ctx.db.insert('groupMail', {
    emailId: args.emailId,
    receivedAt: now,
    status: 'pending',
    attempts: 0,
    ...matched,
    ...(from !== null ? { fromEmail: from, senderKey: inboxOf(from) } : {}),
  });
  await bumpDay(ctx, day, groupId, { count: 1, admitted: 1 });
  await scheduleRound(ctx, { _id: mailId, emailId: args.emailId }, 1, 0, 0);
  return 'pending';
}

// ── The fetch, its watch, and giving up ─────────────────────────────────────────────────────────

/**
 * A fetch about to run: its try counted; `null` when the row is gone, no longer pending, or on
 * another generation (put off since).
 */
export async function claimGroupMailFetch(
  ctx: MutationCtx,
  mailId: Id<'groupMail'>,
  gen = 0,
): Promise<{ emailId: string } | null> {
  const row = await ctx.db.get(mailId);
  if (row === null || row.status !== 'pending' || genOf(row) !== gen) return null;
  await ctx.db.patch(mailId, { attempts: row.attempts + 1 });
  return { emailId: row.emailId };
}

export type GroupMailFailedWhy = NonNullable<Doc<'groupMail'>['failedWhy']>;

/** A pending row given up on: kept as `failed` with its class, and counted so on its day. */
export async function failGroupMail(
  ctx: MutationCtx,
  mailId: Id<'groupMail'>,
  why: GroupMailFailedWhy,
): Promise<boolean> {
  const row = await ctx.db.get(mailId);
  if (row === null || row.status !== 'pending') return false;
  await ctx.db.patch(mailId, { status: 'failed', failedWhy: why });
  await bumpDay(ctx, groupMailDayOf(row.receivedAt), row.groupId ?? null, { failed: 1 });
  console.warn(`group archive: failed (${why})`);
  return true;
}

/**
 * **The watch** (`round` 1, 2, …): a row still `pending` this long after its fetch was scheduled had
 * no fetch that stored it. Before round `GROUP_MAIL_FETCH_ATTEMPTS` the fetch is scheduled again with
 * the next watch; at it, the row is kept as `failed`. One point read, never a sweep.
 */
export async function watchGroupMail(
  ctx: MutationCtx,
  mailId: Id<'groupMail'>,
  round: number,
  gen = 0,
): Promise<'done' | 'retried' | 'failed'> {
  const row = await ctx.db.get(mailId);
  if (row === null || row.status !== 'pending' || genOf(row) !== gen) return 'done';
  if (round < GROUP_MAIL_FETCH_ATTEMPTS) {
    await scheduleRound(ctx, row, round + 1, gen, 0);
    return 'retried';
  }
  await failGroupMail(ctx, mailId, 'fetchFailed');
  return 'failed';
}

/**
 * **A fetch the provider rate-limited**: put off without spending a try, by support's rule (core's
 * `rateLimitDeferral`: the provider's `Retry-After` or the backoff, plus the email's jitter; never
 * past six hours from its arrival or 24 put-offs). The try the claim counted is given back, the row
 * moves to the next generation, and the same round's fetch and watch are scheduled for then; the
 * jobs it replaces find themselves stale. Past its bounds it is `spent`: an ordinary failed try, and
 * the round's own watch carries on. A stale report changes nothing.
 */
export async function deferGroupMailFetch(
  ctx: MutationCtx,
  args: { mailId: Id<'groupMail'>; round: number; gen: number; retryAfterMs: number | null },
): Promise<'deferred' | 'spent' | 'stale'> {
  const row = await ctx.db.get(args.mailId);
  if (row === null || row.status !== 'pending' || genOf(row) !== args.gen) return 'stale';
  const deferrals = row.deferrals ?? 0;
  const wait = rateLimitDeferral({
    emailId: row.emailId,
    receivedAt: row.receivedAt,
    deferrals,
    retryAfterMs: args.retryAfterMs,
    now: Date.now(),
  });
  if (wait === null) return 'spent';
  const gen = args.gen + 1;
  await ctx.db.patch(row._id, {
    attempts: Math.max(0, row.attempts - 1),
    deferrals: deferrals + 1,
    fetchGen: gen,
  });
  await scheduleRound(ctx, row, args.round, gen, wait);
  return 'deferred';
}

// ── Store ────────────────────────────────────────────────────────────────────────────────────────

/** The allowlisted headers, as the store takes them (core's `GroupMailHeaders`). */
export const groupMailHeadersArg = v.object({
  listId: v.optional(v.string()),
  messageId: v.optional(v.string()),
  inReplyTo: v.optional(v.string()),
  references: v.optional(v.string()),
  date: v.optional(v.string()),
  sender: v.optional(v.string()),
  originalSender: v.optional(v.string()),
});

/** What the fetch brings to the store: core's `archivedEmail`, or an answer too large to read. */
export const archivedArg = v.union(
  v.object({
    kind: v.literal('email'),
    fromEmail: v.union(v.string(), v.null()),
    fromName: v.union(v.string(), v.null()),
    senderEmail: v.union(v.string(), v.null()),
    subject: v.union(v.string(), v.null()),
    text: v.string(),
    textCut: v.boolean(),
    headers: groupMailHeadersArg,
  }),
  v.object({ kind: v.literal('tooLarge') }),
);
export type ArchivedArg = Infer<typeof archivedArg>;

/** Core's reading of an email as the store's argument. */
export function archivedArgOf(email: ArchivedEmail): ArchivedArg {
  return { kind: 'email', ...email };
}

export type StoreGroupMailOutcome = 'skipped' | 'stored' | 'capped' | 'echo';

/**
 * **Store one fetched message**: the row still `pending` (else `skipped`), its group by its own
 * headers first ({@link groupByHeaders}), then the recipients' match accept made, then none; what core's `archivedEmail` kept, its
 * sender key refined from the headers. A group that changed moves its day's displayed count with it
 * (never the admission accept spent: the group it left stays as full as it was). When the group it
 * moves to is already at its cap that day, it is kept as `capped` instead: its id, time and group,
 * its words dropped, counted past that group's cap.
 */
export async function storeGroupMail(
  ctx: MutationCtx,
  mailId: Id<'groupMail'>,
  archived: ArchivedArg,
): Promise<StoreGroupMailOutcome> {
  const row = await ctx.db.get(mailId);
  if (row === null || row.status !== 'pending') return 'skipped';
  const email = archived.kind === 'email' ? archived : null;
  // Gli's own post come back (`isOwnEcho`): only its id stays, and its day's count and admission
  // are given back, so it never counts toward the cap.
  if (email !== null && (isOwnEcho(email.senderEmail) || isOwnEcho(email.headers.originalSender))) {
    await bumpDay(ctx, groupMailDayOf(row.receivedAt), row.groupId ?? null, {
      count: -1,
      admitted: -1,
    });
    await tombstone(ctx, row);
    return 'echo';
  }
  const named = email !== null ? groupByHeaders(await allGroups(ctx), email.headers) : null;
  const groupId = named?.group._id ?? row.groupId;
  const matchedBy = named?.by ?? row.matchedBy;
  if ((groupId ?? null) !== (row.groupId ?? null)) {
    const day = groupMailDayOf(row.receivedAt);
    await bumpDay(ctx, day, row.groupId ?? null, { count: -1 });
    if (await atDayCap(ctx, day, groupId ?? null)) {
      await ctx.db.replace(mailId, {
        emailId: row.emailId,
        receivedAt: row.receivedAt,
        status: 'capped',
        attempts: row.attempts,
        ...(groupId !== undefined ? { groupId } : {}),
        ...(groupId !== undefined && matchedBy !== undefined ? { matchedBy } : {}),
      });
      await bumpDay(ctx, day, groupId ?? null, { capped: 1 });
      return 'capped';
    }
    await bumpDay(ctx, day, groupId ?? null, { count: 1 });
  }
  const sender = email?.senderEmail ?? email?.fromEmail ?? row.fromEmail ?? null;
  await ctx.db.replace(mailId, {
    emailId: row.emailId,
    receivedAt: row.receivedAt,
    status: 'stored',
    attempts: row.attempts,
    ...(row.fetchGen !== undefined ? { fetchGen: row.fetchGen } : {}),
    ...(row.deferrals !== undefined ? { deferrals: row.deferrals } : {}),
    ...(groupId !== undefined ? { groupId } : {}),
    ...(groupId !== undefined && matchedBy !== undefined ? { matchedBy } : {}),
    ...(sender !== null ? { senderKey: inboxOf(sender) } : {}),
    ...(email === null
      ? {
          tooLarge: true as const,
          ...(row.fromEmail !== undefined ? { fromEmail: row.fromEmail } : {}),
        }
      : {
          ...(email.fromEmail !== null ? { fromEmail: email.fromEmail } : {}),
          ...(email.fromName !== null ? { fromName: email.fromName } : {}),
          ...(email.senderEmail !== null ? { senderEmail: email.senderEmail } : {}),
          ...(email.subject !== null ? { subject: email.subject } : {}),
          text: email.text,
          ...(email.textCut ? { textCut: true as const } : {}),
          headers: email.headers,
        }),
  });
  return 'stored';
}

// ── Filing stored messages again ─────────────────────────────────────────────────────────────────

/**
 * Rows one filing pass reads: at the heaviest row (~100 KB) about 3.2 MB read and, when every one of
 * them moves, as much written.
 */
export const GROUP_MAIL_REFILE_PAGE = 32;

/** What one pass did, or with `dryRun` would do: counts only. */
export type RefilePass = {
  scanned: number;
  /** Messages no group had matched, now under the group their headers name. */
  matched: number;
  /** Messages under one group, now under another: a post to several, filed by its recipients. */
  moved: number;
  cursor: string;
  isDone: boolean;
};

/**
 * **Stored messages filed as {@link storeGroupMail} would file them now**, a page of them: each
 * `stored` row whose own headers ({@link groupByHeaders}) name another group than the one it is under,
 * or name one when it is under none. Every stored row is looked at, not only the unmatched, since a
 * post to two groups was filed twice under one of them. A row whose group stands is left as it is, its
 * `matchedBy` included, so a second run finds nothing.
 *
 * The day's displayed count moves with the message and the admission doesn't, as at the store. The
 * group's day cap isn't asked: it is there to stop fetches, and this message is fetched already, so it
 * is never turned into a `capped` row and never loses its words.
 */
export async function refilePass(
  ctx: MutationCtx,
  args: { cursor: string | null; dryRun: boolean; pageSize?: number },
): Promise<RefilePass> {
  const groups = await allGroups(ctx);
  const page = await ctx.db
    .query('groupMail')
    .withIndex('by_received')
    .paginate({ cursor: args.cursor, numItems: args.pageSize ?? GROUP_MAIL_REFILE_PAGE });
  let matched = 0;
  let moved = 0;
  for (const row of page.page) {
    if (row.status !== 'stored' || row.headers === undefined) continue;
    const named = groupByHeaders(groups, row.headers);
    if (named === null || named.group._id === row.groupId) continue;
    if (row.groupId === undefined) matched++;
    else moved++;
    if (args.dryRun) continue;
    const day = groupMailDayOf(row.receivedAt);
    await bumpDay(ctx, day, row.groupId ?? null, { count: -1 });
    await bumpDay(ctx, day, named.group._id, { count: 1 });
    await ctx.db.patch(row._id, { groupId: named.group._id, matchedBy: named.by });
  }
  return {
    scanned: page.page.length,
    matched,
    moved,
    cursor: page.continueCursor,
    isDone: page.isDone,
  };
}

// ── Deleting ─────────────────────────────────────────────────────────────────────────────────────

/**
 * Rows one deleting pass takes: at the heaviest row (core's `GROUP_MAIL_ROW_MAX_BYTES`, ~100 KB) a
 * pass reads and deletes about 6.4 MB, inside a transaction's 16 MiB either way.
 */
export const GROUP_MAIL_PAGE = 64;
/** Counter and deletion-record rows one July pass takes: each is under a hundred bytes. */
export const GROUP_MAIL_SMALL_PAGE = 500;

/**
 * Whether a `failed` row holds nothing but its `From` (what accept wrote): then its sender key is
 * all it says about anyone, and it can go with that address. One holding more (a subject, words)
 * whose original sender was never read is left to the July clear.
 */
function holdsOnlyItsFrom(row: Doc<'groupMail'>): boolean {
  return (
    row.fromName === undefined &&
    row.senderEmail === undefined &&
    row.subject === undefined &&
    row.text === undefined &&
    row.headers === undefined &&
    row.tooLarge === undefined
  );
}

/** A deleted message, as what stays of it: its id (so a redelivery is a duplicate) and its time. */
async function tombstone(ctx: MutationCtx, row: Doc<'groupMail'>): Promise<void> {
  await ctx.db.replace(row._id, {
    emailId: row.emailId,
    receivedAt: row.receivedAt,
    status: 'deleted',
    attempts: 0,
  });
}

/**
 * One pass of a deletion by address: the next page of `senderKey`'s rows whose sender is known —
 * `stored`, then `failed` holding nothing but their `From` — each turned into a tombstone. A
 * `pending` row is never touched: its key is the group's rewritten `From` until its fetch reads
 * the original sender. `more` while the page came back full and the pass deleted something (a page
 * of `failed` rows it must leave can't keep a deletion going).
 */
export async function deleteMailFromPass(
  ctx: MutationCtx,
  senderKey: string,
): Promise<{ deleted: number; more: boolean }> {
  const stored = await ctx.db
    .query('groupMail')
    .withIndex('by_sender_status', (q) => q.eq('senderKey', senderKey).eq('status', 'stored'))
    .take(GROUP_MAIL_PAGE);
  const failed =
    stored.length < GROUP_MAIL_PAGE
      ? await ctx.db
          .query('groupMail')
          .withIndex('by_sender_status', (q) => q.eq('senderKey', senderKey).eq('status', 'failed'))
          .take(GROUP_MAIL_PAGE - stored.length)
      : [];
  const gone = [...stored, ...failed.filter(holdsOnlyItsFrom)];
  for (const row of gone) await tombstone(ctx, row);
  const read = stored.length + failed.length;
  return { deleted: gone.length, more: read >= GROUP_MAIL_PAGE && gone.length > 0 };
}

/**
 * How many messages that arrived before `startedAt` are still being fetched, at most
 * {@link GROUP_MAIL_SMALL_PAGE} (a pending row is small: no text yet). One that has been pending past
 * its longest life (core's `GROUP_MAIL_PENDING_MAX_MS`) has lost its jobs and will never be stored, so
 * it isn't waited on.
 */
export async function pendingBefore(
  ctx: MutationCtx,
  startedAt: number,
  now: number,
): Promise<number> {
  const rows = await ctx.db
    .query('groupMail')
    .withIndex('by_status_received', (q) =>
      q
        .eq('status', 'pending')
        .gte('receivedAt', now - GROUP_MAIL_PENDING_MAX_MS)
        .lt('receivedAt', startedAt),
    )
    .take(GROUP_MAIL_SMALL_PAGE);
  return rows.length;
}

/**
 * **One step of a deletion by address**: a pass over `senderKey`'s rows whose sender is known
 * ({@link deleteMailFromPass}); while it comes back full, the next step at once. Then, while any message that arrived before the deletion started is
 * still `pending` — its sender isn't known until its fetch reads Google's `X-Original-Sender`, so it
 * may be this person's — the record says how many (`waiting`) and the next step looks again in
 * {@link GROUP_MAIL_DELETE_RECHECK_MS}; a step that finds none pending made the last pass in its own
 * transaction, and the record is done. The address is never stored: it rides in the steps'
 * scheduled arguments only.
 */
export async function deletionStep(
  ctx: MutationCtx,
  deletion: Doc<'groupMailDeletes'>,
  senderKey: string,
): Promise<{ deleted: number; done: boolean }> {
  const pass = await deleteMailFromPass(ctx, senderKey);
  const now = Date.now();
  const deleted = deletion.deleted + pass.deleted;
  const waiting = pass.more ? 0 : await pendingBefore(ctx, deletion.startedAt, now);
  const done = !pass.more && waiting === 0;
  await ctx.db.patch(deletion._id, {
    deleted,
    ...(done ? { done: true, finishedAt: now, waiting: undefined } : {}),
    ...(waiting > 0 ? { waiting } : {}),
  });
  if (!done) {
    await ctx.scheduler.runAfter(
      pass.more ? 0 : GROUP_MAIL_DELETE_RECHECK_MS,
      internal.machineryGroups.continueDelete,
      { deletionId: deletion._id, senderKey },
    );
  }
  return { deleted, done };
}

/**
 * One pass of the July clear: everything received before `seasonStart` (this season's July 1, D63)
 * — the messages first, a page of them; once a pass finds fewer than a page, the day counter's rows
 * and the deletion records from before it too. `more` while any page came back full.
 */
export async function clearArchivePass(
  ctx: MutationCtx,
  seasonStart: number,
): Promise<{ deleted: number; counters: number; more: boolean }> {
  const mail = await ctx.db
    .query('groupMail')
    .withIndex('by_received', (q) => q.lt('receivedAt', seasonStart))
    .take(GROUP_MAIL_PAGE);
  for (const row of mail) await ctx.db.delete(row._id);
  if (mail.length >= GROUP_MAIL_PAGE) return { deleted: mail.length, counters: 0, more: true };
  const days = await ctx.db
    .query('groupMailDays')
    .withIndex('by_day_group', (q) => q.lt('day', seasonStart))
    .take(GROUP_MAIL_SMALL_PAGE);
  for (const row of days) await ctx.db.delete(row._id);
  const deletes = await ctx.db
    .query('groupMailDeletes')
    .withIndex('by_started', (q) => q.lt('startedAt', seasonStart))
    .take(GROUP_MAIL_SMALL_PAGE);
  for (const row of deletes) await ctx.db.delete(row._id);
  return {
    deleted: mail.length,
    counters: days.length,
    more: days.length >= GROUP_MAIL_SMALL_PAGE || deletes.length >= GROUP_MAIL_SMALL_PAGE,
  };
}
