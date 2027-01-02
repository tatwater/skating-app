/**
 * **A flag decision's two halves, shared by the Inbox's writes and their undos** (B01-5): closing a
 * set of flags under one decision, and reopening the flags a decision closed. In `lib/` so the undo
 * handlers reach it without importing the mutation modules back (`inboxWrites.ts`, `moderation.ts`).
 */

import { AUDIT_REASON_MAX, metricDay } from '@skating/core';
import type { FunctionArgs, FunctionReference } from 'convex/server';
import { ConvexError } from 'convex/values';
import { internal } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { type AuditContext, asContinuationOf, auditContextOf, writeAudit } from './audit';
import {
  FLAGS_CLOSING_MS,
  type FlagPagesMeta,
  flagsStillClosing,
  flagsStopped,
  standingOn,
  type VerdictTargetType,
} from './contentVerdicts';
import { holdMoved } from './eraseClock';
import { closeFlag, FlagCloseEffects, type FlagResolution } from './flagResolution';
import { flagSubject } from './flagSubject';
import {
  batchHasRoom,
  flagSource,
  inboxBatch,
  owedRefreshes,
  PAGE_SEAM,
  refreshCost,
  reopenReads,
  syncReopened,
  type TxCost,
} from './inboxItems';
import { OWN_FILING_REFUSAL } from './inboxRules';
import { bumpMetricMetaCounter } from './metrics';
import { OPEN_FLAG_STATUSES, PERSON_OPEN_FLAGS_MAX } from './openFlags';
import { ownContentRefusal } from './ownContent';
import { ROW_MAX } from './readBudget';
import { isUndone, leadRowOf } from './undoRows';

/** The most open flags of one status an alert verdict gathers on its target. */
export const FLAGS_READ = 500;

/**
 * **The most flags one transaction closes or reopens** (D717). Its limits would let some hundreds
 * through, but a mutation also has a second of its own time, which no metric shows before it runs out:
 * 500 flags closed in one didn't make it. The rest follow in the next page. It is also how many a press
 * closes or opens by itself, and nothing presses again for a press that ran out, so it is well inside that.
 */
export const FLAGS_PER_PAGE = 25;

/**
 * **How long a page waits before the next** (D717). Every page writes the item and the day's counters, and
 * a press that reads them starts over each time a page lands first: with none between, an undo pressed
 * while 1,000 flags were closing lost to page after page and failed. In this much it gets through.
 */
export const FLAG_PAGE_GAP_MS = 1_000;

/** The flags a page takes: {@link FLAGS_PER_PAGE}, or the fewer a test asks for. */
const flagsPage = (): number => Math.min(FLAGS_PER_PAGE, PAGE_SEAM.sources);

/** How long after a page was due it is looked in on ({@link lookInOnFlagsPage}). */
export const FLAGS_CHECK_MS = 2 * 60 * 1000;

/** The most times one page is looked in on and run again before the rest are left, and the Inbox says so. */
export const FLAGS_TRIES = 3;

/**
 * **How many flags an undo opens with it**, when there are too many for one page: the rest follow. So
 * what it put back is in the queue from the start, whatever becomes of the pages behind it.
 */
export const FLAGS_OPENED_AT_ONCE = 5;

/** The pages that move a decision's flags behind it, each an internal mutation of `inboxWrites`. */
const PAGES = {
  closeTakedownFlags: internal.inboxWrites.closeTakedownFlags,
  closeFlagsRest: internal.inboxWrites.closeFlagsRest,
  reopenFlagsRest: internal.inboxWrites.reopenFlagsRest,
};
export const FLAG_PAGES = ['closeTakedownFlags', 'closeFlagsRest', 'reopenFlagsRest'] as const;
export type FlagsPage = (typeof FLAG_PAGES)[number];

/**
 * Schedule a page, and a look at whether it ran (D717). Convex runs a scheduled mutation again when it lost
 * to another write, and never when it ran past its second: a page that did would leave every flag after it.
 */
async function schedulePage<P extends FlagsPage>(
  ctx: MutationCtx,
  delayMs: number,
  page: P,
  args: FunctionArgs<(typeof PAGES)[P]>,
  tries = 0,
): Promise<void> {
  const jobId = await ctx.scheduler.runAfter(
    delayMs,
    PAGES[page] as FunctionReference<'mutation', 'internal'>,
    args,
  );
  await ctx.scheduler.runAfter(delayMs + FLAGS_CHECK_MS, internal.inboxWrites.checkFlagsPage, {
    jobId,
    page,
    tries,
  });
}

/**
 * **Whether a page ran, and it again if it didn't** (D717).
 *
 * - **Quiet when it did**: the page saw to what follows it, with a check of its own.
 * - **Safe to run again**: a page that failed changed nothing. It re-checks the decision as it starts, so
 *   one a later hide or undo has overtaken stops there or works under it, as it would have the first time.
 *   And a check that runs twice runs its page once (`flagsRetried`).
 * - **Smaller each time**, down to a flag: what stops a page is how much it does in its second.
 * - **Bounded**: after {@link FLAGS_TRIES} it stops, and the decision's row says so, which the Inbox shows
 *   on the item (`flagsUnfinished`).
 */
export async function lookInOnFlagsPage(
  ctx: MutationCtx,
  { jobId, page, tries }: { jobId: Id<'_scheduled_functions'>; page: FlagsPage; tries: number },
): Promise<void> {
  const job = await ctx.db.system.get(jobId);
  // Gone, or canceled: nothing to go by, and nothing left to finish.
  if (!job || job.state.kind === 'success' || job.state.kind === 'canceled') return;
  const args = job.args[0];
  const mark = page === 'reopenFlagsRest' ? 'flagsOpening' : 'flagsClosing';
  const decision: Id<'moderationActions'> = mark === 'flagsOpening' ? args.actionId : args.lead;
  const row = await ctx.db.get(decision);
  if (!row || (row.metadata as FlagPagesMeta | undefined)?.flagsRetried === jobId) return;
  if (tries >= FLAGS_TRIES) {
    return mark === 'flagsOpening'
      ? gaveUpOpening(ctx, row)
      : markFlags(ctx, decision, mark, 'stopped');
  }
  if (job.state.kind !== 'failed') {
    // Not started yet, on a busy day: look again.
    await ctx.scheduler.runAfter(FLAGS_CHECK_MS, internal.inboxWrites.checkFlagsPage, {
      jobId,
      page,
      tries: tries + 1,
    });
    return;
  }
  await ctx.db.patch(decision, {
    metadata: { ...row.metadata, flagsRetried: jobId, flagsAt: Date.now() },
  });
  const most = Math.max(1, Math.floor(flagsPage() / 5 ** (tries + 1)));
  await schedulePage(ctx, 0, page, { ...args, most }, tries + 1);
}

/**
 * The pages opening a decision's flags again gave up. Its row says so only where a flag is still closed that
 * should have opened: a hide undone before it had closed any leaves none, and one the undo left closed on
 * purpose (`flagsLeftClosed`) isn't waiting for anything.
 */
