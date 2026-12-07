/**
 * Who holds a per-person grant on an admin's profile, and how it is given and taken: ledger editing
 * (`canEditLedger`, D227) and expensive runs (`canRunExpensive`, D425). One rule for both, so the
 * forward mutations (`ledger.grantEditor` / `revokeEditor`, `expensiveRuns.grantRunner` /
 * `revokeRunner`), their undos (`undoHandlersCorpus.ts`), the seeds and the role changes in
 * `admin.ts` all run the same checks, whichever grant they name:
 *
 * - **Only an admin holds it.** A grant is given only to an admin, and its capability
 *   (`machinery.ledger`, `machinery.expensive`) needs the admin role as well as the grant, so a flag
 *   left on anyone else is inert.
 * - **Only a holder gives or takes it.** The gate is `requireCapability(ctx, <its capability>)` — for
 *   the ledger the same capability that edits an invoice or a rate.
 * - **Never no holder.** Taking it from the last person who can act on it is refused — so a holder can
 *   step down only once another admin holds it, and the last holder can't be demoted out of admin
 *   until someone else is given it.
 * - **Nor through discipline.** Suspending or banning the last holder who can act is refused the same
 *   way, with the same message (`lib/peopleCan.disciplineRefusal`, which `moderation.banImpl` and
 *   `moderation.suspendImpl` refuse by, and an undo putting a ban or suspension back runs too).
 * - **A demotion clears it.** Leaving admin takes every grant with it, in the same mutation and with
 *   its own audit row each, so a later promotion back to admin (or the undo of the demotion) does not
 *   quietly restore one; a holder gives it again on purpose.
 * - **Who holds it is the holders' to know** (D227, amended 2026-11-13): the People row, and the give
 *   and take rows in any history, reach only a viewer who holds that grant.
 */

import { GRANTS, type Grant, isLeaving } from '@skating/core';
import { ConvexError } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { type AuditReason, composed, typed, writePersonAudit } from './audit';
import { hasCapability, isLockedOut, isSuspendedNow } from './auth';
import {
  factsOfRow,
  readPending,
  refreshPersonRow,
  rememberedHolders,
  rememberHolders,
} from './peopleRows';
import { DOC_MAX, ReadBudget } from './readBudget';

type Profile = Doc<'profiles'>;

/** What "can still act" and "the last holder" read of a person. */
export type GrantFacts = Pick<
  Profile,
  | '_id'
  | 'role'
  | 'canEditLedger'
  | 'canRunExpensive'
  | 'status'
  | 'suspendedUntil'
  | 'deletionRequestedAt'
>;

/** What a viewer check reads: the role, every grant, and whether they are on their way out. */
export type GrantViewer = Pick<
  Profile,
  'role' | 'canEditLedger' | 'canRunExpensive' | 'deletionRequestedAt'
>;

export const LAST_EDITOR_MESSAGE =
  'They are the last person who can edit the ledger; give another admin ledger editing first';
export const LAST_RUNNER_MESSAGE =
  'They are the last person who can start expensive runs; give another admin expensive runs first';

/** One grant's names and words: everything the rule below needs to know that differs by grant. */
interface GrantSpec {
  capability: 'machinery.ledger' | 'machinery.expensive';
  /** The People row's copy (`peopleRows.ledgerEditor`, `.expensiveRunner`). */
  row: (row: Doc<'peopleRows'>) => boolean;
  give: 'grant_ledger_editor' | 'grant_expensive_runs';
  take: 'revoke_ledger_editor' | 'revoke_expensive_runs';
  /**
   * The profile patches, written out so the guard (`capabilityGates.test.ts`) finds the one module
   * that sets each grant.
   */
  set: Partial<Pick<Profile, Grant>>;
  clear: Partial<Pick<Profile, Grant>>;
  words: {
    /** Taking it from the last holder who can act. */
    last: string;
    notAdmin: string;
    already: string;
    notHeld: string;
    /** A give's default audit reason. */
    given: string;
  };
}

