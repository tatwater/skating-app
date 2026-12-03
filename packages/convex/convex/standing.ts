/**
 * Corpus standing — the operator surface, the seed and the season cron (A07b).
 *
 * The *rules* live in `@skating/core`'s `standing.ts` (what a body is, when it stays active) and
 * the *transition* in `lib/standing.ts` (what moves when it changes). This file is everything that
 * drives those from outside a report or a track: a moderator's hand, the one-time partition of the
 * stored corpus, and the July pass that shelves what nobody skated.
 *
 * ## The trajectory this exists for
 *
 * Twenty-five thousand bodies, of which a few hundred are actually accessible and actually skated
 * (founder, 2026-09-16: *"I would not be surprised at all if that's approximately what we end up
 * with"*). Three mechanisms get there, and each is deliberately reversible and visible:
 *
 * - **the seed** partitions the corpus once by evidence of access or use — a put-in, a curated
 *   boost, any human attachment, an admission by request, a mention in the design corpus. Dry by
 *   default, paged, re-runnable after any campaign.
 * - **the rollover** demotes, each July, every active body with no report, track or hazard in
 *   `INACTIVE_SEASONS`, no standing human decision and no saved put-in (D245 — the seed kept bodies
 *   on their put-ins, and the rollover must not undo that every July). Automatic because dormancy is
 *   cheap to undo:
 *   one report brings a body back. Recorded as a run row so "did this season's pass finish" is a
 *   fact.
 * - **a moderator** sets a body dormant with a note, or brings one back, one at a time.
 *
 * Removal (D48) stays what it was: a human act with a reason. Nothing here deletes.
 */

import {
  type CronReport,
  DORMANT_ORDERS,
  DORMANT_PAGE_ENTRIES,
  DORMANT_STATES_MAX,
  type DormancyReason,
  type DormantOrder,
  dormantName,
  formatSeason,
  INACTIVE_SEASONS,
  isActive,
  MAX_STANDING_NOTE_LENGTH,
  RETENTION_REASONS,
  type RetentionReason,
  retentionReason,
  SCOPE_ALL,
  STANDING_BEAT_MS,
  STANDING_STALE_MS,
  standingOf,
  standingWindow,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
  mutation,
  type QueryCtx,
  query,
} from './_generated/server';
import { DRY_RUN_NOTE } from './importRuns';
import { requireCapability } from './lib/auth';
import { resolveSurvivor } from './lib/bodies';
import { isProdDeployment } from './lib/deployment';
import { OverBudget, ReadBudget, sizePage } from './lib/readBudget';
import {
  affords,
  asItem,
  clearFailure,
  type ItemBudget,
  type Limits,
  MiB,
  recordFailure,
  runIsolated,
  runItem,
} from './lib/recurringWork';
import { type DormantEntryInput, writeDormantPage } from './lib/rolloverDormant';
import {
  activateBody,
  anyFavorite,
  demoteBody,
  hasSavedPutIn,
  lastActivityAt,
  lastActivityOf,
  SAVED_PUT_IN_TAB_READ,
  savedPutInsOf,
} from './lib/standing';
import { literals } from './lib/validators';
import { bodyAttachmentKind } from './waterBodies';

// ── The moderator's hand ───────────────────────────────────────────────────────────────────────

/**
 * Moderator: set a body dormant by hand, or bring one back.
 *
 * Dormancy here is the third rung the plan asked about — *"keep it but stop it ever surfacing wide,
 * without the legal claim `none` makes"* — and the note is what makes it honest: the skater who
 * finds the lake reads why. Only an active body can be set dormant this way, and only a
 * machine-shelved or moderator-shelved body can be brought back — a removal and a `none` ruling
 * each have their own verb (`restore`, `setPublicAccess`), and answering them here would let one
 * control silently reverse another's decision.
 */
export const setStanding = mutation({
  args: {
    waterBodyId: v.id('waterBodies'),
    standing: v.union(v.literal('active'), v.literal('dormant')),
    note: v.optional(v.string()),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const actor = await requireCapability(ctx, 'body.standing');
    return setStandingImpl(ctx, actor, args);
  },
});

/**
 * `setStanding`'s body, shared with the undo of a standing change (D226). The undo of an activation
 * shelves the body for the reason it was shelved before — `dormancyReason`, which the mutation never
 * passes (a moderator's hand is always `moderator`).
 */
export async function setStandingImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  {
    waterBodyId,
    standing,
    note,
    reason,
    dormancyReason = 'moderator',
  }: {
    waterBodyId: Id<'waterBodies'>;
    standing: 'active' | 'dormant';
    note?: string;
    reason?: string;
    dormancyReason?: DormancyReason;
  },
): Promise<Id<'waterBodies'>> {
  {
    const body = await ctx.db.get(waterBodyId);
    if (!body) throw new ConvexError('Water body not found');
    const current = standingOf(body);
    const trimmedNote = note?.trim();
    if (trimmedNote && trimmedNote.length > MAX_STANDING_NOTE_LENGTH) {
      throw new ConvexError(
        `Keep the note under ${MAX_STANDING_NOTE_LENGTH} characters — it renders on the lake.`,
      );
    }

    if (standing === 'dormant') {
      if (current.standing !== 'active') {
        throw new ConvexError(
          current.standing === 'removed'
            ? 'This body is removed — restore it first if you want it dormant rather than removed.'
            : current.standing === 'unlisted'
              ? 'This body is not on the map.'
              : 'This body is already dormant.',
        );
      }
      await demoteBody(
        ctx,
        body,
        {
          reason: dormancyReason,
          byUserId: actor._id,
          ...(trimmedNote ? { note: trimmedNote } : {}),
        },
        { actorId: actor._id, ...(reason?.trim() ? { reason: reason.trim() } : {}) },
      );
      return waterBodyId;
    }

    if (current.standing === 'active') throw new ConvexError('This body is already active.');
    if (current.standing === 'removed') {
      throw new ConvexError('This body is removed — use Restore.');
    }
    if (current.standing === 'unlisted') throw new ConvexError('This body is not on the map.');
    if (current.reason === 'no_public_access') {
      throw new ConvexError(
        'A no-public-access ruling stands — clear or change the ruling instead.',
      );
    }
    await activateBody(ctx, body, {
      via: 'moderator',
      actorId: actor._id,
      ...(reason?.trim() ? { reason: reason.trim() } : {}),
    });
    return waterBodyId;
  }
}

