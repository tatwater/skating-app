/**
 * **The group archive** (B08 §9; D447, D452): what Gli's member address receives, kept for admins
 * and read by no feature. The registered functions are `convex/groupMail.ts` (the pipeline and the
 * July clear) and `convex/machineryGroups.ts` (the console's reads and writes); this is what they run.
 *
 * - **Accept** ({@link acceptGroupMail}, the webhook's one call for mail to `GROUP_MEMBER_EMAIL`):
 *   one row per provider email id — a row that exists is a retry, answered `duplicate` with nothing
 *   scheduled — matched to a group by its recipients, counted on the day counter, metered, and its
 *   fetch and the fetch's watch scheduled. Past the day's cap (core's `GROUP_MAIL_PER_DAY`) it is
 *   counted `capped` and nothing is stored or fetched.
 * - **Store** ({@link storeGroupMail}, from the fetch): the row re-read (still `pending`, or nothing
 *   happens), matched again by its `List-Id`, and filled with what core's `archivedEmail` kept. A
 *   match that moved moves its count with it.
 * - **The watch** ({@link watchGroupMail}): a fetch that died is tried again, five minutes and the
 *   email's jitter apart, `GROUP_MAIL_FETCH_ATTEMPTS` in all, then the row is kept as `failed` (and
 *   counted so). Unlike support's, nothing here is put off for the provider's rate limit or held in
 *   a sender's order: the archive files nothing into a conversation, so a rate-limited try is an
 *   ordinary failed one.
 * - **Deleting**: by address ({@link deleteMailFromPass}) and at the July switchover
 *   ({@link clearArchivePass}), each a bounded page that its caller schedules again while it comes
 *   back full. Neither rewrites the day counter, except the July clear, which deletes it too.
 *
 * **Logs carry outcomes and classes only** — never an address, a name, a subject or a word.
 */

import {
  type ArchivedEmail,
  GROUP_MAIL_FETCH_ATTEMPTS,
  GROUP_MAIL_PER_DAY,
  INBOUND_RETRY_MS,
  inboundJitterMs,
  listIdKey,
  listIdOf,
  parseEmailAddress,
  recipientAddresses,
  SKATING_GROUPS_MAX,
} from '@skating/core';
import { type Infer, v } from 'convex/values';
import { internal } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { RESEND_PROVIDER, recordApiCall } from './apiMeter';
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

// ── The day counter ──────────────────────────────────────────────────────────────────────────────

type DayField = 'count' | 'failed' | 'capped';

/** Add `by` to one day's field for one group (`null`: unmatched); never below zero. */
async function bumpDay(
  ctx: MutationCtx,
  day: number,
  groupId: Id<'skatingGroups'> | null,
  field: DayField,
  by: number,
): Promise<void> {
  const row = await ctx.db
    .query('groupMailDays')
    .withIndex('by_day_group', (q) => q.eq('day', day).eq('groupId', groupId))
    .unique();
  if (row === null) {
    if (by <= 0) return;
    await ctx.db.insert('groupMailDays', {
      day,
      groupId,
      count: field === 'count' ? by : 0,
      ...(field === 'failed' ? { failed: by } : {}),
      ...(field === 'capped' ? { capped: by } : {}),
    });
    return;
  }
  const next = Math.max(0, (row[field] ?? 0) + by);
  if (field === 'count') await ctx.db.patch(row._id, { count: next });
  else if (field === 'failed') await ctx.db.patch(row._id, { failed: next });
  else await ctx.db.patch(row._id, { capped: next });
}

/** The messages accepted on `day`, every group together: at most a row per group and one more. */
async function acceptedOn(ctx: MutationCtx, day: number): Promise<number> {
  const rows = await ctx.db
    .query('groupMailDays')
    .withIndex('by_day_group', (q) => q.eq('day', day))
    .take(SKATING_GROUPS_MAX + 1);
  return rows.reduce((n, r) => n + r.count, 0);
}

// ── Accept ───────────────────────────────────────────────────────────────────────────────────────

/** What the webhook hands accept: the provider's id, the bare sender and every recipient value. */
export const acceptGroupMailArgs = {
  emailId: v.string(),
  from: v.string(),
  recipients: v.array(v.string()),
};
export type AcceptGroupMailArgs = Infer<ReturnType<typeof v.object<typeof acceptGroupMailArgs>>>;

export type AcceptGroupMailOutcome = 'duplicate' | 'capped' | 'pending';