export const GRANT_SPECS: Readonly<Record<Grant, GrantSpec>> = {
  canEditLedger: {
    capability: 'machinery.ledger',
    row: (r) => r.ledgerEditor,
    give: 'grant_ledger_editor',
    take: 'revoke_ledger_editor',
    set: { canEditLedger: true },
    clear: { canEditLedger: undefined },
    words: {
      last: LAST_EDITOR_MESSAGE,
      notAdmin: 'Only an admin can be given ledger editing',
      already: 'They can already edit the ledger',
      notHeld: 'They cannot edit the ledger',
      given: 'Can edit the ledger',
    },
  },
  canRunExpensive: {
    capability: 'machinery.expensive',
    row: (r) => r.expensiveRunner === true,
    give: 'grant_expensive_runs',
    take: 'revoke_expensive_runs',
    set: { canRunExpensive: true },
    clear: { canRunExpensive: undefined },
    words: {
      last: LAST_RUNNER_MESSAGE,
      notAdmin: 'Only an admin can be given expensive runs',
      already: 'They can already start expensive runs',
      notHeld: 'They cannot start expensive runs',
      given: 'Can start expensive runs',
    },
  },
};

/** The grant whose last-holder sentence `why` is, if it is one. */
export function grantOfLastHolderMessage(why: string): Grant | undefined {
  return GRANTS.find((g) => GRANT_SPECS[g].words.last === why);
}

/**
 * How many admins a holders query reads at most. Admins are a handful; the bound is there so the read
 * stays bounded however the table grows.
 */
const ADMIN_READ_LIMIT = 500;
/** Before the rows backfill: the admins' profiles the check may read, at their worst. */
const PRE_ROWS_ADMIN_BUDGET = 6 * DOC_MAX;
/** Holders a write confirms from their profiles, at most — a "select few" (D227). */
const CONFIRM_IN_WRITES = 4;

/**
 * May `viewer` learn who holds `grant`? Only an admin who holds it and is not on their way out — the
 * same viewer the People row is drawn for, since anyone else "gets neither the row nor who holds it"
 * (D227). Every read that could name a holder asks this.
 */
export function seesHolders(viewer: GrantViewer, grant: Grant): boolean {
  return hasCapability(viewer, GRANT_SPECS[grant].capability) && !isLeaving(viewer);
}

/**
 * The audit rows of the ledger's own record (B01-8f): their metadata carries dollars (an invoice's
 * cents, a rate's price and what it repriced), which never reach a moderator.
 */
export const LEDGER_RECORD_ACTIONS: ReadonlySet<string> = new Set([
  'add_invoice',
  'change_invoice',
  'delete_invoice',
  'restore_invoice',
  'set_rate',
  'withdraw_rate',
  'note_rate',
]);

/**
 * `rows` as `viewer` may read them in a history: without a grant's give and take rows unless they may
 * see who holds that grant (such a row names its holder by its target, so a history that showed it to
 * anyone would undo the People row's secrecy, D227); and without the ledger's own record rows unless
 * they read the ledger (`machinery.read`, admin) — dollars never reach a moderator (B01-8f). An
 * invoice's or a rate's author is named to every admin who reads the ledger (D227, amended
 * 2026-11-29).
 */
export function withoutHiddenGrantRows<R extends { action: string }>(
  viewer: GrantViewer,
  rows: R[],
): R[] {
  const hidden = grantActionsHiddenFrom(viewer);
  return hidden.size === 0 ? rows : rows.filter((r) => !hidden.has(r.action));
}

/**
 * The audit verbs `viewer` may not read — the one rule {@link withoutHiddenGrantRows} applies, for a
 * read that filters inside its query (a staffer's decisions in `people.ts`) rather than after it: each
 * grant's rows unless they see who holds it, the ledger record's rows unless they read the ledger.
 */