// ── The standing list ──────────────────────────────────────────────────────────────────────────
//
// The five off-map lanes `/admin/water/standing` once listed are the Corpus library's lanes now,
// and their read went with them; what remains is the list no console page draws yet.

/** The most rows the recently-activated list returns, whatever `limit` asks. */
const ACTIVATIONS_CAP = 200;

/**
 * Moderator: bodies that recently became active, newest first — **the machine's re-activations,
 * seen by a person.** A report on a shelved pond brings it back with no moderator in the loop; this
 * is where that shows up, beside who or what did it (the audit row's `via`).
 */
export const listRecentActivations = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }) => {
    await requireCapability(ctx, 'corpus.read');
    const cap = Math.min(ACTIVATIONS_CAP, Math.max(1, limit ?? 50));
    const rows = await ctx.db
      .query('waterBodies')
      .withIndex('by_activated_at', (q) => q.gt('activatedAt', 0))
      .order('desc')
      .take(cap);
    const out = [];
    for (const body of rows) {
      if (body.activatedAt === undefined) continue;
      const audit = await ctx.db
        .query('moderationActions')
        .withIndex('by_target', (q) => q.eq('targetType', 'waterbody').eq('targetId', body._id))
        .order('desc')
        .filter((q) => q.eq(q.field('action'), 'activate_body'))
        .first();
      const via = (audit?.metadata as { via?: string } | undefined)?.via;
      out.push({
        _id: body._id,
        name: body.name,
        type: body.type,
        states: body.states ?? [],
        surfaceAreaSqM: body.surfaceAreaSqM ?? 0,
        centroid: body.centroid,
        activatedAt: body.activatedAt,
        standing: standingOf(body),
        ...(via !== undefined ? { via } : {}),
        /** What the enrichment passes have not yet given it — the "awaiting enrichment" column. */
        missing: [
          ...(body.elevationM === undefined ? ['elevation'] : []),
          ...(body.windRose === undefined ? ['wind'] : []),
          ...(body.meanDepthM === undefined && body.maxDepthM === undefined ? ['depth'] : []),
        ],
      });
    }
    return out;
  },
});

// ── B01-3: what keeps a body active, for the Standing tab ─────────────────────────────────────

/** The most favorites the retention read counts before it says it stopped. */
const FAVORITES_CAP = 1_000;

/**
 * **The facts the retention rule reads about one body** (D177, D245) — the Standing tab's lanes:
 *
 * - `lastActivity` — the newest report, matched track or hazard on it, and which; absent when there
 *   has never been one (`lastActivityOf`, the reads `lastActivityAt` makes for the rollover);
 * - `curatedBoost` — the map boost and when a moderator last set it (`at: null` when no audit row
 *   says); absent with no boost;
 * - `favorites` — how many skaters favorited it, counted to {@link FAVORITES_CAP} (`favoritesCapped`);
 * - `savedPutIns` — its saved put-ins, by the rollover's rule (`hasSavedPutIn`): the `visible` rows
 *   (official, mapped, or a persisted derived one) no moderator's hidden coordinate suppresses, among
 *   the stored rows read (`savedPutInsCapped` when there are more).
 *
 * `null` for a body that doesn't exist.
 */
export const retentionForBody = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId: requested }) => {
    await requireCapability(ctx, 'body.read');
    // A merged-away id reads its survivor's, as `waterBodies.get` follows it.
    const body = await resolveSurvivor(ctx, requested);
    if (!body) return null;
    const waterBodyId = body._id;
    const lastActivity = await lastActivityOf(ctx, waterBodyId);
    let curatedBoost: { value: number; at: number | null } | undefined;
    // A boost set to zero is no boost — the rollover's rule (`retentionReason`) and the library's.
    if (body.curatedBoost !== undefined && body.curatedBoost !== 0) {
      const set = await ctx.db
        .query('moderationActions')
        .withIndex('by_target_action', (q) =>
          q
            .eq('targetType', 'waterbody')
            .eq('targetId', waterBodyId)
            .eq('action', 'set_curated_boost'),
        )
        .order('desc')
        .first();
      curatedBoost = { value: body.curatedBoost, at: set?.createdAt ?? null };
    }
    const favorites = await ctx.db
      .query('waterBodyFavorites')
      .withIndex('by_water_body', (q) => q.eq('waterBodyId', waterBodyId))
      .take(FAVORITES_CAP + 1);
    // The rollover's own rule, so the tab and the walk cannot disagree about a launch.
    const putIns = await savedPutInsOf(ctx, waterBodyId, SAVED_PUT_IN_TAB_READ);
    return {
      ...(lastActivity !== undefined ? { lastActivity } : {}),
      ...(curatedBoost !== undefined ? { curatedBoost } : {}),
      favorites: Math.min(favorites.length, FAVORITES_CAP),
      favoritesCapped: favorites.length > FAVORITES_CAP,
      savedPutIns: putIns.saved,
      /**
       * The body has more visible rows or hidden coordinates than the rule reads: `savedPutIns`
       * counts only the rows read (an unread row may be another launch, or a hidden coordinate that
       * suppresses one counted).
       */
      savedPutInsCapped: putIns.capped,
      /**
       * Whether its put-ins keep it active at the rollover — the rollover's own read, not the wider
       * one above: a body past the rollover's bounds is kept there though this tab counts it whole.
       */
      putInKeeps: await hasSavedPutIn(ctx, waterBodyId),
    };
  },
});

// ── The seed ───────────────────────────────────────────────────────────────────────────────────

