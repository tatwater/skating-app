/**
 * The audit log's reads, one rule each. {@link auditRowsOn} — one target's rows, newest first
 * (`moderation.listActions`): with a verb, the `by_target_action` range, so the filter is in the index
 * rather than over a page already capped; without one, `by_target`. {@link auditLinksOnBody} — the
 * rows that concern one body (`bodyConsole.history`), through `auditBodyLinks`; its body-only rows
 * are the ones `auditRowsOn` reads for that `waterbody` target. {@link auditTargetLabel} — the name a
 * row's target goes by, for the feed.
 */
import { MACHINE_ACTOR, SCOPE_ALL } from '@skating/core';
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import type { ModerationAction, ModerationTargetType } from './audit';
import { personRowOf, rowlessProfile } from './peopleRows';
import { type ReadBudget, ROW_MAX, type RowKind, type WaveCost } from './readBudget';

/**
 * **The name an audit row's target goes by**, for the feed (S5): a body's from its stored library
 * row (one indexed read; never the body document, whose outline is the cost), a person's display
 * name. `null` for every other kind, and for a body or person no longer there.
 */
export async function auditTargetLabel(
  ctx: QueryCtx,
  targetType: ModerationTargetType,
  targetId: string,
): Promise<string | null> {
  const light = await lightLabel(ctx, targetType, targetId);
  return typeof light === 'object' && light !== null ? rowlessLabel(ctx, light.rowless) : light;
}

/** What a label read goes through: as is, or charged to a page's budget. */
type LabelRead = <T>(kind: RowKind, get: () => Promise<T>) => Promise<T>;
const asIs: LabelRead = (_kind, get) => get();

/** What {@link lightLabel} reads at worst for a target type; `null` for a kind with no label. */
function labelCost(targetType: ModerationTargetType): WaveCost | null {
  if (targetType === 'waterbody') return { bytes: ROW_MAX.bodyLibraryRow, reads: 1 };
  if (targetType === 'user') return { bytes: ROW_MAX.personRow, reads: 1 };
  return null;
}

/** A target's label from its light row — or, for a person with no People row yet, whose profile. */
async function lightLabel(
  ctx: QueryCtx,
  targetType: ModerationTargetType,
  targetId: string,
  read: LabelRead = asIs,
): Promise<string | null | { rowless: Id<'profiles'> }> {
  if (targetType === 'waterbody') {
    const id = ctx.db.normalizeId('waterBodies', targetId);
    if (id === null) return null;
    const row = await read('bodyLibraryRow', () =>
      ctx.db
        .query('bodyLibraryRows')
        .withIndex('by_body', (q) => q.eq('waterBodyId', id).eq('scope', SCOPE_ALL))
        .first(),
    );
    return row?.name ?? null;
  }
  if (targetType === 'user') {
    // The person's light People row, never their profile: a feed or History names a person once a
    // row, and a profile can weigh a whole document.
    const id = ctx.db.normalizeId('profiles', targetId);
    if (id === null) return null;
    const row = await read('personRow', () => personRowOf(ctx, id));
    return row ? row.displayName.trim() || row.username : { rowless: id };
  }
  return null;
}

/**
 * Someone with no People row yet (before the backfill) is read in full while the request's profile
 * budget lasts, then left unnamed. `rowlessProfile` charges as it starts.
 */
async function rowlessLabel(ctx: QueryCtx, id: Id<'profiles'>): Promise<string | null> {
  const person = await rowlessProfile(ctx, id);
  return person ? person.displayName.trim() || person.username : null;
}

/**
 * **Every row's target label, one read per distinct target** — the page's rows share them, so a feed
 * of 100 rows on a dozen bodies makes a dozen reads, and 100 rows on 100 targets at most 100 (B01-3c:
 * a read per row cost an unfiltered 100-row page 315 ms on dev). Kinds with no label read nothing.
 * Keyed `targetType\u0001targetId`; `null` where the target has no label or is gone.
 *
 * The light reads go all at once (B01-3h): a page of 100 targets is one round, not 100. The profiles
 * of people with no row yet, charged to the request's budget, are read only once `after` settles
 * (the page's other charges: its undo states), and started in page order — so which people the
 * budget reaches is the same every time, whatever order anything settled in.
 */