export function grantActionsHiddenFrom(viewer: GrantViewer): ReadonlySet<string> {
  const hidden = new Set<string>();
  for (const grant of GRANTS) {
    if (seesHolders(viewer, grant)) continue;
    hidden.add(GRANT_SPECS[grant].give);
    hidden.add(GRANT_SPECS[grant].take);
  }
  if (!hasCapability(viewer, 'machinery.read')) {
    for (const action of LEDGER_RECORD_ACTIONS) hidden.add(action);
  }
  return hidden;
}

/** Holds `grant` and the role it needs. The capability check is `hasCapability`. */
export function holds(profile: Pick<Profile, 'role' | Grant>, grant: Grant): boolean {
  return profile.role === 'admin' && profile[grant] === true;
}

/**
 * Can write right now: not banned or deleted, not inside a suspension (`requireProfile` refuses
 * every write until it lapses), and not on their way out (a departing operator loses every write,
 * D62). A suspended holder can't use or pass the grant on, so they don't count toward "never no
 * holder" — or the last holder who can act could step down and strand it.
 */
function canStillAct(profile: GrantFacts): boolean {
  return !isLockedOut(profile) && !isSuspendedNow(profile, Date.now()) && !isLeaving(profile);
}

/** A holder who can still act. This is who counts toward "never no holder". */
function canStillHold(profile: GrantFacts, grant: Grant): boolean {
  return holds(profile, grant) && canStillAct(profile);
}

/** Admins' People rows read at most when looking for another holder. */
const ADMIN_ROWS = 200;

/**
 * Holders of `grant` who can still act, other than `exceptId` ("never no holder").
 *
 * Once the People rows exist (the rows backfill is ready, `readPending`), the holders are read from
 * admins' light rows — role, grants, status, suspension and window are all on the row, written by the
 * same writes that change them on the profile. A read (the person page's `can`, undo state) answers
 * from the rows and loads no profile; a write confirms each counted holder from its profile (at most
 * {@link CONFIRM_IN_WRITES}), so a stale row can only undercount and refuse. Before the rows exist, the
 * admins' profiles are read under the check's own allowance. Either way each grant's set is read
 * **once per request** and shared by every question — History and Decisions ask once a row — and
 * forgotten when the request writes a People row (`lib/peopleRows`), so a mutation sees its own write.
 */
export async function otherHolders(
  ctx: QueryCtx | MutationCtx,
  grant: Grant,
  exceptId: Id<'profiles'>,
): Promise<number> {
  const holders = await holdersNow(ctx, grant);
  return [...holders].filter((id) => id !== exceptId).length;
}

function holdersNow(ctx: QueryCtx | MutationCtx, grant: Grant): Promise<Set<string>> {
  let read = rememberedHolders(ctx, grant);
  if (read === undefined) {
    read = readHolders(ctx, grant);
    rememberHolders(ctx, grant, read);
  }
  return read;
}

async function readHolders(ctx: QueryCtx | MutationCtx, grant: Grant): Promise<Set<string>> {
  const { pending } = await readPending(ctx);
  if (pending.includes('rows')) {
    // Its own allowance: as many admins as six profiles at their worst — and never more than the
    // transaction really has left, less a document for whatever the caller does after; past that the
    // count is short, which refuses (safe). Only until the rows backfill has run.
    const left = (await bytesLeft(ctx)) - DOC_MAX;
    const budget = new ReadBudget(Math.max(0, Math.min(PRE_ROWS_ADMIN_BUDGET, left)));
    const admins = await budget.take('profile', budget.rows('profile', ADMIN_READ_LIMIT), (n) =>
      ctx.db
        .query('profiles')
        .withIndex('by_role', (q) => q.eq('role', 'admin'))
        .take(n),
    );
    return new Set(admins.filter((p) => canStillHold(p, grant)).map((p) => p._id));
  }
  const rows = await ctx.db
    .query('peopleRows')
    .withIndex('by_staff', (q) => q.eq('staffRank', 0))
    .take(ADMIN_ROWS);
  const counted = rows.filter(
    (r) => GRANT_SPECS[grant].row(r) && canStillHold(factsOfRow(r), grant),
  );
  // A read answers from the rows. A write — whose answer decides whether the grant can be left with
  // no holder — confirms each from its profile, so a stale row can only undercount (refuse), never
  // let the last real holder go: a select few profiles, once a mutation.
  if (!('insert' in ctx.db)) return new Set(counted.map((r) => r.userId));
  const confirmed = new Set<string>();
  for (const row of counted.slice(0, CONFIRM_IN_WRITES)) {
    // Each confirmation only while a whole profile still fits the transaction: one left unread is
    // left unconfirmed, which undercounts and refuses (safe), never a write that passes the limit.
    if ((await bytesLeft(ctx)) < 2 * DOC_MAX) break;
    const profile = await ctx.db.get(row.userId);
    if (profile && canStillHold(profile, grant)) confirmed.add(profile._id);
  }
  return confirmed;
}

