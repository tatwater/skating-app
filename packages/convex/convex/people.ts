/**
 * The People pages' reads (B01 §5.7, boards 8.1, 8.2, 8.5, 8.6): the lanes and their counts, a lane's
 * page, a person's page, their history, a staffer's figures and decisions, and their reports' trend.
 *
 * Every list reads the light `peopleRows` (`lib/peopleRows`), never a page of `profiles`; every count
 * is read the way its lane is (`lib/peopleFigures`); every lever the page draws comes with the verdict
 * the write would give (`lib/peopleCan`); every history or decisions read drops the ledger-grant rows
 * for a viewer who doesn't hold the grant (D227). A figure the server can't know is `null` — never
 * zero — and a read that stopped short says `capped`.
 *
 * A read whose answer turns on the time takes the page's clock (`now`), held near the server's
 * (`callerNow`), so a cached answer moves as the clock does.
 */

import {
  COUNT_CAP,
  type Count,
  callerNow,
  DELETION_GRACE_MS,
  dayKeyIn,
  dayKeyStart,
  deriveTrustClass,
  effectiveBountyLimitOf,
  GRANTS,
  type Grant,
  type HistoryCursor,
  historyWindow,
  isFiltered,
  isLeaving,
  isOlderThan,
  lastDays,
  MACHINE_ACTOR,
  MAX_OPEN_BOUNTIES_PER_DAY,
  normalizePeopleListArgs,
  PERSON_HISTORY_GROUPS,
  type PeopleLane,
  peopleLanesFor,
  personHistoryGroupOf,
  type Restriction,
  ROLE_RANK,
  resolveSeason,
  restrictionsOf,
  SCOPE_ALL,
  type Season,
  seasonOf,
  seasonRecordSpan,
  seasonRecordWindow,
  seasonStartMs,
  signInRetentionFromMs,
  type TrustClass,
  type UserRole,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { type QueryCtx, query } from './_generated/server';
import { GATE_EVENT_RETENTION_DAYS } from './analyticsRollup';
import {
  auditTargetLabels,
  auditTargetLabelsWithin,
  historyActorOf,
  targetKey,
} from './lib/auditReads';
import { hasCapability, isSuspendedNow, requireCapability } from './lib/auth';
import { readVerdictCounts, VERDICT_COUNT_CAP } from './lib/contentVerdicts';
import {
  GRANT_SPECS,
  grantActionsHiddenFrom,
  holds,
  isLastHolder,
  seesHolders,
  withoutHiddenGrantRows,
} from './lib/grantHolders';
import { flagBodyId, OPEN_FLAG_STATUSES } from './lib/openFlags';
import {
  countedWithoutOwnFlags,
  flagAbout,
  OWN_FLAG_IDS,
  sentMetadata,
  withoutOwnFlagRows,
} from './lib/ownFlags';
import {
  no,
  type PersonWrite,
  refusalFor,
  viewerCan,
  writeRefusal,
  writeTakesAway,
  yes,
} from './lib/peopleCan';
import {
  appealsFrom,
  flaggedPeopleFrom,
  laneCounter,
  laneRange,
  listablePeople,
  type PersonAppeal,
  readOpenFlagQueue,
  readPersonAppeals,
  readStoredCounts,
  readWaitingAppeals,
} from './lib/peopleFigures';
import { OPEN_ENDED, type PeopleBackfill, personRowOf, readPending } from './lib/peopleRows';
import { PEOPLE_BACKFILLS } from './lib/peopleRuns';
import {
  CHARGED_QUERY_BUDGET,
  DOC_MAX,
  headFirst,
  type ReadBudget,
  ROW_MAX,
  type RowKind,
  requestBudget,
} from './lib/readBudget';
import { readerZone, readerZoneArg } from './lib/readerZone';
import { profileAccess } from './lib/reportVisibility';
import { trustClassFor } from './lib/reputation';
import { readRoots, readTenure, tenureCappedOf } from './lib/staffTenure';
import { startOfCurrentState } from './lib/stateSince';
import { readTermsSet } from './lib/statusTerms';
import { CUT, type Cut, type UndoState, undoStates, undoStatesWithin } from './lib/undo';
import { stands, undoneBy } from './lib/undoChains';
import { historyCursorV, literals } from './lib/validators';

const MINUTE = 60_000;
const DAY_MS = 86_400_000;

/** The page's clock, held within a minute of the server's. */
const clock = (asked: number | undefined) => callerNow(asked, Date.now(), MINUTE);

const nowArg = { now: v.optional(v.number()) };

// ── Reads within one budget ────────────────────────────────────────────────────────────────────

/**
 * Up to `cap` rows of `kind` within `budget`, and whether there may be more: reads one past the cap
 * when the budget affords it, and as many as it affords otherwise — saying `capped` whenever the read
 * came back full. Every axis (bytes at the worst, calls, documents) is asked before the read.
 */
async function takeCapped<T>(
  budget: ReadBudget,
  kind: RowKind,
  cap: number,
  read: (n: number) => Promise<T[]>,
): Promise<{ rows: T[]; capped: boolean }> {
  const n = budget.affordsRead(kind) ? Math.min(cap + 1, budget.rows(kind, cap + 1)) : 0;
  if (n === 0) return { rows: [], capped: true };
  const rows = await budget.take(kind, n, read);
  return { rows: rows.slice(0, cap), capped: rows.length >= n };
}

/**
 * The request's one budget (`requestBudget`), shared with every helper the query calls: opened at the
 * transaction's, less the caller's own profile (`requireCapability`). Every handler here calls this
 * (directly or through {@link readUpstream}) before any helper charges the request.
 */
const queryBudget = (ctx: QueryCtx) => requestBudget(ctx, CHARGED_QUERY_BUDGET);

// ── Lanes ──────────────────────────────────────────────────────────────────────────────────────

/**
 * A person's id as the page passes it, normalized once at the edge: a well-formed id of another table,
 * or anything else, is `null` — no such person — rather than a validator error the page can only show
 * as "couldn't be read".
 */
function profileIdOf(ctx: QueryCtx, raw: string): Id<'profiles'> | null {
  return ctx.db.normalizeId('profiles', raw.trim());
}

/** What the backfills leave pending (`lib/peopleRuns.readPending`, never a pass's progress), its rows charged ahead. */
function preparationOf(budget: ReadBudget, ctx: QueryCtx) {
  budget.reserve('small', PEOPLE_BACKFILLS.length);
  return readPending(ctx);
}

/** The lanes a viewer gets: every lane but Appeals open, which needs support's PII read (D37). */
function lanesFor(viewer: Doc<'profiles'>): PeopleLane[] {
  return peopleLanesFor(hasCapability(viewer, 'inbox.support.read'));
}

/**
 * Why a lane's count or list may be short — each the cap of one read it depends on, so the page can
 * word it (a backfill not yet finished is not a cap: it's the read's `pending`):
 * - `rows_missing` — a queue lane named someone who has no row yet, so the list left them out;
 * - `flags_capped` — the open flag queue was read to its cap (Flagged, and every row's open flags);
 * - `tickets_capped` — a waiting support status was read to its cap (Appeals open, and every row's
 *   appeals);
 * - `count_capped` — a time-bound lane's count stopped at its cap (its list pages on).
 */
export type PartialReason = 'rows_missing' | 'flags_capped' | 'tickets_capped' | 'count_capped';

/** Every upstream read a People lane can depend on, read once for a request. */
async function readUpstream(ctx: QueryCtx, viewer: Doc<'profiles'>, now: number) {
  // The shared helpers' reads, charged ahead to the request's budget: the counts, each open-flag
  // status and each waiting-ticket status read one past their cap.
  const budget = queryBudget(ctx);
  budget.reserve('small', 64 + PEOPLE_BACKFILLS.length);
  const stored = await readStoredCounts(ctx);
  budget.reserve('contentFlag', COUNT_CAP + 1);
  budget.reserve('contentFlag', COUNT_CAP + 1);
  const queue = await readOpenFlagQueue(ctx, viewer._id);
  const flagged = flaggedPeopleFrom(queue.flags, queue.capped);
  const support = hasCapability(viewer, 'inbox.support.read');
  // The appeals' tickets and the accounts behind them, charged as they weigh within the queue's own
  // allowance (`APPEALS_BYTES`, what its account tickets were reserved at before email joined it).
  const waiting = support ? await readWaitingAppeals(ctx, now, budget) : null;
  const appeals = waiting === null ? null : appealsFrom(waiting.appeals, waiting.capped);
  return {
    stored,
    flagged,
    appeals,
    /** What each upstream read leaves out, by reason. */
    gaps: {
      flags_capped: queue.capped,
      tickets_capped: waiting?.capped === true,
    },
    /** The backfills not yet finished — a flag read without its subject counts as one. */
    pending: new Set<PeopleBackfill>([
      ...stored.pending,
      ...(flagged.unknown ? (['flagSubjects'] as const) : []),
    ]),
  };
}
type Upstream = Awaited<ReturnType<typeof readUpstream>>;

/** The reasons from `keys` whose read had a gap. */
function reasonsOf(up: Upstream, keys: readonly (keyof Upstream['gaps'])[]): PartialReason[] {
  return keys.filter((k) => up.gaps[k]);
}

/** The capped reads each lane's own membership depends on (its count and its list alike). */
const LANE_DEPENDS: Record<PeopleLane, readonly (keyof Upstream['gaps'])[]> = {
  everyone: [],
  staff: [],
  suspended: [],
  banned: [],
  restricted: [],
  flagged: ['flags_capped'],
  appeals: ['tickets_capped'],
  newest: [],
  leaving: [],
  deleted: [],
};

/** The backfills each lane's membership rests on: every lane reads the rows; Flagged, the subjects. */
function lanePending(lane: PeopleLane | null): readonly PeopleBackfill[] {
  return lane === 'flagged' ? ['rows', 'flagSubjects'] : ['rows'];
}

/** The backfills among `deps` not yet finished, in the registry's order. */
function pendingOf(up: Upstream, deps: readonly PeopleBackfill[]): PeopleBackfill[] {
  return (['rows', 'flagSubjects', 'undoChains'] as const).filter(
    (b) => deps.includes(b) && up.pending.has(b),
  );
}

/**
 * The sidebar: each lane the viewer has, in the board's order, with its count — read the way the
 * lane's own list is read (`lib/peopleFigures`), so a count is the rows its list yields — and the
 * reasons it may be short: `count.capped` is true exactly when `reasons` is not empty.
 */
export const lanes = query({
  args: nowArg,
  handler: async (ctx, args) => {
    const viewer = await requireCapability(ctx, 'people.read');
    const now = clock(args.now);
    const up = await readUpstream(ctx, viewer, now);
    const counts = laneCounter(ctx, now, up.stored, up.flagged.people, up.appeals?.people ?? null);
    const out: Array<{
      lane: PeopleLane;
      count: Count;
      reasons: PartialReason[];
      pending: PeopleBackfill[];
    }> = [];
    for (const lane of lanesFor(viewer)) {
      const { count, over, missing } = await counts(lane);
      const reasons: PartialReason[] = [
        ...reasonsOf(up, LANE_DEPENDS[lane]),
        ...(missing ? (['rows_missing'] as const) : []),
        ...(over ? (['count_capped'] as const) : []),
      ];
      out.push({
        lane,
        count: { count, capped: reasons.length > 0 },
        reasons,
        pending: pendingOf(up, lanePending(lane)),
      });
    }
    return { lanes: out, pending: pendingOf(up, ['rows', 'flagSubjects']) };
  },
});

/** A list row: what the board's row draws, from the light row and the open queues. */
export interface PersonListRow {
  userId: Id<'profiles'>;
  displayName: string;
  username: string;
  profileImageUrl: string | null;
  role: UserRole;
  status: Doc<'profiles'>['status'];
  trustClass: TrustClass | null;
  /** When the stored status began, if recorded. */
  statusSince: number | null;
  /** A suspension still running: when it lapses (`null` for an open-ended one). Absent otherwise. */
  suspension: { until: number | null } | null;
  /** The reason on file for a suspension or ban, cut to a line. */
  statusReason: string | null;
  restrictions: Restriction[];
  restrictedSince: number | null;
  /** When the deletion window ends, while in it. */
  leavingUntil: number | null;
  deletedAt: number | null;
  createdAt: number;
  /**
   * Open flags on them and on their content, from the open queue — a floor when the page's `reasons`
   * name `flags_capped`, or its `pending` names `flagSubjects`.
   */
  openFlags: { onUser: number; onContent: number };
  /** Appeals still waiting — support's readers only (`null` for a viewer without support). */
  appeals: number | null;
  /**
   * Of {@link PersonListRow.appeals}, those emailed from the account's address (D438) — the list
   * marks them, since nothing ties an email to the account but its sender line and a passed check.
   */
  appealsByEmail: number | null;
  /**
   * On the Flagged and Appeals lanes, when their oldest open flag or oldest waiting ticket was filed —
   * the very key those lanes sort by, so the order and the age are one rule. `null` on other lanes.
   */
  oldestOpenAt: number | null;
  /**
   * On the Staff lane (`null` elsewhere): when they were last seen in the console (the presence row,
   * kept one per staffer and shown only within the current season and the one before — the sign-in
   * record's own retention, D254; `null` when not recorded, `lastSeenCapped` when the presence read
   * stopped before it could say); when they took the role they hold (the tenure `people.staffStats`
   * reads, stamped on the row; `null` when not recorded, `roleSinceCapped` when its read stopped
   * short, and the page's `pending` names `undoChains` while it can't be told yet); and their
   * decisions this week, as `staffStats` counts them.
   */
  staff: {
    lastSeenInConsoleAt: number | null;
    lastSeenCapped: boolean;
    roleSince: number | null;
    roleSinceCapped: boolean;
    decisionsThisWeek: Count;
  } | null;
}

function toListRow(
  row: Doc<'peopleRows'>,
  now: number,
  flags: Map<string, { onUser: number; onContent: number }>,
  appeals: Map<string, { appeals: number; byEmail: number }> | null,
  oldest: Map<string, number> | null = null,
): PersonListRow {
  const live = row.suspendedUntil > now;
  return {
    userId: row.userId,
    displayName: row.displayName,
    username: row.username,
    profileImageUrl: row.profileImageUrl ?? null,
    role: row.role,
    status: row.status,
    trustClass: row.live ? deriveTrustClass(row.reputationPoints, now - row.createdAt) : null,
    statusSince: row.statusSince > 0 ? row.statusSince : null,
    suspension: live
      ? { until: row.suspendedUntil >= OPEN_ENDED ? null : row.suspendedUntil }
      : null,
    statusReason: row.statusReason ?? null,
    restrictions: row.restrictions,
    restrictedSince: row.restrictedSince > 0 ? row.restrictedSince : null,
    leavingUntil: row.leavingUntil > 0 ? row.leavingUntil : null,
    deletedAt: row.deletedAt > 0 ? row.deletedAt : null,
    createdAt: row.createdAt,
    openFlags: flags.get(row.userId) ?? { onUser: 0, onContent: 0 },
    appeals: appeals === null ? null : (appeals.get(row.userId)?.appeals ?? 0),
    appealsByEmail: appeals === null ? null : (appeals.get(row.userId)?.byEmail ?? 0),
    oldestOpenAt: oldest?.get(row.userId) ?? null,
    staff: null,
  };
}

/** Presence rows read at most for a Staff page: one per staffer, so the staff lane's whole size. */
const PRESENCE_ROWS = 500;
/**
 * A week of audit rows read at most for the Staff lane's decision counts, and their real weight. One
 * document's worth: a support viewer's queues are charged ahead (`readUpstream`) and leave about
 * three, and the capped read is charged its cap and a document past it.
 */
const STAFF_WEEK_ROWS = 2_000;
const STAFF_WEEK_BYTES = DOC_MAX;

/** `rows` a figure may count for `viewer`: no colleague's decision on a flag about them (`lib/ownFlags`). */
const countable = (
  ctx: QueryCtx,
  budget: ReadBudget,
  viewer: Doc<'profiles'>,
  rows: Doc<'moderationActions'>[],
) =>
  countedWithoutOwnFlags(
    ctx,
    viewer._id,
    rows,
    async (read) => (await takeCapped(budget, 'contentFlag', OWN_FLAG_IDS, read)).rows,
  );

/**
 * The Staff lane's own columns for a page of staff rows: two reads for the whole page (presence, and
 * the week's audit rows), never one a row.
 */
async function withStaffColumns(
  ctx: QueryCtx,
  budget: ReadBudget,
  viewer: Doc<'profiles'>,
  now: number,
  rows: PersonListRow[],
  stored: Map<string, Doc<'peopleRows'>>,
  zone = 'UTC',
): Promise<PersonListRow[]> {
  if (rows.length === 0) return rows;
  // Only the rows the lane may show (within the sign-in record's retention), newest first: an older
  // row — a former staffer's, say — is never read, so it can't crowd a current one past the cap.
  const keepFrom = signInRetentionFromMs(now);
  const presence = await takeCapped(budget, 'presence', PRESENCE_ROWS, (n) =>
    ctx.db
      .query('consolePresence')
      .withIndex('by_seen_at', (q) => q.gte('seenAt', keepFrom))
      .order('desc')
      .take(n),
  );
  const seen = new Map(presence.rows.map((p) => [p.userId as string, p.seenAt]));
  const week = thisWeekOf(now, zone);
  const hiddenActions = grantActionsHiddenFrom(viewer);
  // The week's rows only while the request can still afford them whole — the cap and the document
  // past it that `capped` charges; otherwise every count is a floor of zero, said as capped — never
  // a number shown as whole.
  const page =
    budget.affords(STAFF_WEEK_BYTES + DOC_MAX) && budget.affordsCalls(1, STAFF_WEEK_ROWS)
      ? await budget.capped(STAFF_WEEK_BYTES, STAFF_WEEK_ROWS, () =>
          ctx.db
            .query('moderationActions')
            .withIndex('by_created_at', (q) =>
              q.gte('createdAt', week.from).lt('createdAt', week.to),
            )
            .paginate({
              cursor: null,
              numItems: STAFF_WEEK_ROWS,
              maximumRowsRead: STAFF_WEEK_ROWS,
              maximumBytesRead: STAFF_WEEK_BYTES,
            }),
        )
      : { page: [] as Doc<'moderationActions'>[], isDone: false };
  const decided = new Map<string, number>();
  for (const r of await countable(ctx, budget, viewer, page.page)) {
    if (!isDecision(r, hiddenActions)) continue;
    decided.set(r.actorId as string, (decided.get(r.actorId as string) ?? 0) + 1);
  }
  return rows.map((row) => {
    const light = stored.get(row.userId);
    return {
      ...row,
      staff: {
        // Not found: not recorded — unless the read stopped at its cap, when it can't say.
        lastSeenInConsoleAt: seen.get(row.userId) ?? null,
        lastSeenCapped: presence.capped && !seen.has(row.userId),
        // A staffer whose row was never stamped (before the procedure's step 6, or a stamp that
        // failed) can't say yet: capped, never "not recorded" while the strip has a date.
        roleSince:
          light?.tenureCapped || light?.tenureAt === undefined ? null : (light?.roleSince ?? null),
        roleSinceCapped: light?.tenureCapped === true || light?.tenureAt === undefined,
        decisionsThisWeek: { count: decided.get(row.userId) ?? 0, capped: !page.isDone },
      },
    };
  });
}

/**
 * This week, as the staff strip counts it: the seven days to the end of today — the reader's days
 * in `zone` (UTC days for a reader who names none), so a week is seven calendar days, 167 or 169
 * hours across a daylight-saving change.
 */
function thisWeekOf(now: number, zone = 'UTC'): { from: number; to: number } {
  return { from: weekStart(now, zone, 1), to: weekStart(now, zone, 0) };
}

/**
 * The start of the week `back` weeks before the one ending tonight: `weekStart(now, zone, 0)` is
 * the end of today (the reader's next midnight in `zone`), and each week back is seven calendar
 * days earlier, read at that day's own midnight.
 */
function weekStart(now: number, zone: string, back: number): number {
  if (zone === 'UTC') return lastDays(now, 1).to - back * WEEK_MS;
  const tomorrow = dayKeyIn(zone)(now) + DAY_MS;
  return dayKeyStart(tomorrow - back * WEEK_MS, zone);
}

/**
 * A lane read whole (≤ a few hundred light rows) and paged by key: a row's place is a tuple of its
 * lane's order — a queue lane's oldest open item and id, the Staff lane's rank, name and id — written
 * as JSON, so a person who leaves or joins an earlier page moves nothing on a later one, and a page
 * given an `endCursor` reads exactly `(cursor, endCursor]`. A cursor from before (a bare offset) is
 * still read as one.
 */
type LaneKey = readonly (number | string)[];

function compareKeys(a: LaneKey, b: LaneKey): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? '';
    const y = b[i] ?? '';
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

function parseKey(cursor: string): LaneKey | null {
  try {
    const key = JSON.parse(cursor);
    return Array.isArray(key) ? key : null;
  } catch {
    return null;
  }
}

function sliceByKey<T>(
  rows: readonly T[],
  keyOf: (row: T) => LaneKey,
  cursor: string | null,
  endCursor: string | null,
  pageSize: number,
): {
  slice: T[];
  isDone: boolean;
  continueCursor: string;
  splitCursor?: string;
  pageStatus?: 'SplitRequired';
} {
  // In the key's own order, whatever order the rows were read in (an index breaks a tie by creation
  // time, the key by id): a page cut by position and the next found by key must agree, or a tie
  // straddling the cut is skipped or repeated.
  const ordered = [...rows].sort((a, b) => compareKeys(keyOf(a), keyOf(b)));
  const from = cursor === null ? null : parseKey(cursor);
  const legacy = cursor !== null && /^\d+$/.test(cursor);
  const after = legacy
    ? ordered.slice(Number(cursor))
    : ordered.filter((r) => from === null || compareKeys(keyOf(r), from) > 0);
  const to = endCursor === null ? null : parseKey(endCursor);
  const bounded = to !== null ? after.filter((r) => compareKeys(keyOf(r), to) <= 0) : null;
  // A bounded page that grew past the cap returns the cap and where to split it — Convex's own
  // `SplitRequired` — so the client reads `(cursor, splitCursor]` and `(splitCursor, endCursor]`.
  const split = bounded !== null && bounded.length > END_ROWS;
  const slice = bounded === null ? after.slice(0, pageSize) : bounded.slice(0, END_ROWS);
  const last = slice[slice.length - 1];
  if (split && last !== undefined) {
    return {
      slice,
      isDone: false,
      continueCursor: endCursor as string,
      splitCursor: JSON.stringify(keyOf(last)),
      pageStatus: 'SplitRequired',
    };
  }
  return {
    slice,
    isDone: slice.length === after.length,
    // A page bounded by its end keeps that end, as Convex's own pagination does, so the next page —
    // asked from it — still starts where this one stops even when its last row has left.
    continueCursor:
      to !== null
        ? (endCursor as string)
        : last === undefined
          ? (cursor ?? '')
          : JSON.stringify(keyOf(last)),
  };
}

/** Staff read whole for their lane, at most: admins and moderators are a few dozen, not thousands. */
const STAFF_LANE_ROWS = 500;

/**
 * Rows a page given an `endCursor` reads at most: the page it was, grown by whatever was inserted
 * into its range since — past that it returns `pageStatus: 'SplitRequired'` and a `splitCursor`, as
 * Convex's own pagination does, and the client splits it.
 */
const END_ROWS = 200;

/** The stored lanes' index ranges, in each lane's order — mirroring `storedLanesOf`. */
function storedRange(
  ctx: QueryCtx,
  lane: 'everyone' | 'staff' | 'banned' | 'restricted' | 'leaving' | 'deleted',
) {
  const rows = ctx.db.query('peopleRows');
  switch (lane) {
    case 'everyone':
      // By name.
      return rows.withIndex('by_live_name', (q) => q.eq('live', true)).order('asc');
    case 'staff':
      // Admins first, then moderators, each by name.
      return rows.withIndex('by_staff', (q) => q.lt('staffRank', 2)).order('asc');
    case 'banned':
      // Most recently banned first; a ban from before this record last.
      return rows.withIndex('by_status_since', (q) => q.eq('status', 'banned')).order('desc');
    case 'restricted':
      return rows.withIndex('by_restricted', (q) => q.eq('restricted', true)).order('desc');
    case 'leaving':
      // The window that ends soonest first.
      return rows.withIndex('by_leaving', (q) => q.gt('leavingUntil', 0)).order('asc');
    case 'deleted':
      // Most recently deleted first.
      return rows.withIndex('by_status_since', (q) => q.eq('status', 'deleted')).order('desc');
  }
}

/**
 * One page of a lane, or of a search over every account. Arguments are cleaned once
 * (`normalizePeopleListArgs`): an unknown lane is refused, the search trimmed and bounded, the page
 * size clamped. A search ignores the lane and orders by match. The queue lanes (Flagged, Appeals
 * open) page through the people their open queue names, oldest first, with an offset cursor.
 */
export const listPage = query({
  args: {
    lane: v.string(),
    search: v.optional(v.string()),
    cursor: v.optional(v.union(v.string(), v.null())),
    /**
     * Where the page ended when it was first read (its `continueCursor`): the page then reads exactly
     * `(cursor, endCursor]`, so a change to an earlier page never drops or repeats a row on a later
     * one — Convex's own reactive pagination.
     */
    endCursor: v.optional(v.union(v.string(), v.null())),
    pageSize: v.optional(v.number()),
    ...nowArg,
    /** The reader's IANA zone, for the Staff lane's *this week* (the reader's days); UTC when absent. */
    ...readerZoneArg,
  },
  handler: async (ctx, args) => {
    const viewer = await requireCapability(ctx, 'people.read');
    const now = clock(args.now);
    const zone = readerZone(args.timeZone);
    const clean = normalizePeopleListArgs(args);
    if (clean === null) throw new ConvexError('There is no such list of people');
    const { lane, search, pageSize } = clean;
    if (lane === 'appeals' && !lanesFor(viewer).includes('appeals')) {
      throw new ConvexError('Appeals are support tickets, read only by staff who answer them');
    }
    const cursor = args.cursor ?? null;
    const endCursor = args.endCursor ?? null;
    const budget = queryBudget(ctx);
    // A page bounded by its end reads up to `END_ROWS` and says when it must be split.
    const paged = (n: number) =>
      endCursor === null
        ? { cursor, numItems: n }
        : { cursor, numItems: n, endCursor, maximumRowsRead: n };
    const size = endCursor === null ? pageSize : END_ROWS;
    const tail = (page: { splitCursor?: string | null; pageStatus?: string | null }) => ({
      ...(page.splitCursor ? { splitCursor: page.splitCursor } : {}),
      ...(page.pageStatus ? { pageStatus: page.pageStatus } : {}),
    });
    // A bounded page holds at most `END_ROWS`, whatever the index returned (a search index does not
    // hold `maximumRowsRead`): past it, the rows over the cap are dropped and the page says
    // `SplitRequired` — with Convex's own `splitCursor` where it gave one; a search gives none, so the
    // client reads that range again unbounded. Rows the index did return were read, and are charged.
    const capped = <P extends { page: Doc<'peopleRows'>[]; splitCursor?: string | null }>(
      page: P,
    ): P => {
      if (endCursor === null || page.page.length <= END_ROWS) return page;
      return {
        ...page,
        page: page.page.slice(0, END_ROWS),
        isDone: false,
        pageStatus: 'SplitRequired',
      };
    };
    const up = await readUpstream(ctx, viewer, now);
    const { flagged, appeals } = up;
    const flagsBy = new Map(
      flagged.people.map((p) => [p.userId as string, { onUser: p.onUser, onContent: p.onContent }]),
    );
    const appealsBy =
      appeals === null
        ? null
        : new Map(
            appeals.people.map((p) => [
              p.userId as string,
              { appeals: p.appeals, byEmail: p.byEmail },
            ]),
          );
    const shape = (rows: Doc<'peopleRows'>[]) =>
      rows.map((r) => toListRow(r, now, flagsBy, appealsBy));
    // What this page may be missing: the lane's own reads (a search reads only the rows), and the
    // queues every row's open flags and appeals come from.
    const own = search !== null ? [] : LANE_DEPENDS[lane];
    // Every row's open flags rest on the subjects as well as the lane's own reads.
    const pending = pendingOf(up, ['rows', 'flagSubjects']);
    const truth = (missing: boolean) => {
      const reasons = [
        ...new Set<PartialReason>([
          ...reasonsOf(up, own),
          ...reasonsOf(up, ['flags_capped', 'tickets_capped']),
          ...(missing ? (['rows_missing'] as const) : []),
        ]),
      ];
      return { partial: reasons.length > 0, reasons, pending };
    };

    if (search !== null) {
      const read = await budget.page('personRow', size, (n) =>
        ctx.db
          .query('peopleRows')
          .withSearchIndex('search_people', (s) => s.search('searchText', search))
          .paginate(paged(n)),
      );
      const page = capped(read);
      return {
        rows: shape(page.page),
        isDone: page.isDone,
        continueCursor: page.continueCursor,
        ...tail(page),
        ...truth(false),
      };
    }

    if (lane === 'flagged' || lane === 'appeals') {
      const queue = lane === 'flagged' ? flagged.people : (appeals?.people ?? []);
      const oldest = new Map(queue.map((p) => [p.userId as string, p.oldestAt]));
      // The whole lane's rows (≤ 200 light reads), so a person missing on any page is said on every
      // page, as the lane's count says it; the page is a slice of the people the list can show.
      const { rows, missing } = await listablePeople(
        ctx,
        queue.map((p) => p.userId),
      );
      // The lane's own order: their oldest open item, then id.
      const { slice, isDone, continueCursor, ...splitting } = sliceByKey(
        rows,
        (r) => [oldest.get(r.userId) ?? 0, r.userId],
        cursor,
        endCursor,
        pageSize,
      );
      return {
        rows: slice.map((r) => toListRow(r, now, flagsBy, appealsBy, oldest)),
        isDone,
        continueCursor,
        ...splitting,
        ...truth(missing),
      };
    }

    if (lane === 'staff') {
      // Read whole (a function gets one `paginate`, which the week's decisions below need), and
      // paged by its own order: admins first, then moderators, each by name.
      const read = await takeCapped(budget, 'personRow', STAFF_LANE_ROWS, (n) =>
        storedRange(ctx, 'staff').take(n),
      );
      const { slice, isDone, continueCursor, ...splitting } = sliceByKey(
        read.rows,
        (r) => [r.staffRank, r.nameKey, r.userId],
        cursor,
        endCursor,
        pageSize,
      );
      const truthful = truth(false);
      return {
        rows: await withStaffColumns(
          ctx,
          budget,
          viewer,
          now,
          slice.map((r) => toListRow(r, now, flagsBy, appealsBy)),
          new Map(slice.map((r) => [r.userId as string, r])),
          zone,
        ),
        // The end of what was read: past the cap the page says `count_capped` rather than ask for
        // more pages that could only come back empty.
        isDone,
        continueCursor,
        ...splitting,
        ...truthful,
        // Role since rests on the undo chains too: until they are placed it can't be told (`null`,
        // not capped), as the strip says it.
        pending: pendingOf(up, ['rows', 'flagSubjects', 'undoChains']),
        ...(read.capped
          ? { partial: true, reasons: [...truthful.reasons, 'count_capped' as const] }
          : {}),
      };
    }

    const range =
      lane === 'suspended' || lane === 'newest'
        ? laneRange(ctx, lane, now)
        : storedRange(ctx, lane);
    const page = capped(await budget.page('personRow', size, (n) => range.paginate(paged(n))));
    return {
      rows: shape(page.page),
      isDone: page.isDone,
      continueCursor: page.continueCursor,
      ...tail(page),
      ...truth(false),
    };
  },
});

// ── A person ───────────────────────────────────────────────────────────────────────────────────

/**
 * A person named on the page, from their light People row — never their profile, which can weigh a
 * whole document. `displayName` and `username` are `null` only for someone with no row yet (before
 * the rows backfill has reached them).
 */
export interface PersonRef {
  userId: Id<'profiles'>;
  displayName: string | null;
  username: string | null;
  profileImageUrl: string | null;
}

async function personRef(ctx: QueryCtx, id: Id<'profiles'> | undefined): Promise<PersonRef | null> {
  if (id === undefined) return null;
  return personRefOf(id, await personRowOf(ctx, id));
}

/** A person as a row names them, from their People row (`null` names while it isn't built). */
function personRefOf(id: Id<'profiles'>, row: Doc<'peopleRows'> | null): PersonRef {
  return {
    userId: id,
    displayName: row?.displayName ?? null,
    username: row?.username ?? null,
    profileImageUrl: row?.profileImageUrl ?? null,
  };
}

/** Open flags read for a person, at most this many a status and kind. */
const PERSON_FLAG_CAP = 50;
/** Flags a person filed, counted to at most. */
const PERSON_FILED = 100;

/** What the page's "Open about this person" shows of one open flag. */
interface OpenFlag {
  flagId: Id<'contentFlags'>;
  reason: Doc<'contentFlags'>['reason'];
  targetType: Doc<'contentFlags'>['targetType'];
  targetId: string;
  status: Doc<'contentFlags'>['status'];
  createdAt: number;
  /**
   * The flagged thing's label, by the audit feed's rule (`auditTargetLabel`): a person's name, or the
   * body a body, report, Post, hazard or alert is about ("on his Mascoma report"). Absent when there is
   * none, or past `open.flagLabelsCapped`.
   */
  targetLabel?: string;
}

/** A person's bounty asks read for the season line, at most (one past it to tell). */
const SEASON_ASKS = 500;

async function bountySeasonOf(
  ctx: QueryCtx,
  budget: ReadBudget,
  userId: Id<'profiles'>,
  now: number,
): Promise<{ since: number; asks: Count; overLimit: Count; hadRecentReport: Count } | null> {
  const since = seasonStartMs(seasonOf(now));
  if (since < now - GATE_EVENT_RETENTION_DAYS * DAY_MS) return null;
  // Past the request's budget: a floor of zero, said as capped — never "not recorded", never whole.
  const read = !budget.affordsRead('gateEvent', SEASON_ASKS + 1)
    ? { rows: [] as Doc<'bountyGateEvents'>[], capped: true }
    : await takeCapped(budget, 'gateEvent', SEASON_ASKS, (n) =>
        ctx.db
          .query('bountyGateEvents')
          .withIndex('by_requester_created', (q) =>
            q.eq('requesterId', userId).gte('createdAt', since),
          )
          .take(n),
      );
  const count = (keep: (d: Doc<'bountyGateEvents'>['decision']) => boolean): Count => ({
    count: read.rows.filter((e) => keep(e.decision)).length,
    capped: read.capped,
  });
  return {
    since,
    asks: count(() => true),
    overLimit: count((d) => d === 'capped'),
    hadRecentReport: count((d) => d === 'suppressed'),
  };
}

/** A person's posting-right rows read at most, newest first, and their real weight at most. */
const RIGHT_ROWS = 50;
const RIGHT_ROWS_BYTES = DOC_MAX;

/** The person's rights, as `set_posting_permission` names them, and the profile field of each. */
const RIGHT_FIELDS = {
  reports: 'canPostReports',
  hazards: 'canPostHazards',
  comments: 'canPostComments',
  flagging: 'canFlag',
  groups: 'canShareToGroups',
} as const;
type Right = keyof typeof RIGHT_FIELDS;

/**
 * When each right now off was taken away — the start of the restriction, a repeat that changed nothing
 * passed over (`startOfCurrentState`) — from one capped read of the person's right rows.
 */
async function rightsSinceOf(
  ctx: QueryCtx,
  budget: ReadBudget,
  target: Doc<'profiles'>,
): Promise<{ since: Record<Right, number | null>; capped: boolean }> {
  const since: Record<Right, number | null> = {
    reports: null,
    hazards: null,
    comments: null,
    flagging: null,
    groups: null,
  };
  // Off as the page's `rights` says it: staff can always flag (D222), so their flagging is never off.
  const staff = ROLE_RANK[target.role] >= ROLE_RANK.moderator;
  const off = (Object.keys(RIGHT_FIELDS) as Right[]).filter(
    (r) => target[RIGHT_FIELDS[r]] === false && !(r === 'flagging' && staff),
  );
  if (off.length === 0) return { since, capped: false };
  // `capped` charges its cap and a document past it: asked for both, or the read would throw.
  if (!budget.affords(RIGHT_ROWS_BYTES + DOC_MAX) || !budget.affordsCalls(1, RIGHT_ROWS)) {
    return { since, capped: true };
  }
  const page = await budget.capped(RIGHT_ROWS_BYTES, RIGHT_ROWS, () =>
    ctx.db
      .query('moderationActions')
      .withIndex('by_target_action', (q) =>
        q
          .eq('targetType', 'user')
          .eq('targetId', target._id)
          .eq('action', 'set_posting_permission'),
      )
      .order('desc')
      .paginate({
        cursor: null,
        numItems: RIGHT_ROWS,
        maximumRowsRead: RIGHT_ROWS,
        maximumBytesRead: RIGHT_ROWS_BYTES,
      }),
  );
  // Each right's off-run began at its newest real change (`lib/stateSince`): a moderator restricting a
  // right already off changed nothing, and doesn't move the date.
  let capped = false;
  for (const right of off) {
    const start = startOfCurrentState(
      page.page,
      (row) => {
        const m = (row.metadata ?? {}) as {
          permission?: string;
          allowed?: boolean;
          prev?: { allowed?: boolean };
        };
        return {
          at: row.createdAt,
          after: m.permission === right ? m.allowed : undefined,
          before: m.prev?.allowed,
        };
      },
      false,
      page.isDone,
    );
    since[right] = start.since;
    capped ||= start.capped;
  }
  return { since, capped };
}

/**
 * When a holder's grant was given: the newest give row of that grant on them (`grant_ledger_editor`,
 * `grant_expensive_runs`). `capped` when the request's budget couldn't afford the read — `null` then
 * is "can't say", not "not recorded".
 */
async function grantSinceOf(
  ctx: QueryCtx,
  budget: ReadBudget,
  userId: Id<'profiles'>,
  grant: Grant,
): Promise<{ at: number | null; capped: boolean }> {
  const row = await budget.measured('moderationAction', () =>
    ctx.db
      .query('moderationActions')
      .withIndex('by_target_action', (q) =>
        q.eq('targetType', 'user').eq('targetId', userId).eq('action', GRANT_SPECS[grant].give),
      )
      .order('desc')
      .first(),
  );
  return { at: row?.createdAt ?? null, capped: row === undefined };
}

/** Distinct flagged things the person page names, at most. */
const FLAG_LABELS = 20;

/** The reads on the way from a flagged thing to its body, in order (`lib/openFlags.flagBodyId`). */
const FLAG_BODY_READS: Record<OpenFlag['targetType'], RowKind[]> = {
  waterbody: [],
  report: ['report'],
  post: ['post', 'report'],
  comment: ['comment', 'report'],
  photo: ['photo', 'report'],
  hazard: ['hazard'],
  accessAlert: ['accessAlert'],
  lakeCam: ['lakeCam'],
  user: [],
};

/**
 * Label each open flag's target, at most {@link FLAG_LABELS} distinct ones, through the request's
 * budget: a flag on the person by their own name; anything else by the body it is about — the Inbox's
 * own rule (`lib/openFlags.flagBodyId`: a report, Post, comment, photo, hazard or alert, through the
 * report it hangs on) and that body's name, read once however many of its items are flagged. The
 * reads go **at once** (B01-4c), in two passes of waves over the budget (`ReadBudget.waves`, each
 * item reserving its worst cases and handing back what they didn't weigh): every flag's way to its
 * lake, in page order; then each lake's name, in the order the flags first reach it. A lake's name is
 * reserved once, not once a flag, so as many flags go to a wave as the budget left holds their
 * steps. Returns whether any went unlabeled for the cap or the budget — which ones depends only on
 * the flags' order, never on settling order.
 */
export async function labelFlags(
  ctx: QueryCtx,
  budget: ReadBudget,
  person: Doc<'profiles'>,
  flags: OpenFlag[],
): Promise<boolean> {
  const personName = person.displayName.trim() || person.username;
  // The distinct things flagged, at most `FLAG_LABELS`.
  const byKey = new Map<string, OpenFlag>();
  for (const flag of flags) {
    const key = `${flag.targetType}:${flag.targetId}`;
    if (!byKey.has(key) && byKey.size < FLAG_LABELS) byKey.set(key, flag);
  }
  // A flag on the person is labelled by their own name, which needs no read: labelled whatever the
  // budget, never left behind a body the reads below stopped short of.
  const labels = new Map<string, string | null>();
  const toRead: string[] = [];
  for (const [key, flag] of byKey) {
    if (flag.targetType === 'user' && flag.targetId === person._id) labels.set(key, personName);
    else toRead.push(key);
  }
  // Each flag's way to its lake, every flag at once, each read charged to the flag's share as the
  // step it is (one past them is a plan error). A flag past the budget is `undefined`.
  const bodies = await budget.waves<string, Id<'waterBodies'> | null | undefined>(
    toRead,
    (key) => {
      const steps = FLAG_BODY_READS[(byKey.get(key) as OpenFlag).targetType];
      return { bytes: steps.reduce((sum, kind) => sum + ROW_MAX[kind], 0), reads: steps.length };
    },
    (key, share) => {
      const flag = byKey.get(key) as OpenFlag;
      const steps = FLAG_BODY_READS[flag.targetType];
      let step = 0;
      return flagBodyId(ctx, flag, (id) =>
        share.read(steps[step++] ?? 'report', () => ctx.db.get(id) as Promise<never>),
      );
    },
    () => undefined,
  );
  // Then each lake's name once, whichever flags name it, in the order they first reach it: a body's
  // library row, whose name no writer caps (the label `auditTargetLabel` reads). A lake past the
  // budget is `undefined` — never a string, which a lake's name could be.
  const lakes = [...new Set(bodies.filter((b): b is Id<'waterBodies'> => typeof b === 'string'))];
  const named = await budget.waves<Id<'waterBodies'>, string | null | undefined>(
    lakes,
    () => ({ bytes: ROW_MAX.bodyLibraryRow, reads: 1 }),
    async (bodyId, share) => {
      const row = await share.read('bodyLibraryRow', () =>
        ctx.db
          .query('bodyLibraryRows')
          .withIndex('by_body', (q) => q.eq('waterBodyId', bodyId).eq('scope', SCOPE_ALL))
          .first(),
      );
      return row?.name ?? null;
    },
    () => undefined,
  );
  const nameOf = new Map<string, string | null | undefined>(lakes.map((id, i) => [id, named[i]]));
  let capped = false;
  for (const [i, key] of toRead.entries()) {
    const body = bodies[i];
    const label = body === undefined ? undefined : body === null ? null : nameOf.get(body);
    // Past the budget, on the way to its lake or at the lake's name: unlabeled, and said so.
    if (label === undefined) {
      capped = true;
      continue;
    }
    labels.set(key, label);
  }
  for (const flag of flags) {
    const key = `${flag.targetType}:${flag.targetId}`;
    if (!labels.has(key)) {
      capped = true;
      continue;
    }
    const label = labels.get(key);
    if (label) flag.targetLabel = label;
  }
  return capped;
}

/**
 * A person's page (boards 8.1, 8.2, 8.5, 8.6): who they are, their status with who set it and when,
 * the strip's figures, the rights and levers, what is open about them, how much of their content is
 * hidden, the ledger row for a viewer who holds it, and `can` — for every lever, whether the write
 * would accept it from this viewer and, if not, why (`lib/peopleCan`, the rule the writes refuse by).
 * `null` for an id with no profile.
 *
 * A new read rather than `profiles.getAdmin` changed in place: the old user page and the skater
 * profile's moderator tools still read that one's shape until People replaces them, and this one
 * answers with a different contract (counts that can say *not recorded* or *capped*).
 */
export const person = query({
  args: { userId: v.string(), ...nowArg },
  handler: async (ctx, { userId: raw, now: asked }) => {
    const viewer = await requireCapability(ctx, 'people.read');
    const userId = profileIdOf(ctx, raw);
    if (userId === null) return null;
    const now = clock(asked);
    const budget = queryBudget(ctx);
    const target = await budget.one('profile', () => ctx.db.get(userId));
    if (!target) return null;
    // The counts and the backfills' state: here, and once more for each grant's holder check.
    budget.reserve('small', 64 + (1 + GRANTS.length) * PEOPLE_BACKFILLS.length);
    // The helpers' reads are reserved before the page's own: each `takeCapped` below sizes itself by
    // what is left, so a reserve after them could find a heavily flagged person's reads had spent it,
    // and throw. Each grant's check reads admins' People rows once for every lever, and only for a
    // holder (`lib/grantHolders`, behind `isLastHolder`).
    if (holds(target, 'canEditLedger')) budget.reserve('personRow', 200);
    if (holds(target, 'canRunExpensive')) budget.reserve('personRow', 200);
    budget.reserve('verdict', VERDICT_COUNT_CAP + 1);
    const stored = await readStoredCounts(ctx);
    // The status note's setter, named from their row.
    budget.reserve('personRow', 1);

    // ── Whether this viewer can open the public profile: the profile read's own rule ──
    // Every fixed read comes before the first read that sizes itself by what is left (the flags,
    // tickets and filed flags below, then the labels): a heavily flagged person spends the budget
    // on those, never on these, and the page returns capped figures rather than throwing.
    // Its block check: one point read each way (`blockedEitherWay`).
    budget.reserve('small', 1);
    budget.reserve('small', 1);
    const publicAccess = await profileAccess(ctx, target, viewer);

    // ── When a holder's grant was given (holders only), while the budget is whole ──
    const visibleGrant = (grant: Grant) => target.role === 'admin' && seesHolders(viewer, grant);
    const sinceOf = async (grant: Grant) =>
      visibleGrant(grant) && holds(target, grant)
        ? await grantSinceOf(ctx, budget, userId, grant)
        : { at: null, capped: false };
    const ledgerVisible = visibleGrant('canEditLedger');
    const expensiveVisible = visibleGrant('canRunExpensive');
    const ledgerSince = await sinceOf('canEditLedger');
    const expensiveSince = await sinceOf('canRunExpensive');

    // ── The status note: the write that set their terms as they stand (`lib/statusTerms`) ──
    let statusNote: {
      action: 'ban' | 'suspend';
      at: number | null;
      atCapped: boolean;
      by: PersonRef | null;
      via: string | null;
      reason: string | null;
      suspendedUntil: number | null;
      lapsed: boolean;
    } | null = null;
    if (target.status === 'suspended' || target.status === 'banned') {
      // A repeat that changed nothing is passed over; one whose reason or end differs set the terms
      // — the same answer the list row's `statusSince` and `statusReason` give.
      const set = await readTermsSet(ctx, budget, target);
      statusNote = {
        action: target.status === 'banned' ? 'ban' : 'suspend',
        /** When the terms as they stand were set — by a change of status, reason or end. */
        at: set.at,
        /** The terms were set before the rows read: `at` is "can't say", not "not recorded". */
        atCapped: set.capped,
        /** Who set them, and through what — the write `at` dates, whose reason this is. */
        by: await personRef(ctx, set.row?.actorId),
        via: set.row?.via ?? null,
        /** The reason on file — the list row's too; that write's own, or an undo's restored one. */
        reason: target.statusReason ?? null,
        suspendedUntil: target.status === 'suspended' ? (target.suspendedUntil ?? null) : null,
        // The gate's own rule.
        lapsed: target.status === 'suspended' && !isSuspendedNow(target, now),
      };
    }

    // ── Open flags: on the person, and on their content ──
    const onUser: Doc<'contentFlags'>[] = [];
    const onContent: Doc<'contentFlags'>[] = [];
    let userCapped = false;
    let contentCapped = false;
    for (const status of OPEN_FLAG_STATUSES) {
      const userRows = await takeCapped(budget, 'contentFlag', PERSON_FLAG_CAP, (n) =>
        ctx.db
          .query('contentFlags')
          .withIndex('by_target_status_reason', (q) =>
            q.eq('targetType', 'user').eq('targetId', userId).eq('status', status),
          )
          .take(n),
      );
      userCapped ||= userRows.capped;
      onUser.push(...userRows.rows);
      const subjectRows = await takeCapped(budget, 'contentFlag', 2 * PERSON_FLAG_CAP, (n) =>
        ctx.db
          .query('contentFlags')
          .withIndex('by_subject_status', (q) => q.eq('subjectUserId', userId).eq('status', status))
          .take(n),
      );
      const content = subjectRows.rows.filter((f) => f.targetType !== 'user');
      contentCapped ||= subjectRows.capped || content.length > PERSON_FLAG_CAP;
      onContent.push(...content.slice(0, PERSON_FLAG_CAP));
    }
    // Somebody on staff reading their own page is told that one waits, and no more: no row, and no
    // figure, which said on people or on content would be a part of it (`lib/ownFlags`).
    const ownPage = target._id === viewer._id;
    const openFlags: OpenFlag[] = (ownPage ? [] : [...onUser, ...onContent])
      .sort((a, b) => a.createdAt - b.createdAt || a._creationTime - b._creationTime)
      .map((f) => ({
        flagId: f._id,
        reason: f.reason,
        targetType: f.targetType,
        targetId: f.targetId,
        status: f.status,
        createdAt: f.createdAt,
      }));

    // ── Appeals: support tickets, staff who hold support's read only (PII) ──
    // By the Appeals lane's own rule (`readPersonAppeals`): while they are suspended or banned, an
    // app `account` ticket they filed, or an email from their account's address whose sender check
    // passed. Any other account ticket is support's, in the Inbox's Support lane, not an appeal here.
    let appeals: PersonAppeal[] | null = null;
    let appealsCapped = false;
    if (hasCapability(viewer, 'inbox.support.read')) {
      ({ appeals, capped: appealsCapped } = await readPersonAppeals(ctx, target, now, budget));
    }

    // ── Flags they filed (the Flagging lever's "N filed") ──
    // An automatic flag names the rater whose thumb crossed the line as its flagger, though they
    // filed nothing (`lib/autoFlag`): only a person's own (`origin: 'user'`) counts, and a read that
    // stopped short makes the count a floor. None about the viewer counts (`lib/ownFlags`): a figure past
    // what they can read would say this person had flagged them.
    const flaggedBy = await takeCapped(budget, 'contentFlag', PERSON_FILED, (n) =>
      ctx.db
        .query('contentFlags')
        .withIndex('by_flagger', (q) => q.eq('flaggerId', userId))
        .take(n),
    );
    const filed = flaggedBy.rows.filter((f) => f.origin === 'user');
    const aboutViewer = await Promise.all(filed.map((f) => flagAbout(ctx, f, viewer._id)));
    const flagsFiled: Count = {
      count: aboutViewer.filter((own) => !own).length,
      capped: flaggedBy.capped,
    };

    // ── The bounty season line: their asks this season, from the create gate's record ──
    const bountySeason = await bountySeasonOf(ctx, budget, userId, now);

    // ── When each right now off was taken away, from its `set_posting_permission` rows ──
    const rightsSince = await rightsSinceOf(ctx, budget, target);

    // ── The open flags' labels, through the budget left ──
    const flagLabelsCapped = await labelFlags(ctx, budget, target, openFlags);

    // ── The levers, and whether this viewer may pull each: the write's own refusal ──
    const discipline = viewerCan(viewer, 'people.discipline');
    const roles = viewerCan(viewer, 'people.role');
    const answer = async (
      write: PersonWrite,
      allowed: boolean,
      family: 'discipline' | 'role',
      needsReason = writeTakesAway(target, write),
    ) => {
      if (!allowed) return no(cannotUse(viewer, family));
      const why = await writeRefusal(ctx, viewer, target, write);
      // A last-holder sentence names who holds a grant: a holder's to read, no one else's.
      return why === null ? yes(needsReason) : no(refusalFor(why, viewer));
    };
    const lever = (write: PersonWrite) => answer(write, discipline, 'discipline');
    const restrict = await lever({ kind: 'right', permission: 'reports', allowed: false });
    const giveBack = (permission: 'reports' | 'hazards' | 'comments' | 'flagging' | 'groups') =>
      lever({ kind: 'right', permission, allowed: true });
    const flaggingOff = await lever({ kind: 'right', permission: 'flagging', allowed: false });
    const roleCan = (role: UserRole) => answer({ kind: 'role', role }, roles, 'role');
    // A grant's give and take, for a viewer who holds it (only they see the row, D227, D426).
    const grantCan = async (grant: Grant) => {
      const give = await writeRefusal(ctx, viewer, target, { kind: 'grantGive', grant });
      const take = await writeRefusal(ctx, viewer, target, { kind: 'grantTake', grant });
      return {
        grant: give === null ? yes(false) : no(give),
        revoke: take === null ? yes(true) : no(take),
      };
    };
    /** A holder's facts about a grant on this admin, for a viewer who holds it. */
    const grantFacts = async (grant: Grant, since: { at: number | null; capped: boolean }) => ({
      editor: holds(target, grant),
      /** The last holder who can act: their switch can't be turned off (D227, D426). */
      last: await isLastHolder(ctx, grant, target),
      /**
       * When the grant they hold was given; `null` when not a holder, or no row says — or, with
       * `sinceCapped`, when the read couldn't be afforded and it can't be said.
       */
      since: since.at,
      sinceCapped: since.capped,
    });

    const hidden = await readVerdictCounts(ctx, userId);
    const contradictions = target.contradictionCount;

    return {
      userId,
      displayName: target.displayName,
      username: target.username,
      profileImageUrl: target.profileImageUrl ?? null,
      profileVisibility: target.profileVisibility,
      role: target.role,
      status: target.status,
      trustClass: target.status === 'deleted' ? null : trustClassFor(target, now),
      createdAt: target.createdAt,
      /**
       * The ways in the account has besides its email (D648), mirrored from Clerk: connected, not used.
       * `null` until Clerk has been read for them (a new account, at most a day), and for one leaving.
       */
      signInMethods: target.signInMethods ?? null,
      leavingUntil:
        target.deletionRequestedAt !== undefined && target.status !== 'deleted'
          ? target.deletionRequestedAt + DELETION_GRACE_MS
          : null,
      deletedAt: target.deletedAt ?? null,
      statusNote,
      strip: {
        /** Private, unexplained by weather; `null` when never counted (not zero). */
        contradictions: contradictions === undefined ? null : contradictions,
        /** `null` on the viewer's own page: theirs is another moderator's to read. */
        openFlags: ownPage
          ? null
          : {
              onUser: { count: onUser.length, capped: userCapped },
              onContent: { count: onContent.length, capped: contentCapped },
            },
        /** Raw trust points: admins only (`people.trustScore`, D50); `null` for anyone else. */
        trustPoints: hasCapability(viewer, 'people.trustScore') ? target.reputationPoints : null,
      },
      /**
       * Their bounty asks this season, from the create gate's record (`bountyGateEvents`, kept 180
       * days): every attempt, those refused for being over their limit, and those refused because the
       * lake had a recent report. `null` — not recorded — when the season began before the record's
       * window, rather than a part of the season shown as the whole.
       */
      bountySeason,
      /**
       * When each right now taken away was taken — the `set_posting_permission` row that turned it
       * off, a later one that changed nothing passed over (`lib/stateSince`); `null` for a right they
       * have, or when no row read says — `rightsSinceCapped` when the read stopped before finding one.
       */
      rightsSince: rightsSince.since,
      rightsSinceCapped: rightsSince.capped,
      rights: {
        reports: target.canPostReports !== false,
        hazards: target.canPostHazards !== false,
        comments: target.canPostComments !== false,
        // Staff are exempt from the switch (D222): they can always flag.
        flagging: target.canFlag !== false || ROLE_RANK[target.role] >= ROLE_RANK.moderator,
        /** Sharing posts to the skating groups (B08-3b). */
        groups: target.canShareToGroups !== false,
        /** Their own bounty limit, or `null` for the global one. */
        bountyLimit: target.activeBountyPostLimit ?? null,
        defaultBountyLimit: MAX_OPEN_BOUNTIES_PER_DAY,
        effectiveBountyLimit: effectiveBountyLimitOf(target.activeBountyPostLimit),
        restrictions: target.status === 'deleted' ? [] : restrictionsOf(target),
        flagsFiled,
      },
      /**
       * Backfills not yet finished that this page rests on: until `flagSubjects` is done, flags on
       * their content filed before the stamp aren't found (`strip.openFlags.onContent`, `open.flags`);
       * until `verdicts` is, the record (`hidden`, the *On the record* row) may miss a decision made
       * before the record existed (`contentRecord.recordCounts` says the same).
       */
      pending: [
        ...(stored.flagSubjectsReady ? [] : ['flagSubjects']),
        ...stored.pending.filter((b) => b === 'verdicts'),
      ] as PeopleBackfill[],
      /** The viewer's own page, and a flag about them or something they wrote waits for somebody else. */
      ...(ownPage && onUser.length + onContent.length > 0 ? { flagAboutYou: true as const } : {}),
      open: {
        flags: openFlags,
        flagsCapped: !ownPage && (userCapped || contentCapped),
        /** Some open flags carry no `targetLabel`: past the label cap or the budget, not unnamed. */
        flagLabelsCapped,
        appeals,
        appealsCapped,
      },
      hidden,
      ledger: ledgerVisible ? await grantFacts('canEditLedger', ledgerSince) : null,
      /** Expensive runs (D426), drawn as `ledger` is: only for a viewer who holds it. */
      expensive: expensiveVisible ? await grantFacts('canRunExpensive', expensiveSince) : null,
      /**
       * Whether this viewer can open the person's public profile — the profile read's own rule
       * (`profileAccess`): not deleted, not leaving, not blocked either way. `private` when it opens
       * to their name and avatar only.
       */
      publicProfile: {
        opens: publicAccess !== 'hidden',
        private: publicAccess === 'private',
        path: `/u/${target.username}`,
      },
      can: {
        restrict,
        flaggingOff,
        suspend: await lever({ kind: 'suspend' }),
        ban: await lever({ kind: 'ban' }),
        lift: await lever({ kind: 'lift' }),
        /** A new window for a running suspension (the suspend write); refused when not suspended. */
        extend: await lever({ kind: 'extend' }),
        /** Each give-back, as the write answers it: no reason asked (D226). */
        restore: {
          reports: await giveBack('reports'),
          hazards: await giveBack('hazards'),
          comments: await giveBack('comments'),
          groups: await giveBack('groups'),
        },
        flaggingOn: await giveBack('flagging'),
        /** The bounty limit: raising or clearing asks no reason, lowering asks one (D226). */
        bountyRaise: await answer({ kind: 'bountyLimit' }, discipline, 'discipline', false),
        bountyLower: await answer({ kind: 'bountyLimit' }, discipline, 'discipline', true),
        role: {
          admin: await roleCan('admin'),
          moderator: await roleCan('moderator'),
          member: await roleCan('member'),
        },
        ledger: ledgerVisible ? await grantCan('canEditLedger') : null,
        expensive: expensiveVisible ? await grantCan('canRunExpensive') : null,
      },
    };
  },
});

/** Why a viewer can't use a lever family at all: their role, or their own deletion. */
function cannotUse(viewer: Doc<'profiles'>, family: 'discipline' | 'role'): string {
  if (isLeaving(viewer)) return 'Your account is being deleted, so you can no longer change this.';
  return family === 'role' ? 'Only an admin can change roles.' : 'Only staff can change this.';
}

// ── History and decisions ──────────────────────────────────────────────────────────────────────

/** Rows a history or decisions read returns by default, and at most. */
const HISTORY_DEFAULT = 50;
/** The person's own audit rows read at most, as they really weigh. */
const HISTORY_BYTES = 2 * DOC_MAX;
const HISTORY_MAX = 100;
/** Items a narrowed History reads per source past its page (the rows are kept in hand). */
const HISTORY_FILTER_SCAN = 100;
/**
 * What a History page keeps for shaping its rows while its sources read their audit rows (Bo46): the
 * first row's undoing row and its target's newest (audit rows, each up to a document), its content (a
 * Report or hazard up to a document; a photo and its withdrawal row), the person rule's People row,
 * its target's name (a person's People row: no row a person's History reads is on a body) and its
 * actor's People row. Its refusal and a rowless person's profile aren't counted: past the budget, the
 * first row says "check elsewhere" or "open the person" instead. What the first row doesn't really
 * weigh is left for the rows after it.
 */
const HISTORY_KEEP = 3 * ROW_MAX.moderationAction + ROW_MAX.photo + 3 * ROW_MAX.personRow;

const clampLimit = (limit: number | undefined) =>
  limit === undefined || !Number.isFinite(limit)
    ? HISTORY_DEFAULT
    : Math.min(HISTORY_MAX, Math.max(1, Math.floor(limit)));

/** A history or decisions row: the audit row as History draws it, with its undo state. */
export interface PersonActionRow {
  id: Id<'moderationActions'>;
  action: Doc<'moderationActions'>['action'];
  targetType: Doc<'moderationActions'>['targetType'];
  targetId: string;
  reason: string;
  /** `false` when the server filled the reason in for a give-back that asked none (D226). */
  reasonGiven: boolean;
  metadata?: unknown;
  createdAt: number;
  /** Who acted, from their People row; `null` for the system. */
  actor: PersonRef | null;
  /** The target's name — a body's or a person's — as the audit feed labels it (`auditTargetLabel`). */
  targetLabel?: string;
  /** Set on the row an undo wrote: the row it undid (D226). */
  undoesActionId?: Id<'moderationActions'>;
  /** The script or agent the actor made the write through (D256). */
  via?: string;
  /** Whether the viewer can undo this row now, and if not, why (D226). */
  undo: UndoState;
}

/** Each actor's row read once a page (the memo holds the read itself, so a repeat waits on it). */
type Actors = Map<string, Promise<PersonRef | null>>;

/**
 * What shaping one History or Decisions row reads through helpers on main and in this PR, counted
 * ahead: calls and documents — undo state (the undo tagged rows ≤ 16, the newest row on the target,
 * the content's author stamp, the person's row, a rowless fallback), the actor's and the target's
 * names. **Not** the row's refusal hook: in a page's scope (`list`) everything it reads — the row as
 * it stands, a snapshot, a launch's body's hidden launches — goes through the share `undoStates`
 * reserves for it through `ReadBudget.waves` on this same budget, so it isn't counted here again;
 * when the plan has used the budget up, those rows say "check elsewhere" (`UNDO_CHECKED_ELSEWHERE`),
 * and nothing over-reads. Bytes: the hook's reads are reserved and charged by its share; a rowless
 * profile is charged by `rowlessProfile`; the rest are **not** charged — the undo engine reads audit
 * rows and content items whose worst case is the document limit (an audit row's metadata has no cap).
 */
const ROW_SHAPE_CALLS = 8;
export const ROW_SHAPE_DOCS = 24;

/**
 * How many of `n` rows {@link shapeRows} can shape once `calls` more calls reading `docs` documents
 * have been made: each row's calls and documents counted at {@link ROW_SHAPE_CALLS} and
 * {@link ROW_SHAPE_DOCS}.
 */
function shapeable(budget: ReadBudget, n: number, calls = 0, docs = 0): number {
  let k = n;
  while (k > 0 && !budget.affordsCalls(calls + ROW_SHAPE_CALLS * k, docs + ROW_SHAPE_DOCS * k)) k--;
  return k;
}

/**
 * Rows shaped at once, in page order, each counted ahead against the request's budget (≤ 100 rows:
 * it fits). With `within` (a History page, Bo46), every read the shaping makes is charged to the
 * request's budget — the undo states (`undoStatesWithin`), the target names, the actors — and the
 * answer is the leading run of `rows` the budget could shape whole: the page ends before the first
 * row it had no room for. `head`: `rows` is the page's first row alone (`headFirst`).
 */
export async function shapeRows(
  ctx: QueryCtx,
  viewer: Doc<'profiles'>,
  rows: readonly Doc<'moderationActions'>[],
  actors: Actors,
  within?: { head: boolean },
): Promise<PersonActionRow[]> {
  const budget = queryBudget(ctx);
  // Every row's calls are counted before any starts (as many rows as fit; the caller says capped for
  // the rest).
  const n = shapeable(budget, rows.length);
  budget.reserveCalls(ROW_SHAPE_CALLS * n, ROW_SHAPE_DOCS * n);
  let page = rows.slice(0, n);
  let labels: Map<string, string | null>;
  let undos: (UndoState | Cut)[];
  let named: (PersonRef | null)[];
  if (within === undefined) {
    // The page in a handful of rounds, not a few per row (B01-4c), as History and the feed take
    // theirs (`moderation.listActions`): the undo states in one reading (`undoStates` — its refusal
    // checks reserve their reads in page order, in waves), the target labels once per distinct target
    // and the actors once per person, all at once. Only the undo states and a rowless person's label
    // charge the budget, and the labels' charges wait for the undo states and start in page order
    // (`auditTargetLabels`), so which rows the budget reaches never turns on settling order.
    const undoing = undoStates(ctx, viewer, page);
    [labels, undos, named] = await Promise.all([
      auditTargetLabels(ctx, page, undoing),
      undoing,
      Promise.all(page.map((row) => actorOf(ctx, row, actors))),
    ]);
  } else {
    // Step by step, each charged: the undo states, then the names, then the actors — each step in
    // page order, so the run a page shows depends only on the data.
    undos = await undoStatesWithin(ctx, viewer, page, { head: within.head });
    const undone = undos.indexOf(CUT);
    if (undone >= 0) page = page.slice(0, undone);
    const named_ = await auditTargetLabelsWithin(ctx, page, budget);
    labels = named_.labels;
    page = page.slice(0, named_.cutAt);
    const people = await actorsWithin(ctx, page, actors, budget);
    page = page.slice(0, people.cutAt);
    named = await Promise.all(page.map((row) => actorOf(ctx, row, actors)));
  }
  return page.map((row, i) => {
    const label = labels.get(targetKey(row)) ?? null;
    return {
      id: row._id,
      action: row.action,
      targetType: row.targetType,
      targetId: row.targetId,
      reason: row.reason,
      reasonGiven:
        (row.metadata as { reasonDefaulted?: boolean } | undefined)?.reasonDefaulted !== true,
      ...sentMetadata(row.metadata),
      createdAt: row.createdAt,
      actor: named[i] ?? null,
      ...(row.undoesActionId !== undefined ? { undoesActionId: row.undoesActionId } : {}),
      ...(row.via !== undefined ? { via: row.via } : {}),
      ...(label === null ? {} : { targetLabel: label }),
      undo: undos[i] as UndoState,
    };
  });
}

/**
 * Each actor of `rows` not yet in `actors`, read from their People row in page order, in waves over
 * `budget` (Bo46): `cutAt` is the first row whose actor the budget had no room for. Those read are
 * put in `actors`, so the page's `actorOf` reads nothing more.
 */
async function actorsWithin(
  ctx: QueryCtx,
  rows: readonly Doc<'moderationActions'>[],
  actors: Actors,
  budget: ReadBudget,
): Promise<{ cutAt: number }> {
  const asked = new Map<Id<'profiles'>, number>();
  rows.forEach((row, at) => {
    const id = row.actorId;
    if (id !== undefined && !actors.has(id) && !asked.has(id)) asked.set(id, at);
  });
  const items = [...asked];
  const got = await budget.waves<(typeof items)[number], Doc<'peopleRows'> | null | Cut>(
    items,
    () => ({ bytes: ROW_MAX.personRow, reads: 1 }),
    ([id], share) => share.read('personRow', () => personRowOf(ctx, id)),
    () => CUT,
  );
  let cutAt = rows.length;
  items.forEach(([id, at], k) => {
    const row = got[k];
    if (row === CUT) cutAt = Math.min(cutAt, at);
    else actors.set(id, Promise.resolve(personRefOf(id, row ?? null)));
  });
  return { cutAt };
}

/** A row's actor, read once a page (the memo holds the read itself, so a repeat waits on it). */
function actorOf(
  ctx: QueryCtx,
  row: Doc<'moderationActions'>,
  actors: Actors,
): Promise<PersonRef | null> {
  if (row.actorId === undefined) return Promise.resolve(null);
  let read = actors.get(row.actorId);
  if (read === undefined) {
    read = personRef(ctx, row.actorId);
    actors.set(row.actorId, read);
  }
  return read;
}

/** One source of a merged history: rows in the order of `at`, and how far back it read when capped. */
interface Source {
  rows: Doc<'moderationActions'>[];
  /** The `at` of the last item read, when the source stopped short — older rows may be missing. */
  horizon: number | null;
}

/**
 * Merge sources newest first. A source that stopped short read everything after its horizon and
 * nothing before it, so the merge keeps only rows at or after the latest such horizon: a capped
 * source never lets an older row in ahead of one it didn't read ("cap, then sort" never drops the
 * row the order says belongs). `capped` says the list is not the whole history.
 */
export function mergeSources(
  sources: Source[],
  limit: number,
): { rows: Doc<'moderationActions'>[]; capped: boolean } {
  const horizon = Math.max(0, ...sources.map((s) => s.horizon ?? 0));
  const seen = new Set<string>();
  const merged: Doc<'moderationActions'>[] = [];
  for (const row of sources.flatMap((s) => s.rows)) {
    if (seen.has(row._id) || row.createdAt < horizon) continue;
    seen.add(row._id);
    merged.push(row);
  }
  merged.sort((a, b) => b.createdAt - a.createdAt || (a._id < b._id ? 1 : -1));
  const anyCapped = sources.some((s) => s.horizon !== null);
  return { rows: merged.slice(0, limit), capped: anyCapped || merged.length > limit };
}

/**
 * How far back a source read, by the instants of its items: `null` when it read to its end; the
 * last item whose rows it read when it stopped after one; one past the item it stopped at when it
 * stopped before reading any item's rows (everything strictly newer is known — none of its own);
 * and `Infinity` (nothing known) only when it couldn't list a single item.
 */
export function sourceHorizon(
  cut: boolean,
  lastAt: number | undefined,
  unreadAt: number | undefined,
): number | null {
  if (!cut) return null;
  if (lastAt !== undefined) return lastAt;
  return unreadAt !== undefined ? unreadAt + 1 : Number.POSITIVE_INFINITY;
}

/**
 * Where the next *Older* page starts: past the last row shown; for a page that kept none, past the
 * latest instant every source read to. A page that got no further than the instant it began at (one
 * instant holding more than a source's scan, none matching, or the budget spent on that instant's
 * first item) steps past that instant, so *Older* never offers the page it is on, nor rows a page
 * before it showed. `null` at the end, or when nothing tells where.
 */
export function olderCursor(
  capped: boolean,
  last: { createdAt: number; id: string } | undefined,
  horizon: number,
  before: HistoryCursor | undefined,
): HistoryCursor | null {
  if (!capped) return null;
  if (last !== undefined) return { at: last.createdAt, id: last.id };
  const top = before === undefined ? horizon : Math.min(horizon, before.at);
  if (top <= 0) return null;
  if (before !== undefined && top >= before.at) {
    return before.at > 1 ? { at: before.at - 1, id: '￿' } : null;
  }
  return { at: top, id: '￿' };
}

/** The verbs a staffer's own skater life writes: never a decision (the founder, 2026-11-14). */
const SKATER_ACTIONS: ReadonlySet<string> = new Set([
  'author_delete',
  'author_resolve_access_alert',
]);
/**
 * A decision: a row the staffer made as staff, which the viewer may see — never a grant's give or take
 * row unless they see who holds it (D227, D426), never a ledger record row (its metadata carries
 * dollars) unless they read the ledger (B01-8f): `hidden` is `grantActionsHiddenFrom(viewer)`.
 */
function isDecision(row: Doc<'moderationActions'>, hidden: ReadonlySet<string>): boolean {
  return row.actorId !== undefined && !SKATER_ACTIONS.has(row.action) && !hidden.has(row.action);
}

/**
 * A person's history (the page's History block): every action on them, every verdict on their
 * content and its reversal, and every decision on a flag about them or their content — newest first,
 * each with its undo state and audit-row id, a script's write carrying its `via`. The ledger-grant
 * rows are dropped for a viewer who doesn't hold the grant (D227). `capped` when the list is not the
 * whole history; `createdAt` is the account's creation, which no audit row records, for the page's
 * last line. `null` for an id with no profile.
 */
export const history = query({
  args: {
    userId: v.string(),
    limit: v.optional(v.number()),
    // History's filters (B01, board *5.4 Body | History | Filters*), the Body console's shape: a
    // kind of change, an instant range (both ends included), one actor, and where *Older* starts.
    group: v.optional(literals(PERSON_HISTORY_GROUPS)),
    from: v.optional(v.number()),
    to: v.optional(v.number()),
    // A person's id or the machine; anything else is dropped (`whoDropped`), never a failed read.
    actor: v.optional(v.string()),
    before: v.optional(historyCursorV),
  },
  handler: async (ctx, { userId: raw, limit, group, from, to, actor: who, before }) => {
    const viewer = await requireCapability(ctx, 'audit.read');
    const { actor, dropped: whoDropped } = historyActorOf(ctx, who);
    const userId = profileIdOf(ctx, raw);
    if (userId === null) return null;
    const budget = queryBudget(ctx);
    const target = await budget.one('profile', () => ctx.db.get(userId));
    if (!target) return null;
    const n = clampLimit(limit);
    // A filter or a cursor reads each source in its window and past its page, then keeps in hand
    // only the rows that match; with neither, each source is read exactly as before.
    const narrowed = isFiltered({ group, from, to, actor }) || before !== undefined;
    const window = historyWindow({ from, to }, before);
    const take = narrowed ? HISTORY_FILTER_SCAN : n;
    const matches = (row: Doc<'moderationActions'>) =>
      row.createdAt >= window.lo &&
      row.createdAt <= window.hi &&
      (before === undefined || isOlderThan({ at: row.createdAt, id: row._id }, before)) &&
      (group === undefined || personHistoryGroupOf(row.action) === group) &&
      (actor === undefined || (row.actorId ?? MACHINE_ACTOR) === actor);
    // Content verdicts and flags' decisions are all *The record*: another kind reads none of them.
    const readsContent = group === undefined || group === 'record';
    budget.reserve('small', 64 + PEOPLE_BACKFILLS.length);
    const stored = await readStoredCounts(ctx);
    const sources: Source[] = [];
    type Audit = Doc<'moderationActions'>;
    /**
     * One source, in the order of `at`: each item's audit rows, read until the items or the budget
     * run out. A source cut short — its read capped, or the budget gone — keeps its horizon.
     */
    const source = async <T>(
      read: { rows: T[]; capped: boolean },
      atOf: (item: T) => number,
      rowsOf: (item: T) => Promise<Audit[] | undefined>,
    ) => {
      const rows: Audit[] = [];
      let last: T | undefined;
      let unread: T | undefined;
      let cut = read.capped;
      for (const item of read.rows) {
        const got = await rowsOf(item);
        if (got === undefined) {
          cut = true;
          unread = item;
          break;
        }
        rows.push(...got);
        last = item;
      }
      sources.push({
        rows,
        horizon: sourceHorizon(
          cut,
          last === undefined ? undefined : atOf(last),
          unread === undefined ? undefined : atOf(unread),
        ),
      });
    };
    // An audit row a source reads (up to a document) leaves what shaping the page's first row needs
    // (Bo46): past it, the source stops there, as at the budget's end.
    const room = () => budget.affords(ROW_MAX.moderationAction + HISTORY_KEEP);
    const one = async (id: Id<'moderationActions'> | undefined) => {
      if (id === undefined) return [];
      const row = room()
        ? await budget.measured('moderationAction', () => ctx.db.get(id))
        : undefined;
      return row === undefined ? undefined : row === null ? [] : [row];
    };

    // On the person: their own rows, under a real-weight cap, by the rows' own instants
    // (`by_target_time`) — in the window when narrowed. (`by_target` orders by insertion, which a
    // row written with an earlier `createdAt` than one before it would put out of order.)
    const onPerson = await budget.capped(HISTORY_BYTES, take, () =>
      ctx.db
        .query('moderationActions')
        .withIndex('by_target_time', (q) =>
          q
            .eq('targetType', 'user')
            .eq('targetId', userId)
            .gte('createdAt', window.lo)
            .lte('createdAt', window.hi),
        )
        .order('desc')
        .paginate({ cursor: null, numItems: take, maximumBytesRead: HISTORY_BYTES }),
    );
    await source(
      { rows: onPerson.page, capped: !onPerson.isDone },
      (r) => r.createdAt,
      async (r) => [r],
    );

    // Verdicts on their content, as given, and as ended.
    for (const standing of readsContent ? [true, false] : []) {
      const given = await takeCapped(budget, 'verdict', take, (k) =>
        ctx.db
          .query('contentVerdicts')
          .withIndex('by_subject_standing', (q) => {
            const on = q.eq('subjectUserId', userId).eq('standing', standing);
            return narrowed ? on.gte('at', window.lo).lte('at', window.hi) : on;
          })
          .order('desc')
          .take(k),
      );
      await source(
        given,
        (vd) => vd.at,
        (vd) => one(vd.actionId),
      );
    }
    if (readsContent) {
      const ended = await takeCapped(budget, 'verdict', take, (k) =>
        ctx.db
          .query('contentVerdicts')
          .withIndex('by_subject_ended', (q) =>
            q
              .eq('subjectUserId', userId)
              .gt('endedAt', narrowed ? Math.max(0, window.lo - 1) : 0)
              .lte('endedAt', narrowed ? window.hi : Number.MAX_SAFE_INTEGER),
          )
          .order('desc')
          .take(k),
      );
      await source(
        ended,
        (vd) => vd.endedAt ?? 0,
        (vd) => one(vd.endedByActionId),
      );
    }

    // Decisions on flags about them or their content: each flag's deciding row.
    // Not on the reader's own page (`lib/ownFlags`).
    const readsFlags = readsContent && userId !== viewer._id;
    for (const status of readsFlags ? (['actioned', 'dismissed'] as const) : []) {
      const flags = await takeCapped(budget, 'contentFlag', take, (k) =>
        ctx.db
          .query('contentFlags')
          .withIndex('by_subject_status', (q) => {
            const on = q.eq('subjectUserId', userId).eq('status', status);
            return narrowed ? on.gte('resolvedAt', window.lo).lte('resolvedAt', window.hi) : on;
          })
          .order('desc')
          .take(k),
      );
      const verb = status === 'actioned' ? 'resolve_flag' : 'dismiss_flag';
      const decidingRow = async (flag: Doc<'contentFlags'>) => {
        if (!room()) return undefined;
        const row = await budget.measured('moderationAction', () =>
          ctx.db
            .query('moderationActions')
            .withIndex('by_target_action', (q) =>
              q.eq('targetType', 'contentFlag').eq('targetId', flag._id).eq('action', verb),
            )
            .order('desc')
            .first(),
        );
        return row === undefined ? undefined : row === null ? [] : [row];
      };
      await source(flags, (f) => f.resolvedAt ?? f.createdAt, decidingRow);
      // A flag decided before `resolvedAt` was kept sorts before every instant, so a narrowed range
      // never reaches it: read on its own (the unfiltered page reaches it by its own order), its
      // deciding row matched by that row's instant like every other.
      if (narrowed) {
        const undated = await takeCapped(budget, 'contentFlag', take, (k) =>
          ctx.db
            .query('contentFlags')
            .withIndex('by_subject_status', (q) =>
              q.eq('subjectUserId', userId).eq('status', status).eq('resolvedAt', undefined),
            )
            .order('desc')
            .take(k),
        );
        await source(undated, (f) => f.createdAt, decidingRow);
      }
    }

    const visible = withoutHiddenGrantRows(
      viewer,
      sources.flatMap((s) => s.rows),
    );
    const keep = new Set(visible.filter((r) => !narrowed || matches(r)).map((r) => r._id));
    const merged = mergeSources(
      sources.map((s) => ({ ...s, rows: s.rows.filter((r) => keep.has(r._id)) })),
      n,
    );
    // Shaped by what the rows really weigh, every read charged: the first row by itself, the rest
    // with what is left, the page ending before the first row the budget can't shape whole.
    const actors: Actors = new Map();
    const shaped = await headFirst(merged.rows, (some, head) =>
      shapeRows(ctx, viewer, some, actors, { head }),
    );
    const capped = merged.capped || shaped.length < merged.rows.length;
    // The next page starts past the last row shown; a page that kept none starts past the instant
    // every source read to (the latest horizon), so *Older* always moves.
    const last = shaped[shaped.length - 1];
    const horizon = Math.max(
      0,
      ...sources.map((s) => (s.horizon === null || !Number.isFinite(s.horizon) ? 0 : s.horizon)),
    );
    const next = olderCursor(capped, last, horizon, before);
    return {
      rows: shaped,
      capped,
      /** Where the next *Older* page starts; `null` at the end (or when nothing tells where). */
      next,
      /** Flags older than the subject stamp aren't found by person until its backfill has run. */
      pending: (stored.flagSubjectsReady ? [] : ['flagSubjects']) as PeopleBackfill[],
      createdAt: target.createdAt,
      /** The *Who* asked for was no one's id, so the page reads without it. */
      ...(whoDropped ? { whoDropped: true as const } : {}),
    };
  },
});

/** Audit rows a decisions page scans at most, past the ones it returns. */
const DECISIONS_SCAN = 2_000;
/** And their real weight at most. */
const DECISIONS_BYTES = 2 * DOC_MAX;

/**
 * A staffer's decisions, newest first, a page at a time (the staff page's Decisions block): the rows
 * they made, minus their own skater actions (deleting their own content, resolving their own alert),
 * minus the ledger-grant rows for a viewer who doesn't hold the grant — the same rows `staffStats`
 * counts. Each with its undo state.
 */
export const decisions = query({
  args: {
    userId: v.string(),
    cursor: v.optional(v.union(v.string(), v.null())),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) =>
    decisionsPage(ctx, await requireCapability(ctx, 'audit.read'), args),
});

/** `people.decisions` for a viewer already let in — the page itself, for the round counts' tests. */
export async function decisionsPage(
  ctx: QueryCtx,
  viewer: Doc<'profiles'>,
  { userId: raw, cursor, limit }: { userId: string; cursor?: string | null; limit?: number },
) {
  const userId = profileIdOf(ctx, raw);
  if (userId === null) return null;
  const hiddenActions = grantActionsHiddenFrom(viewer);
  const budget = queryBudget(ctx);
  // A page asks only for the rows it can shape after its own read: a row read but not shaped would
  // lie behind the page's cursor, and the next page would start past it — never shown.
  const size = Math.max(1, shapeable(budget, clampLimit(limit), 1, DECISIONS_SCAN));
  const page = await budget.capped(DECISIONS_BYTES, DECISIONS_SCAN, () =>
    ctx.db
      .query('moderationActions')
      .withIndex('by_actor', (q) => q.eq('actorId', userId))
      .order('desc')
      .filter((q) => {
        const hidden = [...SKATER_ACTIONS, ...hiddenActions];
        return q.and(...hidden.map((a) => q.neq(q.field('action'), a)));
      })
      .paginate({
        cursor: cursor ?? null,
        numItems: size,
        maximumRowsRead: DECISIONS_SCAN,
        maximumBytesRead: DECISIONS_BYTES,
      }),
  );
  // A colleague's decision on a flag about the viewer isn't theirs to read (`lib/ownFlags`).
  const rows = await withoutOwnFlagRows(ctx, viewer._id, page.page);
  const shaped = await shapeRows(ctx, viewer, rows, new Map());
  // Rows the request couldn't afford to shape (only when not even one row's calls and documents
  // were left): `capped`, and the page isn't the end.
  const short = shaped.length < rows.length;
  return {
    rows: shaped,
    isDone: page.isDone && !short,
    capped: short,
    continueCursor: page.continueCursor,
  };
}

// ── A staffer's figures ────────────────────────────────────────────────────────────────────────

/** The trend's weeks. */
const WEEKS = 9;
const WEEK_MS = 7 * DAY_MS;
/**
 * A staffer's decisions read at most — the nine weeks' read (`staffStats`), and a season's own read
 * (`staffSeason`) — by count and by their real weight (`maximumBytesRead`): an audit row's reason is
 * uncapped, so no worst case per row would let a useful number through.
 */
const DECISION_ROWS = 2_000;
const DECISION_BYTES = 4 * DOC_MAX;

/** The verbs that decide something a person filed, for *Time to decide*. Tickets wait on an audit. */
const FILED_DECISIONS: ReadonlySet<string> = new Set([
  'resolve_flag',
  'dismiss_flag',
  'approve_request',
  'decline_request',
  'approve_waterbody',
  'reject_waterbody',
]);
/** The verbs that put a verdict on the person's record (`lib/contentVerdicts`). */
const VERDICT_ACTIONS: ReadonlySet<string> = new Set(['hide', 'remove', 'retract_access_alert']);

/** The lower median of durations, `null` for none. */
export function lowerMedian(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)] as number;
}