export async function auditTargetLabels(
  ctx: QueryCtx,
  rows: readonly { targetType: ModerationTargetType; targetId: string }[],
  after?: Promise<unknown>,
): Promise<Map<string, string | null>> {
  const distinct = new Map<string, { targetType: ModerationTargetType; targetId: string }>();
  for (const row of rows) distinct.set(targetKey(row), row);
  const keys = [...distinct.keys()];
  const light = await Promise.all(
    [...distinct.values()].map((row) => lightLabel(ctx, row.targetType, row.targetId)),
  );
  await after;
  const labels = await Promise.all(
    light.map((l) => (typeof l === 'object' && l !== null ? rowlessLabel(ctx, l.rowless) : l)),
  );
  return new Map(keys.map((key, i) => [key, labels[i] ?? null]));
}

/**
 * **{@link auditTargetLabels} with every read charged to `budget`** (Bo46): each distinct target's
 * light row in page order, in waves, at its worst case and then what it weighs; `cutAt` is the first
 * row whose target the budget had no room to name (`rows.length` when every one was), and no label
 * past it is read. A person with no People row yet is named from their profile while the request's
 * budget lasts (`rowlessProfile`), then left unnamed, as on every page.
 */
export async function auditTargetLabelsWithin(
  ctx: QueryCtx,
  rows: readonly { targetType: ModerationTargetType; targetId: string }[],
  budget: ReadBudget,
): Promise<{ labels: Map<string, string | null>; cutAt: number }> {
  const asked = new Map<
    string,
    { targetType: ModerationTargetType; targetId: string; at: number }
  >();
  rows.forEach((row, at) => {
    const key = targetKey(row);
    if (!asked.has(key)) asked.set(key, { ...row, at });
  });
  const items = [...asked].filter(([, t]) => labelCost(t.targetType) !== null);
  const light = await budget.waves<
    (typeof items)[number],
    string | null | { rowless: Id<'profiles'> } | 'cut'
  >(
    items,
    ([, t]) => labelCost(t.targetType) as WaveCost,
    ([, t], share) =>
      lightLabel(ctx, t.targetType, t.targetId, (kind, get) => share.read(kind, get)),
    () => 'cut',
  );
  let cutAt = rows.length;
  const labels = new Map<string, string | null>([...asked.keys()].map((key) => [key, null]));
  const rowless: { key: string; id: Id<'profiles'> }[] = [];
  items.forEach(([key, t], k) => {
    const got = light[k];
    if (got === 'cut') cutAt = Math.min(cutAt, t.at);
    else if (typeof got === 'object' && got !== null) rowless.push({ key, id: got.rowless });
    else labels.set(key, got ?? null);
  });
  const named = await Promise.all(rowless.map(({ id }) => rowlessLabel(ctx, id)));
  rowless.forEach(({ key }, k) => {
    labels.set(key, named[k] ?? null);
  });
  return { labels, cutAt };
}

/** The key {@link auditTargetLabels} files a target under. */
export function targetKey(row: { targetType: ModerationTargetType; targetId: string }): string {
  return `${row.targetType}\u0001${row.targetId}`;
}

export function auditRowsOn(
  ctx: QueryCtx,
  target: { targetType: ModerationTargetType; targetId: string; action?: ModerationAction },
  take: number,
): Promise<Doc<'moderationActions'>[]> {
  const { targetType, targetId, action } = target;
  return action === undefined
    ? ctx.db
        .query('moderationActions')
        .withIndex('by_target', (q) => q.eq('targetType', targetType).eq('targetId', targetId))
        .order('desc')
        .take(take)
    : ctx.db
        .query('moderationActions')
        .withIndex('by_target_action', (q) =>
          q.eq('targetType', targetType).eq('targetId', targetId).eq('action', action),
        )
        .order('desc')
        .take(take);
}

