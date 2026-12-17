/**
 * What may be done to a person, decided once (B01 §5.7, D217's "a control the server would refuse is
 * never drawn"). The writes refuse through these, and `people.person` computes its `can` from the
 * same functions, so the page never draws a lever the server turns down.
 *
 * - **Discipline** (posting rights, the bounty limit, flagging, suspend, ban, lift): never yourself,
 *   never an admin unless you are one (D37), never an account being finalized or deleted. The
 *   status levers — suspend, ban, lift — are also refused while the account is in its deletion
 *   window: a status write there would overwrite or outlast the deletion (a lapsing suspension would
 *   unlock an account partway through it), and a lift was already refused there (#113). Suspending
 *   or banning the last holder of a grant (ledger editing, expensive runs) who can act is refused
 *   (D252, D426).
 * - **Flagging** can't be switched off on staff: they are exempt from it (D222).
 * - **Roles**: never your own; never on an account being finalized or deleted; a demotion of the
 *   last holder of a grant is refused (D227, D426).
 * - **A reason is asked only when something is taken away** (D226): a give-back's audit row gets a
 *   default reason, marked so History can leave it out.
 */

import { canUse, type Grant, isLeaving, ROLE_RANK } from '@skating/core';
import { ConvexError } from 'convex/values';
import type { Doc } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { sameReason } from './audit';
import {
  type GrantFacts,
  type GrantViewer,
  giveRefusal,
  grantOfLastHolderMessage,
  lastHolderRefusal,
  seesHolders,
  takeRefusal,
} from './grantHolders';

type Profile = Doc<'profiles'>;

/**
 * What the rule reads of a person: a profile, or the People row's copy of these facts
 * (`lib/peopleRows.factsOfRow` — undo state reads a row per History line, and the row carries the
 * grants, so the last-holder refusal is the same from either).
 */
export type PersonFacts = GrantFacts;
type Ctx = QueryCtx | MutationCtx;

/** Whether a control may be drawn and pressed, and if not, why — in words the page can show. */
export type Can = { ok: true; needsReason: boolean } | { ok: false; why: string };
export const yes = (needsReason: boolean): Can => ({ ok: true, needsReason });
export const no = (why: string): Can => ({ ok: false, why });

export type Lever = 'restrict' | 'suspend' | 'ban' | 'lift';

export const DISCIPLINE_REFUSALS = {
  self: 'You cannot moderate your own account',
  admin: 'Only an admin can moderate an admin',
  /** A lift on an account on its way out, or gone (#113's words, kept). */
  liftLeaving: 'This account is being deleted, so its suspension or ban can’t be lifted.',
  liftDeleted: 'This account is deleted, so there is nothing to lift.',
  statusLeaving: 'This account is being deleted, so it can’t be suspended or banned.',
  statusDeleted: 'This account is deleted, so it can’t be suspended or banned.',
  restrictGone: 'This account is deleted, so there is nothing to restrict.',
  staffFlagging: 'Staff can always flag, so flagging can’t be switched off for them.',
  notSuspended: 'They aren’t suspended, so there is no suspension to extend.',
} as const;

/**
 * What a viewer who doesn't hold a grant reads in place of its last-holder refusal (D252, D227,
 * D426): who holds the grant is the holders' to know. The write's own refusal still names it when
 * someone presses the lever (accepted by the founder); a read handing it to everyone who opens the
 * page would be wider.
 */
export const LEDGER_NEUTRAL_REFUSAL = 'This isn’t available for this account right now.';

/**
 * A refusal as `viewer` may read it: a grant's last-holder sentence only for a holder of that grant —
 * or for the write itself (`viewer` `'write'`), which keeps its own words.
 */
export function refusalFor(why: string, viewer: GrantViewer | 'write'): string {
  const grant: Grant | undefined = grantOfLastHolderMessage(why);
  if (grant === undefined || viewer === 'write' || seesHolders(viewer, grant)) return why;
  return LEDGER_NEUTRAL_REFUSAL;
}

export const ROLE_REFUSALS = {
  self: 'You cannot change your own role',
  gone: 'This account is being deleted, so its role can’t change.',
  current: 'This is their role now.',
} as const;

/** Being taken apart (the finalization lock) or a tombstone. */
function gone(target: Pick<Profile, 'status'>): boolean {
  return target.status === 'deleting' || target.status === 'deleted';
}

