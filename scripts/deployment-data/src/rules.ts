/**
 * The row rules and the transforms, under the names `tableRulings.ts` gives them (B07 §2.1, §2.4,
 * §2.5). `satisfies Record<RowRuleName, …>` and `Record<TransformName, …>` make a name the rulings use
 * without a rule here, or a rule here the rulings don't name, a type error. The seed applies every
 * rule and transform; a refresh applies those ruled `both`, with a context built from what it read.
 */

import {
  AUDIT_CARRY_TARGETS,
  type RowRuleName,
  RULE_CONSTANTS,
  type TransformName,
} from '@skating/convex/tableRulings';
import { mapEveryString, type Row } from './json';

/**
 * What the rules need to know about the snapshot as a whole, read before any table is written. On a
 * refresh, only `carriedStaff`, `droppedBodies` and `droppedBays` exist (`refreshContext`).
 */
export interface SeedContext {
  founder: string;
  /** Staff ids re-pointed to the founder's. */
  repoint: ReadonlySet<string>;
  /**
   * Whose drawn bodies carry: at the seed the founder and the re-pointed staff; on a refresh the
   * production staff named with `--staff`.
   */
  carriedStaff: ReadonlySet<string>;
  /** Inbox-seed profiles (`seed_inbox_` subjects). */
  seedProfiles: ReadonlySet<string>;
  /** `moderationActions` rows that carry. */
  keptActions: ReadonlySet<string>;
  /** Carried actions that are a body merge (their snapshot is the merge's change set). */
  mergeActions: ReadonlySet<string>;
  /** Carried actions whose chunked snapshot is missing a part, left on dev (`--leave-incomplete-audit`). */
  snapshotsLeftOnDev: ReadonlySet<string>;
  /** `source: user` bodies drawn by anyone but carried staff. */
  droppedBodies: ReadonlySet<string>;
  /** Bays of dropped bodies. */
  droppedBays: ReadonlySet<string>;
  /** Real (not test) skating groups. */
  carriedGroups: ReadonlySet<string>;
  /** The production Clerk subject for the founder's row, when known at the seed. */
  founderClerkUserId?: string;
  /** At the seed, treat each refresh-only reference as a refresh does (`--clean-references`). */
  cleanReferences?: boolean;
}

/** The context a refresh can know: whose drawings carry, and the drawings and bays it dropped. */
export type RefreshContext = Pick<SeedContext, 'carriedStaff' | 'droppedBodies' | 'droppedBays'> & {
  droppedBodies: Set<string>;
  droppedBays: Set<string>;
};

const SEED_ONLY_CONTEXT = [
  'founder',
  'repoint',
  'seedProfiles',
  'keptActions',
  'mergeActions',
  'snapshotsLeftOnDev',
  'carriedGroups',
  'founderClerkUserId',
] as const;

/**
 * A refresh's context, as the rules take one. What only the seed knows (its profiles, groups and audit
 * rows) throws when read, so a rule switched to `both` that needs it fails loudly rather than
 * dropping every row against an empty set.
 */
export function refreshContext(staff: Iterable<string>): SeedContext & RefreshContext {
  const ctx = { carriedStaff: new Set(staff), droppedBodies: new Set(), droppedBays: new Set() };
  for (const field of SEED_ONLY_CONTEXT) {
    Object.defineProperty(ctx, field, {
      get() {
        throw new Error(`a refresh rule read ${field}, which only the seed knows`);
      },
    });
  }
  return ctx as unknown as SeedContext & RefreshContext;
}

const AUDIT_TARGETS: ReadonlySet<string> = new Set(AUDIT_CARRY_TARGETS);

/** Whether an audit row carries (§2.1): a corpus or ledger target, or a carried group's. */
export function auditRowCarries(
  row: Row,
  ctx: Pick<SeedContext, 'seedProfiles' | 'carriedGroups'>,
): boolean {
  const target = row.targetType as string;
  const onTarget =
    AUDIT_TARGETS.has(target) ||
    (target === 'skatingGroup' && ctx.carriedGroups.has(row.targetId as string));
  return (
    onTarget && row.via !== RULE_CONSTANTS.seedVia && !ctx.seedProfiles.has(row.actorId as string)
  );
}

/**
 * Whether a body is a person's drawing that stays where it was drawn (§2.1, D464): drawn by anyone but
 * carried staff, accepted into the corpus or not.
 */
export function isPersonsDrawing(row: Row, carriedStaff: ReadonlySet<string>): boolean {
  return row.source === 'user' && !carriedStaff.has(row.createdByUserId as string);
}

/**
 * Whether a row goes with a dropped body or bay: it names one at the top level. A put-in keeps its
 * body's place and only loses the bay (`clearUncarriedRefs`). The seed's write and its choice of audit
 * rows both ask this, so a row and the audit rows about it get one answer.
 */
export function cascades(
  table: string,
  row: Row,
  ctx: Pick<SeedContext, 'droppedBodies' | 'droppedBays'>,
): boolean {
  return (
    ctx.droppedBodies.has(row.waterBodyId as string) ||
    (table !== 'putIns' && ctx.droppedBays.has(row.subAreaId as string))
  );
}

export type RowRule = (row: Row, ctx: SeedContext) => boolean;

