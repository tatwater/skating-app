/**
 * The undo engine (D226, B01 §11).
 *
 * `lib/undoPolicy.ts` says what undoes each verb; this decides whether *this* row can be undone by
 * *this* person right now, and runs it:
 *
 * - **Already undone** — a row whose `undoesActionId` points at it exists.
 * - **Overtaken** — a later row on the same target exists ("a later write means no undo", the
 *   founder's call): History links to what overtook it instead of offering Undo.
 * - **Capability** — the undoer must hold the inverse's capability (D217); it is never offered
 *   otherwise.
 * - **Reason** — asked only when the value the undo puts back takes something away from skaters.
 *
 * The undo itself runs the inverse verb's own helper inside {@link asUndoOf}, so its side effects run
 * and every row it writes is tagged as the undo. Then, whatever the verb, the Corpus task the row
 * decided reopens (B01-7a, {@link runUndo}).
 */

import { isLeaving } from '@skating/core';
import { ConvexError } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { asUndoOf, composed, fitComposed } from './audit';
import { hasCapability } from './auth';
import { authorDeletedRefusal, contentFactsCost, contentFactsOn } from './authorDeletion';
import { reopenTask, withReopening } from './corpusTasks';
import { ownContentRefusal } from './ownContent';
import { type PersonWrite, refusalFor, writeRefusal } from './peopleCan';
import { factsOfRow, personRowOf, rowlessProfile } from './peopleRows';
import { type ReadBudget, ROW_MAX, requestBudget, type Share, type WaveCost } from './readBudget';
import { supportRefusalError } from './supportThread';
import { undoHandlers } from './undoHandlers';
import { UNDO_POLICY, type UndoRule, undoCapability, WORKSTREAM_MODE } from './undoPolicy';
import { UNDO_CHECKED_ELSEWHERE, undoReader } from './undoReads';
import {
  ALREADY_PUT_BACK,
  meta,
  type UndoHandler,
  type UndoScope,
  type UndoViewer,
  type UndoWriters,
} from './undoTypes';

/** How long after acting the toast offers its undo (D226). History has no limit. */
export const TOAST_UNDO_MS = 10_000;

export type UndoState =
  | { state: 'available'; needsReason: boolean }
  | { state: 'undone'; byActionId: Id<'moderationActions'> }
  | { state: 'overtaken'; byActionId: Id<'moderationActions'> }
  | { state: 'unavailable'; why: string };

/** The handler for a row, if its verb is undoable in this build. */
function handlerFor(row: Doc<'moderationActions'>): UndoHandler | null {
  return undoHandlers()[row.action] ?? null;
}

/**
 * How many rows tagged with one undo are read to find that undo's own row. An undo tags every row it
 * writes (`asUndoOf`, and its continuations): a Post's undo a row per member it moves (at most
 * `POST_MAX_REPORTS`), then the Post's own; a flag decision's undo a `reopen_flag` row a flag, hundreds. Whether the row
 * was undone is decided by any one of them (PR #170: the cap can't change that answer); which row the
 * state names is cosmetic — every tagged row is the one undo's, by the one actor.
 */
const UNDO_TAG_READ = 32;

/** One audit row read at its worst: what each of the engine's audit-row reads reserves on a page. */
const AUDIT_ROW: WaveCost = { bytes: ROW_MAX.moderationAction, reads: 1 };

/** Whether `tagged`, a row tagged as undoing `row`, is the undo's own row: on the same target. */
const onTargetOf = (tagged: Doc<'moderationActions'>, row: Doc<'moderationActions'>) =>
  tagged.targetType === row.targetType && tagged.targetId === row.targetId;

/** The newest row tagged as undoing `id`, older than `before` when given: one read. */
function newestTag(
  ctx: QueryCtx | MutationCtx,
  share: Share,
  id: Id<'moderationActions'>,
  before?: number,
): Promise<Doc<'moderationActions'> | null> {
  return share.read('moderationAction', () =>
    ctx.db
      .query('moderationActions')
      .withIndex('by_undoes', (q) => {
        const tagged = q.eq('undoesActionId', id);
        return before === undefined ? tagged : tagged.lt('_creationTime', before);
      })
      .order('desc')
      .first(),
  );
}