async function gaveUpOpening(ctx: MutationCtx, row: Doc<'moderationActions'>): Promise<void> {
  const undid = (await leadRowOf(ctx, row._id))?.metadata as
    | { flagsLeftClosed?: { flagId: Id<'contentFlags'> }[] }
    | undefined;
  const onPurpose = new Set((undid?.flagsLeftClosed ?? []).map((l) => l.flagId));
  for (const id of decisionsOf(row)) {
    const { ids } = await flagsClosedBy(ctx, id, onPurpose.size + 1);
    const waiting = ids.some((flag) => !onPurpose.has(flag));
    await markFlags(ctx, id, 'flagsOpening', waiting ? 'stopped' : null);
  }
}

/**
 * **A decision, and the ones whose flags are its own too** (`heldUnder`, on its row). Undoing an undo before
 * that had opened every flag closes again what it opened, under a decision of its own; the rest never
 * opened, and still say the first one closed them. They are the new decision's all the same, so its undo
 * opens both.
 */
function decisionsOf(row: Doc<'moderationActions'> | null): Id<'moderationActions'>[] {
  if (!row) return [];
  const { heldUnder = [] } = (row.metadata ?? {}) as { heldUnder?: Id<'moderationActions'>[] };
  return [row._id, ...heldUnder];
}

/**
 * **The most flags one decision closes** — the writers' cap an undo's gather is sized to (PR #170):
 * an alert verdict gathers {@link FLAGS_READ} a status (`openFlagsOn`), a dismissal an item's
 * open members (`MAX_MEMBERS`), a ruling `RULING_REPORTS_READ` (the largest, 1,000), a
 * re-close what its reopen reopened. A number of its own since `reviewing` was narrowed out (D283):
 * it had been two statuses' gathers, which only matched the ruling's read. `inboxReopenRule.test.ts` holds each at or under it; past it an undo refuses
 * ({@link UNDO_TOO_LARGE}) rather than reopen some and leave the rest closed unsaid. A takedown's has no
 * cap: it closes every flag there is, and its undo walks back through them a page at a time (D717).
 */
export const DECISION_FLAGS_MAX = 1_000;

/** Room an undo keeps past its flags: the items' refreshes, the holds, the counters. */
export const REOPEN_HEADROOM = 2 * 1024 * 1024;

/** An undo whose flags, at their real weight, would pass the transaction's limits. */
export const UNDO_TOO_LARGE =
  'This undo reopens more than fits at once; reopen the flags from the Inbox instead.';

/** The automatic flag's `origin` values: `'auto'`, and absent (a row from before the field). */
const AUTO_ORIGINS = ['auto', undefined] as const;

/** The most reads {@link reopenFactsOf} makes (one flag's kind reads only its half). */
export const REOPEN_FACT_READS = 2 + OPEN_FLAG_STATUSES.length * AUTO_ORIGINS.length;

/**
 * The most rows those reads bring back: what supersedes it, the camera it's on, and the same person's open flags on the
 * target, at most one a reason (an automatic flag's half is fewer).
 */
export const REOPEN_FACT_ROWS = 2 + OPEN_FLAG_STATUSES.length * PERSON_OPEN_FLAGS_MAX;

/**
 * What reopening one flag costs an undo's page, at its worst: the flag read whole twice — by the
 * refusal check and by its patch (its reconcile reads it from the patched copy, `syncReopened`) — the
 * reopen rule's exact facts ({@link REOPEN_FACT_ROWS} rows at most, each read whole),
 * its member, and its writes: the flag back whole, its `reopen_flag` row, its member. Held above what
 * an undo is measured to read per flag (`inboxBatch.test.ts`); a page reopens while the transaction
 * still holds one more of these.
 */
export const FLAG_REOPEN_COST: TxCost = {
  // The camera is one of the facts' rows, and its `reopen_flag` row's lake reads it once more.
  bytesRead:
    (1 + REOPEN_FACT_ROWS) * ROW_MAX.contentFlag + 2 * ROW_MAX.lakeCam + 2 * ROW_MAX.inboxMember,
  documentsRead: 15 + REOPEN_FACT_ROWS,
  databaseQueries: 8 + REOPEN_FACT_READS,
  documentsWritten: 4,
  // The flag written back whole, its member, and its `reopen_flag` row: a reason of at most the cap
  // and a small metadata object (the lead's list of every flag it reopens is one row, in headroom).
  bytesWritten: ROW_MAX.contentFlag + ROW_MAX.inboxMember + AUDIT_REASON_MAX * 4 + 8 * 1024,
};

/** A flag's status counts as open ({@link OPEN_FLAG_STATUSES}). */
export const isOpenFlag = (f: Pick<Doc<'contentFlags'>, 'status'>): boolean =>
  (OPEN_FLAG_STATUSES as readonly string[]).includes(f.status);

/** The decision a closed flag's Inbox item records (`INBOX_DECISIONS`, the flag half). */
export type FlagDecision =
  | 'dismissed'
  | 'actioned'
  | 'hidden'
  | 'removed'
  | 'pinned'
  | 'unpinned'
  | 'retracted'
  | 'restored'
  | 'ruled_closed'
  | 'ruled_accessible';

/** Every open flag on a target, in every lane (every reason), oldest first: to `most` a status, or `FLAGS_READ`. */
export async function openFlagsOn(
  ctx: QueryCtx,
  targetType: Doc<'contentFlags'>['targetType'],
  targetId: string,
  most?: number,
): Promise<Doc<'contentFlags'>[]> {
  const rows: Doc<'contentFlags'>[] = [];
  for (const status of OPEN_FLAG_STATUSES) {
    rows.push(
      ...(await ctx.db
        .query('contentFlags')
        .withIndex('by_target_status_reason', (q) =>
          q.eq('targetType', targetType).eq('targetId', targetId).eq('status', status),
        )
        .take(most ?? FLAGS_READ)),
    );
  }
  return rows.sort((a, b) => a.createdAt - b.createdAt);
}

/**
 * **A takedown answers the flags on what it took down**, wherever it's pressed: the Inbox
 * (`inboxWrites.takeDown`) or the thing's own page (`moderation.setModerationStatus`). Every open flag
 * on it, in every lane, closes `actioned` under the takedown's own row, so its one undo reopens them.
 *
 * All but the moderator's own (D289): nobody decides a flag they sent, so it stays open for another
 * moderator. The Inbox refuses the takedown itself there, as it's drawn on the flag; on the page it's
 * about the content, so it goes ahead.
 *
 * **The content never waits for its flags** (D717). Up to a page of them close with it, and the answer
 * counts them. Past that none do: the takedown lands by itself, its row is marked (`flagsClosing`), and
 * {@link closeTakedownFlagsPage} closes them behind it.
 */