type Audit = Doc<'moderationActions'>;

/**
 * A staffer's strip (the founder's definitions, 2026-11-14):
 * - **decisions** this week — the rows they made, minus their own skater actions, and how many
 *   someone else undid on net (`lib/undoChains`);
 * - **timeToDecide** — the lower median, over this week's decisions on filed items (flags, requests,
 *   drawn bodies), of filed to decided; `null` when none, or when any one's filing time isn't known;
 * - **staffSince** and **roleSince** — `lib/staffTenure.staffTenure`; `null` when no row on record says so;
 * - **weeks** — decisions in each of the last nine weeks, oldest first.
 *
 * *Overturned this season* is its own query, {@link staffSeason}.
 *
 * **Fits by construction**: one read of the staffer's decisions over the nine weeks (real-weight
 * capped), and every further read — a chain's first row, a filing — goes through one budget that
 * counts bytes, calls and documents and is asked before each read; when it runs out the loop stops
 * and the figure says `capped` (the median reading `null` as well). The role rows are read before
 * those loops, so they can't starve the dates; a walk that reads its last allowed row without finding
 * the entering grant says `tenureCapped`. Before the undo-chain backfill has run, `pending` names it:
 * the undo figures may be wrong, and the dates are `null` when an undo among the role rows predates it.
 *
 * `null` for anyone who isn't staff. Moderators read it on an admin's page too: the audit feed
 * already shows them everything it counts.
 */