/**
 * The row that undid `row`, if one did: **the undo's own row on the same target**, not the first row
 * the undo happened to write. An undo writes its cascade first (a Post's undo moves its members, each
 * with a row tagged as undoing the Post's), and its own row last, so the newest tagged row on the
 * target is the one. With no tagged row on the target among the newest {@link UNDO_TAG_READ}, the
 * newest tagged row stands in: it still says the row was undone, which is what the state decides.
 * `lib/undoChains` follows a chain of undos link by link through this. The newest tagged row is read
 * first, alone — almost always the answer — and the rest only when it is on another target.
 */
export async function undoRowOf(
  ctx: QueryCtx | MutationCtx,
  row: Doc<'moderationActions'>,
): Promise<Doc<'moderationActions'> | null> {
  const first = await newestTag(ctx, FREE, row._id);
  if (first === null || onTargetOf(first, row)) return first;
  const rest = await ctx.db
    .query('moderationActions')
    .withIndex('by_undoes', (q) =>
      q.eq('undoesActionId', row._id).lt('_creationTime', first._creationTime),
    )
    .order('desc')
    .take(UNDO_TAG_READ - 1);
  return rest.find((r) => onTargetOf(r, row)) ?? first;
}

/** Each target's newest audit row, as a query has learned it (a mutation reads afresh). */
const NEWEST = new WeakMap<object, Map<string, Doc<'moderationActions'> | null>>();

const targetKeyOf = (row: Pick<Doc<'moderationActions'>, 'targetType' | 'targetId'>) =>
  `${row.targetType}\u0001${row.targetId}`;

/**
 * **The newest audit row on a target, never re-reading a row in hand** (Bo46). `inHand` is the
 * newest of the rows the caller already holds on that target: only a row created after it is read
 * (an empty range when it is the newest — the usual case, a page's own row — so a row is read for its
 * page once, never again for its undo state); none found, `inHand` is the newest.
 */
async function newestAfter(
  ctx: QueryCtx | MutationCtx,
  share: Share,
  inHand: Doc<'moderationActions'>,
): Promise<Doc<'moderationActions'>> {
  const later = await share.read('moderationAction', () =>
    ctx.db
      .query('moderationActions')
      .withIndex('by_target', (q) =>
        q
          .eq('targetType', inHand.targetType)
          .eq('targetId', inHand.targetId)
          .gt('_creationTime', inHand._creationTime),
      )
      .order('desc')
      .first(),
  );
  return later ?? inHand;
}

/** A row of a page its budget had no room to read whole: the page ends before it (Bo46). */
export const CUT: unique symbol = Symbol('cut');
export type Cut = typeof CUT;

/** A read handed through as is, charged to nothing: the engine's reads when no page budget runs them. */
const FREE: Share = {
  read: (_kind, get) => get(),
  take: (_kind, _n, read) => read(),
};

/**
 * How one step of the engine's reads runs over its items, in page order: all at once, uncharged
 * ({@link undoStates}) — or in waves over the request's budget ({@link undoStatesWithin}), each item
 * admitted at its declared worst case and charged what it really weighs, every item from the first
 * the budget can't reserve answered {@link CUT} (`ReadBudget.waves`: the same items for the same
 * data, whatever order reads settle in).
 */
type Steps = <T, R>(
  items: readonly T[],
  cost: (item: T) => WaveCost,
  read: (item: T, share: Share) => Promise<R>,
) => Promise<(R | Cut)[]>;

const allAtOnce: Steps = (items, _cost, read) => Promise.all(items.map((item) => read(item, FREE)));
const inWaves =
  (budget: ReadBudget): Steps =>
  <T, R>(
    items: readonly T[],
    cost: (item: T) => WaveCost,
    read: (item: T, share: Share) => Promise<R>,
  ) =>
    budget.waves<T, R | Cut>(items, cost, read, () => CUT);

/**
 * Whether `row` can be undone by `viewer`, and if not, why — {@link undoStates} for one row. `list`
 * unless the caller says the row is the one in view (`one`: the toast, `runUndo`) — so a page that
 * still asks row by row (People's) never runs a refusal only a single view can afford.
 */
export async function undoState(
  ctx: QueryCtx | MutationCtx,
  viewer: UndoViewer,
  row: Doc<'moderationActions'>,
  scope: UndoScope = 'list',
  /** `write`: the undo itself, whose refusal says why in full (the write's own words, D252). */
  audience: Audience = 'read',
): Promise<UndoState> {
  return (await undoStates(ctx, viewer, [row], scope, audience))[0] as UndoState;
}