export async function closeFlagsOnTakedown(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  takedown: {
    targetType: Doc<'contentFlags'>['targetType'];
    targetId: string;
    status: 'hidden' | 'removed';
    reason: string;
    lead: Id<'moderationActions'>;
  },
): Promise<{ flagsClosed: number; flagsClosing?: true }> {
  const { targetType, targetId, status, reason, lead } = takedown;
  const now = Date.now();
  const atOnce = flagsPage();
  const open = await openFlagsOn(ctx, targetType, targetId, atOnce + 1);
  if (open.length > atOnce) {
    await markFlags(ctx, lead, 'flagsClosing', true);
    await schedulePage(ctx, 0, 'closeTakedownFlags', {
      ...(await auditContextOf(ctx)),
      actorId: actor._id,
      lead,
      status,
      reason,
      now,
      cursor: null,
    });
    return { flagsClosed: 0, flagsClosing: true };
  }
  const flags = open.filter((f) => flagActorRefusal(actor, f) === null);
  await closeFlagsUnder(ctx, actor, flags, {
    resolution: 'actioned',
    decision: status,
    reason,
    defaulted: false,
    now,
    lead,
  });
  return { flagsClosed: flags.length };
}

/**
 * What a decision's row says of the flags behind it ({@link FlagPagesMeta}): on their way, stopped, or
 * (`null`) through. Written when that changes, and by a page still going halfway to
 * {@link FLAGS_CLOSING_MS}, never by every page: a press that reads the row would lose to each.
 */
async function markFlags(
  ctx: MutationCtx,
  decision: Id<'moderationActions'>,
  mark: 'flagsClosing' | 'flagsOpening',
  to: true | 'stopped' | null,
): Promise<void> {
  const row = await ctx.db.get(decision);
  if (!row) return;
  const { [mark]: said, ...rest } = (row.metadata ?? {}) as FlagPagesMeta & Record<string, unknown>;
  const now = Date.now();
  const due = to === true && now - (rest.flagsAt ?? 0) >= FLAGS_CLOSING_MS / 2;
  if ((said ?? null) === to && !due) return;
  await ctx.db.patch(decision, {
    metadata: to === null ? rest : { ...rest, [mark]: to, flagsAt: now },
  });
}

/**
 * **A page of the flags a takedown closes behind it** (D717): the next {@link FLAGS_PER_PAGE} on what it
 * took down, each that is still open closed as the takedown would have closed it, under its own row.
 *
 * - **Only while the takedown stands.** Undone, restored, or replaced by a later takedown, it stops: a
 *   flag is never answered "acted on" for something put back up, and a later takedown has pages of its
 *   own. What it hadn't reached stays open, and its row keeps the mark: an undo that brings this takedown
 *   back finds it was never finished ({@link settleFlagsOfContentUndo}).
 * - **Only flags sent before it.** One that arrives while it runs is a new question, and stays open.
 * - **A sender at a time.** The walk is in order of who sent them, and the last one's are finished in the
 *   page that reached them, so two flags from one person are one piece of news.
 */
export async function closeTakedownFlagsPage(
  ctx: MutationCtx,
  args: AuditContext & {
    actorId: Id<'profiles'>;
    lead: Id<'moderationActions'>;
    status: 'hidden' | 'removed';
    reason: string;
    now: number;
    cursor: string | null;
    /** Fewer than a page, when it is run again. */
    most?: number;
  },
): Promise<void> {
  const { most = flagsPage(), ...carried } = args;
  const { actorId, lead, status, reason, now, cursor, undoOf, via } = carried;
  const actor = await ctx.db.get(actorId);
  const standing = await ctx.db
    .query('contentVerdicts')
    .withIndex('by_action', (q) => q.eq('actionId', lead))
    .first();
  if (!actor || !standing?.standing) return;
  const { targetType, targetId } = standing;
  const page = await ctx.db
    .query('contentFlags')
    .withIndex('by_target_flagger_status_origin', (q) =>
      q.eq('targetType', targetType).eq('targetId', targetId),
    )
    .paginate({ cursor, numItems: most });
  const last = page.page.at(-1);
  const theirs = last
    ? await ctx.db
        .query('contentFlags')
        .withIndex('by_target_flagger_status_origin', (q) =>
          q
            .eq('targetType', targetType)
            .eq('targetId', targetId)
            .eq('flaggerId', last.flaggerId)
            .eq('status', 'open'),
        )
        .take(PERSON_OPEN_FLAGS_MAX)
    : [];
  const seen = new Set(page.page.map((f) => f._id));
  const flags = [...page.page, ...theirs.filter((f) => !seen.has(f._id))].filter(
    (f) => isOpenFlag(f) && f.createdAt <= now && flagActorRefusal(actor, f) === null,
  );
  await asContinuationOf(ctx, { undoOf, via }, () =>
    closeFlagsUnder(
      ctx,
      actor,
      flags,
      // Closed now and not at the press, so each sender has the minute an undo takes the news back in.
      {
        resolution: 'actioned',
        decision: status,
        reason,
        defaulted: false,
        now: Date.now(),
        lead,
      },
      // The page is cut already, and the last sender's few are finished with it.
      { most: flags.length },
    ),
  );
  if (page.isDone) return markFlags(ctx, lead, 'flagsClosing', null);
  await markFlags(ctx, lead, 'flagsClosing', true);
  await schedulePage(ctx, FLAG_PAGE_GAP_MS, 'closeTakedownFlags', {
    ...carried,
    cursor: page.continueCursor,
  });
}

/** How a decision closes its flags (`closeFlagsUnder`), and what a later page needs to carry on. */
export type FlagCloseOpts = {
  resolution: FlagResolution;
  decision: FlagDecision;
  reason: string;
  defaulted: boolean;
  now: number;
  /** The decision's own row (the content's, the alert's, the ruling's); absent: the first flag's. */
  lead?: Id<'moderationActions'>;
  /** For a decision that is its first flag's own row: the others whose flags are its too ({@link decisionsOf}). */
  heldUnder?: readonly Id<'moderationActions'>[];
  /**
   * Each flag its own `resolve_flag` / `dismiss_flag` row (the queue's decisions; the default). A
   * ruling writes none: its one row names the reports it closed, which are its consequence.
   */
  perFlagRows?: boolean;
};

/**
 * What closing one flag can cost beyond the batch's reconcile, at its worst: the flag read again, its
 * target (a report's body is read through it), the flagger the verdict goes to, the coalesce lookup,
 * and its writes — the patch, its member, its audit row, the queued verdict.
 */
export const FLAG_CLOSE_COST: TxCost = {
  bytesRead: 2 * ROW_MAX.contentFlag + ROW_MAX.report + ROW_MAX.profile + 4 * ROW_MAX.small,
  documentsRead: 12,
  databaseQueries: 12,
  documentsWritten: 6,
  // The flag patched whole, its member, its audit row (a reason of at most the cap), the verdict queued.
  bytesWritten: ROW_MAX.contentFlag + ROW_MAX.inboxMember + 2 * ROW_MAX.small,
};