export const staffStats = query({
  /** `timeZone`: the reader's IANA zone, whose days the weeks are cut on; UTC days when absent. */
  args: { userId: v.string(), ...nowArg, ...readerZoneArg },
  handler: async (ctx, args) =>
    staffStatsPage(ctx, await requireCapability(ctx, 'audit.read'), args),
});

/** `people.staffStats` for a viewer already let in — the figures themselves, for the round counts. */
export async function staffStatsPage(
  ctx: QueryCtx,
  viewer: Doc<'profiles'>,
  args: { userId: string; now?: number; timeZone?: string },
) {
  const now = clock(args.now);
  const zone = readerZone(args.timeZone);
  const budget = queryBudget(ctx);
  const userId = profileIdOf(ctx, args.userId);
  if (userId === null) return null;
  const target = await budget.one('profile', () => ctx.db.get(userId));
  if (!target || ROLE_RANK[target.role] < ROLE_RANK.moderator) return null;
  const hiddenActions = grantActionsHiddenFrom(viewer);
  const staffer = target._id;
  const chainsReady = (await preparationOf(budget, ctx)).pending.includes('undoChains') === false;

  // ── One read of their decisions over the nine weeks ──
  // The week the Staff lane's column counts too (`thisWeekOf`): one window for one figure. The weeks
  // are the reader's: seven of their calendar days each, ending tonight.
  const end = thisWeekOf(now, zone).to;
  const weekFrom = (i: number) => weekStart(now, zone, WEEKS - i);
  const weeksFrom = weekFrom(0);
  const readFrom = weeksFrom - DAY_MS;
  const page = await budget.capped(DECISION_BYTES, DECISION_ROWS, () =>
    ctx.db
      .query('moderationActions')
      .withIndex('by_actor', (q) => q.eq('actorId', staffer).gte('_creationTime', readFrom))
      .order('desc')
      .paginate({
        cursor: null,
        numItems: DECISION_ROWS,
        maximumRowsRead: DECISION_ROWS,
        maximumBytesRead: DECISION_BYTES,
      }),
  );
  const decisions = (await countable(ctx, budget, viewer, page.page)).filter((r) =>
    isDecision(r, hiddenActions),
  );
  const oldestRead =
    page.page.length > 0 ? (page.page[page.page.length - 1] as Audit).createdAt : end;
  const readAllAfter = (t: number) => page.isDone || oldestRead < t;

  // ── Staff since and role since (`lib/staffTenure`, the rule the Staff lane's rows are stamped by) ──
  // Read before the per-decision loops below, which run until the budget is spent: read after them,
  // a busy staffer's dates would be starved and say capped whenever those loops ran out.
  const { tenure, roleShort, roleFull, roleUnplaced } = await readTenure(
    ctx,
    budget,
    staffer,
    target.role,
    chainsReady,
  );

  const weeks = Array.from({ length: WEEKS }, (_, i) => {
    const start = weekFrom(i);
    const until = weekFrom(i + 1);
    const count = decisions.filter((r) => r.createdAt >= start && r.createdAt < until).length;
    return { from: start, count, capped: !readAllAfter(start) };
  });
  const thisWeek = weeks[WEEKS - 1] as { from: number; count: number; capped: boolean };
  const weekRows = decisions.filter((r) => r.createdAt >= thisWeek.from && r.createdAt < end);

  // Undone on net by someone else: from the row and its chain's first row, no chain walked.
  const byOther = (by: Id<'profiles'> | undefined | null) =>
    by !== null && by !== undefined && by !== staffer;
  let undone = 0;
  let undoShort = false;
  // The query's time bound (Convex gives a query one second): at most `STAFF_CHECKED` database calls
  // for the undos and the filing times together (a row whose answer is in hand costs none), past
  // which a figure says capped, as a budget stop does. Each set is read at once, in page order, in
  // waves (`readRoots`, `readFiledAts`) — a round per four or five roots (each reserves an audit
  // row's worst case, a document) and a wave or two of filings, not a round per row.
  const roots = await readRoots(ctx, budget, page.page, weekRows, STAFF_CHECKED);
  const undoers = new Map<string, number>();
  for (const r of weekRows) {
    const root = roots.rootOf(r);
    if (root === undefined) {
      undoShort = true;
      break;
    }
    const by = undoneBy(r, root);
    if (byOther(by)) {
      undone++;
      undoers.set(by as string, (undoers.get(by as string) ?? 0) + 1);
    }
  }

  const durations: number[] = [];
  let unknown = 0;
  // A filing time the budget ran out before reading is capped, not unrecorded.
  let decideShort = false;
  const filed = weekRows.filter((x) => FILED_DECISIONS.has(x.action));
  const filedAtOf = await readFiledAts(ctx, budget, filed, STAFF_CHECKED - roots.reads);
  for (const r of filed) {
    const filedAt = filedAtOf(r);
    if (filedAt === undefined) {
      decideShort = true;
      break;
    }
    if (filedAt === null) unknown++;
    else durations.push(Math.max(0, r.createdAt - filedAt));
  }

  return {
    decisions: {
      thisWeek: { count: thisWeek.count, capped: thisWeek.capped },
      undoneByOthers: {
        count: undone,
        capped: thisWeek.capped || undoShort,
        ...(await undoneByWhom(ctx, budget, undoers)),
      },
    },
    timeToDecide: {
      medianMs: unknown > 0 || thisWeek.capped || decideShort ? null : lowerMedian(durations),
      decided: filed.length,
      capped: thisWeek.capped || decideShort,
    },
    staffSince: tenure.staffSince,
    roleSince: tenure.roleSince,
    /** The role rows couldn't all be read: both dates are `null` for that reason, not unrecorded. */
    tenureCapped: tenureCappedOf({ tenure, roleShort, roleFull, roleUnplaced }),
    /**
     * Backfills not yet run that a figure here rests on — distinct from `capped` (a read stopped
     * short) and from `null` (nothing on record): until `undoChains` is done, `undoneByOthers` and
     * the tenure dates may be wrong, not merely short.
     */
    pending: (chainsReady ? [] : ['undoChains']) as PeopleBackfill[],
    weeks,
  };
}