/** Who reads a refusal: a page (`read`), or the undo's own write, which says why in full. */
type Audience = 'read' | 'write';

/**
 * A person-rule refusal as `viewer` may read it: a last-holder sentence names who holds a grant, a
 * holder's to read (as on the person page) — or the undo's own write, which keeps its words.
 */
function personRefusalFor(why: string, viewer: UndoViewer, audience: Audience): string {
  return refusalFor(why, audience === 'write' ? 'write' : viewer);
}

/**
 * **Whether each row of a page can be undone by `viewer`, and if not, why** (B01-3h) — the one
 * reading every History, feed and People page takes for its rows, in a handful of rounds whatever the
 * page's length. Its reads run in steps, each over every row still standing at once:
 *
 * 1. The policy and the handler (no read); then the undoing row and the target's newest together —
 *    the newest once a query per target, and never a row the caller holds (`newestAfter`); the
 *    blocked rule; an author's deletion (each content item once); a person's write rule, from their
 *    People row (each person once), the viewer's capability and leaving. A person with no People row
 *    yet has their profile read from the request's budget **in page order**, after every row's first
 *    step, so which ones the budget reaches never depends on settling order.
 * 2. The rows still standing whose verb checks the row as it stands, **in page order**, in waves
 *    over the request's budget (`ReadBudget.waves`): each refusal reserves its declared worst case
 *    before it reads; the rows past what the budget can reserve say "check elsewhere"
 *    ({@link UNDO_CHECKED_ELSEWHERE}). Which ones depends only on the data, never on which promise
 *    settles first — the same page every time.
 *
 * The first step's reads are charged to nothing here: a page that must stop before the read limit
 * by what its rows really weigh takes {@link undoStatesWithin}, the same rule with every read charged.
 */
export async function undoStates(
  ctx: QueryCtx | MutationCtx,
  viewer: UndoViewer,
  rows: readonly Doc<'moderationActions'>[],
  /** `one` where a single target is in view (its refusals may read more); a page is a `list`. */
  scope: UndoScope = 'list',
  audience: Audience = 'read',
): Promise<UndoState[]> {
  return (await statesOf(ctx, viewer, rows, scope, audience, null)) as UndoState[];
}

/**
 * **A page's undo states, every read charged to the request's budget** (Bo46) — {@link undoStates}'
 * rule, step for step, for a page whose rows can weigh up to the document limit: each step's reads
 * are admitted in page order, in waves over `requestBudget(ctx)` (which the caller opened at what the
 * page may read), each at its declared worst case and then charged what it really weighs. A row
 * whose state the budget can't read whole — its undoing row, its target's newest, its content, its
 * person, its refusal — is {@link CUT}, and so is every row after it: the page ends before it and the
 * next page reads it with a budget of its own. So no row is drawn with an answer the undo's own write
 * would give differently, nor with "check elsewhere" for want of room. The one read that never cuts
 * is the search past the newest undoing row for the undo's own (rare, and cosmetic: which row the
 * state names, never whether it was undone).
 *
 * With `head` (`rows` is the page's first row alone: `headFirst`), a check the budget can't reserve
 * answers as {@link undoStates} does — "check elsewhere", "open the person" — rather than cut: a page
 * always moves on, and a refusal that declares more than a page can ever reserve would otherwise
 * hold its *Older* in place for good. Its other reads are the page's to leave room for.
 */
export async function undoStatesWithin(
  ctx: QueryCtx,
  viewer: UndoViewer,
  rows: readonly Doc<'moderationActions'>[],
  { scope = 'list', head = false }: { scope?: UndoScope; head?: boolean } = {},
): Promise<(UndoState | Cut)[]> {
  const out = await statesOf(ctx, viewer, rows, scope, 'read', {
    budget: requestBudget(ctx),
    head,
  });
  const first = out.indexOf(CUT);
  if (first >= 0) out.fill(CUT, first);
  return out;
}

/** What the person rule asks of a row on a person, once their People row is read. */
interface PersonAsk {
  id: Id<'profiles'>;
  write: () => PersonWrite;
}

/**
 * {@link undoStates}' steps; with `cuts`, every read charged to its budget in page order and a row
 * the budget can't read whole {@link CUT} (rows past a cut are read no further) — but for a page's
 * head, whose checks past the budget answer as without it ({@link undoStatesWithin}).
 */