/** What the transaction can still read, from its real metrics (as `lib/recurringWork.affords` reads them). */
async function bytesLeft(ctx: QueryCtx | MutationCtx): Promise<number> {
  return (await ctx.meta.getTransactionMetrics()).bytesRead.remaining;
}

/** Whether `target` is the only holder of `grant` who can still act — taking it from them is refused. */
export async function isLastHolder(
  ctx: QueryCtx | MutationCtx,
  grant: Grant,
  target: GrantFacts,
): Promise<boolean> {
  return canStillHold(target, grant) && (await otherHolders(ctx, grant, target._id)) === 0;
}

/**
 * The last-holder sentence for the first grant `target` is the last holder of, or `null` — what a
 * demotion, a suspension and a ban of them are refused with (D227, D252, D425).
 */
export async function lastHolderRefusal(
  ctx: QueryCtx | MutationCtx,
  target: GrantFacts,
): Promise<string | null> {
  for (const grant of GRANTS) {
    if (target[grant] === true && (await isLastHolder(ctx, grant, target))) {
      return GRANT_SPECS[grant].words.last;
    }
  }
  return null;
}

/** Why `target` can't be given `grant`, or `null` — the People row's `can` and the write's. */
export function giveRefusal(grant: Grant, target: GrantFacts): string | null {
  const { words } = GRANT_SPECS[grant];
  if (target.role !== 'admin') return words.notAdmin;
  if (!canStillAct(target)) return 'This account is not active';
  if (target[grant] === true) return words.already;
  return null;
}

/** Why `grant` can't be taken from `target`, or `null`. */
export async function takeRefusal(
  ctx: QueryCtx | MutationCtx,
  grant: Grant,
  target: GrantFacts,
): Promise<string | null> {
  if (target[grant] !== true) return GRANT_SPECS[grant].words.notHeld;
  if (await isLastHolder(ctx, grant, target)) return GRANT_SPECS[grant].words.last;
  return null;
}

/**
 * Give `userId` the grant. `actor` is an admin holding it (already gated by the caller), or `null`
 * when the system seeds it. The reason is optional: giving something does not ask why (D226).
 */
export async function giveGrantImpl(
  ctx: MutationCtx,
  grant: Grant,
  actor: Profile | null,
  { userId, reason, seeded }: { userId: Id<'profiles'>; reason?: string; seeded?: boolean },
): Promise<{
  userId: Id<'profiles'>;
  actionId: Id<'moderationActions'>;
}> {
  const spec = GRANT_SPECS[grant];
  const target = await ctx.db.get(userId);
  if (!target) throw new ConvexError('User not found');
  const refused = giveRefusal(grant, target);
  if (refused !== null) throw new ConvexError(refused);

  await ctx.db.patch(userId, spec.set);
  await refreshPersonRow(ctx, userId);
  const actionId = await writePersonAudit(ctx, {
    ...(actor ? { actorId: actor._id } : {}),
    action: spec.give,
    targetType: 'user',
    targetId: userId,
    reason: typed(reason?.trim() || spec.words.given),
    ...(seeded ? { metadata: { seeded: true } } : {}),
  });
  return { userId, actionId };
}