export const ROW_RULES = {
  founderProfileOnly: (row, ctx) => row._id === ctx.founder,
  corpusAndLedgerAudit: (row, ctx) => ctx.keptActions.has(row._id as string),
  ofCarriedActionsNoMerge: (row, ctx) =>
    ctx.keptActions.has(row.actionId as string) &&
    !ctx.mergeActions.has(row.actionId as string) &&
    !ctx.snapshotsLeftOnDev.has(row.actionId as string),
  ofCarriedActions: (row, ctx) => ctx.keptActions.has(row.actionId as string),
  machineFiledRequests: (row) => row.origin === 'seed',
  noForeignDrawnBodies: (row, ctx) => !isPersonsDrawing(row, ctx.carriedStaff),
  noLegacyReportPutIns: (row) => !(row.source === 'derived' && row.status === 'visible'),
  noPreSeasonPassTasks: (row) => row.kind !== 'pattern' && row.kind !== 'candidate',
  realGroupsOnly: (row, ctx) => ctx.carriedGroups.has(row._id as string),
  carriedGroupMail: (row, ctx) =>
    row.groupId === undefined || ctx.carriedGroups.has(row.groupId as string),
  carriedGroupDays: (row, ctx) =>
    row.groupId === null || ctx.carriedGroups.has(row.groupId as string),
} satisfies Record<RowRuleName, RowRule>;

/** A transform's answer: the row was changed in place, left alone, or is to be dropped. */
export type TransformResult = 'changed' | 'same' | 'dropped';

/**
 * A transform works on a row parsed with its numbers kept (`parseLossless`) and changes it in place;
 * it never reads or writes a number, so the same function serves the read-only parse. A refresh
 * applies only the `both` transforms, with its own context (`refreshContext`); `ctx` is null where no
 * context is known.
 */
export type Transform = (row: Row, ctx: SeedContext | null) => TransformResult;

/**
 * The founder's fields that don't cross (§2.4): consent and acceptance (the sealed records stay on
 * dev, and he accepts again on production), the welcome step, the travel base's scheduled job, the
 * unsubscribe secret, the Clerk-mirrored image, stamp and ways to sign in, who last moderated him, a group-reply
 * address awaiting confirmation, the lapse sweep's retry state, a photo reconcile in flight, and his
 * analytics answer (production asks him again, as it asks for the terms).
 */
export const FOUNDER_CLEARED = [
  'termsVersion',
  'termsAcceptedAt',
  'riskAckVersion',
  'riskAckAt',
  'knowBeforeYouGoAt',
  'knowBeforeYouGoVersion',
  'welcomeStep',
  'emailUnsubscribeSecret',
  'profileImageUrl',
  'clerkUpdatedAt',
  'signInMethods',
  'signInMethodsAt',
  'moderatedByUserId',
  'groupReplyPendingEmail',
  'groupReplyPendingAt',
  'lapseAttempts',
  'lapseErrorClass',
  'lapseParkedAt',
  'lapseRetriedAt',
  'photoReconcileStartedAt',
  'analyticsConsent',
] as const;

/** A laptop home directory at the start of a path or after a space or quote: `/Users/x`, `/home/x`. */
const HOME_PATH = /(^|[\s'"=:])\/(?:Users|home)\/[^/\s'"]+/g;

export function shortenHome(command: string): string {
  return command.replace(HOME_PATH, '$1~');
}

/** The `importRuns` fields that hold free text a run wrote. */
const HOME_PATH_FIELDS = ['stages', 'notes', 'failures', 'error'] as const;

export const TRANSFORMS = {
  scrubFounderProfile: (row, ctx) => {
    let changed = false;
    for (const field of FOUNDER_CLEARED) {
      if (Object.hasOwn(row, field)) {
        delete row[field];
        changed = true;
      }
    }
    const base = row.travelBase as Row | undefined;
    if (base && Object.hasOwn(base, 'expiryJobId')) {
      delete base.expiryJobId;
      changed = true;
    }
    if (ctx?.founderClerkUserId !== undefined && row.clerkUserId !== ctx.founderClerkUserId) {
      row.clerkUserId = ctx.founderClerkUserId;
      changed = true;
    }
    return changed ? 'changed' : 'same';
  },
  dropSummaryBackfillRun: (row) => {
    if (row.campaignId === RULE_CONSTANTS.summaryBackfillCampaign) return 'dropped';
    // A laptop's home directory can sit in any text a run kept: its stages (command, input, output,
    // detail), its notes, its failures and its error.
    let changed = false;
    const shorten = (text: string) => {
      const short = shortenHome(text);
      if (short !== text) changed = true;
      return short;
    };
    for (const field of HOME_PATH_FIELDS) {
      if (Object.hasOwn(row, field)) row[field] = mapEveryString(row[field], shorten);
    }
    return changed ? 'changed' : 'same';
  },
  resetOpenJobCursor: (row) => {
    if (row.done !== false || row.cursor === null) return 'same';
    row.cursor = null;
    return 'changed';
  },
  // What a camera shows stays behind (`lakeCamStates`), so the map may not say it's on.
  clearCameraOn: (row) => {
    if (!Object.hasOwn(row, 'onSince')) return 'same';
    delete row.onSince;
    return 'changed';
  },
  // A put-in keeps its body's place when its bay goes with a dropped drawing; and never carries the
  // report a legacy marker came from (a hidden suppression keeps only its coordinate, which is the
  // suppression).
  clearUncarriedRefs: (row, ctx) => {
    let changed = false;
    if (Object.hasOwn(row, 'originReportId')) {
      delete row.originReportId;
      changed = true;
    }
    if (ctx && typeof row.subAreaId === 'string' && ctx.droppedBays.has(row.subAreaId)) {
      delete row.subAreaId;
      changed = true;
    }
    return changed ? 'changed' : 'same';
  },
} satisfies Record<TransformName, Transform>;