async function statesOf(
  ctx: QueryCtx | MutationCtx,
  viewer: UndoViewer,
  rows: readonly Doc<'moderationActions'>[],
  scope: UndoScope,
  audience: Audience,
  cuts: { budget: ReadBudget; head: boolean } | null,
): Promise<(UndoState | Cut)[]> {
  const budget = cuts?.budget ?? null;
  // Whether a check past the budget cuts this row, or answers as an uncharged page does.
  const cutsRow = (index: number) => cuts !== null && !(cuts.head && index === 0);
  const steps = budget === null ? allAtOnce : inWaves(budget);
  const out = new Array<UndoState | Cut | undefined>(rows.length);
  const handlers = new Array<UndoHandler | undefined>(rows.length);
  // The first row cut: nothing at or after it is read further.
  let cutAt = rows.length;
  const cut = (index: number) => {
    cutAt = Math.min(cutAt, index);
  };
  const standing = () =>
    rows.flatMap((row, index) =>
      index < cutAt && out[index] === undefined
        ? [{ row, index, handler: handlers[index] as UndoHandler }]
        : [],
    );

  // The policy and the handler: no read.
  rows.forEach((row, index) => {
    const rule = UNDO_POLICY[row.action];
    if (rule.undo.kind === 'none') out[index] = { state: 'unavailable', why: rule.undo.why };
    else if (rule.undo.kind === 'later') {
      out[index] = {
        state: 'unavailable',
        why: `Undo for this arrives with ${WORKSTREAM_MODE[rule.undo.workstream]}.`,
      };
    } else {
      const handler = handlerFor(row);
      if (handler) handlers[index] = handler;
      else out[index] = { state: 'unavailable', why: 'Undo for this is not built yet.' };
    }
  });

  // The undoing row and the target's newest, in one step (B01-3h): a target's newest once a query,
  // however many lines share it, and past the newest row the caller holds on it (Bo46).
  const isQuery = !('insert' in ctx.db);
  const known = isQuery
    ? (NEWEST.get(ctx) ?? new Map<string, Doc<'moderationActions'> | null>())
    : null;
  if (known) NEWEST.set(ctx, known);
  const inHand = new Map<string, Doc<'moderationActions'>>();
  for (const row of rows) {
    const held = inHand.get(targetKeyOf(row));
    if (held === undefined || row._creationTime > held._creationTime) {
      inHand.set(targetKeyOf(row), row);
    }
  }
  const newest = new Map<string, Doc<'moderationActions'> | null>(known ?? []);
  type First = { tag: number } | { target: string; index: number };
  const firstItems: First[] = [];
  for (const { row, index } of standing()) {
    firstItems.push({ tag: index });
    const key = targetKeyOf(row);
    if (!newest.has(key)) {
      newest.set(key, null);
      firstItems.push({ target: key, index });
    }
  }
  const firstReads = await steps(
    firstItems,
    () => AUDIT_ROW,
    (item, share): Promise<Doc<'moderationActions'> | null> =>
      'tag' in item
        ? newestTag(ctx, share, (rows[item.tag] as Doc<'moderationActions'>)._id)
        : newestAfter(ctx, share, inHand.get(item.target) as Doc<'moderationActions'>),
  );
  const tags = new Map<number, Doc<'moderationActions'> | null>();
  firstItems.forEach((item, k) => {
    const got = firstReads[k];
    if (got === CUT) cut('tag' in item ? item.tag : item.index);
    else if ('tag' in item) tags.set(item.tag, got ?? null);
    else {
      newest.set(item.target, got ?? null);
      known?.set(item.target, got ?? null);
    }
  });

  // The undo's own row, past a newest tagged row on another target (rare): one older tagged row at a
  // time to {@link UNDO_TAG_READ}, or all at once uncharged. Out of room, the newest stands in.
  const deeper = standing().filter(({ row, index }) => {
    const tag = tags.get(index);
    return tag !== undefined && tag !== null && !onTargetOf(tag, row);
  });
  if (budget === null) {
    await Promise.all(
      deeper.map(async ({ row, index }) => {
        tags.set(index, await undoRowOf(ctx, row));
      }),
    );
  } else {
    let searching = deeper.map(({ row, index }) => ({
      row,
      index,
      last: tags.get(index) as Doc<'moderationActions'>,
    }));
    for (let n = 1; n < UNDO_TAG_READ && searching.length > 0; n++) {
      const got = await steps(
        searching,
        () => AUDIT_ROW,
        ({ row, last }, share) => newestTag(ctx, share, row._id, last._creationTime),
      );
      searching = searching.flatMap((s, k) => {
        const tag = got[k];
        if (tag === CUT || tag === null || tag === undefined) return [];
        if (onTargetOf(tag, s.row)) {
          tags.set(s.index, tag);
          return [];
        }
        return [{ ...s, last: tag }];
      });
    }
  }

  // Undone, overtaken, blocked: no read.
  for (const { row, index, handler } of standing()) {
    const undoneBy = tags.get(index);
    if (undoneBy) {
      out[index] = { state: 'undone', byActionId: undoneBy._id };
      continue;
    }
    // A row about one part of a shared target (a ticket's note or reply) is held current by its own
    // refusal, which reads that part (`UndoHandler.overtakenByTarget`). A row that erases its target
    // overtakes nothing: the target's own refusal says what became of it (B06: a conversation an
    // admin's Erase is erasing is refused as that, coded — never "something changed this since").
    const latest = newest.get(targetKeyOf(row)) ?? null;
    if (
      handler.overtakenByTarget !== false &&
      latest &&
      latest._id !== row._id &&
      latest._creationTime > row._creationTime &&
      !SAYS_ITS_OWN_REFUSAL.has(latest.action)
    ) {
      out[index] = { state: 'overtaken', byActionId: latest._id };
      continue;
    }
    const blocked = handler.blocked?.(row, viewer) ?? null;
    if (blocked) out[index] = { state: 'unavailable', why: blocked };
  }

  // Content its author deleted stays as the deletion left it (D248). The author's own row usually
  // overtakes the takedown above; a withdrawal stamped with no row of its own (a backfill) doesn't,
  // so the undo would be offered and then refused — read the stamp, and give the refusal here. The
  // same read says who wrote it: an undo is a decision on it, never its author's (D269) — rows from
  // before that rule, where a moderator acted on their own content, included. Each item read once.
  const contentItems: { key: string; index: number; row: Doc<'moderationActions'> }[] = [];
  const contentAsked = new Set<string>();
  for (const { row, index } of standing()) {
    const key = targetKeyOf(row);
    if (contentFactsCost(row.targetType) === null || contentAsked.has(key)) continue;
    contentAsked.add(key);
    contentItems.push({ key, index, row });
  }
  const contentReads = await steps(
    contentItems,
    ({ row }) => contentFactsCost(row.targetType) as WaveCost,
    ({ row }, share) =>
      contentFactsOn(ctx as QueryCtx, row.targetType, row.targetId, (kind, get) =>
        share.read(kind, get),
      ),
  );
  const facts = new Map<string, Awaited<ReturnType<typeof contentFactsOn>>>();
  contentItems.forEach(({ key, index }, k) => {
    const got = contentReads[k];
    if (got === CUT || got === undefined) cut(index);
    else facts.set(key, got);
  });
  for (const { row, index } of standing()) {
    const content = facts.get(targetKeyOf(row));
    if (content === undefined) continue;
    if (content.authorDeletedAt !== undefined) {
      out[index] = {
        state: 'unavailable',
        why: authorDeletedRefusal(meta(row).priorStatus, true),
      };
      continue;
    }
    const own = ownContentRefusal(viewer, content.authorId);
    if (own !== null) out[index] = { state: 'unavailable', why: own };
  }

  // A change to a person is refused through the same rule its forward write uses (`lib/peopleCan`):
  // an account being deleted, or deleted, can't be disciplined back or forth — so History never
  // offers an undo the write would turn down. The person's facts come from their light People row,
  // each person's once (a profile can weigh a whole document, and History asks once a line).
  const asks = new Map<number, PersonAsk>();
  for (const { row, index, handler } of standing()) {
    const personWrite = handler.personWrite;
    if (row.targetType !== 'user' || personWrite === undefined) continue;
    const id = ctx.db.normalizeId('profiles', row.targetId);
    if (!id) out[index] = { state: 'unavailable', why: 'This account no longer exists.' };
    else asks.set(index, { id, write: () => personWrite(row) });
  }
  const personItems: { id: Id<'profiles'>; index: number }[] = [];
  const personAsked = new Set<string>();
  for (const [index, { id }] of asks) {
    if (personAsked.has(id)) continue;
    personAsked.add(id);
    personItems.push({ id, index });
  }
  const personReads = await steps(
    personItems,
    () => ({ bytes: ROW_MAX.personRow, reads: 1 }),
    ({ id }, share) => share.read('personRow', () => personRowOf(ctx as QueryCtx, id)),
  );
  const lights = new Map<string, Doc<'peopleRows'> | null>();
  personItems.forEach(({ id, index }, k) => {
    const got = personReads[k];
    if (got === CUT || got === undefined) cut(index);
    else lights.set(id, got);
  });
  // The write rule on each person's row, every line at once (its reads — who else holds a grant — are
  // once a query, and bounded by the transaction's own bytes: `lib/grantHolders`).
  const before = new Array<Standing | RowlessPending | undefined>(rows.length);
  await Promise.all(
    standing().map(async ({ row, index, handler }) => {
      const ask = asks.get(index);
      const light = ask === undefined ? undefined : lights.get(ask.id);
      if (ask === undefined) {
        before[index] = afterPersonRule(viewer, UNDO_POLICY[row.action], row, handler);
        return;
      }
      // Someone with no row yet (before the rows backfill) is read in full, charged to the request's
      // budget; a query reads each such person once, however many rows name them.
      const rest = afterPersonRule(viewer, UNDO_POLICY[row.action], row, handler);
      if (light === null || light === undefined) {
        before[index] = { rowless: ask.id, write: ask.write, handler, row, rest };
        return;
      }
      const why = await writeRefusal(ctx, viewer, factsOfRow(light), ask.write());
      before[index] =
        why !== null
          ? { state: 'unavailable', why: personRefusalFor(why, viewer, audience) }
          : withAlreadyBack(rest, handler, row, { light });
    }),
  );
  // Started in page order, all at once: `rowlessProfile` charges as it starts, so the same page
  // reads the same people whatever order the first step's reads settled in.
  const first = await Promise.all(
    before.map((state, index) =>
      state !== undefined && 'rowless' in state
        ? afterRowlessProfile(ctx, viewer, state, audience, cutsRow(index))
        : state,
    ),
  );
  const pending: {
    index: number;
    row: Doc<'moderationActions'>;
    handler: UndoHandler;
    own: boolean;
    profile: boolean;
    back: boolean;
    cost: WaveCost;
  }[] = [];
  first.forEach((state, index) => {
    if (state === undefined || index >= cutAt) return;
    if (state === CUT) {
      cut(index);
      return;
    }
    const row = rows[index] as Doc<'moderationActions'>;
    if ('handler' in state) {
      // A row whose check reads nothing (`refusalCost` says `null`) is decided here, never queued.
      const own = state.handler.refusal
        ? state.handler.refusalCost
          ? state.handler.refusalCost(scope, row)
          : { bytes: ROW_MAX.waterBody, reads: 1 }
        : null;
      const profile = state.profileCheck === true ? PROFILE_CHECK : null;
      const cost = own && profile ? sumCost(own, profile) : (own ?? profile);
      const back = state.backOnProfile === true;
      if (cost !== null) {
        pending.push({
          index,
          row,
          handler: state.handler,
          own: own !== null,
          profile: profile !== null,
          back,
          cost,
        });
      } else {
        out[index] = back
          ? { state: 'unavailable', why: ALREADY_PUT_BACK }
          : { state: 'available', needsReason: undoNeedsReason(row) };
      }
    } else out[index] = state;
  });
  const queued = pending.filter(({ index }) => index < cutAt);
  const checked = await requestBudget(ctx).waves(
    queued,
    ({ cost }) => cost,
    async ({ row, handler, own, profile, back }, share): Promise<UndoState> => {
      const read = undoReader(ctx, share, scope);
      // The handler's own refusal first, then whether the person is already back: read now, from
      // the People row's line, or already answered from a rowless person's profile in hand.
      const why =
        (own ? await handler.refusal?.(ctx, row, read, viewer) : null) ??
        (profile ? await alreadyBackOnProfile(ctx, row, read, handler) : null) ??
        (back ? ALREADY_PUT_BACK : null);
      return why
        ? { state: 'unavailable', why }
        : { state: 'available', needsReason: undoNeedsReason(row) };
    },
    ({ index }): UndoState | Cut =>
      cutsRow(index) ? CUT : { state: 'unavailable', why: UNDO_CHECKED_ELSEWHERE },
  );
  queued.forEach(({ index }, k) => {
    const got = checked[k] as UndoState | Cut;
    if (got === CUT) cut(index);
    else out[index] = got;
  });
  // Every row answered (`Array.from`: a row cut before any step answered it is a hole in `out`).
  return Array.from(out, (state, index) => (index >= cutAt || state === undefined ? CUT : state));
}