/**
 * Take the grant from `userId` (a holder; yourself included, while another holder remains). A reason
 * is required: taking something away asks why (D226).
 */
export async function takeGrantImpl(
  ctx: MutationCtx,
  grant: Grant,
  actor: Profile,
  { userId, reason }: { userId: Id<'profiles'>; reason: string },
): Promise<{
  userId: Id<'profiles'>;
  actionId: Id<'moderationActions'>;
}> {
  if (reason.trim().length === 0) throw new ConvexError('A reason is required');
  const target = await ctx.db.get(userId);
  if (!target) throw new ConvexError('User not found');
  const refused = await takeRefusal(ctx, grant, target);
  if (refused !== null) throw new ConvexError(refused);
  const actionId = await takeGrant(ctx, grant, actor, target, typed(reason.trim()), {});
  await refreshPersonRow(ctx, userId);
  return { userId, actionId };
}

/**
 * The demotion half (called by `admin.ts` before it changes a role): when `target` holds a grant and
 * `newRole` is not admin, each grant goes too, with its own take row written **before** the role row
 * — so the role change stays the newest row on the person and keeps its undo, and these rows read as
 * following from it. Refused, like a take, when it would leave a grant with no holder. The person's
 * People row is the caller's to refresh, once, after its role patch.
 */
export async function clearGrantsOnDemotion(
  ctx: MutationCtx,
  actor: Profile,
  target: Profile,
  newRole: Profile['role'],
): Promise<void> {
  if (newRole === 'admin') return;
  for (const grant of GRANTS) {
    if (target[grant] !== true) continue;
    await takeGrant(ctx, grant, actor, target, composed`No longer an admin (now ${newRole})`, {
      cause: 'role_change',
      role: newRole,
    });
  }
}

async function takeGrant(
  ctx: MutationCtx,
  grant: Grant,
  actor: Profile,
  target: Profile,
  reason: AuditReason,
  metadata: Record<string, unknown>,
): Promise<Id<'moderationActions'>> {
  const spec = GRANT_SPECS[grant];
  if (await isLastHolder(ctx, grant, target)) throw new ConvexError(spec.words.last);
  await ctx.db.patch(target._id, spec.clear);
  return writePersonAudit(ctx, {
    actorId: actor._id,
    action: spec.take,
    targetType: 'user',
    targetId: target._id,
    reason,
    ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
  });
}

/**
 * Seed a grant's first holder, idempotently, audited as the system — the ledger's (`ledger.seedEditor`)
 * and the expensive runs' (`expensiveRuns.seedRunner`). A holder already is left alone and nothing is
 * written. With `onlyHolder`, a seed refuses when anyone else who can still act holds the grant: it
 * starts a grant (or restarts one whose holders are all gone), it never adds to one (a holder gives
 * it on People).
 */
export async function seedHolder(
  ctx: MutationCtx,
  grant: Grant,
  { profile, reason, onlyHolder }: { profile: Profile; reason: string; onlyHolder: boolean },
): Promise<{ seeded: boolean }> {
  if (profile.role !== 'admin') {
    throw new ConvexError(`@${profile.username} is not an admin; make them one first`);
  }
  if (profile[grant] === true) return { seeded: false };
  if (onlyHolder) {
    const admins = await ctx.db
      .query('profiles')
      .withIndex('by_role', (q) => q.eq('role', 'admin'))
      .take(ADMIN_READ_LIMIT);
    // Only a holder who can still act stands in the way: a tombstone or a holder on their way out
    // keeps the flag, and would otherwise leave the grant with no way back but a hand edit.
    if (admins.some((a) => a._id !== profile._id && canStillHold(a, grant))) {
      throw new ConvexError('Someone else already holds it; a holder gives it to others on People');
    }
  }
  await giveGrantImpl(ctx, grant, null, { userId: profile._id, reason, seeded: true });
  return { seeded: true };
}