/** Why `actor` may not pull `lever` on `target`, or `null`. The writes and `can` both read this. */
export async function disciplineRefusal(
  ctx: Ctx,
  actor: Pick<Profile, '_id' | 'role'>,
  target: PersonFacts,
  lever: Lever,
): Promise<string | null> {
  if (target._id === actor._id) return DISCIPLINE_REFUSALS.self;
  if (target.role === 'admin' && actor.role !== 'admin') return DISCIPLINE_REFUSALS.admin;
  if (lever === 'restrict') return gone(target) ? DISCIPLINE_REFUSALS.restrictGone : null;
  const leaving = gone(target) || isLeaving(target);
  if (lever === 'lift') {
    if (target.status === 'deleted') return DISCIPLINE_REFUSALS.liftDeleted;
    return leaving ? DISCIPLINE_REFUSALS.liftLeaving : null;
  }
  if (target.status === 'deleted') return DISCIPLINE_REFUSALS.statusDeleted;
  if (leaving) return DISCIPLINE_REFUSALS.statusLeaving;
  // Never no holder (D252, D426): a suspended or banned holder can neither use nor pass it on.
  return lastHolderRefusal(ctx, target);
}

/**
 * Every write the People page can make to a person, as the one rule sees it. Each forward write
 * refuses through {@link writeRefusal} with its own write; `people.person`'s `can` asks it for each
 * lever; and an undo — a write of the previous state — asks it for the write that undo would run
 * (`lib/undoHandlers`' `personWrite`), so what History offers is what the write accepts.
 */
export type PersonWrite =
  | { kind: 'right'; permission: PostingPermission; allowed: boolean }
  | { kind: 'bountyLimit' }
  | { kind: 'suspend' }
  /** A new window for a suspension already running — the suspend write, offered on a suspended account. */
  | { kind: 'extend' }
  | { kind: 'ban' }
  | { kind: 'lift' }
  | { kind: 'role'; role: Profile['role'] }
  /** Give a per-person grant (ledger editing, expensive runs). */
  | { kind: 'grantGive'; grant: Grant }
  /** Take one. */
  | { kind: 'grantTake'; grant: Grant };

/** Why `actor` may not make `write` to `target`, or `null` — the one rule. */
export async function writeRefusal(
  ctx: Ctx,
  actor: Pick<Profile, '_id' | 'role'>,
  target: PersonFacts,
  write: PersonWrite,
): Promise<string | null> {
  switch (write.kind) {
    case 'right': {
      const refused = await disciplineRefusal(ctx, actor, target, 'restrict');
      if (refused !== null) return refused;
      return write.permission === 'flagging' && !write.allowed ? flaggingOffRefusal(target) : null;
    }
    case 'bountyLimit':
      return disciplineRefusal(ctx, actor, target, 'restrict');
    case 'suspend':
    case 'ban':
    case 'lift':
      return disciplineRefusal(ctx, actor, target, write.kind);
    case 'extend':
      return (
        (await disciplineRefusal(ctx, actor, target, 'suspend')) ??
        (target.status === 'suspended' ? null : DISCIPLINE_REFUSALS.notSuspended)
      );
    case 'role':
      return roleRefusal(ctx, actor, target, write.role);
    case 'grantGive':
      return giveRefusal(write.grant, target);
    case 'grantTake':
      return takeRefusal(ctx, write.grant, target);
  }
}

/**
 * Whether `write` takes something away from `target`, so the page asks a reason (D226) — the rule
 * the writes require one by. A bounty limit takes away when it lowers the limit in force, which the
 * page knows from the value chosen; restricting is the lever drawn, so it is `true` here.
 */
export function writeTakesAway(target: Pick<Profile, 'role'>, write: PersonWrite): boolean {
  switch (write.kind) {
    case 'right':
      return !write.allowed;
    case 'role':
      return roleChangeTakesAway(target.role, write.role);
    case 'lift':
    case 'grantGive':
      return false;
    default:
      return true;
  }
}

/**
 * Which `profiles` boolean each posting right maps to (D57). Flagging (D222) joins the family rather
 * than getting a verb of its own: it is the same shape — one person's boolean right, off with a
 * reason, on without one — so it shares the audit verb, its undo and History's wording.
 */
export const POSTING_PERMISSION_FIELD = {
  reports: 'canPostReports',
  hazards: 'canPostHazards',
  comments: 'canPostComments',
  flagging: 'canFlag',
  /** Sharing posts to the skating groups (B08-3b): the same shape, so the same family. */
  groups: 'canShareToGroups',
} as const;

export type PostingPermission = keyof typeof POSTING_PERMISSION_FIELD;

/**
 * **Whether `person` already has `permission` at `allowed`** — so a write setting it would change
 * nothing (D270). The forward write's no-op test and its undo's refusal both ask this, so History
 * never offers an undo whose write would leave the person as they are. Missing means allowed (D57).
 */