/**
 * A row's undo state up to its refusal check: decided, or its handler, still to check — its own
 * `refusal`, then whether the person is already back ({@link withAlreadyBack}): with `profileCheck`,
 * to be read, as their People row couldn't settle it; with `backOnProfile`, already answered yes by
 * the profile a rowless person's write rule read, and given only once the handler's own refusal has
 * had its say — so a line reads the same refusal with a People row or without.
 */
type Standing = UndoState | { handler: UndoHandler; profileCheck?: true; backOnProfile?: true };
/** A person with no People row yet: their write rule waits on their profile; past it, `rest`. */
interface RowlessPending {
  rowless: Id<'profiles'>;
  write: () => PersonWrite;
  handler: UndoHandler;
  row: Doc<'moderationActions'>;
  rest: Standing;
}

/** What the already-back check reads when a person's People row can't settle it: their profile. */
const PROFILE_CHECK: WaveCost = { bytes: ROW_MAX.profile, reads: 1 };

/** Two checks' worst cases, reserved together for one line. */
function sumCost(a: WaveCost, b: WaveCost): WaveCost {
  return {
    bytes: a.bytes + b.bytes,
    reads: a.reads + b.reads,
    docs: (a.docs ?? a.reads) + (b.docs ?? b.reads),
  };
}

