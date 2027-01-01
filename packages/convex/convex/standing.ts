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
  DORMANT_PAGE_ENTRIES,
  DORMANT_STATES_MAX,
  type DormancyReason,
  dormantName,
  formatSeason,
  INACTIVE_SEASONS,
  isActive,
  MAX_STANDING_NOTE_LENGTH,
  nextStandingCheckMs,
  RETENTION_REASONS,
  type RetentionReason,
  retentionReason,
  SCOPE_ALL,
  STANDING_BEAT_MS,
  STANDING_STALE_MS,
  seasonOf,
  standingOf,
  standingWalkGoing,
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
import { camsHoldingLake } from './lib/lakeCams/rows';
import { DOC_MAX, OverBudget, ReadBudget, sizePage } from './lib/readBudget';
import {
  affords,
  asItem,
  clearFailure,
  failureOf,
  type ItemBudget,
  type Limits,
  MiB,
  recordFailure,
  runIsolated,
  runItem,
} from './lib/recurringWork';
import { type DormantEntryInput, writeDormantPage } from './lib/rolloverDormant';
import { continuesHere, STOPPED_HERE_LINE } from './lib/sharedJobs';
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
 * **The facts the retention rule reads about one body** (D177, D245, D740) — the Standing tab's lanes:
 *
 * - `lastActivity` — the newest report, matched track or hazard on it, and which; absent when there
 *   has never been one (`lastActivityOf`, the reads `lastActivityAt` makes for the rollover);
 * - `curatedBoost` — the map boost and when a moderator last set it (`at: null` when no audit row
 *   says); absent with no boost;
 * - `favorites` — how many skaters favorited it, counted to {@link FAVORITES_CAP} (`favoritesCapped`);
 * - `savedPutIns` — its saved put-ins, by the rollover's rule (`hasSavedPutIn`): the `visible` rows
 *   (official, mapped, or a persisted derived one) no moderator's hidden coordinate suppresses, among
 *   the stored rows read (`savedPutInsCapped` when there are more);
 * - `lakeCams` — its cameras that keep it active at the next rollover (`camsHoldingLake`, D740), if
 *   nothing about them changes first (`lakeCamsCapped` when there are more than the rule reads).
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
    const cams = await camsHoldingLake(ctx, waterBodyId, seasonOf(Date.now()) + 1);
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
      lakeCams: cams.holding,
      lakeCamsCapped: cams.capped,
      /** Whether its cameras keep it active at the rollover, by the same read. */
      lakeCamKeeps: cams.keeps,
    };
  },
});

// ── The seed ───────────────────────────────────────────────────────────────────────────────────

/**
 * Partition the stored corpus into active and dormant — **the one-time seed, re-runnable after any
 * campaign** (A07b, founder call 2026-09-16, option (b)).
 *
 * A body stays active on any evidence of *access or use*: a put-in, a curated boost, any human
 * attachment (a report, a hazard, a track, a favorite, a bounty, a body feature, a hand-drawn bay, a
 * lake cam), as the prunes do — any camera's row, as any put-in's: the July rule is the narrower one —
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
 * One page of a walk: at most `numItems` stored bodies by id, each charged at its table's worst case
 * (`ReadBudget`) — the July pass's source, and a dry run's.
 */
async function readWalkPage(
  ctx: QueryCtx,
  reads: ReadBudget,
  numItems: number,
  cursor: string | undefined,
) {
  return await reads.page('waterBody', numItems, (n) =>
    ctx.db.query('waterBodies').paginate({ cursor: cursor ?? null, numItems: n }),
  );
}

/**
 * Whether a body that is no longer active was made dormant by **an earlier try of this season's July
 * pass** — a walk that died (a killed action, a deploy) after its pages demoted bodies but before it
 * kept their entries. The restarted walk lists them too, so the newest July run's list is whole
 * however many tries it took (D418): dormant as `inactive` — the rollover's own reason — since the
 * season's first try started (`carrySince`, which the daily check hands a restart). A first try, a
 * dry run and a walk run by hand carry nothing, so a seed's demotions are never the pass's.
 */
function madeDormantThisJuly(body: Doc<'waterBodies'>, carrySince: number | undefined): boolean {
  return (
    carrySince !== undefined &&
    body.dormant?.reason === 'inactive' &&
    body.dormant.since >= carrySince
  );
}