/** When the watch of `round` looks, from its fetch's scheduling: five minutes and the jitter. */
function watchAfter(emailId: string, round: number): number {
  return INBOUND_RETRY_MS + inboundJitterMs(emailId, `archive:${round}`);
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
  if ((await acceptedOn(ctx, day)) >= GROUP_MAIL_PER_DAY) {
    await bumpDay(ctx, day, groupId, 'capped', 1);
    return 'capped';
  }
  const from = parseEmailAddress(args.from)?.email ?? null;
  const mailId = await ctx.db.insert('groupMail', {
    emailId: args.emailId,
    receivedAt: now,
    status: 'pending',
    attempts: 0,
    ...(group !== null ? { groupId: group._id, matchedBy: 'recipient' as const } : {}),
    ...(from !== null ? { fromEmail: from, senderKey: inboxOf(from) } : {}),
  });
  await bumpDay(ctx, day, groupId, 'count', 1);
  // Received mail counts against the provider's quota like sent mail (B06 plan §7): one call on the
  // Cost Ledger's Resend row. A failed meter is a gap on a cost page, never a lost message.
  try {
    await recordApiCall(ctx, RESEND_PROVIDER, 1, now);
  } catch (err) {
    console.warn('externalApiCalls Resend metering failed (the message was archived)', err);
  }
  await ctx.scheduler.runAfter(0, internal.groupMail.ingest, { mailId, round: 1 });
  await ctx.scheduler.runAfter(watchAfter(args.emailId, 1), internal.groupMail.watch, {
    mailId,
    round: 1,
  });
  return 'pending';
}

// ── The fetch, its watch, and giving up ─────────────────────────────────────────────────────────

/** A fetch about to run: its try counted; `null` when the row is gone or no longer pending. */
export async function claimGroupMailFetch(
  ctx: MutationCtx,
  mailId: Id<'groupMail'>,
): Promise<{ emailId: string } | null> {
  const row = await ctx.db.get(mailId);
  if (row === null || row.status !== 'pending') return null;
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
  await bumpDay(ctx, groupMailDayOf(row.receivedAt), row.groupId ?? null, 'failed', 1);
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
): Promise<'done' | 'retried' | 'failed'> {
  const row = await ctx.db.get(mailId);
  if (row === null || row.status !== 'pending') return 'done';
  if (round < GROUP_MAIL_FETCH_ATTEMPTS) {
    const next = round + 1;
    await ctx.scheduler.runAfter(0, internal.groupMail.ingest, { mailId, round: next });
    await ctx.scheduler.runAfter(watchAfter(row.emailId, next), internal.groupMail.watch, {
      mailId,
      round: next,
    });
    return 'retried';
  }
  await failGroupMail(ctx, mailId, 'fetchFailed');
  return 'failed';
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

export type StoreGroupMailOutcome = 'skipped' | 'stored';

/**
 * **Store one fetched message**: the row still `pending` (else `skipped`), its group by `List-Id`
 * first, then the recipients' match accept made, then none; what core's `archivedEmail` kept, its
 * sender key refined from the headers. A group that changed moves its day's count with it.
 */
export async function storeGroupMail(
  ctx: MutationCtx,
  mailId: Id<'groupMail'>,
  archived: ArchivedArg,
): Promise<StoreGroupMailOutcome> {
  const row = await ctx.db.get(mailId);
  if (row === null || row.status !== 'pending') return 'skipped';
  const email = archived.kind === 'email' ? archived : null;
  const byList = email !== null ? groupByListId(await allGroups(ctx), email.headers.listId) : null;
  const groupId = byList?._id ?? row.groupId;
  const matchedBy = byList !== null ? ('listId' as const) : row.matchedBy;
  if ((groupId ?? null) !== (row.groupId ?? null)) {
    const day = groupMailDayOf(row.receivedAt);
    await bumpDay(ctx, day, row.groupId ?? null, 'count', -1);
    await bumpDay(ctx, day, groupId ?? null, 'count', 1);
  }
  const sender = email?.senderEmail ?? email?.fromEmail ?? row.fromEmail ?? null;
  await ctx.db.replace(mailId, {
    emailId: row.emailId,
    receivedAt: row.receivedAt,
    status: 'stored',
    attempts: row.attempts,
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

// ── Deleting ─────────────────────────────────────────────────────────────────────────────────────

/**
 * Rows one deleting pass takes: at the heaviest row (core's `GROUP_MAIL_ROW_MAX_BYTES`, ~100 KB) a
 * pass reads and deletes about 6.4 MB, inside a transaction's 16 MiB either way.
 */
export const GROUP_MAIL_PAGE = 64;
/** Counter and deletion-record rows one July pass takes: each is under a hundred bytes. */
export const GROUP_MAIL_SMALL_PAGE = 500;

/** One pass of a deletion by address: the next page of `senderKey`'s rows, deleted. */
export async function deleteMailFromPass(
  ctx: MutationCtx,
  senderKey: string,
): Promise<{ deleted: number; more: boolean }> {
  const rows = await ctx.db
    .query('groupMail')
    .withIndex('by_sender', (q) => q.eq('senderKey', senderKey))
    .take(GROUP_MAIL_PAGE);
  for (const row of rows) await ctx.db.delete(row._id);
  return { deleted: rows.length, more: rows.length >= GROUP_MAIL_PAGE };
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