/**
 * **Whether the person already stands where the undo would put them** (D270, `UndoHandler.
 * alreadyBack`), asked last of the person checks — after the write rule, the viewer's capability and
 * leaving, as on every line, with a People row or without — of what the person rule read: a profile
 * settles it here, carried to after the handler's own refusal; a People row settles "still changes
 * something", and otherwise queues the profile read for the page's waves.
 */
function withAlreadyBack(
  rest: Standing,
  handler: UndoHandler,
  row: Doc<'moderationActions'>,
  facts: { light: Doc<'peopleRows'> } | { profile: Doc<'profiles'> },
): Standing {
  const back = handler.alreadyBack;
  if (back === undefined || !('handler' in rest)) return rest;
  if ('profile' in facts) {
    return back.onProfile(facts.profile, row) ? { ...rest, backOnProfile: true } : rest;
  }
  return back.onRow(facts.light, row) === 'profile' ? { ...rest, profileCheck: true } : rest;
}

/** The already-back check on the profile, read through the line's share of the page's budget. */
async function alreadyBackOnProfile(
  ctx: QueryCtx | MutationCtx,
  row: Doc<'moderationActions'>,
  read: ReturnType<typeof undoReader>,
  handler: UndoHandler,
): Promise<string | null> {
  const id = ctx.db.normalizeId('profiles', row.targetId);
  const person = id ? await read.row<'profiles'>('profile', id) : null;
  return person && handler.alreadyBack?.onProfile(person, row) ? ALREADY_PUT_BACK : null;
}