export function rightAlreadyIs(
  person: Pick<Profile, (typeof POSTING_PERMISSION_FIELD)[PostingPermission]>,
  permission: PostingPermission,
  allowed: boolean,
): boolean {
  return (person[POSTING_PERMISSION_FIELD[permission]] !== false) === allowed;
}

/**
 * Whether `person`'s own bounty limit already is `limit` (`null` or absent: none, the global cap) —
 * {@link rightAlreadyIs} for the limit: the forward write and its undo's refusal both ask it.
 */
export function bountyLimitAlreadyIs(
  person: Pick<Profile, 'activeBountyPostLimit'>,
  limit: number | null | undefined,
): boolean {
  return (person.activeBountyPostLimit ?? null) === (limit ?? null);
}

/** Refuse unless {@link writeRefusal} allows it. */
export async function assertWrite(
  ctx: MutationCtx,
  actor: Pick<Profile, '_id' | 'role'>,
  target: PersonFacts,
  write: PersonWrite,
): Promise<void> {
  const why = await writeRefusal(ctx, actor, target, write);
  if (why !== null) throw new ConvexError(why);
}

/** Why flagging can't be switched off on `target`: staff are exempt (D222). */
export function flaggingOffRefusal(target: Pick<Profile, 'role'>): string | null {
  return ROLE_RANK[target.role] >= ROLE_RANK.moderator ? DISCIPLINE_REFUSALS.staffFlagging : null;
}

/** Why `actor` may not move `target` to `role`, or `null`. */
export async function roleRefusal(
  ctx: Ctx,
  actor: Pick<Profile, '_id'>,
  target: PersonFacts,
  role: Profile['role'],
): Promise<string | null> {
  if (target._id === actor._id) return ROLE_REFUSALS.self;
  if (gone(target)) return ROLE_REFUSALS.gone;
  if (role === target.role) return ROLE_REFUSALS.current;
  // A demotion out of admin takes every grant with it, refused for a grant's last holder (D227, D426).
  if (role !== 'admin') return lastHolderRefusal(ctx, target);
  return null;
}

/** Whether moving `from` to `to` takes something away (a demotion asks why; a promotion does not). */
export function roleChangeTakesAway(from: Profile['role'], to: Profile['role']): boolean {
  return ROLE_RANK[to] < ROLE_RANK[from];
}

/**
 * The audit reason for a write: the person's own, trimmed; required when the write takes something
 * away (D226); otherwise `fallback`, with `defaulted` set so History can leave the line out.
 */
export function reasonFor(
  given: string | undefined,
  takesAway: boolean,
  fallback: string,
): { reason: string; defaulted: boolean } {
  const trimmed = given?.trim() ?? '';
  if (trimmed.length > 0) return { reason: trimmed, defaulted: false };
  if (takesAway) throw new ConvexError('A reason is required');
  return { reason: fallback, defaulted: true };
}

/** Whether the viewer can use a write capability right now (the role, and not on their way out). */
export function viewerCan(
  viewer: GrantViewer,
  capability: 'people.discipline' | 'people.role',
): boolean {
  return canUse(viewer.role, isLeaving(viewer), capability, viewer);
}

/**
 * **A person's status terms** (D270): their status, its reason and a suspension's end — what a ban,
 * a suspension and a lift set, all of it. A status write whose terms equal the person's changes
 * nothing, so it writes nothing (no audit row, no undo); one whose reason or end differs is a real
 * change, audited — and is what the person's page and their list row then show.
 */
export interface StatusTerms {
  status: Profile['status'];
  statusReason: string | null;
  suspendedUntil: number | null;
}

/** A person's terms as they stand. */
export function statusTermsOf(
  person: Pick<Profile, 'status' | 'statusReason' | 'suspendedUntil'>,
): StatusTerms {
  return {
    status: person.status,
    statusReason: person.statusReason ?? null,
    suspendedUntil: person.suspendedUntil ?? null,
  };
}

/**
 * Whether two sets of terms are the same — a status write between them changes nothing. Reasons are
 * compared normalized (`lib/audit.sameReason`, B01-4h): one kept with outer whitespace before the
 * one normalizer matches its trimmed repeat, so neither the write nor its undo calls that a change.
 */
export function sameStatusTerms(a: StatusTerms, b: StatusTerms): boolean {
  return (
    a.status === b.status &&
    sameReason(a.statusReason, b.statusReason) &&
    a.suspendedUntil === b.suspendedUntil
  );
}