/**
 * One page of the season rollover: every active body with no evidence of use in the retention
 * window, no standing human decision, no saved put-in and no lake cam that counts becomes dormant (`inactive`) — or, dry, is
 * counted as one that would.
 *
 * `season` is the season being rolled *into*; the window is the `INACTIVE_SEASONS` before it — see
 * `inactivityCutoffMs`. Up to seven index reads per active body (three for `lastActivityAt`, one for a
 * favorite, the saved-put-in rule's two bounded reads — its visible rows, then its hidden
 * coordinates only when it has any: `savedPutInsOf` — and one for its lake cams), one more for each
 * camera it has (`camsHoldingLake`), one for its library row when it goes dormant,
 * plus the demotion's own, each body in its own nested transaction (below). `retainedBy` names what
 * kept each retained body, first reason first (see `retentionReason`): its `put_in` count is the
 * bodies a put-in kept and nothing before it did (D245), its `lake_cam` those only a camera kept (D740). `dormant` is the page's share of the going-dormant list (D410), in
 * the order the page met them — with, on an applied walk, any body an earlier try of this
 * July's pass made dormant (`carried`, D418). `documentsRead` and `bytesRead` are what the
 * page's transaction read in all, its nested decisions included, so a walk can say what it cost.
 */
export const demoteInactiveBodies = internalMutation({
  args: {
    season: v.number(),
    cursor: v.optional(v.string()),
    batchSize: v.optional(v.number()),
    apply: v.optional(v.boolean()),
    /** A restart's first try's start: bodies made dormant as unused since are listed again (D418). */
    carrySince: v.optional(v.number()),
  },
  handler: async (ctx, { season, cursor, batchSize, apply, carrySince }): Promise<RolloverPage> => {
    // **Sized from the worst-case row, under half a transaction** (D258; D416): every row
    // read is charged at the document limit (`lib/readBudget`) against the page's 8 MiB ceiling, with
    // one body's decision and the reserve past it kept back, so a page of the heaviest rows still
    // fits. Each body is then decided in its own nested transaction under its own limits
    // (`BODY_ITEM`): a body that throws — or whose own reads run past them — fails alone, recorded for
    // the daily retry, and stays active. A page that cannot afford its next body under the ceiling
    // throws, and the walk retries it smaller from the same position (`runStandingRollover`).
    const applied = apply === true;
    const reads = pageBudget();
    const numItems = rolloverPageSize(reads, batchSize);
    const page = await readWalkPage(ctx, reads, numItems, cursor);
    const kept = { notActive: 0, retained: 0 };
    const retainedBy = emptyRetainedBy();
    const dormant: DormantEntryInput[] = [];
    let demoted = 0;
    let carried = 0;
    let failed = 0;
    const now = Date.now();
    for (const body of page.page) {
      // Not active: nothing to decide, so no nested transaction and no second read of its outline —
      // the rule's own first step (`rolloverBody`), taken here for most of the corpus. A failure it
      // had is cleared as `rolloverOne` would (an applied run only).
      if (!isActive(body)) {
        if (applied && madeDormantThisJuly(body, carrySince)) {
          // An earlier try made it dormant and may have died before keeping its entry. Its entry
          // reads its library row, so the page checks it has room first, as before a decision.
          if (
            !(await affords(ctx, CARRIED_ITEM)) ||
            !(await affordsUnderCeiling(ctx, CARRIED_ITEM))
          ) {
            throw new OverBudget('standing.demoteInactiveBodies: a page that could not finish');
          }
          demoted++;
          carried++;
          dormant.push({ waterBodyId: body._id, ...(await dormantFactsOf(ctx, body)) });
        } else kept.notActive++;
        if (applied) await clearFailure(ctx, 'standingRollover', body._id);
        continue;
      }
      if (!(await affords(ctx, BODY_ITEM)) || !(await affordsUnderCeiling(ctx, BODY_ITEM))) {
        throw new OverBudget('standing.demoteInactiveBodies: a page that could not finish');
      }
      const one = await runIsolated<RolloverOneResult>(
        ctx,
        internal.standing.rolloverOne,
        { season, waterBodyId: body._id, ...(apply !== undefined ? { apply } : {}) },
        BODY_ITEM.limits,
      );
      if (!one.ok) {
        failed++;
        // A dry run decides nothing, so it records nothing (D258).
        if (applied) {
          await recordFailure(ctx, 'standingRollover', body._id, one.errorClass, now, {
            scope: String(season),
          });
        }
        continue;
      }
      const { verdict, entry } = one.value;
      if (verdict === 'notActive') kept.notActive++;
      else if (verdict === 'demoted') {
        demoted++;
        if (entry !== undefined) dormant.push({ waterBodyId: body._id, ...entry });
      } else if (verdict.startsWith('retained:')) {
        kept.retained++;
        const r = verdict.slice('retained:'.length) as RetentionReason;
        if (r in retainedBy) retainedBy[r]++;
      }
    }
    const m = await ctx.meta.getTransactionMetrics();
    logPageMetrics(m, applied, {
      scanned: page.page.length,
      demoted,
      retained: kept.retained,
      failed,
    });
    return {
      applied,
      scanned: page.page.length,
      demoted,
      carried,
      failed,
      kept,
      retainedBy,
      dormant,
      documentsRead: m.documentsRead.used,
      bytesRead: m.bytesRead.used,
      cursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

/**
 * **Half a transaction** (D416, after D405): what one rollover page lets itself spend —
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

/** A carried body's entry: its library row's read, one worst-case document (D418). */
export const CARRIED_ITEM: ItemBudget = {
  limits: { bytesRead: DOC_MAX, documentsRead: 2, databaseQueries: 2, documentsWritten: 0 },
  reserve: { bytesRead: 0, documentsRead: 0, databaseQueries: 0, documentsWritten: 0 },
};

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

/** What `getTransactionMetrics` answers: each limit's `used` and `remaining`. */
type TransactionMetrics = Awaited<ReturnType<QueryCtx['meta']['getTransactionMetrics']>>;

/**
 * The page's one log line (counts only, as Analytics' links and Retention's chains log theirs), so the
 * local-backend proof — and a deployment's logs — read each page's documents, ranges and bytes.
 */
function logPageMetrics(
  m: TransactionMetrics,
  applied: boolean,
  c: { scanned: number; demoted: number; retained: number; failed: number },
): void {
  console.log(
    `standing rollover page (${applied ? 'applied' : 'dry'}): ${c.scanned} read, ${c.demoted} ${applied ? 'made dormant' : 'would go dormant'}, ` +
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
): Promise<RolloverVerdict> {
  if (!isActive(body)) return 'notActive';
  const reason = retentionReason(
    {
      lastActivityAt: await lastActivityAt(ctx, body._id),
      curatedBoost: body.curatedBoost,
      favorited: await anyFavorite(ctx, body._id),
      hasPutIn: await hasSavedPutIn(ctx, body._id),
      hasLakeCam: (await camsHoldingLake(ctx, body._id, season)).keeps,
    },
    season,
  );
  if (reason !== null) return { retained: reason };
  const entry = await dormantFactsOf(ctx, body);
  if (apply) await demoteBody(ctx, body, { reason: 'inactive' });
  return { demoted: entry };
}

/**
 * A body's entry on the going-dormant list: its name and states cut to core's bounds, its area, and
 * *what it has* — the Bodies library row's completeness (`bodyLibraryRows.by_body`, one point range);
 * `null`s with no row.
 */
async function dormantFactsOf(ctx: QueryCtx, body: Doc<'waterBodies'>): Promise<DormantFacts> {
  const row = await ctx.db
    .query('bodyLibraryRows')
    .withIndex('by_body', (q) => q.eq('waterBodyId', body._id).eq('scope', SCOPE_ALL))
    .first();
  const have = row === null ? null : { have: row.completeHave, of: row.completeOf };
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
 * a transaction (the document limit is 1 MiB).
 */
export const rolloverBodyAt = internalQuery({
  args: { cursor: v.optional(v.string()) },
  handler: async (
    ctx,
    { cursor },
  ): Promise<{ id: Id<'waterBodies'> | null; cursor: string; isDone: boolean }> => {
    const page = await ctx.db
      .query('waterBodies')
      .paginate({ cursor: cursor ?? null, numItems: 1 });
    return { id: page.page[0]?._id ?? null, cursor: page.continueCursor, isDone: page.isDone };
  },
});

/** `rolloverOne`'s answer: its verdict, and for a body made (or that would be made) dormant, its entry. */
type RolloverOneResult = { verdict: string; entry?: DormantFacts };

/**
 * One body at the rollover, as its own (nested) transaction (D258): how every page decides each of
 * its bodies, and the daily retry's path for a body it could not decide. The rule is `rolloverBody`.
 */
export const rolloverOne = internalMutation({
  args: {
    season: v.number(),
    waterBodyId: v.string(),
    apply: v.optional(v.boolean()),
  },
  handler: (ctx, { season, waterBodyId, apply }): Promise<RolloverOneResult> =>
    asItem(waterBodyId, () => decideOne(ctx, season, waterBodyId, apply === true)),
});

/** `rolloverOne`'s body: one body decided by `rolloverBody`, its failure cleared when applied. */
async function decideOne(
  ctx: MutationCtx,
  season: number,
  waterBodyId: string,
  apply: boolean,
): Promise<RolloverOneResult> {
  const id = ctx.db.normalizeId('waterBodies', waterBodyId);
  const body = id ? await ctx.db.get(id) : null;
  // A body that is gone (merged away, deleted) has nothing left to decide: its failure goes with
  // it, or the daily retry would pick the same row again every turn and never reach the rest.
  // A failure is cleared only by a decision that was applied: a dry run writes nothing (D258).
  if (!body) {
    if (apply) await clearFailure(ctx, 'standingRollover', waterBodyId);
    return { verdict: 'gone' };
  }
  const verdict = await rolloverBody(ctx, body, season, apply);
  if (apply) await clearFailure(ctx, 'standingRollover', waterBodyId);
  if (typeof verdict === 'string') return { verdict };
  if ('retained' in verdict) return { verdict: `retained:${verdict.retained}` };
  return { verdict: 'demoted', entry: verdict.demoted };
}

/**
 * `retryRolloverOne`'s answer: `waiting` while the season's July pass still walks (nothing decided);
 * otherwise the verdict, and the page a body it made dormant was listed on.
 */
export type RetryRolloverResult = {
  verdict: string;
  listed?: { runId: Id<'importRuns'>; page: number };
};

/**
 * **The daily retry's decision for one body the walk could not decide** (D258; Ma252): the rule
 * (`rolloverBody`, applied), recorded on the season's newest July run — so a lake the retry makes
 * dormant is on that run's going-dormant list, and the run's counts stay true.
 *
 * - **While that run's walk may still be writing, nothing is decided** (`waiting`,
 *   {@link walkMayStillWrite}): the walk rewrites the run's counts and numbers its pages from
 *   memory, so a page or a count written beside it could be overwritten or collide. The failure row
 *   is left as it was, for a later day; a walk that reaches the body decides it itself and clears the
 *   row. A walk silent past the stale bound is dead: a `running` row is closed first (as the daily
 *   check closes one, D418), so a continuation the scheduler held past the bound stops at its start.
 * - **A body it makes dormant is appended as a page of its own** after the run's last, through the
 *   list's one writer (`writeDormantPage`) — never by rewriting the last page, which can hold
 *   `DORMANT_PAGE_ENTRIES` entries. Its number is the run's `dormantPages`, or past any page a walk
 *   killed between beats kept beyond that count: one index probe, which reads nothing in the usual
 *   case and one page otherwise. Kept as long as the run's own pages (from its finish). A run that
 *   keeps no list (no `dormantPages` count: from before D410) gets no page — one lake would read as
 *   its whole list — only its counts move.
 * - **The counts move with the decision** ({@link retriedCounts}), the body leaving `failed` only
 *   when the run counted it there: its failure was last recorded at or after the run started. With no
 *   retry while a walk writes, that is the run's own record of it, or a retry's after the run closed.
 * - With no July run for the season, it is decided and nothing else is written.
 *
 * A later try of the same July (a restart, D418) lists the body again under its own run, as
 * `carried` — it went dormant as unused after that July's first try started — so each run's list has
 * it once, and the newest run's list is whole.
 */
export const retryRolloverOne = internalMutation({
  args: { season: v.number(), waterBodyId: v.string() },
  handler: (ctx, { season, waterBodyId }): Promise<RetryRolloverResult> =>
    asItem(waterBodyId, async () => {
      const now = Date.now();
      const run = await newestWalk(ctx, season, true);
      if (run !== null && walkMayStillWrite(run, now)) return { verdict: 'waiting' };
      // A `running` row silent past the bound is a dead walk: closed here, as the daily check would
      // close it, so a continuation the scheduler delays past the bound stops (`walkIsOpen`) rather
      // than resuming over what this retry writes. Its words say what comes next: a check still to
      // come inside the season's window starts the pass again; otherwise it waits for next July.
      if (run?.status === 'running') {
        const window = standingWindow(now);
        const checkToCome =
          window.inWindow &&
          window.season === season &&
          nextStandingCheckMs(now) < window.windowEndMs;
        await closeDeadWalk(
          ctx,
          run,
          now,
          checkToCome ? DEAD_WALK_ERRORS.restartPending : DEAD_WALK_ERRORS.afterWindow,
        );
      }
      const failure = await failureOf(ctx, 'standingRollover', waterBodyId);
      const one = await decideOne(ctx, season, waterBodyId, true);
      if (run === null) return { verdict: one.verdict };
      const id = ctx.db.normalizeId('waterBodies', waterBodyId);
      const from = countIn(run.counts, 'dormantPages');
      let page: number | null = null;
      if (one.entry !== undefined && id !== null && from !== null) {
        const past = await ctx.db
          .query('rolloverDormantPages')
          .withIndex('by_run_page', (q) => q.eq('runId', run._id).gte('page', from))
          .order('desc')
          .first();
        page = past === null ? from : past.page + 1;
        await writeDormantPage(ctx, {
          runId: run._id,
          season,
          applied: true,
          page,
          entries: [{ waterBodyId: id, ...one.entry }],
          now,
          keepFrom: run.finishedAt ?? now,
        });
      }
      const counted = failure !== null && failure.lastFailedAt >= run.startedAt;
      const counts = retriedCounts(run.counts, { verdict: one.verdict, counted, page });
      if (counts !== null) await ctx.db.patch(run._id, { counts });
      return page === null
        ? { verdict: one.verdict }
        : { verdict: one.verdict, listed: { runId: run._id, page } };
    }),
});

/**
 * Whether a standing walk's action may still write its run's counts and pages: running and beating
 * inside the stale bound (core's `standingWalkGoing`), or marked failed by hand (D342) while its
 * loader hasn't closed it and its last beat is inside that bound — a hand mark doesn't stop a walk
 * mid-invocation, and *Undo* puts the row back to `running`. Silent past the bound, it is dead
 * (an invocation is at most a few minutes), whatever its row says.
 */
export function walkMayStillWrite(
  run: Pick<
    Doc<'importRuns'>,
    'status' | 'startedAt' | 'progressAt' | 'markedFailed' | 'loaderFinish'
  >,
  now: number,
): boolean {
  if (standingWalkGoing(run, now)) return true;
  return (
    run.markedFailed !== undefined &&
    run.loaderFinish === undefined &&
    now - (run.progressAt ?? run.startedAt) < STANDING_STALE_MS
  );
}

type RunCount = { name: string; value: number };

const countIn = (counts: readonly RunCount[], name: string): number | null =>
  counts.find((c) => c.name === name)?.value ?? null;

/**
 * **A closed July run's counts once the daily retry has decided one of its bodies** (Ma252), in the
 * walk's one shape ({@link walkCounts}), `active = demoted + retained + failed` kept.
 *
 * - `counted` (the run counted the body as `failed`, and `failed` is above zero): it leaves `failed`
 *   for `demoted`, or for `retained` and its `retainedBy.<reason>`; no longer active, or gone, it
 *   leaves `active` too.
 * - Not counted: a demotion still adds to `demoted` (the body is on the run's list now) and to
 *   `active`; anything else changes nothing.
 * - `page`, the page a demotion was listed on, raises `dormantPages` past it.
 *
 * `active` moves only on a run that wrote one (the read adds it up otherwise). `null` when nothing
 * changes.
 */
export function retriedCounts(
  counts: readonly RunCount[],
  { verdict, counted, page }: { verdict: string; counted: boolean; page: number | null },
): RunCount[] | null {
  const next = new Map(counts.map((c) => [c.name, c.value]));
  const add = (name: string, by: number) => next.set(name, (next.get(name) ?? 0) + by);
  const addActive = (by: number) => {
    if (next.has('active')) add('active', by);
  };
  const tookFailed = counted && (next.get('failed') ?? 0) > 0;
  const demoted = verdict === 'demoted';
  const retained = verdict.startsWith('retained:');
  if (!tookFailed && !demoted) return null;
  if (tookFailed) {
    add('failed', -1);
    addActive(-1);
  }
  if (demoted) {
    add('demoted', 1);
    addActive(1);
  } else if (retained) {
    add('retained', 1);
    add(`retainedBy.${verdict.slice('retained:'.length)}`, 1);
    addActive(1);
  }
  if (page !== null) next.set('dormantPages', Math.max(next.get('dormantPages') ?? 0, page + 1));
  return [...next].map(([name, value]) => ({ name, value }));
}

/** One page of the rollover. */
type RolloverPage = {
  applied: boolean;
  scanned: number;
  /** Made (or, dry, would be made) dormant — `carried` among them. */
  demoted: number;
  /** Bodies an earlier try of this July's pass made dormant, listed again (D418). */
  carried: number;
  failed: number;
  kept: { notActive: number; retained: number };
  retainedBy: Record<RetentionReason, number>;
  /** The bodies this page made (or would make) dormant, in the order it met them. */
  dormant: DormantEntryInput[];
  /** What the page's transaction read in all, its nested decisions included. */
  documentsRead: number;
  bytesRead: number;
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
 * Keep one page of a walk's going-dormant list (D410) — the walk's only write to
 * `rolloverDormantPages`, through the list's one writer (`lib/rolloverDormant.writeDormantPage`).
 * One insert of at most `DORMANT_PAGE_ENTRIES` entries; the walk numbers the pages.
 */
export const keepDormantPage = internalMutation({
  args: {
    runId: v.id('importRuns'),
    season: v.number(),
    applied: v.boolean(),
    page: v.number(),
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

/**
 * **The `importRuns.start` a standing walk opens with** — the walk's own, and *Dry run now*'s, which
 * opens the run in the press's transaction (`machineryRollovers.dryRunStanding`): one kind, label,
 * campaign id, scope and stage, and a dry run's note (`importRuns.isDryRunRow`: a hand mark on it
 * changed no bodies), so a run the press opened reads exactly as one the walk opened itself.
 */
export function rolloverStartArgs(season: number, applied: boolean) {
  return {
    kind: 'standing_rollover' as const,
    label: `standing rollover into ${season}${applied ? '' : ' (dry)'}`,
    campaignId: rolloverCampaignId(season, applied),
    deployment: process.env.CONVEX_CLOUD_URL ?? 'unknown',
    ...(applied ? {} : { notes: [DRY_RUN_NOTE] }),
    // Every active body, every state (D218): the rollover is never partial by design.
    scope: { pass: 'rollover' as const, complete: true },
    stages: [
      {
        name: 'rollover',
        detail: `demoteInactiveBodies — active bodies with nothing in the last ${INACTIVE_SEASONS} seasons and no boost, favorite, saved put-in or lake cam that counts become dormant`,
      },
    ],
  };
}

/** A season's walk under its campaign id — the July pass, or its newest dry run — newest first. */
export async function newestWalk(
  ctx: QueryCtx,
  season: number,
  applied: boolean,
): Promise<Doc<'importRuns'> | null> {
  return await ctx.db
    .query('importRuns')
    .withIndex('by_campaign', (q) => q.eq('campaignId', rolloverCampaignId(season, applied)))
    .order('desc')
    .first();
}

/** Why a walk that stopped answering was closed: the words its row keeps as its `error`. */
export const DEAD_WALK_ERRORS = {
  /** The July pass, closed by the daily check that starts it again. */
  restarted: 'It stopped answering for six hours, so the next daily check started the pass again.',
  /**
   * The July pass, closed by the daily retry before it writes beside it (D425), with a check still
   * to come inside the window: that check starts the pass again.
   */
  restartPending:
    'It stopped answering for six hours, so it was closed. The next daily check starts the pass again.',
  /** The July pass, closed after its window: next July's pass covers what it didn't reach. */
  afterWindow:
    'It stopped answering, and the July window closed before a check could start it again, so it waits for next July.',
  /** A dry run, closed by a press that starts another or by the daily check. */
  dryRun: 'It stopped answering for six hours.',
} as const;

/**
 * **Close a walk that stopped answering** (D418): a `running` row whose last beat is past
 * `ROLLOVER_STALE_MS` belongs to an action that died (a kill, a deploy), and nothing else would ever
 * close it. It reads `failed` with what it had counted and the pages it kept, and why; its walk, if it
 * somehow wakes, stops at its next continuation (`walkIsOpen`). Asked only of a row
 * `standingWalkGoing` says is not going.
 */
export async function closeDeadWalk(
  ctx: MutationCtx,
  run: Doc<'importRuns'>,
  now: number,
  error: string,
): Promise<void> {
  await ctx.db.patch(run._id, { status: 'failed', finishedAt: now, progressAt: now, error });
}

/** Whether a walk's run is still open: a continuation of a run closed meanwhile stops. */
export const walkIsOpen = internalQuery({
  args: { runId: v.id('importRuns') },
  handler: async (ctx, { runId }): Promise<boolean> =>
    (await ctx.db.get(runId))?.status === 'running',
});

/** A walk's running tallies: what its beats and its finish write, and what a continuation carries. */
interface WalkTally {
  pages: number;
  scanned: number;
  demoted: number;
  carried: number;
  retained: number;
  failed: number;
  dormantPages: number;
  documentsRead: number;
  bytesRead: number;
  retainedBy: Record<RetentionReason, number>;
}

/**
 * **A walk's counts** — one shape for its beats and its finish (D411), the counts
 * `machineryRollovers.standingRunView` reads: `pages` (that moved the walk on), `scanned`, `active`
 * (`dormant + retained + failed`), `demoted` (a dry run's `wouldDemote`) with `carried` among them,
 * `retained`, `failed`, `dormantPages` kept, `documentsRead` and `bytesRead` (what its pages read in
 * all — the dry run's cost the page warns with), and every `retainedBy.*`.
 */
export function walkCounts(t: WalkTally, applied: boolean): { name: string; value: number }[] {
  return [
    { name: 'pages', value: t.pages },
    { name: 'scanned', value: t.scanned },
    { name: 'active', value: t.demoted + t.retained + t.failed },
    { name: applied ? 'demoted' : 'wouldDemote', value: t.demoted },
    // Of those, the bodies an earlier try of this July's pass made dormant (D418).
    { name: 'carried', value: t.carried },
    { name: 'retained', value: t.retained },
    // Bodies a page that threw could not decide one at a time — left active, retried daily; the
    // retry moves each it decides out of it once the run has closed (`retriedCounts`).
    { name: 'failed', value: t.failed },
    { name: 'dormantPages', value: t.dormantPages },
    { name: 'documentsRead', value: t.documentsRead },
    { name: 'bytesRead', value: t.bytesRead },
    // What kept them, first reason first — `retainedBy.put_in` is the bodies a put-in
    // kept and nothing before it did (D245), `retainedBy.lake_cam` those only a camera kept (D740).
    ...RETENTION_REASONS.map((r) => ({ name: `retainedBy.${r}`, value: t.retainedBy[r] })),
  ];
}

/**
 * The whole rollover, as a run: opens an `importRuns` row (or takes the one a press opened), walks
 * every page, closes it. An action because it pages (one paginated query per function), like
 * `regionStats.recompute`.
 *
 * - **It walks the whole stored corpus by id**, the July pass and a dry run alike (D409).
 * - **It beats** (D411): `importRuns.progress` with {@link walkCounts} once
 *   `STANDING_BEAT_MS` has passed since the last beat, and at each continuation — by the clock, never
 *   per page — so the stall rule judges a dead walk (`late`, `stalled`) and the page draws it live.
 * - **It keeps its going-dormant list whole** (the founder's V2 (c), D410): the bodies its
 *   pages made (or would make) dormant are buffered here and written as one `rolloverDormantPages` row
 *   each time the buffer reaches `DORMANT_PAGE_ENTRIES`, before every continuation (so a
 *   continuation's arguments carry a page count, never a buffer) and at its finish, pages numbered 0,
 *   1, 2… across continuations. A walk that fails keeps what it wrote, and its counts say how far it
 *   got. One killed outright loses its buffer; the try that follows lists those bodies again
 *   (`carried`, D418), so the newest July run's list is whole.
 * - **A dry run changes nothing but its record** — its run row, its beats, its pages and its
 *   continuations.
 * - **A continuation of a run closed meanwhile stops** (a walk marked failed, or closed as dead), so
 *   two walks never run side by side.
 *
 * Callable by hand — `pnpm exec convex run standing:runStandingRollover '{"season": 2029}'` — which
 * is also how a dry run is done (`"apply": false`) without the page's press.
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
        carried: v.optional(v.number()),
        retained: v.number(),
        failed: v.number(),
        pages: v.number(),
        retainedBy: v.record(v.string(), v.number()),
        dormantPages: v.optional(v.number()),
        documentsRead: v.optional(v.number()),
        bytesRead: v.optional(v.number()),
      }),
    ),
    /** Test seam: pages one invocation walks before it continues itself. */
    pagesPerCall: v.optional(v.number()),
    /**
     * A run already opened for this walk (B01-8h-2): *Dry run now* and the daily check open its
     * `importRuns` row in their own transaction, so two can't both start one, and hand it here.
     * Absent, the walk opens its own (a `convex run`). Ignored once `cont` carries the run.
     */
    runId: v.optional(v.id('importRuns')),
    /**
     * A restart of this July's pass: when its first try started. Bodies made dormant as unused since
     * then are listed again, so the newest run's list is whole (D418). The daily check sets it.
     */
    carrySince: v.optional(v.number()),
  },
  handler: async (
    ctx,
    { season, apply, batchSize, cont, pagesPerCall, runId: opened, carrySince },
  ): Promise<{
    scanned: number;
    demoted: number;
    retained: number;
    failed: number;
    retainedBy: Record<RetentionReason, number>;
    pages: number;
    dormantPages: number;
    continued?: true;
    stopped?: true;
  }> => {
    const applied = apply === true;
    const tally: WalkTally = {
      pages: cont?.pages ?? 0,
      scanned: cont?.scanned ?? 0,
      demoted: cont?.demoted ?? 0,
      carried: cont?.carried ?? 0,
      retained: cont?.retained ?? 0,
      failed: cont?.failed ?? 0,
      dormantPages: cont?.dormantPages ?? 0,
      documentsRead: cont?.documentsRead ?? 0,
      bytesRead: cont?.bytesRead ?? 0,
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
    const given = cont?.runId ?? opened;
    // A run closed since this walk was scheduled (marked failed; closed as dead and started again)
    // is not walked on, nor rewritten: its successor, if any, is the one walking.
    if (
      given !== undefined &&
      !(await ctx.runQuery(internal.standing.walkIsOpen, { runId: given }))
    ) {
      return { ...result(), stopped: true };
    }
    // The walk continues itself past the dispatcher (B07 §2.3). Where this deployment no longer
    // writes shared data its open run is closed `failed`, saying why — never `succeeded`, which would
    // tell the July check the pass is done — and the deployment that does write takes the pass.
    if (!continuesHere('demote inactive bodies at the rollover')) {
      if (given !== undefined) {
        await ctx.runMutation(internal.importRuns.finish, {
          runId: given,
          status: 'failed',
          error: STOPPED_HERE_LINE,
          applied,
        });
      }
      return { ...result(), stopped: true };
    }
    const runId =
      given ??
      (await ctx.runMutation(internal.importRuns.start, rolloverStartArgs(season, applied)));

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
          entries,
        });
        buffer.splice(0, entries.length);
        tally.dormantPages++;
      }
    };
    let lastBeatAt = Date.now();
    // A beat that throws never ends the walk (as `regionStats.recompute`'s): the next one carries the
    // same counts, and a walk that stops beating for good is judged by the stall rule.
    const beat = async () => {
      try {
        await ctx.runMutation(internal.importRuns.progress, {
          runId,
          counts: walkCounts(tally, applied),
        });
      } catch (err) {
        console.error(
          `standing rollover: a beat failed: ${err instanceof Error ? err.message : err}`,
        );
      }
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
            ...(carrySince !== undefined ? { carrySince } : {}),
            cont: {
              runId,
              ...(cursor !== undefined ? { cursor } : {}),
              scanned: tally.scanned,
              demoted: tally.demoted,
              carried: tally.carried,
              retained: tally.retained,
              failed: tally.failed,
              pages: tally.pages,
              retainedBy: tally.retainedBy,
              dormantPages: tally.dormantPages,
              documentsRead: tally.documentsRead,
              bytesRead: tally.bytesRead,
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
          ...(carrySince !== undefined ? { carrySince } : {}),
        });
        if (whole.ok) {
          const page = whole.value;
          cursor = page.cursor;
          isDone = page.isDone;
          tally.pages++;
          tally.scanned += page.scanned;
          tally.demoted += page.demoted;
          tally.carried += page.carried;
          tally.failed += page.failed;
          tally.retained += page.kept.retained;
          tally.documentsRead += page.documentsRead;
          tally.bytesRead += page.bytesRead;
          for (const r of RETENTION_REASONS) tally.retainedBy[r] += page.retainedBy[r];
          buffer.push(...page.dormant);
          await flush(false);
          size = fullSize;
        } else if (size > 1) {
          size = Math.floor(size / 2);
        } else {
          const at: { id: Id<'waterBodies'> | null; cursor: string; isDone: boolean } =
            await ctx.runQuery(
              internal.standing.rolloverBodyAt,
              cursor !== undefined ? { cursor } : {},
            );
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
 * The tick's report when it starts the walk (D417): one run row on the cron's drawer,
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
 * The daily cron's entry point, gated on the season boundary — at a fixed 03:05 UTC (D412,
 * `ROLLOVER_DAILY_TIMES`).
 *
 * A daily tick with a date check rather than a `crons.cron` expression, for the reason
 * `recurrence.maybeRunRollover` gives: it keeps `crons.ts` uniform and makes the pass retryable
 * across the first two weeks of July. The window is core's `standingWindow` (1–14 July UTC), the one
 * rule the page reads too. The run row is the idempotence stamp — a `succeeded` row for this season,
 * or a `running` one still beating (core's `standingWalkGoing`: its last beat inside
 * `ROLLOVER_STALE_MS`), means nothing to do; a `failed` one, or a `running` one that stopped answering,
 * is started again — the dead row closed first (D418). **A run only when it starts the
 * walk** (D417): then it reports `worked` ({@link standingStartReport}); every other tick is
 * quiet. A walk that fails on the window's last day stays failed until next July's window (D419;
 * the walk's own record says how far it got), and one that stops answering after the window is
 * closed as failed by a later check. A dry run that stopped answering is closed by every check.
 */
export const maybeRunStandingRollover = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const window = standingWindow(now);
    const season = window.season;
    // A dry run that stopped answering — into the coming July, or into this one (pressed in late June)
    // — would otherwise stay `running` for good.
    for (const into of [season + 1, season]) {
      const dry = await newestWalk(ctx, into, false);
      if (dry !== null && dry.status === 'running' && !standingWalkGoing(dry, now)) {
        await closeDeadWalk(ctx, dry, now, DEAD_WALK_ERRORS.dryRun);
      }
    }
    const prior = await newestWalk(ctx, season, true);
    const dead = prior !== null && prior.status === 'running' && !standingWalkGoing(prior, now);
    if (!window.inWindow) {
      if (dead) await closeDeadWalk(ctx, prior, now, DEAD_WALK_ERRORS.afterWindow);
      return { ran: false as const };
    }
    if (prior?.status === 'succeeded') return { ran: false as const, season };
    // A `running` row is trusted while it beats; one silent past the stale bound is an action that
    // died mid-walk: the demotions it made are idempotent, and the next try lists them again.
    if (standingWalkGoing(prior, now)) return { ran: false as const, season };
    if (dead) await closeDeadWalk(ctx, prior, now, DEAD_WALK_ERRORS.restarted);
    // A restart lists again what this July's earlier tries made dormant: since the first one started.
    const first =
      prior === null
        ? null
        : await ctx.db
            .query('importRuns')
            .withIndex('by_campaign', (q) => q.eq('campaignId', rolloverCampaignId(season, true)))
            .order('asc')
            .first();
    // The run is opened here, in the check's own transaction, so a second check (a *Run now*, a
    // retried tick) reads it and never schedules a second walk beside it.
    const runId: Id<'importRuns'> = await ctx.runMutation(
      internal.importRuns.start,
      rolloverStartArgs(season, true),
    );
    await ctx.scheduler.runAfter(0, internal.standing.runStandingRollover, {
      season,
      apply: true,
      runId,
      ...(first !== null ? { carrySince: first.startedAt } : {}),
    });
    return { ran: true as const, season, cronReport: standingStartReport(season, prior) };
  },
});