/** A rowless person's write rule, on their profile read from the request's budget. */
async function afterRowlessProfile(
  ctx: QueryCtx | MutationCtx,
  viewer: UndoViewer,
  pending: RowlessPending,
  audience: Audience,
  /** A page that cuts (`undoStatesWithin`): out of room, the row is {@link CUT}, never "open the person". */
  cuts: boolean,
): Promise<Standing | Cut> {
  const target = await rowlessProfile(ctx, pending.rowless);
  // Once a page of such rows has spent the budget, the rest say so rather than read past the limit.
  if (target === undefined) return cuts ? CUT : { state: 'unavailable', why: UNDO_NEEDS_ROWS };
  if (!target) return { state: 'unavailable', why: 'This account no longer exists.' };
  const why = await writeRefusal(ctx, viewer, target, pending.write());
  if (why !== null) return { state: 'unavailable', why: personRefusalFor(why, viewer, audience) };
  return withAlreadyBack(pending.rest, pending.handler, pending.row, { profile: target });
}

/**
 * The verbs whose row, newest on a target, leaves an older row's undo to its own refusal rather than
 * calling it overtaken: each takes its target away, and the refusal reads the target as it stands.
 */
const SAYS_ITS_OWN_REFUSAL: ReadonlySet<Doc<'moderationActions'>['action']> = new Set([
  'erase_support_conversation',
]);