/**
 * History's *Who* as the page passes it (`?hwho=`), normalized once at the edge: the machine, a
 * well-formed person id, or — anything else, a hand-edited link's included — `dropped`, so the read
 * goes on without it (and says so) rather than fail the whole History on a validator error.
 */
export function historyActorOf(
  ctx: QueryCtx,
  raw: string | undefined,
): { actor?: Id<'profiles'> | typeof MACHINE_ACTOR; dropped: boolean } {
  if (raw === undefined) return { dropped: false };
  if (raw === MACHINE_ACTOR) return { actor: MACHINE_ACTOR, dropped: false };
  const id = ctx.db.normalizeId('profiles', raw);
  return id === null ? { dropped: true } : { actor: id, dropped: false };
}

/**
 * The audit rows that concern one body, newest first, as their links (`auditBodyLinks`) — **one rule
 * for every reader** of a body's history: `bodyConsole.history` reads it once per body in the merge
 * chain, and with `bodyOnly` it holds the rows `moderation.listActions` reads for that `waterbody`
 * target (tested to agree). With a verb, its index range; with `bodyOnly`, the rows on the body
 * itself; with an actor, that actor's rows (History's *Who*) — never a filter over a page already
 * capped. No index holds an actor with a verb or the body alone, so that pairing is refused, never
 * read as the actor's rows alone. `window` bounds the instants in the same range.
 */
export function auditLinksOnBody(
  ctx: QueryCtx,
  body: {
    waterBodyId: Id<'waterBodies'>;
    action?: ModerationAction;
    bodyOnly?: boolean;
    actor?: Id<'profiles'> | 'machine';
    window?: LinkWindow;
  },
  take: number,
): Promise<Doc<'auditBodyLinks'>[]> {
  const { waterBodyId, action, bodyOnly, actor, window } = body;
  // The time bound on the index's last field — every link index ends in `createdAt`.
  // biome-ignore lint/suspicious/noExplicitAny: one helper bounds the five indexes' ranges alike
  const timed = (q: any) => {
    if (window === undefined) return q;
    if ('at' in window) return q.eq('createdAt', window.at);
    const from = q.gte('createdAt', window.lo);
    return window.hiOpen === true
      ? from.lt('createdAt', window.hi)
      : from.lte('createdAt', window.hi);
  };
  if (actor !== undefined) {
    if (action !== undefined || bodyOnly === true) {
      throw new Error('auditLinksOnBody: an actor reads with no verb and not the body alone');
    }
    return ctx.db
      .query('auditBodyLinks')
      .withIndex('by_body_actor_time', (q) =>
        timed(q.eq('waterBodyId', waterBodyId).eq('actor', actor)),
      )
      .order('desc')
      .take(take);
  }
  if (action !== undefined && bodyOnly === true) {
    return ctx.db
      .query('auditBodyLinks')
      .withIndex('by_body_self_action_time', (q) =>
        timed(q.eq('waterBodyId', waterBodyId).eq('self', true).eq('action', action)),
      )
      .order('desc')
      .take(take);
  }
  if (action !== undefined) {
    return ctx.db
      .query('auditBodyLinks')
      .withIndex('by_body_action_time', (q) =>
        timed(q.eq('waterBodyId', waterBodyId).eq('action', action)),
      )
      .order('desc')
      .take(take);
  }
  if (bodyOnly === true) {
    return ctx.db
      .query('auditBodyLinks')
      .withIndex('by_body_self_time', (q) =>
        timed(q.eq('waterBodyId', waterBodyId).eq('self', true)),
      )
      .order('desc')
      .take(take);
  }
  return ctx.db
    .query('auditBodyLinks')
    .withIndex('by_body_time', (q) => timed(q.eq('waterBodyId', waterBodyId)))
    .order('desc')
    .take(take);
}

/**
 * A window of instants an audit read keeps: `[lo, hi]`, or `[lo, hi)` when `hiOpen`; `{ at }` alone
 * is that one instant (an *Older* page's tie, which no index orders by id).
 */
export type LinkWindow = { lo: number; hi: number; hiOpen?: boolean } | { at: number };