/**
 * Partition the stored corpus into active and dormant — **the one-time seed, re-runnable after any
 * campaign** (A07b, founder call 2026-09-16, option (b)).
 *
 * A body stays active on any evidence of *access or use*: a put-in, a curated boost, any human
 * attachment (a report, a hazard, a track, a favorite, a bounty, a body feature, a hand-drawn bay),
 * an admission by request, a user-drawn origin, or a name on the caller's keep list (the
 * design-corpus mentions, matched offline by `seed-destinations seed-standing`). Everything else
 * becomes dormant with reason `inactive` — and comes back the moment someone reports, tracks or
 * places a put-in on it.
 *
 * **Dry by default**, like every prune: the tallies are identical either way. Paged and resumable;
 * a page of 50 costs ~10 attachment probes per body plus ~25 reads per demotion, which keeps the
 * worst page (all demotions) under the 4,096-read cap with room.
 */
export const seedStanding = internalMutation({
  args: {
    cursor: v.optional(v.string()),
    batchSize: v.optional(v.number()),
    apply: v.optional(v.boolean()),
    /** Bodies to keep active whatever the evidence says — the training-data matches. */
    keepIds: v.optional(v.array(v.id('waterBodies'))),
  },
  handler: async (ctx, { cursor, batchSize, apply, keepIds }) => {
    const numItems = Math.min(100, Math.max(1, batchSize ?? 50));
    const keep = new Set<string>(keepIds ?? []);
    const page = await ctx.db.query('waterBodies').paginate({ cursor: cursor ?? null, numItems });

    const kept = {
      alreadyInactive: 0,
      keepList: 0,
      userCreated: 0,
      curated: 0,
      includedByRequest: 0,
      attached: 0,
    };
    const attachedBy: Record<string, number> = {};
    let demoted = 0;

    for (const body of page.page) {
      if (!isActive(body)) {
        kept.alreadyInactive++;
        continue;
      }
      if (keep.has(body._id)) {
        kept.keepList++;
        continue;
      }
      if (body.source === 'user') {
        kept.userCreated++;
        continue;
      }
      if ((body.curatedBoost ?? 0) > 0) {
        kept.curated++;
        continue;
      }
      if (body.includedByRequest === true) {
        kept.includedByRequest++;
        continue;
      }
      const attachment = await bodyAttachmentKind(ctx, body._id);
      // A gate event is analytics about a bounty somebody was *refused*, not a human act on the lake.
      if (attachment !== null && attachment !== 'bountyGateEvents') {
        kept.attached++;
        attachedBy[attachment] = (attachedBy[attachment] ?? 0) + 1;
        continue;
      }
      if (apply === true) await demoteBody(ctx, body, { reason: 'inactive' });
      demoted++;
    }

    return {
      applied: apply === true,
      scanned: page.page.length,
      demoted,
      kept,
      attachedBy,
      cursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

// ── The rollover ───────────────────────────────────────────────────────────────────────────────

/**
 * **Where a standing walk's bodies come from** (provisional D421): the July pass walks the whole
 * stored corpus by id — authoritative, and it clears the daily retry's failures on bodies no longer
 * active; a dry run walks the Bodies library's active lane, largest first, and decides each body by
 * the same rule (`rolloverOne`, which re-reads the body and answers `notActive` for a stale row), so it
 * costs the active bodies' rule reads only and its going-dormant list comes out largest first across
 * every page.
 *
 * ⚠ **The one line the founder's answer changes**: *walk the corpus for both* is `return 'corpus';`
 * here. Everything else — the page's read, the single-body step, the list's order — follows from it.
 */
export function walkSourceOf(apply: boolean): WalkSource {
  return apply ? 'corpus' : 'library';
}
export type WalkSource = 'corpus' | 'library';

/** How a walk's going-dormant list is ordered, from where it walks (core's `DORMANT_ORDERS`). */
export function dormantOrderOf(source: WalkSource): DormantOrder {
  return source === 'library' ? 'areaDesc' : 'walk';
}

/** The library's active lane, largest first (an unknown area sorts last: core's `unknownLastKeys`). */
function activeLane(ctx: QueryCtx) {
  return ctx.db
    .query('bodyLibraryRows')
    .withIndex('by_scope_lane_area_desc', (q) => q.eq('scope', SCOPE_ALL).eq('lane', 'active'))
    .order('desc');
}

/** One body a page will decide: its id, and what the page already has in hand about it. */
interface WalkItem {
  id: Id<'waterBodies'>;
  /** The body itself, when the page walks the corpus. */
  body?: Doc<'waterBodies'>;
  /** Its library row's completeness, when the page walks the library. */
  complete?: { have: number; of: number };
}

/**
 * One page of a walk's source, at most `numItems`, every row charged at its table's worst case: the
 * corpus by id, or the library's active lane largest first ({@link walkSourceOf}).
 */
async function readWalkPage(
  ctx: QueryCtx,
  source: WalkSource,
  reads: ReadBudget,
  numItems: number,
  cursor: string | undefined,
): Promise<{ items: WalkItem[]; continueCursor: string; isDone: boolean }> {
  if (source === 'corpus') {
    const page = await reads.page('waterBody', numItems, (n) =>
      ctx.db.query('waterBodies').paginate({ cursor: cursor ?? null, numItems: n }),
    );
    return {
      items: page.page.map((body) => ({ id: body._id, body })),
      continueCursor: page.continueCursor,
      isDone: page.isDone,
    };
  }
  const page = await reads.page('bodyLibraryRow', numItems, (n) =>
    activeLane(ctx).paginate({ cursor: cursor ?? null, numItems: n }),
  );
  return {
    items: page.page.map((row) => ({
      id: row.waterBodyId,
      complete: { have: row.completeHave, of: row.completeOf },
    })),
    continueCursor: page.continueCursor,
    isDone: page.isDone,
  };
}

/**
 * One page of the season rollover: every active body with no evidence of use in the retention
 * window, no standing human decision and no saved put-in becomes dormant (`inactive`) — or, dry, is
 * counted as one that would.
 *
 * `season` is the season being rolled *into*; the window is the `INACTIVE_SEASONS` before it — see
 * `inactivityCutoffMs`. Up to six index reads per active body (three for `lastActivityAt`, one for a
 * favorite, and the saved-put-in rule's two bounded reads — its visible rows, then its hidden
 * coordinates only when it has any: `savedPutInsOf`), one for its library row when it goes dormant,
 * plus the demotion's own, each body in its own nested transaction (below). `retainedBy` names what
 * kept each retained body, first reason first (see `retentionReason`): its `put_in` count is the bodies
 * only a put-in kept (D245). `dormant` is the page's share of the going-dormant list (provisional
 * D422), in the order the page met them.
 */
export const demoteInactiveBodies = internalMutation({
  args: {
    season: v.number(),
    cursor: v.optional(v.string()),
    batchSize: v.optional(v.number()),
    apply: v.optional(v.boolean()),
  },
  handler: async (ctx, { season, cursor, batchSize, apply }): Promise<RolloverPage> => {
    // **Sized from the worst-case row, under half a transaction** (D258; provisional D428): every row
    // read is charged at the document limit (`lib/readBudget`) against the page's 8 MiB ceiling, with
    // one body's decision and the reserve past it kept back, so a page of the heaviest rows still
    // fits. Each body is then decided in its own nested transaction under its own limits
    // (`BODY_ITEM`): a body that throws — or whose own reads run past them — fails alone, recorded for
    // the daily retry, and stays active. A page that cannot afford its next body under the ceiling
    // throws, and the walk retries it smaller from the same position (`runStandingRollover`).
    const source = walkSourceOf(apply === true);
    const reads = pageBudget();
    const numItems = rolloverPageSize(reads, batchSize);
    const page = await readWalkPage(ctx, source, reads, numItems, cursor);
    const kept = { notActive: 0, retained: 0 };
    const retainedBy = emptyRetainedBy();
    const dormant: DormantEntryInput[] = [];
    let demoted = 0;
    let failed = 0;
    const now = Date.now();
    for (const item of page.items) {
      // Not active: nothing to decide, so no nested transaction and no second read of its outline —
      // the rule's own first step (`rolloverBody`), taken here for most of the corpus. A failure it
      // had is cleared as `rolloverOne` would (an applied run only). A library row is in the active
      // lane, so it is always decided (and a stale one answers `notActive` there).
      if (item.body !== undefined && !isActive(item.body)) {
        kept.notActive++;
        if (apply === true) await clearFailure(ctx, 'standingRollover', item.id);
        continue;
      }
      if (!(await affords(ctx, BODY_ITEM)) || !(await affordsUnderCeiling(ctx, BODY_ITEM))) {
        throw new OverBudget('standing.demoteInactiveBodies: a page that could not finish');
      }
      const one = await runIsolated<RolloverOneResult>(
        ctx,
        internal.standing.rolloverOne,
        {
          season,
          waterBodyId: item.id,
          ...(apply !== undefined ? { apply } : {}),
          ...(item.complete !== undefined ? { complete: item.complete } : {}),
        },
        BODY_ITEM.limits,
      );
      if (!one.ok) {
        failed++;
        // A dry run decides nothing, so it records nothing (D258).
        if (apply === true) {
          await recordFailure(ctx, 'standingRollover', item.id, one.errorClass, now, {
            scope: String(season),
          });
        }
        continue;
      }
      const { verdict, entry } = one.value;
      if (verdict === 'notActive') kept.notActive++;
      else if (verdict === 'demoted') {
        demoted++;
        if (entry !== undefined) dormant.push({ waterBodyId: item.id, ...entry });
      } else if (verdict.startsWith('retained:')) {
        kept.retained++;
        const r = verdict.slice('retained:'.length) as RetentionReason;
        if (r in retainedBy) retainedBy[r]++;
      }
    }
    await logPageMetrics(ctx, source, apply === true, {
      scanned: page.items.length,
      demoted,
      retained: kept.retained,
      failed,
    });
    return {
      applied: apply === true,
      scanned: page.items.length,
      demoted,
      failed,
      kept,
      retainedBy,
      dormant,
      cursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

/**
 * **Half a transaction** (provisional D428, after D405): what one rollover page lets itself spend —
 * about half of each of Convex's per-transaction limits (16 MiB read, 32,000 documents read, 4,096
 * index ranges, 16,000 documents written), checked against what the page has really spent
 * (`getTransactionMetrics().*.used`), nested decisions included, before each body.
 */
export const ROLLOVER_PAGE_CEILING: Limits = {
  bytesRead: 8 * MiB,
  documentsRead: 16_000,
  databaseQueries: 2_048,
  documentsWritten: 8_000,
};

/**
 * One body's decision at the rollover, isolated: the rule's reads, its library row, and the
 * demotion's writes (the body's scores, its open tasks' rank, its map cells and its bays', its
 * weather membership, the audit row that refreshes its library row). 4 MiB of reads: a body at the
 * corpus's largest real outline (~450 KB) reads it a few times over and still has room; with the
 * reserve and a page of three worst-case rows it fits the 8 MiB ceiling. A body that reads past it
 * fails alone and is retried daily.
 */
export const ROLLOVER_BODY_ITEM: ItemBudget = {
  limits: { bytesRead: 4 * MiB, documentsRead: 2000, databaseQueries: 200, documentsWritten: 500 },
  reserve: { bytesRead: 1 * MiB, documentsRead: 100, databaseQueries: 50, documentsWritten: 100 },
};
const BODY_ITEM = ROLLOVER_BODY_ITEM;

const LIMIT_KEYS = ['bytesRead', 'documentsRead', 'databaseQueries', 'documentsWritten'] as const;

/**
 * Whether this page can still decide one more body at its whole limits, with the reserve past it,
 * under {@link ROLLOVER_PAGE_CEILING} — read from what the transaction has really spent. Asked beside
 * `affords` (Convex's real remaining), which a nested call's own limits still need.
 */
export async function affordsUnderCeiling(ctx: QueryCtx, item: ItemBudget): Promise<boolean> {
  const m = await ctx.meta.getTransactionMetrics();
  return LIMIT_KEYS.every(
    (k) => m[k].used + item.limits[k] + item.reserve[k] <= ROLLOVER_PAGE_CEILING[k],
  );
}

/** A page's read budget: the ceiling's bytes, every row at its worst. */
function pageBudget(): ReadBudget {
  return new ReadBudget(ROLLOVER_PAGE_CEILING.bytesRead);
}

/**
 * How many rows a rollover page reads for a requested `batchSize`: the request, capped by what the
 * page's budget ({@link ROLLOVER_PAGE_CEILING}) affords at a worst-case row each, with one body's
 * decision and its reserve kept back — three (8 MiB less 4 + 1 MiB, at 1 MiB a row). The walk halves
 * from this — never from the request — so a retry is always a smaller read than the page that failed
 * (a request of 100 reads the same three rows as one of 3). The corpus's rows and the library's are
 * both at the document limit (an uncapped outline; an uncapped name), so either source sizes alike.
 */
export function rolloverPageSize(reads: ReadBudget, batchSize: number | undefined): number {
  return sizePage(reads, 'waterBody', {
    cap: Math.min(100, Math.max(1, batchSize ?? 100)),
    reserve: BODY_ITEM.limits.bytesRead + BODY_ITEM.reserve.bytesRead,
  });
}

/**
 * The page's one log line (counts only, as Analytics' links and Retention's chains log theirs), so the
 * local-backend proof — and a deployment's logs — read each page's documents, ranges and bytes.
 */
async function logPageMetrics(
  ctx: QueryCtx,
  source: WalkSource,
  applied: boolean,
  c: { scanned: number; demoted: number; retained: number; failed: number },
): Promise<void> {
  const m = await ctx.meta.getTransactionMetrics();
  console.log(
    `standing rollover page (${source}): ${c.scanned} read, ${c.demoted} ${applied ? 'made dormant' : 'would go dormant'}, ` +
      `${c.retained} kept, ${c.failed} failed; ` +
      `${m.documentsRead.used} documents read, ${m.databaseQueries.used} index ranges, ` +
      `${m.bytesRead.used} bytes read, ${m.documentsWritten.used} written`,
  );
}

/** What the going-dormant list keeps about one body, as `rolloverOne` hands it back: a place. */
interface DormantFacts {
  name: string;
  states: string[];
  areaSqM: number | null;
  completeHave: number | null;
  completeOf: number | null;
}

/** One body's verdict at the rollover — not active, kept (and why), or made dormant (and its entry). */
type RolloverVerdict = 'notActive' | { demoted: DormantFacts } | { retained: RetentionReason };

/**
 * **The rollover's rule for one body** — the one place it is decided, shared by the page and the
 * body-at-a-time path D258 added for a page that throws. Unchanged by D258; since B01-8h-2 a body it
 * makes (or would make) dormant also hands back its entry on the going-dormant list, read before the
 * demotion so a dry run and the July pass describe a body alike.
 */
async function rolloverBody(
  ctx: MutationCtx,
  body: Doc<'waterBodies'>,
  season: number,
  apply: boolean,
  complete: { have: number; of: number } | undefined,
): Promise<RolloverVerdict> {
  if (!isActive(body)) return 'notActive';
  const reason = retentionReason(
    {
      lastActivityAt: await lastActivityAt(ctx, body._id),
      curatedBoost: body.curatedBoost,
      favorited: await anyFavorite(ctx, body._id),
      hasPutIn: await hasSavedPutIn(ctx, body._id),
    },
    season,
  );
  if (reason !== null) return { retained: reason };
  const entry = await dormantFactsOf(ctx, body, complete);
  if (apply) await demoteBody(ctx, body, { reason: 'inactive' });
  return { demoted: entry };
}

/**
 * A body's entry on the going-dormant list: its name and states cut to core's bounds, its area, and
 * *what it has* — the library row's completeness, handed in when the page walked the library, else
 * read (`bodyLibraryRows.by_body`, one point range); `null`s with no row.
 */
async function dormantFactsOf(
  ctx: QueryCtx,
  body: Doc<'waterBodies'>,
  complete: { have: number; of: number } | undefined,
): Promise<DormantFacts> {
  let have = complete ?? null;
  if (have === null) {
    const row = await ctx.db
      .query('bodyLibraryRows')
      .withIndex('by_body', (q) => q.eq('waterBodyId', body._id).eq('scope', SCOPE_ALL))
      .first();
    if (row !== null) have = { have: row.completeHave, of: row.completeOf };
  }
  const area = body.surfaceAreaSqM;
  return {
    name: dormantName(body.name),
    states: (body.states ?? []).slice(0, DORMANT_STATES_MAX),
    areaSqM: area !== undefined && Number.isFinite(area) && area > 0 ? area : null,
    completeHave: have?.have ?? null,
    completeOf: have?.of ?? null,
  };
}

/**
 * The one row at a position of the rollover's walk and where the next starts — read only when a page
 * of a single row has failed (D258), to record that body and step past it. One document always fits
 * a transaction (the document limit is 1 MiB). Reads the walk's own source ({@link walkSourceOf}).
 */
export const rolloverBodyAt = internalQuery({
  args: { cursor: v.optional(v.string()), apply: v.optional(v.boolean()) },
  handler: async (
    ctx,
    { cursor, apply },
  ): Promise<{ id: Id<'waterBodies'> | null; cursor: string; isDone: boolean }> => {
    const page = await readWalkPage(ctx, walkSourceOf(apply === true), new ReadBudget(), 1, cursor);
    return { id: page.items[0]?.id ?? null, cursor: page.continueCursor, isDone: page.isDone };
  },
});

/** `rolloverOne`'s answer: its verdict, and for a body made (or that would be made) dormant, its entry. */
type RolloverOneResult = { verdict: string; entry?: DormantFacts };

/**
 * One body at the rollover, as its own (nested) transaction (D258): how every page decides each of
 * its bodies, and the daily retry's path for a body it could not decide. The rule is `rolloverBody`.
 * `complete` is the library row's completeness when the caller already has it (a dry run's page).
 */
export const rolloverOne = internalMutation({
  args: {
    season: v.number(),
    waterBodyId: v.string(),
    apply: v.optional(v.boolean()),
    complete: v.optional(v.object({ have: v.number(), of: v.number() })),
  },
  handler: (ctx, { season, waterBodyId, apply, complete }): Promise<RolloverOneResult> =>
    asItem(waterBodyId, async () => {
      const id = ctx.db.normalizeId('waterBodies', waterBodyId);
      const body = id ? await ctx.db.get(id) : null;
      // A body that is gone (merged away, deleted) has nothing left to decide: its failure goes with
      // it, or the daily retry would pick the same row again every turn and never reach the rest.
      // A failure is cleared only by a decision that was applied: a dry run writes nothing (D258).
      if (!body) {
        if (apply === true) await clearFailure(ctx, 'standingRollover', waterBodyId);
        return { verdict: 'gone' };
      }
      const verdict = await rolloverBody(ctx, body, season, apply === true, complete);
      if (apply === true) await clearFailure(ctx, 'standingRollover', waterBodyId);
      if (typeof verdict === 'string') return { verdict };
      if ('retained' in verdict) return { verdict: `retained:${verdict.retained}` };
      return { verdict: 'demoted', entry: verdict.demoted };
    }),
});

/** One page of the rollover. */
type RolloverPage = {
  applied: boolean;
  scanned: number;
  demoted: number;
  failed: number;
  kept: { notActive: number; retained: number };
  retainedBy: Record<RetentionReason, number>;
  /** The bodies this page made (or would make) dormant, in the order it met them. */
  dormant: DormantEntryInput[];
  cursor: string;
  isDone: boolean;
};

/** A zero tally per retention reason, so every key is present in a page's result and the run row. */
function emptyRetainedBy(): Record<RetentionReason, number> {
  return Object.fromEntries(RETENTION_REASONS.map((r) => [r, 0])) as Record<
    RetentionReason,
    number
  >;
}

/** One entry on the going-dormant list, as an argument (`rolloverDormantPages.entries`' shape). */
const dormantEntryArg = v.object({
  waterBodyId: v.id('waterBodies'),
  name: v.string(),
  states: v.array(v.string()),
  areaSqM: v.union(v.number(), v.null()),
  completeHave: v.union(v.number(), v.null()),
  completeOf: v.union(v.number(), v.null()),
});

/**
 * Keep one page of a walk's going-dormant list (provisional D422) — the walk's only write to
 * `rolloverDormantPages`, through the list's one writer (`lib/rolloverDormant.writeDormantPage`).
 * One insert of at most `DORMANT_PAGE_ENTRIES` entries; the walk numbers the pages.
 */
export const keepDormantPage = internalMutation({
  args: {
    runId: v.id('importRuns'),
    season: v.number(),
    applied: v.boolean(),
    page: v.number(),
    order: literals(DORMANT_ORDERS),
    entries: v.array(dormantEntryArg),
  },
  handler: (ctx, args) => writeDormantPage(ctx, { ...args, now: Date.now() }),
});

/**
 * The campaign id a season's rollover is recorded under — one live row per season, by construction.
 *
 * A dry run gets its own id, because the daily gate reads this: a `succeeded` dry row under the live
 * id would silently suppress the real July pass for that season (review finding, 2026-09-16).
 */
export function rolloverCampaignId(season: number, apply: boolean): string {
  return apply ? `standing-rollover-${season}` : `standing-rollover-${season}-dry`;
}

/**
 * How long a `running` rollover row is trusted before the gate treats it as a dead action and
 * retries — core's `STANDING_STALE_MS`, the rule the page and the presses read too. A live pass over
 * 25,000 bodies at three a page is thousands of short transactions, well under an hour; six hours is
 * generous and still inside the July window.
 */
export const ROLLOVER_STALE_MS = STANDING_STALE_MS;

/** A walk's running tallies: what its beats and its finish write, and what a continuation carries. */
interface WalkTally {
  pages: number;
  scanned: number;
  demoted: number;
  retained: number;
  failed: number;
  dormantPages: number;
  retainedBy: Record<RetentionReason, number>;
}

/**
 * **A walk's counts** — one shape for its beats and its finish (provisional D423), the counts
 * `machineryRollovers.standingRunView` reads: `pages` (that moved the walk on), `scanned`, `active`
 * (`dormant + retained + failed`), `demoted` (a dry run's `wouldDemote`), `retained`, `failed`,
 * `dormantPages` kept, and every `retainedBy.*`.
 */
export function walkCounts(t: WalkTally, applied: boolean): { name: string; value: number }[] {
  return [
    { name: 'pages', value: t.pages },
    { name: 'scanned', value: t.scanned },
    { name: 'active', value: t.demoted + t.retained + t.failed },
    { name: applied ? 'demoted' : 'wouldDemote', value: t.demoted },
    { name: 'retained', value: t.retained },
    // Bodies a page that threw could not decide one at a time — left active, retried daily.
    { name: 'failed', value: t.failed },
    { name: 'dormantPages', value: t.dormantPages },
    // What kept them, first reason first — `retainedBy.put_in` is the bodies only a put-in kept
    // (D245), the number a dry run before the first live July is for.
    ...RETENTION_REASONS.map((r) => ({ name: `retainedBy.${r}`, value: t.retainedBy[r] })),
  ];
}

/**
 * The whole rollover, as a run: opens an `importRuns` row (or takes the one a press opened), walks
 * every page, closes it. An action because it pages (one paginated query per function), like
 * `regionStats.recompute`.
 *
 * - **It beats** (provisional D423): `importRuns.progress` with {@link walkCounts} once
 *   `STANDING_BEAT_MS` has passed since the last beat, and at each continuation — by the clock, never
 *   per page — so the stall rule judges a dead walk (`late`, `stalled`) and the page draws it live.
 * - **It keeps its going-dormant list whole** (the founder's V2 (c), provisional D422): the bodies its
 *   pages made (or would make) dormant are buffered here and written as one `rolloverDormantPages` row
 *   each time the buffer reaches `DORMANT_PAGE_ENTRIES`, before every continuation (so a
 *   continuation's arguments carry a page count, never a buffer) and at its finish, pages numbered 0,
 *   1, 2… across continuations. A walk that fails keeps what it wrote, and its counts say how far it
 *   got.
 * - **A dry run changes nothing but its record** — its run row, its beats, its pages and its
 *   continuations — and walks the library's active lane ({@link walkSourceOf}).
 *
 * Callable by hand — `pnpm exec convex run standing:runStandingRollover '{"season": 2029}'` — which
 * is also how a dry run is done (`"apply": false`) before the first live July.
 */
export const runStandingRollover = internalAction({
  args: {
    season: v.number(),
    apply: v.optional(v.boolean()),
    batchSize: v.optional(v.number()),
    /**
     * Where a run that continued itself is (D258): its run row, its position and its tallies so far.
     * A season's pass is thousands of small pages; one invocation walks at most `pagesPerCall` of
     * them, or four minutes, then schedules the next — never near the action limit. Its going-dormant
     * entries are written before it continues: it carries only how many pages it kept.
     */
    cont: v.optional(
      v.object({
        runId: v.id('importRuns'),
        cursor: v.optional(v.string()),
        scanned: v.number(),
        demoted: v.number(),
        retained: v.number(),
        failed: v.number(),
        pages: v.number(),
        retainedBy: v.record(v.string(), v.number()),
        dormantPages: v.optional(v.number()),
      }),
    ),
    /** Test seam: pages one invocation walks before it continues itself. */
    pagesPerCall: v.optional(v.number()),
    /**
     * A run already opened for this walk (B01-8h-2): *Dry run now* opens its `importRuns` row in the
     * press's own transaction, so two presses can't both start one, and hands it here. Absent, the
     * walk opens its own (the July tick, a `convex run`). Ignored once `cont` carries the run.
     */
    runId: v.optional(v.id('importRuns')),
  },
  handler: async (
    ctx,
    { season, apply, batchSize, cont, pagesPerCall, runId: opened },
  ): Promise<{
    scanned: number;
    demoted: number;
    retained: number;
    failed: number;
    retainedBy: Record<RetentionReason, number>;
    pages: number;
    dormantPages: number;
    continued?: true;
  }> => {
    const applied = apply === true;
    const order = dormantOrderOf(walkSourceOf(applied));
    const runId =
      cont?.runId ??
      opened ??
      (await ctx.runMutation(internal.importRuns.start, {
        kind: 'standing_rollover',
        label: `standing rollover into ${season}${applied ? '' : ' (dry)'}`,
        campaignId: rolloverCampaignId(season, applied),
        deployment: process.env.CONVEX_CLOUD_URL ?? 'unknown',
        isProd: isProdDeployment(),
        // A dry run's row says so (`importRuns.isDryRunRow`): a hand mark on it changed no bodies.
        ...(applied ? {} : { notes: [DRY_RUN_NOTE] }),
        // Every active body, every state (D218): the rollover is never partial by design.
        scope: { pass: 'rollover', complete: true },
        stages: [
          {
            name: 'rollover',
            detail: `demoteInactiveBodies — active bodies with nothing in the last ${INACTIVE_SEASONS} seasons and no boost, favorite or saved put-in become dormant`,
          },
        ],
      }));
    const tally: WalkTally = {
      pages: cont?.pages ?? 0,
      scanned: cont?.scanned ?? 0,
      demoted: cont?.demoted ?? 0,
      retained: cont?.retained ?? 0,
      failed: cont?.failed ?? 0,
      dormantPages: cont?.dormantPages ?? 0,
      retainedBy: emptyRetainedBy(),
    };
    for (const r of RETENTION_REASONS) tally.retainedBy[r] = cont?.retainedBy[r] ?? 0;
    const result = () => ({
      scanned: tally.scanned,
      demoted: tally.demoted,
      retained: tally.retained,
      failed: tally.failed,
      retainedBy: tally.retainedBy,
      pages: tally.pages,
      dormantPages: tally.dormantPages,
    });

    // The going-dormant entries not yet kept: never more than a page and one walk page's worth.
    const buffer: DormantEntryInput[] = [];
    /** Keep every full page of the buffer — and, with `all`, the partial one left. */
    const flush = async (all: boolean) => {
      while (buffer.length >= DORMANT_PAGE_ENTRIES || (all && buffer.length > 0)) {
        const entries = buffer
          .slice(0, DORMANT_PAGE_ENTRIES)
          .map((e) => ({ ...e, states: [...e.states] }));
        await ctx.runMutation(internal.standing.keepDormantPage, {
          runId,
          season,
          applied,
          page: tally.dormantPages,
          order,
          entries,
        });
        buffer.splice(0, entries.length);
        tally.dormantPages++;
      }
    };
    let lastBeatAt = Date.now();
    const beat = async () => {
      await ctx.runMutation(internal.importRuns.progress, {
        runId,
        counts: walkCounts(tally, applied),
      });
      lastBeatAt = Date.now();
    };

    try {
      let cursor: string | undefined = cont?.cursor;
      let isDone = false;
      const startedAt = Date.now();
      const perCall = Math.max(1, Math.floor(pagesPerCall ?? PAGES_PER_CALL));
      let walked = 0;
      // **A page that fails is retried smaller, from the same position** (D258) — half its size each
      // time, down to a single body; a single body that still fails is recorded (an applied run
      // only) and stepped past. It never re-reads the page that failed at the size that failed.
      // The size a page really reads (`rolloverPageSize`), so every halving shrinks the read.
      const fullSize = rolloverPageSize(pageBudget(), batchSize);
      let size = fullSize;
      while (!isDone) {
        if (walked >= perCall || Date.now() - startedAt > CALL_MS) {
          // Before it continues: its entries kept, and a beat with the counts it carries on with.
          await flush(true);
          await beat();
          await ctx.scheduler.runAfter(0, internal.standing.runStandingRollover, {
            season,
            ...(apply !== undefined ? { apply } : {}),
            ...(batchSize !== undefined ? { batchSize } : {}),
            ...(pagesPerCall !== undefined ? { pagesPerCall } : {}),
            cont: {
              runId,
              ...(cursor !== undefined ? { cursor } : {}),
              scanned: tally.scanned,
              demoted: tally.demoted,
              retained: tally.retained,
              failed: tally.failed,
              pages: tally.pages,
              retainedBy: tally.retainedBy,
              dormantPages: tally.dormantPages,
            },
          });
          return { ...result(), continued: true };
        }
        walked++;
        const whole = await runItem<RolloverPage>(ctx, internal.standing.demoteInactiveBodies, {
          season,
          batchSize: size,
          ...(cursor !== undefined ? { cursor } : {}),
          ...(apply !== undefined ? { apply } : {}),
        });
        if (whole.ok) {
          const page = whole.value;
          cursor = page.cursor;
          isDone = page.isDone;
          tally.pages++;
          tally.scanned += page.scanned;
          tally.demoted += page.demoted;
          tally.failed += page.failed;
          tally.retained += page.kept.retained;
          for (const r of RETENTION_REASONS) tally.retainedBy[r] += page.retainedBy[r];
          buffer.push(...page.dormant);
          await flush(false);
          size = fullSize;
        } else if (size > 1) {
          size = Math.floor(size / 2);
        } else {
          const at: { id: Id<'waterBodies'> | null; cursor: string; isDone: boolean } =
            await ctx.runQuery(internal.standing.rolloverBodyAt, {
              ...(cursor !== undefined ? { cursor } : {}),
              ...(apply !== undefined ? { apply } : {}),
            });
          if (at.id !== null) {
            tally.scanned++;
            tally.failed++;
            if (applied) {
              await ctx.runMutation(internal.recurringJobs.settle, {
                job: 'standingRollover',
                failed: [{ key: at.id, errorClass: whole.errorClass, scope: String(season) }],
                succeeded: [],
              });
            }
          }
          tally.pages++;
          cursor = at.cursor;
          isDone = at.isDone;
          size = fullSize;
        }
        if (Date.now() - lastBeatAt >= STANDING_BEAT_MS) await beat();
      }
      await flush(true);
      await ctx.runMutation(internal.importRuns.finish, {
        runId,
        status: 'succeeded',
        // A dry run changed nothing, so it asks for no registry reconcile (D258).
        applied,
        counts: walkCounts(tally, applied),
      });
      return result();
    } catch (err) {
      // Keep what the walk can of its list, so its pages say how far it got; a page it can't keep
      // is lost with the error, which the run row carries.
      try {
        await flush(true);
      } catch {
        // The finish below still records the failure and the counts so far.
      }
      await ctx.runMutation(internal.importRuns.finish, {
        runId,
        status: 'failed',
        error: err instanceof Error ? err.message : String(err),
        counts: walkCounts(tally, applied),
        notes: [
          ...(applied ? [] : [DRY_RUN_NOTE]),
          'Partial rollover — re-run; demotions already made are idempotent.',
        ],
      });
      throw err;
    }
  },
});

/** Pages one invocation of the rollover walks before it continues itself. */
const PAGES_PER_CALL = 400;
/** How long one invocation walks before it continues itself — well inside the action limit. */
const CALL_MS = 4 * 60 * 1000;

/**
 * The tick's report when it starts the walk (provisional D429): one run row on the cron's drawer,
 * whose words send the reader to the walk's own record on Corpus. Records, never conditions (D3).
 */
export function standingStartReport(
  season: number,
  prior: Pick<Doc<'importRuns'>, 'status'> | null,
): CronReport {
  const into = `the July pass into ${formatSeason(season)}`;
  const detail =
    prior === null
      ? `Started ${into} · its run is on Corpus`
      : prior.status === 'failed'
        ? `Started ${into} again, since the last try failed · its run is on Corpus`
        : `Started ${into} again, since the last try stopped answering · its run is on Corpus`;
  return { worked: true, detail, counts: { started: 1 } };
}

/**
 * The daily cron's entry point, gated on the season boundary — at a fixed 03:05 UTC (provisional
 * D424, `ROLLOVER_DAILY_TIMES`).
 *
 * A daily tick with a date check rather than a `crons.cron` expression, for the reason
 * `recurrence.maybeRunRollover` gives: it keeps `crons.ts` uniform and makes the pass retryable
 * across the first two weeks of July. The window is core's `standingWindow` (1–14 July UTC), the one
 * rule the page reads too. The run row is the idempotence stamp — a `running` or `succeeded` row for
 * this season means nothing to do; a `failed` one (or a `running` one past `ROLLOVER_STALE_MS`) is
 * started again. **A run only when it starts the walk** (provisional D429): then it reports `worked`
 * ({@link standingStartReport}); every other tick is quiet. A walk that fails on the window's last day
 * stays failed until next July's window (the walk's own record says how far it got).
 */
export const maybeRunStandingRollover = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const window = standingWindow(now);
    if (!window.inWindow) return { ran: false as const };
    const season = window.season;
    const prior = await ctx.db
      .query('importRuns')
      .withIndex('by_campaign', (q) => q.eq('campaignId', rolloverCampaignId(season, true)))
      .order('desc')
      .first();
    if (prior?.status === 'succeeded') return { ran: false as const, season };
    // A `running` row is trusted for a while, then treated as an action that died mid-walk: the
    // demotions it made are idempotent, and a row that is `running` forever would otherwise block
    // the season for good.
    if (prior?.status === 'running' && now - prior.startedAt < ROLLOVER_STALE_MS) {
      return { ran: false as const, season };
    }
    await ctx.scheduler.runAfter(0, internal.standing.runStandingRollover, {
      season,
      apply: true,
    });
    return { ran: true as const, season, cronReport: standingStartReport(season, prior) };
  },
});