/** What a page's settle reads once: each target's hold (its row and a few holds), the counters. */
const FLAG_SETTLE_COST: TxCost = {
  bytesRead: ROW_MAX.report + 32 * ROW_MAX.small,
  documentsRead: 64,
  databaseQueries: 32,
  documentsWritten: 16,
  bytesWritten: 16 * ROW_MAX.small,
};

/**
 * Close `flags` under one decision: each its own `resolve_flag` / `dismiss_flag` row naming the
 * decision's row (`withActionId`) — the first flag's own row is the decision's when no other row is
 * (a dismissal) — and each through `closeFlag`, which closes its Inbox member stamped with the
 * decision's row and tells a user-origin flagger. Returns the decision's row.
 *
 * **Paged, as one Inbox batch a page** (PR #170): a page closes at most {@link FLAGS_PER_PAGE} flags (D717),
 * while the transaction's live budget holds one more and every item refresh it owes (`batchHasRoom`), recounts each item once at
 * its end, and moves each target's hold and the counters once (`FlagCloseEffects`); the flags it had
 * no room for follow in `inboxWrites.closeFlagsRest`, which stops if the decision was undone since.
 * A page always closes one at least, so it advances (but for a press that leaves them all: `most`).
 */
export async function closeFlagsUnder(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  flags: readonly Doc<'contentFlags'>[],
  opts: FlagCloseOpts,
  page: {
    /** The most this page closes: 0 leaves them all to the pages behind it. */
    most?: number;
    /** Flags of a later page, not read yet. */
    later?: readonly Id<'contentFlags'>[];
  } = {},
): Promise<Id<'moderationActions'> | undefined> {
  const { most = flagsPage(), later = [] } = page;
  const effects = new FlagCloseEffects();
  let lead = opts.lead;
  let closed = 0;
  await inboxBatch(ctx, async () => {
    for (const flag of flags) {
      if (closed >= most) break;
      if (closed > 0 && !(await batchHasRoom(ctx, FLAG_CLOSE_COST, FLAG_SETTLE_COST))) break;
      lead = await closeOne(ctx, actor, flag, { ...opts, lead }, effects);
      closed++;
    }
  });
  await effects.settle(ctx, opts.now);
  const rest = [...flags.slice(closed).map((f) => f._id), ...later];
  if (rest.length > 0 && lead !== undefined) {
    await schedulePage(ctx, closed === 0 ? 0 : FLAG_PAGE_GAP_MS, 'closeFlagsRest', {
      ...(await auditContextOf(ctx)),
      actorId: actor._id,
      flagIds: rest,
      resolution: opts.resolution,
      decision: opts.decision,
      reason: opts.reason,
      defaulted: opts.defaulted,
      now: opts.now,
      lead,
      perFlagRows: opts.perFlagRows !== false,
    });
  }
  return lead;
}

/**
 * A decision's later page: the flags still open of those it had no room for, closed as the first page
 * closed them — unless the decision was undone since (an undo row names its lead), when it stops: the
 * undo reopened what was closed, and the rest were never closed. It stops too once another decision has
 * taken its place, a later takedown or a later ruling, which answers what is still open itself.
 */
export async function closeFlagsRestPage(
  ctx: MutationCtx,
  args: Omit<FlagCloseOpts, 'lead'> &
    AuditContext & {
      actorId: Id<'profiles'>;
      flagIds: Id<'contentFlags'>[];
      lead: Id<'moderationActions'>;
      /** Fewer than a page, when it is run again. */
      most?: number;
    },
): Promise<void> {
  const undone = await ctx.db
    .query('moderationActions')
    .withIndex('by_undoes', (q) => q.eq('undoesActionId', args.lead))
    .first();
  if (undone !== null) return;
  const actor = await ctx.db.get(args.actorId);
  if (!actor) return;
  const flags: Doc<'contentFlags'>[] = [];
  // A page's worth read, never the whole list: a page closes no more.
  const { most: page = flagsPage() } = args;
  for (const id of args.flagIds.slice(0, page)) {
    const flag = await ctx.db.get(id);
    if (flag && isOpenFlag(flag)) flags.push(flag);
  }
  if (await decidedSince(ctx, args, flags[0])) return;
  const { actorId: _a, flagIds: _f, most: _m, undoOf, via, ...opts } = args;
  // Written under the undo and `via` its first page had (a re-close inside an undo of a reopen).
  await asContinuationOf(ctx, { undoOf, via }, () =>
    closeFlagsUnder(ctx, actor, flags, opts, { later: args.flagIds.slice(page) }),
  );
}

/**
 * The takedown that stands on what a flag is about, when it's a later act than `row` — or `row` itself,
 * when that is an undo which took the content back down with its flags ({@link settleFlagsOfContentUndo}).
 */
async function takedownOver(
  ctx: MutationCtx,
  flag: Pick<Doc<'contentFlags'>, 'targetType' | 'targetId'>,
  row: Doc<'moderationActions'>,
): Promise<Doc<'moderationActions'> | null> {
  const standing = await standingOn(ctx, flag.targetType as VerdictTargetType, flag.targetId);
  // A retraction on an access alert's record closes flags by a verdict of its own.
  if (standing === null || standing.kind === 'retracted') return null;
  const takedown = await ctx.db.get(standing.actionId);
  if (takedown === null) return null;
  const own = takedown._id === row._id && takedown.metadata?.closesFlags === true;
  return own || takedown._creationTime > row._creationTime ? takedown : null;
}

/** Whether a later decision has taken the place of the one a page is still closing flags under. */
async function decidedSince(
  ctx: MutationCtx,
  { lead, now, perFlagRows }: { lead: Id<'moderationActions'>; now: number; perFlagRows?: boolean },
  flag: Doc<'contentFlags'> | undefined,
): Promise<boolean> {
  const row = await ctx.db.get(lead);
  if (row === null || flag === undefined) return false;
  if (perFlagRows === false && row.targetType === 'waterbody') {
    const id = ctx.db.normalizeId('waterBodies', row.targetId);
    const body = id ? await ctx.db.get(id) : null;
    // A merged lake's reports went on with it: the ruling they were closed by is the one there is.
    return body !== null && body.mergedIntoId === undefined && body.publicAccess?.decidedAt !== now;
  }
  const takedown = await takedownOver(ctx, flag, row);
  return takedown !== null && takedown._id !== lead;
}

/** One flag closed under the decision: its own row when the decision writes them, then `closeFlag`. */
async function closeOne(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  flag: Doc<'contentFlags'>,
  opts: FlagCloseOpts,
  effects: FlagCloseEffects,
): Promise<Id<'moderationActions'> | undefined> {
  let lead = opts.lead;
  if (opts.perFlagRows !== false) {
    const id = await writeAudit(ctx, {
      actorId: actor._id,
      action: opts.resolution === 'actioned' ? 'resolve_flag' : 'dismiss_flag',
      targetType: 'contentFlag',
      targetId: flag._id,
      reason: opts.reason,
      metadata: {
        // When it was filed, for a staffer's time to decide (People).
        filedAt: flag.createdAt,
        inboxDecision: opts.decision,
        ...(opts.defaulted ? { reasonDefaulted: true } : {}),
        ...(lead !== undefined ? { withActionId: lead } : {}),
        ...(lead === undefined && opts.heldUnder?.length ? { heldUnder: [...opts.heldUnder] } : {}),
      },
      createdAt: opts.now,
    });
    lead ??= id;
  }
  await closeFlag(
    ctx,
    flag,
    opts.resolution,
    actor._id,
    opts.now,
    { ...(lead !== undefined ? { actionId: lead } : {}), decision: opts.decision },
    effects,
  );
  return lead;
}