/** The checks after a person's write rule: the viewer's capability and leaving, then the refusal. */
function afterPersonRule(
  viewer: UndoViewer,
  rule: UndoRule,
  row: Doc<'moderationActions'>,
  handler: UndoHandler,
): Standing {
  if (!hasCapability(viewer, undoCapability(rule, row.targetType))) {
    return { state: 'unavailable', why: 'Undoing this takes a role you do not hold.' };
  }
  // Every undo is a write, and a write is refused to an operator on their way out (D62) — so it is
  // never offered to one either, or History would draw a button the server turns down.
  if (isLeaving(viewer)) {
    return {
      state: 'unavailable',
      why: 'Your account is being deleted, so you can no longer undo.',
    };
  }
  // The row as it stands now may refuse this write (B01-3d) — asked last, in the page's waves
  // (`undoStates`): it reads a body's outline at worst, from the page's shared budget, which a line
  // this viewer could never undo anyway should not spend.
  return { handler };
}

/**
 * Whether undoing `row` will ask a reason (D226): the undo of a give-back takes something away, so it
 * asks; the undo of a take-away gives back, so it doesn't. The one rule — `undoStates` (so
 * `undo.latestOwn` and `undo.run`) answers by it, and every person write returns it beside its row,
 * so the console's toast needs no lookup. `false` for a row with no undo.
 */
export function undoNeedsReason(row: Doc<'moderationActions'>): boolean {
  const kind = UNDO_POLICY[row.action].undo.kind;
  if (kind === 'none' || kind === 'later') return false;
  return handlerFor(row)?.undoTakesAway(row) ?? false;
}

/** Why an undo on someone without a People row can't be checked on this page (before the backfill). */
export const UNDO_NEEDS_ROWS =
  'This can be checked once the People rows are built; open the person to undo it.';

/** Undo `actionId` as `actor` (already gated by the caller), with `reason` when one is needed. */
export async function runUndo(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  actionId: Id<'moderationActions'>,
  reason: string | undefined,
  writers: UndoWriters,
): Promise<void> {
  const row = await ctx.db.get(actionId);
  if (!row) throw new ConvexError('That action no longer exists');
  const state = await undoState(ctx, actor, row, 'one', 'write');
  switch (state.state) {
    case 'undone':
      throw new ConvexError('That action has already been undone');
    case 'overtaken':
      throw new ConvexError('Something changed this since; open its history to see what');
    case 'unavailable':
      // Every refusal as the plain sentence it has always been — but the support lane's coded ones
      // (B06: a conversation being erased) are coded here too, as their forward writes throw them,
      // so the toast knows them from the words alone.
      throw supportRefusalError(state.why);
  }
  const trimmed = reason?.trim() ?? '';
  if (state.needsReason && trimmed.length === 0) {
    throw new ConvexError('Undoing this takes something away from skaters, so it needs a reason');
  }
  const handler = handlerFor(row);
  if (!handler) throw new ConvexError('Undo for this is not built yet');
  // The default quotes the row's own reason — stored text, up to the cap (or past it, on a row from
  // before D261) — so it is composed and fitted here: an undo nobody typed a reason for never fails
  // on the length of the reason it quotes. A reason the person typed is theirs, held to the cap as is.
  const why =
    trimmed.length > 0
      ? trimmed
      : fitComposed(composed`Undid ${row.action.replace(/_/g, ' ')}: ${row.reason}`);
  await asUndoOf(ctx, actionId, async () => {
    // A sync inside the inverse that would re-file a task this row decided reopens it instead of
    // filing a twin (B01-7b), so the reopen below finds it open and reopened by this undo.
    await withReopening(ctx, row._id, () => handler.run({ ctx, actor, row, reason: why, writers }));
    // **One rule for every verb** (B01-7a): a row that decided a Corpus task — a lane's rename or
    // reclass, written by the Body console's own verb, and 7b's standing or removal — is undone by
    // that verb's own inverse above, and then its task reopens, its reason back on the body. A row
    // that decided none answers `'none'`. A task a later campaign already asked again answers
    // `'overtaken'` and writes nothing: the domain undo stands alone, since the question is open
    // already. A settle's own handler reopens first (the reopen is its whole undo), so this finds
    // nothing left to do there.
    await reopenTask(ctx, row._id);
  });
}