/** Undoers a staffer's strip names at most ("2 later undone by ‹name›"); the rest are counted. */
const UNDOERS_NAMED = 3;

/**
 * Who undid a staffer's decisions this week, most first: up to {@link UNDOERS_NAMED} named from their
 * light rows (staff all — only staff undo), and how many more there were. A name the budget can't
 * afford is left out and counted with the rest.
 */
async function undoneByWhom(
  ctx: QueryCtx,
  budget: ReadBudget,
  undoers: Map<string, number>,
): Promise<{ by: Array<PersonRef & { count: number }>; byMore: number }> {
  const ranked = [...undoers.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const by: Array<PersonRef & { count: number }> = [];
  for (const [id, count] of ranked.slice(0, UNDOERS_NAMED)) {
    if (!budget.affordsRead('personRow')) break;
    const ref = await budget.one('personRow', () => personRef(ctx, id as Id<'profiles'>));
    if (ref) by.push({ ...ref, count });
  }
  return { by, byMore: ranked.length - by.length };
}

/**
 * Database calls a staffer's week may make for undos and filing times together (read in waves, not
 * row by row): the query's time bound. A busy week past it reads as capped; the counts themselves
 * come from the one page read and stay whole.
 */
const STAFF_CHECKED = 400;

/** A season's decisions checked for reversals at most: the query's time bound (Convex gives one second). */
const SEASON_CHECKED = 600;

/**
 * A staffer's *Overturned this season* — their decisions in the season's record window someone else
 * reversed on net: undid (from the stored chain facts), or ended the verdict with a restore, an
 * overturn or an undo that still stands. Its own query, reading that season's range — so a past
 * season, chosen, is read whole rather than behind newer rows — under one budget, checking at most
 * {@link SEASON_CHECKED} decisions (the time bound); past any bound `overturned.capped`. Between 1
 * July and 1 October the season is honestly empty: `overturned: null`, `empty: true`, and `opensOn`
 * says when its record begins. `null` for anyone who isn't staff.
 */
export const staffSeason = query({
  args: { userId: v.string(), season: v.optional(v.number()), ...nowArg },
  handler: async (ctx, args) =>
    staffSeasonPage(ctx, await requireCapability(ctx, 'audit.read'), args),
});

/** `people.staffSeason` for a viewer already let in — the figure itself, for the round counts. */
export async function staffSeasonPage(
  ctx: QueryCtx,
  viewer: Doc<'profiles'>,
  args: { userId: string; season?: number; now?: number },
) {
  const now = clock(args.now);
  const budget = queryBudget(ctx);
  const userId = profileIdOf(ctx, args.userId);
  if (userId === null) return null;
  const target = await budget.one('profile', () => ctx.db.get(userId));
  if (!target || ROLE_RANK[target.role] < ROLE_RANK.moderator) return null;
  // A season no one can name (`NaN`, a fraction, a year past what a date can hold) is this season.
  const season: Season = resolveSeason(args.season, seasonOf(now));
  const span = seasonRecordSpan(season, now);
  const head = { season, opensOn: seasonRecordWindow(season, now).opensOn, empty: span === null };
  if (span === null) return { ...head, overturned: null, pending: [] as PeopleBackfill[] };
  const hiddenActions = grantActionsHiddenFrom(viewer);
  const staffer = target._id;
  const chainsReady = (await preparationOf(budget, ctx)).pending.includes('undoChains') === false;
  const page = await budget.capped(DECISION_BYTES, DECISION_ROWS, () =>
    ctx.db
      .query('moderationActions')
      .withIndex('by_actor', (q) =>
        q
          .eq('actorId', staffer)
          .gte('_creationTime', span.from - DAY_MS)
          .lt('_creationTime', span.to + DAY_MS),
      )
      .order('desc')
      .paginate({
        cursor: null,
        numItems: DECISION_ROWS,
        maximumRowsRead: DECISION_ROWS,
        maximumBytesRead: DECISION_BYTES,
      }),
  );
  const inSeason = (await countable(ctx, budget, viewer, page.page)).filter(
    (r) => r.createdAt >= span.from && r.createdAt < span.to && isDecision(r, hiddenActions),
  );
  const checked = inSeason.slice(0, SEASON_CHECKED);
  const reversed = await reversedByOthers(ctx, budget, page.page, checked, staffer);
  let count = 0;
  let short = !page.isDone || inSeason.length > SEASON_CHECKED;
  for (const r of reversed) {
    if (r === undefined) {
      short = true;
      break;
    }
    if (r) count++;
  }
  return {
    ...head,
    overturned: { count, capped: short } as Count,
    /** Backfills not yet run that `overturned` rests on (see `staffStats.pending`). */
    pending: (chainsReady ? [] : ['undoChains']) as PeopleBackfill[],
  };
}

/**
 * Whether someone else reversed each of `rows` on net — undid it, or ended the verdict it recorded
 * with a restore, an overturn or an undo that still stands — read **at once** (B01-4c): each step's
 * reads for every row together, in page order, in waves over the budget (`ReadBudget.waves`) — the
 * chain roots not in hand, the verdicts, the rows that ended them (unless in hand), and those rows'
 * roots (unless in hand or read already). `undefined` for a row a read it needed didn't fit, and for
 * any row after the first such that still needed one — the caller stops at the first, so nothing is
 * read for the rows after it. Which rows those are depends only on the page's order.
 */
async function reversedByOthers(
  ctx: QueryCtx,
  budget: ReadBudget,
  known: readonly Audit[],
  rows: readonly Audit[],
  staffer: Id<'profiles'>,
): Promise<Array<boolean | undefined>> {
  const OVER = 'over' as const;
  const roots = await readRoots(ctx, budget, known, rows, Number.POSITIVE_INFINITY);
  const byOther = (by: Id<'profiles'> | null | undefined) =>
    by !== null && by !== undefined && by !== staffer;
  // Undone by someone else, from the row and its first row; else a verdict to look at.
  const first = rows.map((row): boolean | undefined | 'verdict' => {
    const root = roots.rootOf(row);
    if (root === undefined) return undefined;
    if (byOther(undoneBy(row, root))) return true;
    return VERDICT_ACTIONS.has(row.action) ? 'verdict' : false;
  });
  // The caller stops at the first row it can't answer: the steps below read only for rows before it.
  const cut = first.indexOf(undefined);
  const live = cut < 0 ? rows.length : cut;
  const asked = rows.slice(0, live).filter((_, i) => first[i] === 'verdict');
  const verdicts = await budget.waves<Audit, Doc<'contentVerdicts'> | null | typeof OVER>(
    asked,
    () => ({ bytes: ROW_MAX.verdict, reads: 1 }),
    (row, share) =>
      share.read('verdict', () =>
        ctx.db
          .query('contentVerdicts')
          .withIndex('by_action', (q) => q.eq('actionId', row._id))
          .first(),
      ),
    () => OVER,
  );
  const verdictOf = new Map(asked.map((row, i) => [row._id as string, verdicts[i]]));
  // The rows that ended a verdict, once each: from the rows in hand when they hold it (a staffer's
  // own restore of their own hide, say), else read.
  const inHand = new Map<string, Audit>(known.map((r) => [r._id, r]));
  const endedBy = [
    ...new Set(
      verdicts.flatMap((v) =>
        v && v !== OVER && !v.standing && v.endedByActionId !== undefined
          ? [v.endedByActionId]
          : [],
      ),
    ),
  ];
  const toRead = endedBy.filter((id) => !inHand.has(id));
  const endings = await budget.waves<Id<'moderationActions'>, Audit | null | typeof OVER>(
    toRead,
    () => ({ bytes: ROW_MAX.moderationAction, reads: 1 }),
    (id, share) => share.read('moderationAction', () => ctx.db.get(id)),
    () => OVER,
  );
  const readEndings = new Map(toRead.map((id, i) => [id as string, endings[i]]));
  const endingOf = (id: string) => inHand.get(id) ?? readEndings.get(id);
  const reversing = (ending: Audit) =>
    ending.action === 'restore' ||
    ending.action === 'overturn_verdict' ||
    ending.undoesActionId !== undefined;
  const ends = endedBy
    .map(endingOf)
    .filter(
      (e): e is Audit =>
        e !== null &&
        e !== OVER &&
        e !== undefined &&
        e.actorId !== undefined &&
        e.actorId !== staffer &&
        reversing(e),
    );
  // Their roots: in hand, read for the rows above (the old shared reader kept those), or read now.
  const rootsRead = rows.slice(0, live).flatMap((row) => {
    const root = roots.rootOf(row);
    // A row that is its own first row, or whose first row is gone, adds nothing to look up.
    return root !== undefined && root._id !== row._id ? [root] : [];
  });
  const endingRoots = await readRoots(
    ctx,
    budget,
    [...known, ...rootsRead, ...ends],
    ends,
    Number.POSITIVE_INFINITY,
  );
  return rows.map((row, i) => {
    const step = first[i];
    if (step !== 'verdict') return step;
    const verdict = verdictOf.get(row._id);
    if (verdict === OVER || verdict === undefined) return undefined;
    if (verdict === null || verdict.standing || verdict.endedByActionId === undefined) return false;
    const ending = endingOf(verdict.endedByActionId);
    if (ending === OVER || ending === undefined) return undefined;
    if (ending === null || ending.actorId === undefined || ending.actorId === staffer) return false;
    if (!reversing(ending)) return false;
    const endingRoot = endingRoots.rootOf(ending);
    if (endingRoot === undefined) return undefined;
    return stands(ending, endingRoot);
  });
}

/** The item a filed decision decided, when its filing time has to be read (older rows). */
function filedItemOf(
  ctx: QueryCtx,
  row: Audit,
):
  | { kind: 'contentFlag'; id: Id<'contentFlags'> }
  | { kind: 'waterBodyRequest'; id: Id<'waterBodyRequests'> }
  | number
  | null {
  const recorded = (row.metadata as { filedAt?: unknown } | undefined)?.filedAt;
  if (typeof recorded === 'number') return recorded;
  if (row.targetType === 'contentFlag') {
    const id = ctx.db.normalizeId('contentFlags', row.targetId);
    return id ? { kind: 'contentFlag', id } : null;
  }
  if (row.targetType === 'waterBodyRequest') {
    const id = ctx.db.normalizeId('waterBodyRequests', row.targetId);
    return id ? { kind: 'waterBodyRequest', id } : null;
  }
  // A drawn body's decision from before the row recorded it: reading the body means its outline.
  return null;
}

/**
 * When the items filed decisions decided were filed: from the row, or (older rows) the flag or ask,
 * read **at once** — once each, in page order, in waves over the budget (`ReadBudget.waves`), at most
 * `limit` reads (an id that names nothing costs none). The lookup gives `null` when it can't be told,
 * `undefined` for a row past the limit or the budget — the same rows whatever order reads settle in.
 */
async function readFiledAts(
  ctx: QueryCtx,
  budget: ReadBudget,
  rows: readonly Audit[],
  limit: number,
): Promise<(row: Audit) => number | null | undefined> {
  // Each row's item once, kept for the lookup.
  const itemOf = new Map(rows.map((row) => [row._id as string, filedItemOf(ctx, row)]));
  const items = new Map<string, Exclude<ReturnType<typeof filedItemOf>, number | null>>();
  for (const item of itemOf.values()) {
    if (typeof item === 'object' && item !== null && !items.has(item.id)) items.set(item.id, item);
  }
  const wanted = [...items.values()].slice(0, Math.max(0, limit));
  const got = await budget.waves(
    wanted,
    (item) => ({ bytes: ROW_MAX[item.kind], reads: 1 }),
    async (item, share): Promise<number | null> => {
      const doc = await share.read(item.kind, () => ctx.db.get(item.id));
      return doc?.createdAt ?? null;
    },
    (): undefined => undefined,
  );
  const at = new Map<string, number | null | undefined>(wanted.map((item, i) => [item.id, got[i]]));
  return (row) => {
    // A row not asked about is `undefined`, as one past the limit is: never a guess.
    const item = itemOf.get(row._id);
    return typeof item === 'object' && item !== null ? at.get(item.id) : item;
  };
}

// ── Their reports ──────────────────────────────────────────────────────────────────────────────

/** The trend's months by default, and at most. */
const TREND_MONTHS = 9;
const TREND_MONTHS_MAX = 24;
/** A person's reports read at most, by count and by their real weight. */
const REPORTS_ROWS = 3_000;
const REPORTS_BYTES = 8 * 1024 * 1024;

/**
 * A month formatter for the reader's zone, or UTC when none is named or the name isn't a zone
 * `Intl` knows (a bad argument never fails the read; it just reads in UTC).
 */
function monthFormatter(timeZone: string | undefined): Intl.DateTimeFormat {
  const options = { year: 'numeric', month: '2-digit' } as const;
  try {
    return new Intl.DateTimeFormat('en-CA', { ...options, timeZone: timeZone ?? 'UTC' });
  } catch {
    return new Intl.DateTimeFormat('en-CA', { ...options, timeZone: 'UTC' });
  }
}

/** The UTC month formatter: the default, made once. */
const UTC_MONTHS = monthFormatter(undefined);

/** `YYYY-MM` for an instant, in the formatter's zone (UTC by default). */
function monthOf(ms: number, f: Intl.DateTimeFormat = UTC_MONTHS): string {
  const parts = f.formatToParts(ms);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}`;
}

/** The month keys from `first` through `last` (`YYYY-MM`), oldest first. */
function monthKeysFrom(first: string, last: string): string[] {
  const out: string[] = [];
  const [fy, fm] = first.split('-').map(Number);
  let y = fy ?? 1970;
  let m = (fm ?? 1) - 1;
  for (;;) {
    const key = `${y}-${String(m + 1).padStart(2, '0')}`;
    if (key > last) break;
    out.push(key);
    m++;
    if (m === 12) {
      m = 0;
      y++;
    }
  }
  return out;
}

/** The months from `fromMs`'s through `toMs`'s, in the formatter's zone (UTC by default), oldest first. */
export function monthsBetween(
  fromMs: number,
  toMs: number,
  f: Intl.DateTimeFormat = UTC_MONTHS,
): string[] {
  return monthKeysFrom(monthOf(fromMs, f), monthOf(toMs, f));
}

/** `months` calendar months back from `key` (`YYYY-MM`), as a key: `back('2026-02', 3)` is `2025-11`. */
function monthsBack(key: string, months: number): string {
  const [y, m] = key.split('-').map(Number);
  const i = (y ?? 1970) * 12 + ((m ?? 1) - 1) - months;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
}

/**
 * A person's reports, for the strip's *Reports* cell and its trend: how many they have up (kept),
 * how many a moderator took down (hidden or removed) and how many they edited — a report its author
 * deleted is neither kept nor hidden, so it is left out — and the same kept and hidden per month
 * (by the skate's end, in the reader's `timeZone`, UTC when none is sent) over the last `months`.
 * The zone only re-labels rows already read, so the read costs what it did. Months before the
 * account existed are absent,
 * not zero. Read newest first, so the trend is whole unless the read stopped inside it; every figure
 * says `capped` when the read stopped short.
 */
export const reportTrend = query({
  args: {
    userId: v.string(),
    months: v.optional(v.number()),
    /** The reader's IANA zone, for which month a report falls in; UTC when absent. */
    timeZone: v.optional(v.string()),
    ...nowArg,
  },
  handler: async (ctx, args) => {
    await requireCapability(ctx, 'people.read');
    const now = clock(args.now);
    const budget = queryBudget(ctx);
    const userId = profileIdOf(ctx, args.userId);
    if (userId === null) return null;
    const target = await budget.one('profile', () => ctx.db.get(userId));
    if (!target) return null;
    const asked =
      args.months !== undefined && Number.isFinite(args.months)
        ? Math.floor(args.months)
        : TREND_MONTHS;
    const span = Math.min(TREND_MONTHS_MAX, Math.max(1, asked));
    const zone = monthFormatter(args.timeZone);
    // The window's first month: `span` months back from now's, never before the account's own.
    const fromKey = monthsBack(monthOf(now, zone), span - 1);
    const createdKey = monthOf(target.createdAt, zone);
    // The later of two `YYYY-MM` keys (strings: they sort as the months do).
    const firstKey = [fromKey, createdKey].sort().at(-1) ?? fromKey;
    const page = await budget.capped(REPORTS_BYTES, REPORTS_ROWS, () =>
      ctx.db
        .query('reports')
        .withIndex('by_author_skate_end_time', (q) => q.eq('authorId', target._id))
        .order('desc')
        .paginate({
          cursor: null,
          numItems: REPORTS_ROWS,
          maximumRowsRead: REPORTS_ROWS,
          maximumBytesRead: REPORTS_BYTES,
        }),
    );
    const months = new Map(
      monthKeysFrom(firstKey, monthOf(now, zone)).map((m) => [m, { kept: 0, hidden: 0 }]),
    );
    let kept = 0;
    let hidden = 0;
    let edited = 0;
    for (const r of page.page) {
      if (r.authorDeletedAt !== undefined) continue;
      const down = r.moderationStatus !== 'visible';
      if (down) hidden++;
      else kept++;
      if (r.editedAt !== undefined) edited++;
      const bucket = months.get(monthOf(r.skateEndTime, zone));
      if (bucket) {
        if (down) bucket.hidden++;
        else bucket.kept++;
      }
    }
    const last = page.page[page.page.length - 1];
    const capped = !page.isDone;
    // The last row read is inside the window when its month is: the read stopped within the trend.
    const trendCapped =
      capped && last !== undefined && monthOf(last.skateEndTime, zone) >= firstKey;
    return {
      total: { count: kept + hidden, capped },
      kept: { count: kept, capped },
      hidden: { count: hidden, capped },
      edited: { count: edited, capped },
      months: [...months.entries()].map(([month, m]) => ({ month, ...m })),
      monthsCapped: trendCapped,
    };
  },
});