/** What the reopen rule asks of a flag's target, each answered exactly. */
export type ReopenFacts = {
  /** A newer flag names this one as the flag it replaced (`supersedesFlagId`). */
  superseded: boolean;
  /** The same person has another open flag of their own on the target, for the same reason. */
  reporterOpen: boolean;
  /** An automatic flag of the same reason is open on the target. */
  autoOpen: boolean;
  /** It's on a lake cam staff have removed since (B10). */
  cameraGone: boolean;
};

/** A read of at most `rows`, charged as the caller charges (an undo's offer through its reservation). */
export type FactRead = <T>(
  rows: number,
  read: () => Promise<T[]>,
  /** What the rows are; a flag's own where it isn't said. */
  kind?: 'contentFlag' | 'lakeCam',
) => Promise<T[]>;
const plainRead: FactRead = (_rows, read) => read();

/**
 * **The reopen rule's facts, each an exact indexed read** (PR #170) — never a scan of the target's
 * newest flags, which a much-flagged target's own rows can push the deciding one out of. Whatever the
 * target holds — one flag or five thousand — the same answer, `eq` on every field of each index:
 * `by_supersedes` (does a row name it), `by_target_flagger_status_origin` (the person's own open
 * filings on the target, all of them: at most one a reason), `by_target_status_reason_origin` (an
 * automatic flag of its reason open on the target — `origin` `'auto'` or absent, the field being
 * optional). At most {@link REOPEN_FACT_READS} reads and {@link REOPEN_FACT_ROWS} rows.
 */
export async function reopenFactsOf(
  ctx: QueryCtx,
  flag: Doc<'contentFlags'>,
  take: FactRead = plainRead,
): Promise<ReopenFacts> {
  const t = { type: flag.targetType, id: flag.targetId };
  const superseded =
    (
      await take(1, () =>
        ctx.db
          .query('contentFlags')
          .withIndex('by_supersedes', (q) => q.eq('supersedesFlagId', flag._id))
          .take(1),
      )
    ).length > 0;
  const cameraId = t.type === 'lakeCam' ? ctx.db.normalizeId('lakeCams', t.id) : null;
  const cameraGone =
    t.type === 'lakeCam' &&
    (await take(1, async () => [cameraId && (await ctx.db.get(cameraId))], 'lakeCam'))[0] === null;
  let reporterOpen = false;
  let autoOpen = false;
  for (const status of OPEN_FLAG_STATUSES) {
    if (flag.origin === 'user' && !reporterOpen) {
      const mine = await take(PERSON_OPEN_FLAGS_MAX, () =>
        ctx.db
          .query('contentFlags')
          .withIndex('by_target_flagger_status_origin', (q) =>
            q
              .eq('targetType', t.type)
              .eq('targetId', t.id)
              .eq('flaggerId', flag.flaggerId)
              .eq('status', status)
              .eq('origin', 'user'),
          )
          .take(PERSON_OPEN_FLAGS_MAX),
      );
      reporterOpen = mine.some((f) => f._id !== flag._id && f.reason === flag.reason);
    }
    if (flag.origin !== 'user') {
      for (const origin of AUTO_ORIGINS) {
        if (autoOpen) break;
        const auto = await take(1, () =>
          ctx.db
            .query('contentFlags')
            .withIndex('by_target_status_reason_origin', (q) =>
              q
                .eq('targetType', t.type)
                .eq('targetId', t.id)
                .eq('status', status)
                .eq('reason', flag.reason)
                .eq('origin', origin),
            )
            .take(1),
        );
        autoOpen = auto.some((f) => f._id !== flag._id);
      }
    }
  }
  return { superseded, reporterOpen, autoOpen, cameraGone };
}

/**
 * **Why `flag` can't reopen now, or `null`** (B01-5) — the one rule an undo's offer and its write both
 * ask. It must still be closed as a decision left it, and reopening it must not put a second open row
 * where the code keeps one: refused when a newer flag supersedes it (`supersedesFlagId`); for an
 * automatic flag, when an open automatic flag of its reason is on the target now (the auto-flag
 * bundling keeps one per target and reason, `lib/autoFlag`); for a person's flag, when that person
 * has an open flag on the target for the same reason now (`contentFlags.flag` keeps one, D645).
 * Theirs for another reason, and other people's, beside it are the ordinary case. `facts` are
 * {@link reopenFactsOf}'s exact answers.
 */
export function flagReopenRefusalOf(
  flag: Doc<'contentFlags'> | null,
  facts: ReopenFacts | null,
): string | null {
  if (!flag) return 'The flag no longer exists.';
  if (flag.status !== 'actioned' && flag.status !== 'dismissed') {
    return 'The flag has changed since, so it can’t be reopened.';
  }
  if (facts?.cameraGone) {
    return 'The camera has been removed, so there’s nothing left to flag.';
  }
  if (facts?.superseded) {
    return 'A newer flag has taken this one’s place, so it can’t be reopened.';
  }
  if (flag.origin === 'user') {
    if (facts?.reporterOpen) {
      return 'The same person has flagged this again since, so this one can’t be reopened beside it.';
    }
  } else if (facts?.autoOpen) {
    return 'A flag of the same kind is open on this now, so this one can’t be reopened beside it.';
  }
  return null;
}

/**
 * Whether `actor` may reopen `flag` at all: no staffer decides a flag they filed (D289) or one about
 * them or their content (D269) — and an undo is a decision too.
 */
export function flagActorRefusal(actor: Doc<'profiles'>, flag: Doc<'contentFlags'>): string | null {
  if (flag.origin === 'user' && flag.flaggerId === actor._id) return OWN_FILING_REFUSAL;
  return ownContentRefusal(actor, flagSubject(flag) ?? undefined);
}

