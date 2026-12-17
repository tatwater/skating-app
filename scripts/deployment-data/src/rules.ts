/**
 * The seed's row rules and the transforms, under the names `tableRulings.ts` gives them (B07 §2.1,
 * §2.4, §2.5). `satisfies Record<RowRuleName, …>` and `Record<TransformName, …>` make a name the
 * rulings use without a rule here, or a rule here the rulings don't name, a type error.
 */

import {
  AUDIT_CARRY_TARGETS,
  type RowRuleName,
  RULE_CONSTANTS,
  type TransformName,
} from '@skating/convex/tableRulings';
import type { Row } from './json';

/** What the rules need to know about the snapshot as a whole, read before any table is written. */
export interface SeedContext {
  founder: string;
  /** Staff ids re-pointed to the founder's. */
  repoint: ReadonlySet<string>;
  /** The founder and the re-pointed staff: whose drawn bodies carry. */
  carriedStaff: ReadonlySet<string>;
  /** Inbox-seed profiles (`seed_inbox_` subjects). */
  seedProfiles: ReadonlySet<string>;
  /** `moderationActions` rows that carry. */
  keptActions: ReadonlySet<string>;
  /** Carried actions that are a body merge (their snapshot is the merge's change set). */
  mergeActions: ReadonlySet<string>;
  /** `source: user` bodies drawn by anyone but carried staff. */
  droppedBodies: ReadonlySet<string>;
  /** Bays of dropped bodies. */
  droppedBays: ReadonlySet<string>;
  /** Real (not test) skating groups. */
  carriedGroups: ReadonlySet<string>;
  /** The production Clerk subject for the founder's row, when known at the seed. */
  founderClerkUserId?: string;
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

/** Whether a body is a person's drawing that stays (§2.1): drawn by anyone but carried staff. */
export function bodyStaysOnDev(row: Row, carriedStaff: ReadonlySet<string>): boolean {
  return row.source === 'user' && !carriedStaff.has(row.createdByUserId as string);
}

/**
 * Whether a row goes with a dropped body or bay: it names one at the top level. A put-in keeps its
 * body's place and only loses the bay (`clearUncarriedBay`). The seed's write and its choice of audit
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

/** The tables whose rows an audit row can be about and that hang off a body (§2.1's audit targets). */
export const BODY_BOUND_TARGETS = [
  'bodyFeatures',
  'bodyLandmarks',
  'putIns',
  'corpusTasks',
] as const;

export type RowRule = (row: Row, ctx: SeedContext) => boolean;

export const ROW_RULES = {
  founderProfileOnly: (row, ctx) => row._id === ctx.founder,
  corpusAndLedgerAudit: (row, ctx) => ctx.keptActions.has(row._id as string),
  ofCarriedActionsNoMerge: (row, ctx) =>
    ctx.keptActions.has(row.actionId as string) && !ctx.mergeActions.has(row.actionId as string),
  ofCarriedActions: (row, ctx) => ctx.keptActions.has(row.actionId as string),
  machineFiledRequests: (row) => row.origin === 'seed',
  noForeignDrawnBodies: (row, ctx) => !ctx.droppedBodies.has(row._id as string),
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
 * it never reads or writes a number, so the same function serves the read-only parse. `ctx` is null on
 * a refresh, which applies only the `both` transforms.
 */
export type Transform = (row: Row, ctx: SeedContext | null) => TransformResult;

/**
 * The founder's fields that don't cross (§2.4): consent and acceptance (the sealed records stay on
 * dev, and he accepts again on production), the welcome step, the travel base's scheduled job, the
 * unsubscribe secret, the Clerk-mirrored image and stamp, and who last moderated him.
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
  'moderatedByUserId',
] as const;

/** A laptop home directory at the start of a path or after a space or quote: `/Users/x`, `/home/x`. */
const HOME_PATH = /(^|[\s'"=:])\/(?:Users|home)\/[^/\s'"]+/g;

export function shortenHome(command: string): string {
  return command.replace(HOME_PATH, '$1~');
}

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
    let changed = false;
    for (const stage of Array.isArray(row.stages) ? (row.stages as Row[]) : []) {
      if (typeof stage?.command === 'string') {
        const short = shortenHome(stage.command);
        if (short !== stage.command) {
          stage.command = short;
          changed = true;
        }
      }
    }
    return changed ? 'changed' : 'same';
  },
  resetOpenJobCursor: (row) => {
    if (row.done !== false || row.cursor === null) return 'same';
    row.cursor = null;
    return 'changed';
  },
  clearUncarriedBay: (row, ctx) => {
    if (!ctx || typeof row.subAreaId !== 'string' || !ctx.droppedBays.has(row.subAreaId))
      return 'same';
    delete row.subAreaId;
    return 'changed';
  },
} satisfies Record<TransformName, Transform>;