/**
 * **The flags a decision closed, reopened** — the undo of a dismissal, a flag's resolution, a takedown
 * made from the Inbox, an alert verdict, a restore-and-dismiss. Each flag the decision's row closed
 * (its Inbox members, stamped with that row; `alsoFlagId` for a flag closed before the members were)
 * goes back to `open` with its resolver cleared, its erasure hold put back, and the day's disposition
 * metric moved back when it was counted today (a past day's count stands: it was resolved that day).
 * Each gets a `reopen_flag` row; then the item reopens (`reopenItem`). A verdict message still in its
 * settle window is dropped at its flush (the flag's status is no longer that resolution).
 *
 * Each flag is checked as the page that reaches it runs ({@link flagReopenRefusalOf} on exact facts,
 * {@link flagActorRefusal}). The lead flag of a flag decision's own undo (`alsoFlagId`) — the one the
 * undo's offer checks — refuses the whole undo when it can't reopen, so the offer and the run agree
 * (D217). Any other flag that can't, and every flag inside another undo (`withUndoOf`: a ruling's, a
 * takedown's, an alert verdict's, a restore's), is **skipped** — left closed — and named with why on
 * the undo's lead row (`metadata.flagsLeftClosed`), so the undo runs: a person who has filed again
 * already holds their question open. A flag decision's own undo gathers the most any decision closes
 * ({@link DECISION_FLAGS_MAX}) and past it refuses; inside another undo they are gathered a page at a
 * time, however many there are (a takedown closes every one, D717). Each reopened source is synced through the
 * one writer after, so its item follows it whatever stamp its member carries (a decision from before
 * the Inbox stamped none).
 */
export async function reopenFlagsClosedBy(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  actionId: Id<'moderationActions'>,
  reason: string,
  opts: {
    /** The flag a flag decision's own row names (closed before the members were stamped). */
    alsoFlagId?: Id<'contentFlags'>;
    /**
     * The flags reopen as part of another undo (a takedown's, an alert verdict's, a restore's): each
     * `reopen_flag` row then names it, and undoes with it rather than on its own.
     */
    withUndoOf?: boolean;
    /** The undo is about to close flags itself, so these wait for the pages behind it. */
    behind?: boolean;
  } = {},
): Promise<void> {
  const { alsoFlagId } = opts;
  const withUndoOf = opts.withUndoOf === true;
  if (withUndoOf) {
    // More than a page, or a takedown still closing them: what this undoes goes back at once, and its
    // flags open again behind it, as they closed (D717), the first few of them with it. While the pages
    // that close them run, none is touched here: the undo would lose to each page that lands.
    const undone = await ctx.db.get(actionId);
    const closing = undone !== null && flagsStillClosing(undone, Date.now());
    const first = await flagsClosedBy(ctx, actionId, flagsPage());
    if (closing || (opts.behind === true && first.ids.length > 0)) {
      await markFlags(ctx, actionId, 'flagsOpening', true);
      await schedulePage(ctx, 0, 'reopenFlagsRest', {
        ...(await auditContextOf(ctx)),
        actorId: actor._id,
        actionId,
        flagIds: [],
        reason,
        withUndoOf,
        reopenedAll: [],
        after: 0,
        now: Date.now(),
      });
      return;
    }
    if (first.after !== undefined) {
      await reopenFlagStep(ctx, actor, actionId, first.ids, reason, {
        withUndoOf,
        reopenedAll: [],
        after: first.after,
        now: Date.now(),
        first: true,
        most: Math.min(FLAGS_OPENED_AT_ONCE, flagsPage()),
      });
      return;
    }
  }
  const ids = new Set<Id<'contentFlags'>>(alsoFlagId ? [alsoFlagId] : []);
  for (const decision of decisionsOf(await ctx.db.get(actionId))) {
    const closed = await flagsClosedBy(ctx, decision, DECISION_FLAGS_MAX);
    // More than any decision closes: refused whole, never a window's worth reopened.
    if (closed.after !== undefined) throw new ConvexError(UNDO_TOO_LARGE);
    for (const id of closed.ids) ids.add(id);
  }
  // Each flag checked against the reopen rule — exactly (`reopenFactsOf`) — and reopened in the
  // transaction that reaches it, a page at a time: this first page refuses a flag decision's own undo
  // whole on any flag it can't reopen; inside another undo, and on every later page, such a flag is
  // left closed and named on the undo's lead row.
  await reopenFlagStep(ctx, actor, actionId, [...ids], reason, {
    ...(alsoFlagId !== undefined ? { alsoFlagId } : {}),
    withUndoOf,
    // Only a flag decision's own undo names them (its lead row's `reopened`).
    reopenedAll: withUndoOf ? [] : [...ids],
    now: Date.now(),
    first: true,
  });
}

/**
 * The next `most` flags a decision closed, by its stamp on their Inbox members, in the order the members
 * were made; `after` is where the rest start, when there are more. A cursor and not "the first few": a
 * flag an undo leaves closed keeps its stamp, and would be read again forever.
 */
async function flagsClosedBy(
  ctx: MutationCtx,
  actionId: Id<'moderationActions'>,
  most: number,
  after = 0,
): Promise<{ ids: Id<'contentFlags'>[]; after?: number }> {
  const members = await ctx.db
    .query('inboxItemMembers')
    .withIndex('by_closed_by', (q) => q.eq('closedByActionId', actionId).gt('_creationTime', after))
    .take(most + 1);
  const ids = members.slice(0, most).flatMap((m) => {
    if (m.sourceTable !== 'contentFlags') return [];
    const id = ctx.db.normalizeId('contentFlags', m.sourceId);
    return id ? [id] : [];
  });
  const last = members[most - 1];
  return members.length > most && last ? { ids, after: last._creationTime } : { ids };
}

/**
 * Flags an undo left closed, named on its lead row — the first row it wrote on the undone row's own
 * target (a flag decision's own undo: the lead flag's `reopen_flag` row; inside another undo, that
 * undo's row) — and taken off that row's `reopened` list, so the undo of the undo closes only what
 * reopened. The first page records what its check refused; a later page what its own check refuses
 * then (PR #170). Pages run one after another — each scheduled by the last, after it committed — so
 * no two write the row at once.
 */
async function recordLeftClosed(
  ctx: MutationCtx,
  actionId: Id<'moderationActions'>,
  leftClosed: readonly { flagId: Id<'contentFlags'>; why: string }[],
): Promise<void> {
  if (leftClosed.length === 0) return;
  const lead = await leadRowOf(ctx, actionId);
  if (!lead) return;
  const meta = (lead.metadata ?? {}) as {
    flagsLeftClosed?: { flagId: Id<'contentFlags'>; why: string }[];
    reopened?: Id<'contentFlags'>[];
  };
  const left = new Set<string>(leftClosed.map((l) => l.flagId));
  await ctx.db.patch(lead._id, {
    metadata: {
      ...meta,
      flagsLeftClosed: [
        ...(meta.flagsLeftClosed ?? []).filter((l) => !left.has(l.flagId)),
        ...leftClosed,
      ],
      ...(meta.reopened ? { reopened: meta.reopened.filter((id) => !left.has(id)) } : {}),
    },
  });
}

/** How one page of a flag reopen goes on: the decision's lead flag, and every flag it reopens. */
type ReopenPageOpts = {
  alsoFlagId?: Id<'contentFlags'>;
  withUndoOf: boolean;
  /** Every flag the undo reopens — this page's and the pages after — named on its lead row. */
  reopenedAll: Id<'contentFlags'>[];
  /** Where the flags not gathered yet start ({@link flagsClosedBy}); absent once all are. */
  after?: number;
  now: number;
};

/**
 * **A flag decision's undo, one page of its flags** (PR #170) — the same act on every page. Each flag
 * the page reaches is checked in this transaction, as the first page checks it: still closed by this
 * decision (a later page: its member stamped with it — an undo of the undo, or a colleague's decision,
 * stamps another), still closed at all, and able to reopen beside what is open on its target now
 * (`reopenFactsOf`, exact point reads; the actor check). One that can't is refused — the lead flag of
 * a flag decision's own undo throws, rolling the whole undo back — or left closed and recorded on the
 * lead row. One that can is put back to open, its `reopen_flag` row written, its member reconciled
 * from the patched copy (`syncReopened`) as one batch, while the transaction's live metrics hold one
 * more flag's check and reopen at their worst and every refresh the batch owes — always one at
 * least. Each target's hold and each counter moved once a page. The rest follow in
 * `inboxWrites.reopenFlagsRest`, which stops once the undo's lead row is itself undone.
 */
async function reopenFlagStep(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  actionId: Id<'moderationActions'>,
  ids: readonly Id<'contentFlags'>[],
  reason: string,
  opts: ReopenPageOpts & { first: boolean; most?: number },
): Promise<Id<'contentFlags'>[]> {
  const { now, alsoFlagId } = opts;
  const targets = new Map<string, { type: string; id: string }>();
  const counted = new Map<string, { count: number; at: number }>();
  const leftClosed: { flagId: Id<'contentFlags'>; why: string }[] = [];
  const { most = flagsPage() } = opts;
  const under = decisionsOf(await ctx.db.get(actionId));
  const reopened: Id<'contentFlags'>[] = [];
  let done = 0;
  const reads = reopenReads(ctx);
  await inboxBatch(ctx, async () => {
    for (const id of ids) {
      if (done > 0 && done >= most) break;
      if (done > 0) {
        const m = await ctx.meta.getTransactionMetrics();
        const refreshes = (owedRefreshes(ctx) + 1) * refreshCost().bytesRead;
        if (
          m.bytesRead.remaining < FLAG_REOPEN_COST.bytesRead + refreshes + REOPEN_HEADROOM ||
          m.bytesWritten.remaining < FLAG_REOPEN_COST.bytesWritten + REOPEN_HEADROOM ||
          m.databaseQueries.remaining < FLAG_REOPEN_COST.databaseQueries + QUERY_HEADROOM ||
          m.documentsRead.remaining < FLAG_REOPEN_COST.documentsRead + QUERY_HEADROOM
        ) {
          break;
        }
      }
      done++;
      if (!opts.first) {
        const member = await ctx.db
          .query('inboxItemMembers')
          .withIndex('by_source', (q) => q.eq('sourceTable', 'contentFlags').eq('sourceId', id))
          .first();
        if (!member?.closedByActionId || !under.includes(member.closedByActionId)) continue;
      }
      const flag = await ctx.db.get(id);
      if (!opts.first && (!flag || isOpenFlag(flag) || flag.status === 'retracted')) continue;
      const why =
        flagReopenRefusalOf(flag, flag ? await reopenFactsOf(ctx, flag) : null) ??
        flagActorRefusal(actor, flag as Doc<'contentFlags'>);
      if (why !== null) {
        // The lead flag of a flag decision's own undo: the one its offer checks (D217), so the undo
        // is refused whole. Any other flag is left closed and named.
        if (id === alsoFlagId && !opts.withUndoOf) throw new ConvexError(why);
        leftClosed.push({ flagId: id, why });
        continue;
      }
      const open = flag as Doc<'contentFlags'>;
      const resolution = open.status as FlagResolution;
      await ctx.db.patch(open._id, {
        status: 'open',
        resolvedByUserId: undefined,
        resolvedAt: undefined,
      });
      targets.set(`${open.targetType}:${open.targetId}`, {
        type: open.targetType,
        id: open.targetId,
      });
      if (open.resolvedAt !== undefined && metricDay(open.resolvedAt) === metricDay(now)) {
        const key = `${open.reason}:${resolution}`;
        counted.set(key, { count: (counted.get(key)?.count ?? 0) + 1, at: open.resolvedAt });
      }
      // A flag decision's own undo: the undone row's flag carries every reopened flag (`reopened`),
      // so the undo of this undo closes them all again in one act; the others undo with it. Inside
      // another undo, each undoes with that one.
      const lead = open._id === alsoFlagId && !opts.withUndoOf;
      await writeAudit(ctx, {
        actorId: actor._id,
        action: 'reopen_flag',
        targetType: 'contentFlag',
        targetId: open._id,
        reason,
        metadata: {
          reopens: actionId,
          prev: { status: resolution },
          ...(lead ? { reopened: opts.reopenedAll } : { withActionId: actionId }),
          ...(lead && under.length > 1 ? { heldUnder: under.slice(1) } : {}),
        },
        createdAt: now,
      });
      // Its member reopens (its item with it) from the patched copy, whatever stamp it carries.
      await syncReopened(
        ctx,
        flagSource(open._id),
        { ...open, status: 'open', resolvedByUserId: undefined, resolvedAt: undefined },
        reads,
      );
      reopened.push(open._id);
    }
  });
  // The lead row names what this page left closed (and drops it from its `reopened` list).
  await recordLeftClosed(ctx, actionId, leftClosed);
  // An open complaint holds withdrawn content back from erasure again (D248).
  for (const { type, id } of targets.values()) await holdMoved(ctx, type, id, now);
  for (const [key, { count, at }] of counted) {
    await bumpMetricMetaCounter(ctx, 'flag_dispositions', key, -count, at);
  }
  const rest = ids.slice(done);
  if (rest.length > 0 || opts.after !== undefined) {
    for (const id of under) await markFlags(ctx, id, 'flagsOpening', true);
    await schedulePage(ctx, FLAG_PAGE_GAP_MS, 'reopenFlagsRest', {
      ...(await auditContextOf(ctx)),
      actorId: actor._id,
      actionId,
      flagIds: [...rest],
      reason,
      ...(alsoFlagId !== undefined ? { alsoFlagId } : {}),
      withUndoOf: opts.withUndoOf,
      reopenedAll: opts.reopenedAll,
      ...(opts.after !== undefined ? { after: opts.after } : {}),
      now,
    });
  } else {
    for (const id of under) await markFlags(ctx, id, 'flagsOpening', null);
  }
  return reopened;
}

/** Index ranges and documents a page keeps past its flags. */
const QUERY_HEADROOM = 200;

/**
 * A flag decision's undo, a later page: the rest checked and reopened as the first page does, under the
 * undo and `via` it had. It stops while the undo is itself undone.
 *
 * **Unless a takedown stands on the content again** (D717): hidden once more while the undo was still
 * opening its flags, by another press or by the undo undone. That takedown answers them all, and its own
 * walk may have passed the ones still closed. So each page closes what it opened again under it, and the
 * takedown's own undo finds every one. Should that be undone too, the pages go on opening them.
 */
export async function reopenFlagsRestPage(
  ctx: MutationCtx,
  args: Omit<ReopenPageOpts, 'alsoFlagId'> &
    AuditContext & {
      actorId: Id<'profiles'>;
      actionId: Id<'moderationActions'>;
      flagIds: Id<'contentFlags'>[];
      reason: string;
      alsoFlagId?: Id<'contentFlags'>;
      /** Fewer than a page, when it is run again. */
      most?: number;
    },
): Promise<void> {
  const actor = await ctx.db.get(args.actorId);
  if (!actor) return;
  const { actorId: _a, actionId, flagIds, reason, undoOf, via, after, ...opts } = args;
  const { most = flagsPage() } = opts;
  // The flags gathered are done, and there are more: the next page's worth.
  const next =
    flagIds.length === 0 && after !== undefined
      ? await flagsClosedBy(ctx, actionId, most, after)
      : { ids: flagIds, ...(after !== undefined ? { after } : {}) };
  const lead = await leadRowOf(ctx, actionId);
  const about = next.ids[0] ? await ctx.db.get(next.ids[0]) : null;
  const takedown = lead && about ? await takedownOver(ctx, about, lead) : null;
  // Whether the undo holds as things are now, and not whether it was ever undone: that may have been undone in
  // turn. A takedown put back by undoing its undo, and then restored, is over, but still answered its flags.
  if (lead && takedown === null && (await isUndone(ctx, lead._id))) {
    for (const id of decisionsOf(await ctx.db.get(actionId))) {
      await markFlags(ctx, id, 'flagsOpening', null);
    }
    return;
  }
  const reopened = await asContinuationOf(ctx, { undoOf, via }, () =>
    reopenFlagStep(ctx, actor, actionId, next.ids, reason, {
      ...opts,
      ...(next.after !== undefined ? { after: next.after } : {}),
      // Opened and closed again is twice the work.
      most: takedown ? Math.max(1, Math.floor(most / 2)) : most,
      first: false,
    }),
  );
  if (takedown) await closeUnderTakedown(ctx, takedown, reopened);
}

/** These flags, closed under the takedown standing on what they're about, as its own walk closes them. */
async function closeUnderTakedown(
  ctx: MutationCtx,
  takedown: Doc<'moderationActions'>,
  ids: readonly Id<'contentFlags'>[],
): Promise<void> {
  const by = takedown.actorId ? await ctx.db.get(takedown.actorId) : null;
  if (!by) return;
  const flags: Doc<'contentFlags'>[] = [];
  for (const id of ids) {
    const flag = await ctx.db.get(id);
    if (flag && isOpenFlag(flag) && flagActorRefusal(by, flag) === null) flags.push(flag);
  }
  const { undoesActionId: undoOf } = takedown;
  await asContinuationOf(ctx, undoOf !== undefined ? { undoOf } : {}, () =>
    closeFlagsUnder(
      ctx,
      by,
      flags,
      {
        resolution: 'actioned',
        decision: takedown.action === 'hide' ? 'hidden' : 'removed',
        reason: takedown.reason ?? '',
        defaulted: false,
        now: Date.now(),
        lead: takedown._id,
      },
      { most: flags.length },
    ),
  );
}

/**
 * **The flags on content whose status an undo just put back** (D717). What the undone decision closed opens
 * again. An undo that takes the content down again closes them too, under its own row, in two cases:
 * - **it brings a takedown back**, the undo of a takedown's undo: that is the whole takedown again, its
 *   flags with it;
 * - **the takedown it goes back to never finished** closing its flags: the undone decision came while it was.
 *
 * Otherwise the flags were open while it was down, and they're open again.
 */
export async function settleFlagsOfContentUndo(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  row: Doc<'moderationActions'>,
  reason: string,
): Promise<void> {
  const own = await leadRowOf(ctx, row._id);
  const standing = await standingOn(ctx, row.targetType as VerdictTargetType, row.targetId);
  const again =
    own !== undefined &&
    standing?.actionId === own._id &&
    standing.kind !== 'retracted' &&
    ((await bringsTakedownBack(ctx, row)) || (await leftClosing(ctx, row)))
      ? standing.kind
      : null;
  if (own && again) {
    await ctx.db.patch(own._id, { metadata: { ...own.metadata, closesFlags: true } });
  }
  await reopenFlagsClosedBy(ctx, actor, row._id, reason, {
    withUndoOf: true,
    behind: again !== null,
  });
  for (const held of await undoneAgainWith(ctx, row)) {
    await reopenFlagsClosedBy(ctx, actor, held, reason, { withUndoOf: true, behind: true });
  }
  if (own && again) {
    await closeFlagsOnTakedown(ctx, actor, {
      targetType: row.targetType as Doc<'contentFlags'>['targetType'],
      targetId: row.targetId,
      status: again,
      reason,
      lead: own._id,
    });
  }
}

/**
 * The decisions undone again by undoing `row`, that still have flags closed under them and no page on its way
 * to open them. `row` put them back by undoing their undo before that had opened every flag, and the pages
 * stopped there.
 */
async function undoneAgainWith(
  ctx: MutationCtx,
  row: Doc<'moderationActions'>,
): Promise<Id<'moderationActions'>[]> {
  const undoneBy = (r: Doc<'moderationActions'> | null) =>
    r?.undoesActionId ? ctx.db.get(r.undoesActionId) : null;
  const again: Id<'moderationActions'>[] = [];
  for (
    let at = await undoneBy(await undoneBy(row));
    at !== null;
    at = await undoneBy(await undoneBy(at))
  ) {
    const said = (at.metadata as FlagPagesMeta | undefined)?.flagsOpening;
    const opening = said !== undefined && !flagsStopped(at, 'flagsOpening', Date.now());
    if (!opening && (await flagsClosedBy(ctx, at._id, 1)).ids.length > 0) again.push(at._id);
  }
  return again;
}

/** Whether `row`, being undone, is the undo of a takedown, or of an undo that took the flags down with it. */
async function bringsTakedownBack(
  ctx: MutationCtx,
  row: Doc<'moderationActions'>,
): Promise<boolean> {
  const of = row.undoesActionId ? await ctx.db.get(row.undoesActionId) : null;
  if (of?.metadata?.closesFlags === true) return true;
  if ((row.undoDepth ?? 0) % 2 === 0) return false;
  const root = row.undoRoot ? await ctx.db.get(row.undoRoot) : null;
  return root?.action === 'hide' || root?.action === 'remove';
}

/** Whether `row` ended a takedown that was still closing its flags. */
async function leftClosing(ctx: MutationCtx, row: Doc<'moderationActions'>): Promise<boolean> {
  const ended = await ctx.db
    .query('contentVerdicts')
    .withIndex('by_ended_by', (q) => q.eq('endedByActionId', row._id))
    .first();
  const takedown = ended ? await ctx.db.get(ended.actionId) : null;
  return takedown?.metadata?.flagsClosing !== undefined;
}
