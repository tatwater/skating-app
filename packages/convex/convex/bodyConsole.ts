/**
 * **The Body console's reads** (B01-3) — what the console's frame and tabs need beyond the reads the
 * old body editor already makes. Each is gated on the capability map and bounded by rows and weight;
 * `null` is "not recorded", never a zero or "none".
 *
 * - {@link consoleExtras} — the towns, whether contours were drawn, when the outline was trusted, and
 *   the bodies that touch it (the identity list, completeness's bathymetry, neighbors on the map).
 * - {@link bayProvenance} — when and how each bay was made (Shape's bays).
 * - {@link history} — every audit row that concerns the body or a body merged into it
 *   (`auditBodyLinks`), newest first, optionally one verb or only the body's own rows (the console's
 *   History, Access's rulings, a tab's receipts).
 * - {@link places} — the towns, counties and states the body lies in (Places, Names).
 * - {@link landmarkProvenance} — who made each landmark and when; {@link landmarkProposers} — who
 *   asked for each open landmark (Places).
 * - {@link dailyHazards} — how many hazards were on the lake each day of a winter, and when the
 *   season's watch opened (Hazards' winters).
 * - {@link mergePreview} — what merging this body into another would move, the union of their lists
 *   against the caps, and whether the merge would be refused (Shape's *Merge into another body*).
 */

import {
  archiveSeasonLabel,
  BODY_HISTORY_GROUPS,
  type BodyHistoryGroup,
  bodyHistoryGroupOf,
  callerNow,
  compareHistoryRows,
  currentSeason,
  dayKeyIn,
  dayKeyStart,
  groupNeedsTarget,
  type HistoryCursor,
  historyWindow,
  hoursToMs,
  isPassageMarker,
  libraryStandingOf,
  MACHINE_ACTOR,
  MAX_MODERATOR_ALIASES,
  MAX_MODERATOR_TOWNS,
  MAX_REFERENCE_LINKS,
  mergedModeratorLists,
  PASSAGE_EXPIRY_H,
  resolveSeason,
  type Season,
  seasonEndMs,
  seasonStartMs,
  townName,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { type QueryCtx, query } from './_generated/server';
import type { BodyRefView } from './inbox';
import type { ModerationAction } from './lib/audit';
import { auditLinksOnBody, historyActorOf } from './lib/auditReads';
import { requireCapability } from './lib/auth';
import { resolveSurvivor } from './lib/bodies';
import { geoFactsOf, placesOf, townNamesOf, townRowsOf, townsWithStateOf } from './lib/bodyGeo';
import { hasContoursFor } from './lib/bodyLibrary';
import { firstCampaignRunOf } from './lib/campaignRuns';
import { MODERATION_ACTIONS } from './lib/enums';
import { capabilityRefusal } from './lib/inboxRules';
import { bodyRef } from './lib/inboxViews';
import { landmarksForBody } from './lib/landmarkRows';
import {
  MERGE_MOVE_KINDS,
  MERGE_TOO_BIG,
  type MergeCount,
  type MergeMoveKind,
  mergeLoadOf,
} from './lib/mergeLoad';
import { OPEN_FLAG_STATUSES } from './lib/openFlags';
import {
  CHARGED_QUERY_BUDGET,
  DOC_MAX,
  headFirst,
  ROW_MAX,
  readInWaves,
  requestBudget,
  type WaveCost,
} from './lib/readBudget';
import { readerZone, readerZoneArg } from './lib/readerZone';
import { QUEUE_CAP } from './lib/requestDecisions';
import { CUT, type Cut, type UndoState, undoStatesWithin } from './lib/undo';
import type { UndoViewer } from './lib/undoTypes';
import { historyCursorV, literals } from './lib/validators';
import { bayClashes, subAreasForBody } from './subAreas';
import {
  depthChoicesOf,
  favoriteTwinOn,
  flaggedOnSurvivor,
  MERGE_GONE_REFUSAL,
  MERGE_SELF_REFUSAL,
  type MergeRefusalCode,
  mergePairRefusal,
} from './waterBodies';

/** A person as the console names them; `null` for the machine or an erased account. */
type PersonView = {
  userId: Id<'profiles'>;
  username: string;
  displayName: string;
  profileImageUrl?: string;
} | null;

async function personOf(ctx: QueryCtx, id: Id<'profiles'> | undefined): Promise<PersonView> {
  if (id === undefined) return null;
  return personViewOf(await ctx.db.get(id));
}

/** A person as History names them, from their profile (`null` once gone). */
function personViewOf(p: Doc<'profiles'> | null): PersonView {
  if (p === null) return null;
  return {
    userId: p._id,
    username: p.username,
    displayName: p.displayName,
    ...(p.profileImageUrl !== undefined ? { profileImageUrl: p.profileImageUrl } : {}),
  };
}

/** The body an id names now — a merged one's survivor, as `waterBodies.get` follows it — or throw. */
async function bodyOrThrow(ctx: QueryCtx, id: Id<'waterBodies'>): Promise<Doc<'waterBodies'>> {
  const body = await resolveSurvivor(ctx, id);
  if (!body) throw new ConvexError('Water body not found');
  return body;
}

/** The id a body is known by now (a merged one's survivor's), or `null` when the chain dead-ends. */
async function currentId(ctx: QueryCtx, id: Id<'waterBodies'>): Promise<Id<'waterBodies'> | null> {
  return (await resolveSurvivor(ctx, id))?._id ?? null;
}

// ── The frame's extras ───────────────────────────────────────────────────────────────────────

/**
 * **The frame's extras.** `towns` — the places stored for the body (sampled at its interior point and
 * along its shore by the `bodyGeo` jobs), `null` when not computed yet, empty when none contains it;
 * `hasBathymetry` — contours were drawn for it; `outlineTrustedSince` — when a person last vouched for
 * the outline (a drawn body's approval), else when the import campaign that last re-affirmed it ran,
 * else `null`; `touchingBodyIds` and `touching` — listed bodies whose outline comes within 30 m,
 * tested among the 12 most prominent whose box meets this one, each with its name and a simplified
 * ring (`null` while not computed; `touchingCapped` when there were more, or the box ran past its
 * tile bound); `geoComputedAt` — when those were computed. **No geometry here**: the answers are
 * stored at the write (`lib/bodyGeo.ts`).
 */
export const consoleExtras = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }) => {
    await requireCapability(ctx, 'body.read');
    const body = await bodyOrThrow(ctx, waterBodyId);
    const geo = await geoFactsOf(ctx, body._id);
    const hasBathymetry = await hasContoursFor(ctx, body);
    const ownRow = await ctx.db
      .query('bodyLibraryRows')
      .withIndex('by_body', (q) => q.eq('waterBodyId', body._id).eq('scope', '*'))
      .first();

    // A person vouching for the outline: a drawn body approved, the latest wins.
    const vouched = await ctx.db
      .query('moderationActions')
      .withIndex('by_target_action', (q) =>
        q.eq('targetType', 'waterbody').eq('targetId', body._id).eq('action', 'approve_waterbody'),
      )
      .order('desc')
      .first();
    let outlineTrustedSince: number | null = vouched?.createdAt ?? null;
    let outlineTrustedVia: 'approved' | 'campaign' | null = vouched ? 'approved' : null;
    if (outlineTrustedSince === null && body.lastCampaignId !== undefined) {
      const campaignId = body.lastCampaignId;
      // The campaign's merge or load, not its first row (its region build or its own row, Co11).
      const run = await firstCampaignRunOf(ctx, campaignId);
      if (run) {
        outlineTrustedSince = run.startedAt;
        outlineTrustedVia = 'campaign';
      }
    }

    // A neighbor since gone, merged or rejected leaves the list — the unlisted bodies, which the
    // computation never takes as candidates: its library row is the cheap check (a gone or merged
    // body has none; a rejected one is filed `rejected`).
    const touching =
      geo === null
        ? null
        : await (async () => {
            const kept = [];
            for (const n of geo.neighbors ?? []) {
              const row = await ctx.db
                .query('bodyLibraryRows')
                .withIndex('by_body', (q) => q.eq('waterBodyId', n.waterBodyId).eq('scope', '*'))
                .first();
              if (row !== null && row.standing !== 'rejected')
                kept.push({ waterBodyId: n.waterBodyId, name: row.name, ring: n.ring });
            }
            return kept;
          })();

    // The places only when computed by today's rule (D266) — a row still holding the sampled answer
    // reads "not computed", as a body never computed does.
    const placed = placesOf(geo);
    return {
      // `null` until computed (`geoComputedAt`); computed, the towns it lies in — empty for none.
      towns: townNamesOf(placed),
      hasBathymetry,
      outlineTrustedSince,
      outlineTrustedVia,
      touchingBodyIds: touching === null ? null : touching.map((n) => n.waterBodyId),
      touching,
      touchingCapped: geo?.neighborsCapped ?? false,
      geoComputedAt: geo?.computedAt ?? null,
      /** `towns`, each with its state (B01-3c); `null` until computed. */
      townsWithState: townsWithStateOf(placed),
      /**
       * Completeness as the body's library row stores it (core's ten) — the frame's one field, so it
       * no longer calls `bodies.preview` and its report scan for it (B01-3c). `null` with no row.
       */
      complete:
        ownRow === null
          ? null
          : { have: ownRow.completeHave, of: ownRow.completeOf, missing: ownRow.missing },
      /**
       * The newest recorded contour search covering one of the body's states — the dataset's name
       * and when (B01-3c); `null` when no recorded search covers it (*not recorded*).
       */
      bathymetrySearched: await bathymetrySearchFor(ctx, body.states ?? []),
    };
  },
});

/** The states a body's newest contour search is looked up for, at most (a body touches a few). */
const BATHYMETRY_STATES_READ = 8;

/** The newest recorded contour search of any of `states` — one indexed read each — or `null`. */
async function bathymetrySearchFor(
  ctx: QueryCtx,
  states: readonly string[],
): Promise<{ label: string; at: number } | null> {
  let newest: Doc<'bathymetrySearches'> | null = null;
  for (const state of states.slice(0, BATHYMETRY_STATES_READ)) {
    const row = await ctx.db
      .query('bathymetrySearches')
      .withIndex('by_state_searched', (q) => q.eq('state', state))
      .order('desc')
      .first();
    if (row !== null && (newest === null || row.searchedAt > newest.searchedAt)) newest = row;
  }
  return newest === null ? null : { label: newest.label, at: newest.searchedAt };
}

// ── Bays ─────────────────────────────────────────────────────────────────────────────────────

/** How a bay was made, from its creating audit row. */
export type BayVia = 'chord' | 'drawn' | 'seed' | 'catalog';

/** The way a creating row says a bay was made: its `via`, or — for rows written before — its words. */
export function bayViaOf(row: Pick<Doc<'moderationActions'>, 'metadata' | 'reason'>): BayVia {
  const via = (row.metadata as { via?: unknown } | undefined)?.via;
  if (via === 'chord' || via === 'seed' || via === 'catalog' || via === 'drawn') return via;
  if (row.reason.startsWith('Seeded ')) return 'seed';
  if (row.reason.startsWith('A07a campaign')) return 'catalog';
  return 'drawn';
}

/**
 * **When and how each bay was made**: `createdAt` (the row's), `createdVia` from its creating audit
 * row (`null` without one), and who made it. Removed bays included, as `subAreas.listForBody` lists
 * them.
 */
export const bayProvenance = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId: requested }) => {
    await requireCapability(ctx, 'body.read');
    // A merged-away id reads its survivor's, as `waterBodies.get` follows it.
    const waterBodyId = await currentId(ctx, requested);
    if (waterBodyId === null) return [];
    // The same bays `subAreas.listForBody` lists, so every bay the tab shows has its provenance.
    const bays = await subAreasForBody(ctx, waterBodyId);
    const out = [];
    for (const bay of bays) {
      const created = await ctx.db
        .query('moderationActions')
        .withIndex('by_target_action', (q) =>
          q
            .eq('targetType', 'waterBodySubArea')
            .eq('targetId', bay._id)
            .eq('action', 'create_sub_area'),
        )
        .first();
      out.push({
        subAreaId: bay._id,
        createdAt: bay.createdAt,
        createdVia: created === null ? null : bayViaOf(created),
        createdBy: await personOf(ctx, bay.createdByUserId),
      });
    }
    return out;
  },
});

// ── History ──────────────────────────────────────────────────────────────────────────────────

/** The most rows History returns. */
const HISTORY_MAX = 100;
/** Bodies merged into this one, directly or through another, whose own rows are read. */
const HISTORY_ABSORBED = 50;
/**
 * Bytes a history keeps in hand while it walks the absorbed bodies (each is its polygon, up to a
 * document's 1 MiB) and places a *What* page's rows: the next body, the page's headroom
 * ({@link HISTORY_HEADROOM}), and its first row read whole at its worst — the row, its undoing row,
 * its target's newest, its content (a photo's withdrawal too) and its actor, each up to a document
 * (Bo46: `headFirst`) — with the rest of the page's rows read from what is left.
 */
const HISTORY_BYTES_RESERVE = 8 * 1024 * 1024;

/**
 * The bodies merged into this one — and into those, hop by hop, since a body that absorbed others
 * can itself be merged later while its absorbed keep pointing at it. Up to
 * {@link HISTORY_ABSORBED}, and only while the read can afford another body after the rest of the
 * history — the page's reserve ({@link HISTORY_BYTES_RESERVE}) past the links it will read of the body
 * and of every body kept, at their worst, so those reads never eat into the page's first row (a long
 * chain once could, and its History failed). Either stop says `truncated`.
 */
async function absorbedInto(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<{ ids: Id<'waterBodies'>[]; truncated: boolean }> {
  const ids: Id<'waterBodies'>[] = [];
  const seen = new Set<string>([waterBodyId]);
  for (let i = -1; i < ids.length; i++) {
    const parent = i < 0 ? waterBodyId : (ids[i] as Id<'waterBodies'>);
    const children = ctx.db
      .query('waterBodies')
      .withIndex('by_merged_into', (q) => q.eq('mergedIntoId', parent));
    for await (const b of children) {
      if (seen.has(b._id)) continue;
      if (ids.length >= HISTORY_ABSORBED) return { ids, truncated: true };
      const m = await ctx.meta.getTransactionMetrics();
      const links = (LINKS_OWN_MAX + (ids.length + 1) * LINKS_ABSORBED_MAX) * LINK_ROW_MAX;
      if (m.bytesRead.remaining < HISTORY_BYTES_RESERVE + links) return { ids, truncated: true };
      seen.add(b._id);
      ids.push(b._id);
    }
  }
  return { ids, truncated: false };
}

/**
 * **A body's history** — every audit row that concerns it (`auditBodyLinks`: rows on the body, its
 * bays, landmarks, put-ins, known features, requests, place names and flags, the lots that serve
 * it, and its hazards, patterns, Reports, posts, comments, photos and access alerts) and the same of
 * every body merged into it, newest first; each row with who acted (`null` for
 * the machine), what it was made through, and whether the viewer can undo it. One indexed range per
 * body in the merge chain (up to {@link HISTORY_ABSORBED}). `action` narrows to one verb in the
 * index; `bodyOnly` to rows on the body itself. `capped` means only that more rows exist than
 * returned (or the merge chain ran past its bound). A merged-away id reads its survivor's history.
 */
export const history = query({
  args: {
    waterBodyId: v.id('waterBodies'),
    action: v.optional(literals(MODERATION_ACTIONS)),
    bodyOnly: v.optional(v.boolean()),
    limit: v.optional(v.number()),
    // History's filters (B01, board *5.4 Body | History | Filters*): a kind of change, an instant
    // range (both ends included), one actor; and where an *Older* page starts.
    group: v.optional(literals(BODY_HISTORY_GROUPS)),
    from: v.optional(v.number()),
    to: v.optional(v.number()),
    // A person's id or the machine; anything else is dropped (`whoDropped`), never a failed read.
    actor: v.optional(v.string()),
    before: v.optional(historyCursorV),
  },
  handler: async (ctx, { actor: raw, ...args }) => {
    const viewer = await requireCapability(ctx, 'audit.read');
    const { actor, dropped } = historyActorOf(ctx, raw);
    const page = await historyPage(ctx, viewer, { ...args, ...(actor ? { actor } : {}) });
    return dropped ? { ...page, whoDropped: true as const } : page;
  },
});

/** Links a filtered page reads per body at most before it says where to go on (the body's own). */
const FILTER_SCAN = 300;
/** And per body merged into it. */
const FILTER_SCAN_ABSORBED = 60;
/** Links at one instant an *Older* page reads for its tie (no index orders a tie by id). */
const TIE_TAKE = 200;
/** Rounds a filtered page reads, past its first, while it is short and more is left (one body). */
const FILTER_ROUNDS = 3;

/**
 * The most a link (`auditBodyLinks`) weighs: four ids, a verb, a target kind, a flag and two numbers
 * — about 300 bytes as Convex counts them, rounded up.
 */
const LINK_ROW_MAX = 384;
/**
 * The links a page reads of one body merged in, at most: the cursor's tie, a page and the tie at its
 * last instant ({@link bodyLinksPage}, its take at most a page and one past it).
 */
const LINKS_ABSORBED_MAX = 2 * TIE_TAKE + HISTORY_MAX + 1;
/**
 * And of the body itself, once a body is merged in (a chain reads one round): a filtered page's scan,
 * with both ties.
 */
const LINKS_OWN_MAX = 2 * TIE_TAKE + FILTER_SCAN;
/**
 * Audit rows a *What* page reads at most to place links written before links carried their target
 * kind (`auditLinks:backfillActors` fills them; until it has, a removal's kind is its row's).
 */
export const TARGET_LOOKUPS = 200;
/** And at most at once. */
const LOOKUP_WAVE = 25;
/** The most an audit row weighs (its reason is uncapped): each lookup is sized at it. */
const AUDIT_ROW_MAX = 1024 * 1024;

type LinkRow = Doc<'auditBodyLinks'>;

/**
 * One body's links in a page's window, newest first: at the cursor's instant only those older than
 * it (read whole, to {@link TIE_TAKE}), then everything earlier to `take`. When that read is full its
 * last instant is read whole too (to {@link TIE_TAKE}) — no index orders a tie by id, and a burst of
 * rows one write made at one instant must never leave a page empty. `frontier` is then that instant:
 * every link at it is read, any before it may not be.
 */
async function bodyLinksPage(
  ctx: QueryCtx,
  query: {
    waterBodyId: Id<'waterBodies'>;
    action?: ModerationAction;
    bodyOnly?: boolean;
    actor?: Id<'profiles'> | 'machine';
  },
  window: { lo: number; hi: number },
  before: HistoryCursor | undefined,
  take: number,
): Promise<{ links: LinkRow[]; frontier: number | null }> {
  const tie =
    before !== undefined && before.id !== '' && before.at >= window.lo && before.at <= window.hi
      ? (await auditLinksOnBody(ctx, { ...query, window: { at: before.at } }, TIE_TAKE)).filter(
          (l) => l.actionId < before.id,
        )
      : [];
  const rest = await auditLinksOnBody(
    ctx,
    {
      ...query,
      window:
        before !== undefined
          ? { lo: window.lo, hi: Math.min(window.hi + 1, before.at), hiOpen: true }
          : { lo: window.lo, hi: window.hi },
    },
    take,
  );
  const last = rest[rest.length - 1];
  if (rest.length < take || last === undefined) return { links: [...tie, ...rest], frontier: null };
  const whole = await auditLinksOnBody(ctx, { ...query, window: { at: last.createdAt } }, TIE_TAKE);
  return { links: [...tie, ...rest, ...whole], frontier: last.createdAt };
}

/** `history`'s body, for a viewer already let in. */
export async function historyPage(
  ctx: QueryCtx,
  viewer: UndoViewer,
  {
    waterBodyId,
    action,
    bodyOnly,
    limit,
    group,
    from,
    to,
    actor,
    before,
  }: {
    waterBodyId: Id<'waterBodies'>;
    action?: ModerationAction;
    bodyOnly?: boolean;
    limit?: number;
    group?: BodyHistoryGroup;
    from?: number;
    to?: number;
    actor?: Id<'profiles'> | 'machine';
    before?: HistoryCursor;
  },
) {
  // No index holds an actor with a verb or the body alone (`auditLinksOnBody`): asked for, refused.
  if (actor !== undefined && (action !== undefined || bodyOnly === true)) {
    throw new ConvexError('History reads one person’s changes, or one verb, but not both at once.');
  }
  // Held to one row and the most; a missing or non-finite limit is the default.
  const n = Number.isFinite(limit)
    ? Math.min(HISTORY_MAX, Math.max(1, Math.floor(limit as number)))
    : 50;
  const body = await bodyOrThrow(ctx, waterBodyId);
  const absorbed = await absorbedInto(ctx, body._id);
  const window = historyWindow({ from, to });
  // A kind of change is placed in hand (its verbs and, for a removal, its target), so its page reads
  // past its rows; every other narrowing is the index's own range.
  const query = {
    ...(action !== undefined ? { action } : {}),
    ...(bodyOnly === true ? { bodyOnly } : {}),
    ...(actor !== undefined ? { actor } : {}),
  };
  let kept: LinkRow[] = [];
  const seen = new Set<string>();
  let cursor = before;
  let next: HistoryCursor | null = null;
  const rounds = group !== undefined && absorbed.ids.length === 0 ? FILTER_ROUNDS : 1;
  const lookups = { left: TARGET_LOOKUPS, done: 0 };
  // Audit rows a *What* lookup already read: the page's rows are taken from here, never read twice.
  const inHand = new Map<string, Doc<'moderationActions'> | null>();
  for (let round = 0; round < rounds; round++) {
    // Every body in the chain at once — one round, not one per body (B01-3h).
    const reads = await Promise.all(
      [body._id, ...absorbed.ids].map((id, i) =>
        // The same ranges `moderation.listActions` reads for a body (`lib/auditReads`): one rule.
        bodyLinksPage(
          ctx,
          { waterBodyId: id, ...query },
          window,
          cursor,
          group === undefined ? n + 1 : i === 0 ? FILTER_SCAN : FILTER_SCAN_ABSORBED,
        ),
      ),
    );
    // A body that stopped short read nothing before its frontier: nothing before the latest frontier
    // is kept, so a row the order puts first is never dropped for one read past it.
    const horizon = Math.max(-1, ...reads.map((r) => r.frontier ?? -1));
    const fresh = reads
      .flatMap((r) => r.links)
      .filter((l) => {
        if (seen.has(l.actionId) || l.createdAt < horizon) return false;
        seen.add(l.actionId);
        return true;
      })
      .sort(linkOrder);
    const placed =
      group === undefined
        ? { links: fresh, stop: null }
        : await inGroup(ctx, fresh, group, lookups, inHand);
    kept.push(...placed.links);
    kept.sort(linkOrder);
    if (placed.stop !== null) {
      // Lookups spent: the page ends above the first link it couldn't place, and the next starts
      // at that link (an id just past its own, so the cursor's tie keeps it).
      const stop = placed.stop;
      kept = kept.filter((l) => linkOrder(l, stop) < 0);
      if (kept.length > n) {
        const last = kept[n - 1] as LinkRow;
        next = { at: last.createdAt, id: last.actionId };
        kept.length = n;
      } else {
        next = { at: stop.createdAt, id: `${stop.actionId}\u0000` };
      }
      break;
    }
    if (kept.length > n) {
      const last = kept[n - 1] as LinkRow;
      next = { at: last.createdAt, id: last.actionId };
      kept.length = n;
      break;
    }
    // Short: what's left starts below the horizon, every link at it read (no id sorts below '').
    next = horizon >= 0 ? { at: horizon, id: '' } : null;
    if (next === null) break;
    cursor = next;
  }
  // **The page's rows, read by what they really weigh** (Bo46): an audit row can weigh up to a
  // document (its metadata is uncapped), so a page of them — each read once for the page, its undo
  // state's reads, its actor — can't be sized by count. Every read from here is charged to the
  // request's budget, opened at what the transaction has left; the first row is read whole by itself
  // (`headFirst`), and the page ends before the first row the rest can't read whole.
  const meter = await ctx.meta.getTransactionMetrics();
  requestBudget(
    ctx,
    Math.max(0, Math.min(CHARGED_QUERY_BUDGET, meter.bytesRead.remaining - HISTORY_HEADROOM)),
  );
  const links = kept.slice(0, n);
  const people = new Map<string, PersonView>();
  const whole = await headFirst(links, (some, head) =>
    historyRowsWhole(ctx, viewer, some, inHand, people, head),
  );
  if (whole.length < links.length) {
    // Cut: the next page starts past the last row shown (the head always is), so *Older* moves on
    // and the rows after it, ties included, are the next page's first.
    const last = whole[whole.length - 1] as Whole;
    next = { at: last.link.createdAt, id: last.link.actionId };
  }
  const capped = absorbed.truncated || next !== null;
  const entries = whole.flatMap(({ row, undo }) => {
    if (row === null) return [];
    return [
      {
        id: row._id,
        action: row.action,
        targetType: row.targetType,
        targetId: row.targetId,
        reason: row.reason,
        ...(row.metadata !== undefined ? { metadata: row.metadata } : {}),
        createdAt: row.createdAt,
        actor: people.get(row.actorId ?? '') ?? null,
        ...(row.undoesActionId !== undefined ? { undoesActionId: row.undoesActionId } : {}),
        // What the actor made the write through (D256), as History reads it everywhere.
        ...(row.via !== undefined ? { via: row.via } : {}),
        undo: undo as UndoState,
      },
    ];
  });
  /** Where the next *Older* page starts; `null` when this page reached the end. */
  return { entries, capped, next };
}

/**
 * What a History page keeps of the transaction's read past its own budget: what no step of it
 * charges — who else holds a grant (`lib/grantHolders`, bounded by the bytes really left), and the
 * slack between the plan's worst cases and the backend's own count.
 */
const HISTORY_HEADROOM = DOC_MAX;

/** One row of a History page read whole: its link, its audit row (`null` once gone), its undo state. */
interface Whole {
  link: LinkRow;
  row: Doc<'moderationActions'> | null;
  undo: UndoState | null;
}

/**
 * What a page's rows leave of its budget for the steps after them: one row's undoing row, its
 * target's newest and its content, each at a document — so the steps after the rows always have room
 * to go on a row at a time.
 */
const HISTORY_FOLLOW = 3 * DOC_MAX;

/** A read the page holds already (a *What* lookup's row): reserved at nothing. */
const IN_HAND: WaveCost = { bytes: 0, reads: 0 };
const AUDIT_ROW: WaveCost = { bytes: ROW_MAX.moderationAction, reads: 1 };
const PROFILE: WaveCost = { bytes: ROW_MAX.profile, reads: 1 };

/**
 * **The leading run of `links` read whole within the request's budget** (Bo46) — each row's audit
 * row (once: a *What* lookup's row is taken from `inHand`, and its undo state never reads it again),
 * its undo state (`undoStatesWithin`: every read it makes charged, in page order), and its actor
 * (each person once a page, into `people`: read in the wave of the first link naming them, or after
 * the undo step for a link from before links carried their actor). Each step's reads go in page order, in waves, each at
 * its worst case and then charged what it weighs; the run ends before the first row a step had no
 * room for, so which rows a page shows depends only on the data. `head`: `links` is the page's first
 * row alone, whose undo check past the budget says "check elsewhere" rather than end the page.
 */
async function historyRowsWhole(
  ctx: QueryCtx,
  viewer: UndoViewer,
  links: readonly LinkRow[],
  inHand: ReadonlyMap<string, Doc<'moderationActions'> | null>,
  people: Map<string, PersonView>,
  head: boolean,
): Promise<Whole[]> {
  const budget = requestBudget(ctx);
  // The rows leave room for the steps after them (the head's is in the page's reserve): a page of
  // heavy rows reads its rows' undo states — a row at a time, if it must — rather than end at its
  // first row.
  const aside = head ? 0 : Math.max(0, Math.min(HISTORY_FOLLOW, budget.bytes));
  budget.setAside(aside);
  // Each actor a link names is read with the first link naming it, in that link's wave: no round of
  // its own (the links carry their actor; a link from before they did is named after the undo step).
  const actorWith = new Map<string, string>();
  for (const link of links) {
    const id = link.actor;
    if (id === undefined || id === 'machine' || people.has(id)) continue;
    if (![...actorWith.values()].includes(id)) actorWith.set(link.actionId, id);
  }
  const read = await budget
    .waves<LinkRow, Doc<'moderationActions'> | null | Cut>(
      links,
      (link) => {
        const row = inHand.has(link.actionId) ? IN_HAND : AUDIT_ROW;
        return actorWith.has(link.actionId)
          ? { bytes: row.bytes + PROFILE.bytes, reads: row.reads + 1 }
          : row;
      },
      async (link, share): Promise<Doc<'moderationActions'> | null> => {
        const actor = actorWith.get(link.actionId);
        const [row] = await Promise.all([
          inHand.has(link.actionId)
            ? Promise.resolve(inHand.get(link.actionId) ?? null)
            : share.read('moderationAction', () => ctx.db.get(link.actionId)),
          actor === undefined
            ? undefined
            : share
                .read('profile', () => ctx.db.get(actor as Id<'profiles'>))
                .then((p) => {
                  people.set(actor, personViewOf(p));
                }),
        ]);
        return row;
      },
      () => CUT,
    )
    .finally(() => budget.release(aside));
  let end = read.indexOf(CUT);
  if (end < 0) end = links.length;
  const rows = read.slice(0, end) as (Doc<'moderationActions'> | null)[];
  const present = rows.flatMap((row, i) => (row === null ? [] : [{ row, i }]));
  const undos = await undoStatesWithin(
    ctx,
    viewer,
    present.map((p) => p.row),
    // The head's own state, when its row is the page's first and still there.
    { head: head && present[0]?.i === 0 },
  );
  const states = new Array<UndoState | null>(rows.length).fill(null);
  present.forEach(({ i }, k) => {
    const undo = undos[k];
    if (undo === CUT) end = Math.min(end, i);
    else states[i] = undo as UndoState;
  });
  // Each actor once a page, in page order: the people a page names never turn on settling order.
  const asked = new Map<string, number>();
  rows.slice(0, end).forEach((row, i) => {
    const key = row?.actorId;
    if (key !== undefined && !people.has(key) && !asked.has(key)) asked.set(key, i);
  });
  const actors = [...asked];
  const named = await budget.waves<[string, number], PersonView | Cut>(
    actors,
    () => PROFILE,
    async ([id], share) =>
      personViewOf(await share.read('profile', () => ctx.db.get(id as Id<'profiles'>))),
    () => CUT,
  );
  actors.forEach(([id, i], k) => {
    const person = named[k];
    if (person === CUT) end = Math.min(end, i);
    else people.set(id, person as PersonView);
  });
  return rows
    .slice(0, end)
    .map((row, i) => ({ link: links[i] as LinkRow, row, undo: states[i] ?? null }));
}

/** History's order over links: newest first, ids descending on a tie. */
const linkOrder = (a: LinkRow, b: LinkRow) =>
  compareHistoryRows({ at: a.createdAt, id: a.actionId }, { at: b.createdAt, id: b.actionId });

/**
 * The links of `links` (in History's order) whose row falls in `group` (`@skating/core`'s
 * `bodyHistoryGroupOf`): by the link's verb, and for a removal by its target kind — read from the
 * audit row for a link written before links carried it (`auditLinks:backfillActors`), so the answer
 * never waits on the backfill. Those reads are **bounded**: at most `lookups.left` a page
 * ({@link TARGET_LOOKUPS}), a wave at a time, each wave only as wide as the transaction's bytes left
 * past {@link HISTORY_BYTES_RESERVE} afford at an audit row's worst weight. The first link it can't
 * place is `stop`: only the links before it are answered, and the page ends there. A page that has
 * placed none yet places one whenever a row's worst case still fits, so *Older* always moves. The
 * rows read are kept in `inHand`, so the page never reads one twice.
 */
async function inGroup(
  ctx: QueryCtx,
  links: readonly LinkRow[],
  group: BodyHistoryGroup,
  lookups: { left: number; done: number },
  inHand: Map<string, Doc<'moderationActions'> | null>,
): Promise<{ links: LinkRow[]; stop: LinkRow | null }> {
  const kinds: (string | undefined)[] = links.map((l) => l.targetType);
  const unplaced = links.flatMap((l, i) =>
    l.targetType === undefined && groupNeedsTarget(l.action) ? [i] : [],
  );
  let stopAt = links.length;
  for (let at = 0; at < unplaced.length; ) {
    const m = await ctx.meta.getTransactionMetrics();
    const room = Math.min(
      Math.floor((m.bytesRead.remaining - HISTORY_BYTES_RESERVE) / AUDIT_ROW_MAX),
      m.documentsRead.remaining - 2 * HISTORY_MAX,
      m.databaseQueries.remaining - 2 * HISTORY_MAX,
    );
    let size = Math.min(LOOKUP_WAVE, lookups.left, unplaced.length - at, room);
    if (size <= 0 && lookups.done === 0 && m.bytesRead.remaining >= 2 * AUDIT_ROW_MAX) size = 1;
    if (size <= 0) {
      stopAt = unplaced[at] as number;
      break;
    }
    const wave = unplaced.slice(at, at + size);
    const rows = await Promise.all(wave.map((i) => ctx.db.get((links[i] as LinkRow).actionId)));
    wave.forEach((i, k) => {
      kinds[i] = rows[k]?.targetType;
      inHand.set((links[i] as LinkRow).actionId, rows[k] ?? null);
    });
    lookups.left -= size;
    lookups.done += size;
    at += size;
  }
  return {
    links: links
      .slice(0, stopAt)
      .filter((l, i) => bodyHistoryGroupOf(l.action, kinds[i]) === group),
    stop: stopAt < links.length ? (links[stopAt] as LinkRow) : null,
  };
}

/** Distinct actors one body's skip scan names at most. */
const ACTORS_PER_BODY = 24;
/** Bodies merged in whose actors are read too. */
const ACTORS_ABSORBED = 10;

/**
 * **Who has acted on a body** (History's *Who*): every staffer with a row linked to it or a body
 * merged into it, and the machine when it has one — one skip over the actor index a name, to
 * {@link ACTORS_PER_BODY} a body. Links written before they carried an actor
 * (`auditLinks:backfillActors`) aren't in the index, so until the backfill runs the list is those
 * since. `capped` when a body or the chain ran past its bound.
 */
export const historyActors = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }) => {
    await requireCapability(ctx, 'audit.read');
    const body = await bodyOrThrow(ctx, waterBodyId);
    const absorbed = await absorbedInto(ctx, body._id);
    let capped = absorbed.truncated || absorbed.ids.length > ACTORS_ABSORBED;
    const found = new Set<string>();
    for (const id of [body._id, ...absorbed.ids.slice(0, ACTORS_ABSORBED)]) {
      // Every actor sorts past the empty string, and a link with none (`undefined`) before it.
      let after = '' as Id<'profiles'> | typeof MACHINE_ACTOR;
      // One skip past the last name kept: a body with exactly the most names is not cut short.
      for (let i = 0; i <= ACTORS_PER_BODY; i++) {
        const link = await ctx.db
          .query('auditBodyLinks')
          .withIndex('by_body_actor_time', (q) => q.eq('waterBodyId', id).gt('actor', after))
          .first();
        if (link?.actor === undefined) break;
        if (i === ACTORS_PER_BODY) {
          capped = true;
          break;
        }
        found.add(link.actor);
        after = link.actor;
      }
    }
    // Each person once, bounded in bytes: a person past the read limit is left out (`capped`).
    const ids = [...found].filter((id): id is Id<'profiles'> => id !== MACHINE_ACTOR);
    const read = await readInWaves(ctx, ids, (id) => personOf(ctx, id));
    const people: NonNullable<PersonView>[] = [];
    for (const person of read) {
      if (person === undefined) capped = true;
      else if (person !== null) people.push(person);
    }
    people.sort((a, b) => a.displayName.localeCompare(b.displayName));
    return { people, machine: found.has(MACHINE_ACTOR), capped };
  },
});

// ── Places ───────────────────────────────────────────────────────────────────────────────────

/**
 * **The places a body lies in** — every loaded town holding at least 25 m of its shoreline
 * (the one holding the most shore first), their counties and states (D266), stored at the write
 * (`lib/bodyGeo.ts`). `null` until they are computed by today's rule; computed and in no town, empty
 * lists with `computedAt`.
 */
export const places = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }) => {
    await requireCapability(ctx, 'body.read');
    const geo = placesOf(await geoFactsOf(ctx, (await bodyOrThrow(ctx, waterBodyId))._id));
    if (geo === null) return null;
    return {
      // One per boundary, as `townName` shows it (B01-3l).
      towns: townNamesOf(geo) ?? [],
      /** `towns`, each with its state (B01-3c). */
      townsWithState: townsWithStateOf(geo) ?? [],
      counties: geo.counties ?? [],
      states: geo.states ?? [],
      /** The towns a moderator holds the body in (B01-3g), from the facts' `pinnedTowns`. */
      pinned: (geo.pinnedTowns ?? []).map((p) => ({ name: townName(p), state: p.state })),
      /** Pinned boundary keys that name no loaded town now — to show, never to drop. */
      pinnedMissing: geo.pinnedMissing ?? [],
      computedAt: geo.computedAt as number,
    };
  },
});

/**
 * **Who made each landmark, and when** — `createdAt`, the moderator who placed it (`null` for a
 * catalog's or the corpus's), its source, and when a person last edited or moved it. Removed
 * landmarks included, newest removals capped as the editor reads them.
 */
export const landmarkProvenance = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId: requested }) => {
    await requireCapability(ctx, 'body.read');
    // A merged-away id reads its survivor's, as `waterBodies.get` follows it.
    const waterBodyId = await currentId(ctx, requested);
    if (waterBodyId === null) return [];
    const rows = await landmarksForBody(ctx, waterBodyId);
    const people = new Map<Id<'profiles'>, PersonView>();
    const out = [];
    for (const l of rows) {
      let createdBy: PersonView = null;
      if (l.createdByUserId !== undefined) {
        if (!people.has(l.createdByUserId)) {
          people.set(l.createdByUserId, await personOf(ctx, l.createdByUserId));
        }
        createdBy = people.get(l.createdByUserId) ?? null;
      }
      out.push({
        landmarkId: l._id,
        source: l.source,
        createdAt: l.createdAt,
        createdBy,
        moderatorEditedAt: l.moderatorEditedAt ?? null,
        movedAt: l.movedAt ?? null,
      });
    }
    return out;
  },
});

/**
 * **Who asked for each open landmark** (`name_landmark` requests on the body): the requester as the
 * Inbox names them — `null` for an account since erased. Gated on `inbox.read`, the line that sees
 * the requests themselves.
 */
export const landmarkProposers = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId: requested }) => {
    await requireCapability(ctx, 'inbox.read');
    // A merged-away id reads its survivor's, as `waterBodies.get` follows it.
    const waterBodyId = await currentId(ctx, requested);
    if (waterBodyId === null) return [];
    const open = await ctx.db
      .query('waterBodyRequests')
      .withIndex('by_water_body', (q) =>
        q.eq('waterBodyId', waterBodyId).eq('kind', 'name_landmark').eq('status', 'open'),
      )
      // The requests `corpusRequests.openLandmarkRequestsForBody` lists — the same range, order and
      // cap (it reads one more only to say `more`) — so every proposal the tab shows has its proposer.
      .take(QUEUE_CAP);
    const out = [];
    for (const r of open) {
      out.push({
        requestId: r._id,
        requester: await personOf(ctx, r.requesterId),
        createdAt: r.createdAt,
      });
    }
    return out;
  },
});

// ── Hazards' winters ─────────────────────────────────────────────────────────────────────────

/** The most hazards one winter's strip reads. */
const DAILY_HAZARD_CAP = 500;
const DAY_MS = 86_400_000;

/**
 * A season's span as the hazard reads cover it: 1 July to the next 1 July — the span the Hazards tab's
 * list (`hazards.listForBody`) covers, so the strip and the list count the same hazards.
 */
export function winterWindow(season: Season): { start: number; end: number } {
  return { start: seasonStartMs(season), end: seasonEndMs(season) };
}

/** A calendar day's key from an instant (core's `dayKeyIn`): UTC days unless a reader's zone. */
type DayKeyOf = (ms: number) => number;
const UTC_DAY: DayKeyOf = (ms) => Math.floor(ms / DAY_MS) * DAY_MS;

/**
 * A day key held inside a season's days: 1 July to 30 June, named calendar days. A reader west of
 * Greenwich has the season's first UTC hours on 30 June and one east the last on 1 July; those
 * count on the season's own first or last day, so a hazard the read holds never falls off the strip.
 */
function inSeason(key: number, window: { start: number; end: number }): number {
  return Math.min(Math.max(key, window.start), window.end - DAY_MS);
}

/**
 * The days a span covers inside a window, as their keys (each day's UTC midnight: a UTC day, or a
 * reader's calendar day with `keyOf`). A span from `from` to `to` (exclusive) counts on every day it
 * overlaps; a reader's 23- or 25-hour day is one key, counted once.
 */
export function daysCovered(
  from: number,
  to: number,
  window: { start: number; end: number },
  keyOf: DayKeyOf = UTC_DAY,
) {
  const first = Math.max(from, window.start);
  const last = Math.min(to, window.end);
  if (last <= first) return [];
  return dayRange(inSeason(keyOf(first), window), inSeason(keyOf(last - 1), window));
}

/** The day keys from `first` through `last`, a day apart. */
function dayRange(first: number, last: number): number[] {
  const out: number[] = [];
  for (let d = first; d <= last; d += DAY_MS) out.push(d);
  return out;
}

/**
 * The days from an instant's through the day `lastKey` names (inclusive), inside the season: the
 * days a hazard counts on from its first report. None when the first report is past `lastKey`; a
 * `lastKey` before the season (a reader's 30 June in its first UTC hours) is its first day.
 */
function daysFrom(
  from: number,
  lastKey: number,
  window: { start: number; end: number },
  keyOf: DayKeyOf,
): number[] {
  if (from >= window.end) return [];
  const first = inSeason(keyOf(Math.max(from, window.start)), window);
  return dayRange(first, inSeason(lastKey, window));
}

/**
 * **Still on the lake, by its record**: anything but a recorded archive. Only `archived` — the
 * community's vote or a merge, stored — says a hazard stopped being active; a status this read
 * doesn't know reads as still there, never as gone (D3: the conservative answer shows more hazard).
 */
export function stillOnLake(status: string): boolean {
  return status !== 'archived';
}

/** The fields of a hazard the day-by-day read weighs. */
export type HazardForDays = Pick<
  Doc<'hazards'>,
  'type' | 'status' | 'firstReportedAt' | 'lastConfirmedAt' | 'leftLakeAt'
>;

/** How one hazard counts on a season's days: its listed facts, and each day it counts on. */
export type HazardDays = {
  firstReportedDay: number;
  /** The day it left the lake is stored (or, for a crossing, its expiry has passed). */
  endRecorded: boolean;
  endDay: number | null;
  /**
   * **Still active now, by its record** (B01-3n): for a hazard, its status is anything but a recorded
   * archive ({@link stillOnLake}); for a crossing, live (active and not yet expired). `false` is a
   * stored fact, never an inference from a day's counts.
   */
  active: boolean;
  passage: boolean;
  /** Each day it counts on, and as what: established, unknown (may have been), or a live crossing. */
  days: { at: number; as: 'count' | 'unknown' | 'crossings' }[];
  /** An archived hazard with no recorded end — one of `unknownEnds`. */
  unknownEnd: boolean;
};

/**
 * **One hazard on a season's days** — the rule `dailyHazards` applies to each, pure so it can be
 * property-tested. `lastDay` is the end of the caller's day (never past the season), and its days
 * are UTC days, or the reader's with `keyOf` (core's `dayKeyIn`).
 *
 * - A hazard still active counts as established every day from its first report through today.
 * - One whose end is recorded (`leftLakeAt` on an archived pin) counts through the day it left.
 * - One archived with no recorded end counts its first day, and **every day after is unknown** —
 *   never absent, never clear.
 * - A reported crossing is never a hazard (D64): it counts only as a live crossing, from its first
 *   report until its expiry or its recorded leaving.
 */
export function hazardDays(
  h: HazardForDays,
  window: { start: number; end: number },
  lastDay: number,
  now: number,
  keyOf: DayKeyOf = UTC_DAY,
): HazardDays {
  const firstDay = inSeason(keyOf(h.firstReportedAt), window);
  // The caller's last day, and the days from the first report through a day, by key: a recorded
  // end counts through the day it falls on, never past the caller's day. A caller whose day is
  // still 30 June (west of Greenwich, in the season's first UTC hours) counts on its 1 July.
  const lastKey = keyOf(lastDay - 1);
  const through = (endDay: number | null) =>
    daysFrom(
      h.firstReportedAt,
      endDay === null ? lastKey : Math.min(endDay, lastKey),
      window,
      keyOf,
    );
  if (isPassageMarker(h.type)) {
    // A passage marker says someone got across a ridge there. It never enters a day's hazard count
    // or its unknowns; it is counted on its own, for the days it was live — from its first report
    // until its expiry (the last confirmation plus `PASSAGE_EXPIRY_H`, applied at read for skaters)
    // or its recorded leaving, whichever came first, never past the caller's day. A count of
    // crossings is only that: no day reads safer for one.
    const ends = Math.min(
      h.lastConfirmedAt + hoursToMs(PASSAGE_EXPIRY_H),
      h.leftLakeAt ?? Number.POSITIVE_INFINITY,
    );
    const ended = ends <= now;
    const endDay = ended ? keyOf(ends) : null;
    return {
      firstReportedDay: firstDay,
      endRecorded: ended,
      endDay,
      active: stillOnLake(h.status) && !ended,
      passage: true,
      days: through(endDay).map((at) => ({ at, as: 'crossings' as const })),
      unknownEnd: false,
    };
  }
  const active = stillOnLake(h.status);
  // A recorded end counts through its day; a pin still active is on the lake today, whatever any
  // stamp says (an unmerge clears the merge's stamp, but an active pin never reads one).
  const endDay = !active && h.leftLakeAt !== undefined ? keyOf(h.leftLakeAt) : null;
  return {
    firstReportedDay: firstDay,
    endRecorded: endDay !== null,
    endDay,
    active,
    passage: false,
    days: through(active ? null : endDay).map((at) => ({
      at,
      as: active || endDay !== null || at === firstDay ? ('count' as const) : ('unknown' as const),
    })),
    unknownEnd: !active && endDay === null,
  };
}

/**
 * **How many hazards were on the lake each day of a season**, and when the season's watch opened.
 * Each day says two things:
 *
 * - `count` — hazards **established** on the lake that day: from the first report, through today
 *   for one still active, or through the day it left the lake for one whose leaving was recorded
 *   (`leftLakeAt`: the vote that archived it, or its merge into another) — and no further;
 * - `unknown` — archived hazards with no recorded end (every pin archived before the end was
 *   recorded): each day after the first report is unknown, never counted as clear.
 *
 * Days are the reader's calendar days in `timeZone` (an IANA name; UTC days when none is named, as
 * an older client reads them): each day's `at` is that date's UTC midnight, so a 23- or 25-hour day
 * is one day, and a day's hazards are cut from the same rows whatever the zone — the read, its index
 * range and its cap are the same in every zone. The season's days are 1 July to 30 June, named; a
 * reader's first or last few hours of the season's UTC span count on its first or last day. Days run
 * through the end of the caller's day (never past it, never past the season). `hazards`
 * lists each counted hazard's first-report day, whether its end is recorded (with its end day) and
 * whether it is still active by its record (`active`, B01-3n — so the strip marks an archived hazard
 * on its first-report day from the stored fact, not from the next day's unknown part), so the tab
 * can mark first reports without another read, and each one's `type` (`passage: true` for a
 * reported crossing). **A reported crossing is not counted as a hazard** (D64: it is a passage marker,
 * a report that someone crossed there): each day's `crossings` counts the crossings live that day,
 * from first report until expiry or recorded leaving. A crossing never makes a day read safer or
 * more dangerous; it is its own mark. `unknownEnds` counts the archived hazards
 * with no recorded end. Hidden and merged-away pins are not counted. Bounded at
 * {@link DAILY_HAZARD_CAP}; `capped` past it. `watchOpensOn` is the season record's opening day.
 */
export const dailyHazards = query({
  args: {
    waterBodyId: v.id('waterBodies'),
    season: v.optional(v.number()),
    now: v.optional(v.number()),
    ...readerZoneArg,
  },
  handler: async (ctx, args) => {
    await requireCapability(ctx, 'body.read');
    const zone = readerZone(args.timeZone);
    // A merged-away id reads its survivor's hazards, as `waterBodies.get` follows it.
    const waterBodyId = await currentId(ctx, args.waterBodyId);
    // The caller's day, held near the server's; a season outside the browsable range is this one.
    const now = callerNow(args.now, Date.now(), DAY_MS);
    const season = resolveSeason(args.season, currentSeason(now));
    const window = winterWindow(season);
    // Through the end of the caller's day in their zone, never past the season.
    const keyOf = dayKeyIn(zone);
    const lastDay = Math.min(dayKeyStart(keyOf(now) + DAY_MS, zone), window.end);
    const hazards = await ctx.db
      .query('hazards')
      .withIndex('by_water_body_first_reported', (q) =>
        q
          .eq('waterBodyId', waterBodyId ?? args.waterBodyId)
          .gte('firstReportedAt', window.start)
          .lt('firstReportedAt', window.end),
      )
      .take(DAILY_HAZARD_CAP + 1);
    const days = new Map<number, { count: number; unknown: number; crossings: number }>();
    const bump = (day: number, field: 'count' | 'unknown' | 'crossings') => {
      const d = days.get(day) ?? { count: 0, unknown: 0, crossings: 0 };
      d[field]++;
      days.set(day, d);
    };
    let unknownEnds = 0;
    const listed: ({
      hazardId: Id<'hazards'>;
      type: Doc<'hazards'>['type'];
    } & Omit<HazardDays, 'days' | 'unknownEnd'>)[] = [];
    for (const h of hazards.slice(0, DAILY_HAZARD_CAP)) {
      if (h.moderationStatus !== 'visible' || h.mergedIntoHazardId !== undefined) continue;
      const { days: on, unknownEnd, ...facts } = hazardDays(h, window, lastDay, now, keyOf);
      if (unknownEnd) unknownEnds++;
      listed.push({ hazardId: h._id, type: h.type, ...facts });
      for (const day of on) bump(day.at, day.as);
    }
    const record = await ctx.db
      .query('imageryIngestSeasons')
      .withIndex('by_season', (q) => q.eq('season', archiveSeasonLabel(season)))
      .first();
    const opens = record?.opensOn;
    return {
      season,
      days: [...days.entries()]
        .sort(([a], [b]) => a - b)
        .map(([at, d]) => ({ at, count: d.count, unknown: d.unknown, crossings: d.crossings })),
      unknownEnds,
      hazards: listed,
      capped: hazards.length > DAILY_HAZARD_CAP,
      watchOpensOn: opens === undefined ? null : Date.parse(`${opens}T00:00:00Z`),
    };
  },
});

// ── A body the normal reads cannot serve ─────────────────────────────────────────────────────

/** Visible reports a removed body's facts count at most (newest first); past it, `capped`. */
export const REMOVED_REPORT_CAP = 200;
/** Reports, visible or hidden, that count scans at most. */
export const REMOVED_REPORT_SCAN = 1_000;

/**
 * **A removed or rejected body's row and facts** (B01-3c) — what the list's preview and the Body
 * console's *This body has been removed* page draw, since `waterBodies.get` serves only
 * `{ available: false }` for one. The same capability as the list (`body.read`).
 *
 * - `name`, `bodyClass`, `states`, `areaSqM` — from what is stored on the body;
 * - `standing` — the library's standing (`rejected`, `removed`, or any other, for a body that is
 *   served normally: this read then still answers, and `left` is `null`);
 * - `left` — when it left, why, and who decided, from the audit row its standing names: the newest
 *   `remove` for a removed body, the newest `reject_waterbody` for a rejected one (`removalReason`
 *   from a removal's record; `reason` is the row's text; `note` the remover's own words, when given);
 * - `towns` — with their states, when computed (`null` until then);
 * - `reports` — visible reports, newest first, counted to {@link REMOVED_REPORT_CAP} (`capped`).
 *
 * A merged-away id reads its survivor's, as every body read does. `null` for no body.
 */
export const removedFacts = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId: requested }) => {
    await requireCapability(ctx, 'body.read');
    const body = await resolveSurvivor(ctx, requested);
    if (!body) return null;
    const standing = libraryStandingOf(body);
    const left =
      standing === 'removed' || standing === 'rejected'
        ? await leftRow(ctx, body._id, standing)
        : null;
    // Visible reports, counted to the cap — hidden ones never use it up (Greptile on #122). The scan
    // is bounded by rows read, not matches: a body with more hidden reports than that reads `capped`.
    const visible = await ctx.db
      .query('reports')
      .withIndex('by_water_body_skate_end_time', (q) => q.eq('waterBodyId', body._id))
      .order('desc')
      .filter((q) => q.eq(q.field('moderationStatus'), 'visible'))
      .paginate({
        cursor: null,
        numItems: REMOVED_REPORT_CAP + 1,
        maximumRowsRead: REMOVED_REPORT_SCAN,
      });
    const geo = await geoFactsOf(ctx, body._id);
    return {
      id: body._id,
      name: body.name,
      bodyClass: body.type,
      states: body.states ?? [],
      areaSqM: body.surfaceAreaSqM ?? null,
      standing,
      left:
        left === null
          ? null
          : {
              action: left.action as 'remove' | 'reject_waterbody',
              at: left.createdAt,
              reason: left.reason,
              removalReason:
                standing === 'removed' && body.removalReason !== undefined
                  ? body.removalReason
                  : null,
              note: noteOf(left),
              // `reason` is a person's own words, whole — a restore's undo, which carries its
              // person's reason and no note — never the composed removal sentence.
              reasonIsOwn:
                (left.metadata as { reasonIsOwn?: unknown } | undefined)?.reasonIsOwn === true,
              by: await personOf(ctx, left.actorId),
            },
      towns: townsWithStateOf(placesOf(geo)),
      reports: {
        count: Math.min(visible.page.length, REMOVED_REPORT_CAP),
        // More visible reports than the cap, or the scan stopped before the body's last report.
        capped: visible.page.length > REMOVED_REPORT_CAP || !visible.isDone,
      },
    };
  },
});

/** A removal's note, as its audit row keeps it in the metadata (`waterBodies.remove`); else `null`. */
function noteOf(row: Doc<'moderationActions'>): string | null {
  const note = (row.metadata as { note?: unknown } | undefined)?.note;
  return typeof note === 'string' ? note : null;
}

/**
 * The audit row of the leaving the body's standing says — its newest `remove` for a removed body, its
 * newest `reject_waterbody` for a rejected one — one indexed read. Chosen by the standing, never the
 * newer of the two: a rejected body removed later still reads as rejected (`standingOf` ranks the
 * rejection first), and its page must not pair that with the removal's row.
 */
async function leftRow(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
  standing: 'removed' | 'rejected',
): Promise<Doc<'moderationActions'> | null> {
  const action = standing === 'removed' ? 'remove' : 'reject_waterbody';
  return ctx.db
    .query('moderationActions')
    .withIndex('by_target_action', (q) =>
      q.eq('targetType', 'waterbody').eq('targetId', waterBodyId).eq('action', action),
    )
    .order('desc')
    .first();
}

// ── Town lines ───────────────────────────────────────────────────────────────────────────────

/** Towns whose lines one read returns at most (a body lies in a few; Lake Champlain in 40 on dev, D266). */
export const TOWN_LINES_MAX = 48;

/**
 * **The Names map's town lines** (B01-3c) — each town the body lies in, with its state and its
 * boundary's outline as stored at the boundary's import (`adminAreaOutlines`, at most 96 points), so
 * the read is one small row per town, never a boundary's polygon. `ring: null` for a town whose
 * outline isn't stored yet (`adminAreas:backfillOutlines`) or on facts computed before towns carried
 * their boundary (the drift repair recomputes those). At most {@link TOWN_LINES_MAX} towns (`capped`
 * past it). `null` until the body's places are computed.
 */
export const townLines = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }) => {
    await requireCapability(ctx, 'body.read');
    const geo = placesOf(await geoFactsOf(ctx, (await bodyOrThrow(ctx, waterBodyId))._id));
    if (geo === null) return null;
    // Each town beside its boundary — the same rows, in the same order, `townsWithStateOf` lists.
    const towns = townRowsOf(geo) ?? [];
    const out: { name: string; state: string | null; ring: number[][] | null }[] = [];
    for (const { name, state, id: areaId } of towns.slice(0, TOWN_LINES_MAX)) {
      const outline =
        areaId === null
          ? null
          : await ctx.db
              .query('adminAreaOutlines')
              .withIndex('by_area', (q) => q.eq('adminAreaId', areaId))
              .first();
      out.push({ name, state, ring: outline?.ring ?? null });
    }
    return {
      towns: out,
      capped: towns.length > TOWN_LINES_MAX,
      computedAt: geo.computedAt as number,
    };
  },
});

// ── Identity: what the Names tab shows beside the name ──────────────────────────────────────

/**
 * **A body's class claims and a moderator's identity facts** (B01-3d) — what the Names tab shows
 * beside the name: each catalog's class claim (`null`, *not recorded*, for a body imported before the
 * import stored them — no backfill can recover them), the moderator's class (`null` when none), the
 * class a clear would put back, and the moderator's own aliases. A merged-away id reads its survivor's.
 */
export const identity = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }) => {
    await requireCapability(ctx, 'body.read');
    const body = await bodyOrThrow(ctx, waterBodyId);
    return {
      bodyClass: body.type,
      classClaims: body.classClaims ?? null,
      moderatorClass: body.moderatorClass ?? null,
      // The class a clear puts back (`setClass`'s `baseClass`), so the tab can show a clear at once:
      // the record's own class with no moderator's; `null` when a moderator's class predates the
      // kept one (the clear then reads it from history, and the tab waits for the answer).
      baseClass: body.moderatorClass === undefined ? body.type : (body.baseClass ?? null),
      moderatorAliases: body.moderatorAliases ?? [],
      // While the campaign queues the body as contested (`class-dissent`, D330), the refusals behind
      // it, each with its basis: the Names tab's one line for a question no lane lists. `null` when
      // the body isn't contested; `[]` when it is and no refusal is stored (loaded before B01-7a).
      classDissent: (body.reviewReasons ?? []).includes('class-dissent')
        ? (body.classRefusals ?? []).map((r) => ({
            source: r.source,
            token: r.token,
            ...(r.basis !== undefined ? { basis: r.basis } : {}),
            ...(r.word !== undefined ? { word: r.word } : {}),
          }))
        : null,
    };
  },
});

// ── Depth choices: what the Water tab offers ────────────────────────────────────────────────

/**
 * **A body's depth choices, per measure** (B01-3d) — every source's value the depth ladder kept
 * (best-ranked first), which one is in use, whether a moderator chose it, and an operator's typed
 * value when one holds the measure (no source can be chosen over it). The same list
 * `chooseDepthSource` accepts (`depthChoicesOf`). A merged-away id reads its survivor's.
 */
export const depthChoices = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }) => {
    await requireCapability(ctx, 'body.read');
    const body = await bodyOrThrow(ctx, waterBodyId);
    const side = (measure: 'mean' | 'max') => {
      const source = measure === 'mean' ? body.meanDepthSource : body.maxDepthSource;
      const value = measure === 'mean' ? body.meanDepthM : body.maxDepthM;
      return {
        choices: depthChoicesOf(body, measure).map((c) => ({
          ...c,
          inUse: c.source === source && c.valueM === value,
        })),
        chosen: body.depthChoice?.[measure] ?? null,
        operatorValueM: source === 'operator' ? (value ?? null) : null,
      };
    };
    return { mean: side('mean'), max: side('max'), recorded: body.depthCandidates !== undefined };
  },
});

// ── Merge into another body (B01-5d) ─────────────────────────────────────────────────────────────

/** Rows of one kind that stay on the loser a preview counts — past it the count is a floor, flagged. */
export const STAYS_BEHIND_CAP = 200;

/**
 * What the Shape tab's *Merge into another body* shows before the merge runs: the refusal the write
 * would give, or what would move.
 */
export type MergePreview =
  /** Refused before anything is counted: the write's sentence, word for word, and its code. */
  | { ok: false; refusal: string; code: MergeRefusalCode }
  | {
      ok: true;
      survivor: BodyRefView;
      loser: BodyRefView;
      /** Rows that move, by kind, each `{ count, capped }` (a floor once the read stopped). */
      moves: Record<MergeMoveKind, MergeCount>;
      /**
       * The loser's favorites dropped because their owner already favorited the survivor. Counted
       * whenever the favorites were (`moves.favorites` not capped) — then exact; else not counted:
       * `{ count: 0, capped: true }`, a floor, never a zero passed off as exact.
       */
      favoritesDeduped: MergeCount;
      /**
       * The loser's bays the merge would delist for a name a survivor bay already has: every one when
       * the loser's bays were all counted (`moves.subAreas` not capped); else not read — `capped`.
       */
      baysClashing: { names: string[]; capped: boolean };
      /**
       * The union of the moderators' lists, against their caps — exact always: read from the two
       * bodies' own lists, each bounded at its writer by its cap, with no read that can cut it.
       */
      lists: {
        pins: number;
        aliases: number;
        links: number;
        caps: { pins: number; aliases: number; links: number };
      };
      /**
       * What stays on the loser (B01-5d fork 2's remainder), each counted to `STAYS_BEHIND_CAP`:
       * `capped` when a row past the cap was there, so the count is a floor ("200 or more").
       */
      staysBehind: { accessAlerts: MergeCount; parkingLots: MergeCount };
      /** Past one transaction's budget (or an ask group past its cap): the merge would be refused. */
      tooBig: boolean;
      /**
       * `null` when the merge would run; else the write's own sentence (`MERGE_TOO_BIG`) and code
       * (`tooBig`) — the only refusal that comes with counts, since it is the counts that refuse.
       */
      refusal: string | null;
      code: 'tooBig' | null;
    };

/**
 * **What merging `loserId` into `survivorId` would do** (B01-5d, the Shape tab's preview). The
 * refusal is the write's own rule (`mergePairRefusal`: the same body, either merged, the viewer's own
 * drawing, the lists' union over a cap), and the counts and *too big* are the write's own check
 * (`lib/mergeLoad`'s `mergeLoadOf`, which `merge` asks before it writes) — never a second estimate.
 * Favorites a person already holds on the survivor are counted apart (dropped, not moved), as are
 * flags whose flagger already flagged the survivor (they stay). Bounded: the load stops at the
 * transaction's budget, and each follow-up read runs only over a kind the load counted whole. Every
 * number a bound can cut carries `capped`; `lists` has no bound to cut it.
 */
export const mergePreview = query({
  args: { loserId: v.id('waterBodies'), survivorId: v.id('waterBodies') },
  handler: async (ctx, { loserId, survivorId }): Promise<MergePreview> => {
    // A read, gated as the console's reads are; the merge's own capability is the first refusal, in
    // its words, so the preview never offers a merge its write refuses (D217).
    const viewer = await requireCapability(ctx, 'body.read');
    const noRight = capabilityRefusal(viewer, 'corpus.duplicates');
    if (noRight !== null) return { ok: false, refusal: noRight, code: 'capability' };
    if (loserId === survivorId) return { ok: false, refusal: MERGE_SELF_REFUSAL, code: 'sameBody' };
    const loser = await ctx.db.get(loserId);
    const survivor = await ctx.db.get(survivorId);
    const survivorRef = bodyRef(survivor);
    const loserRef = bodyRef(loser);
    if (!loser || !survivor || !survivorRef || !loserRef) {
      return { ok: false, refusal: MERGE_GONE_REFUSAL, code: 'gone' };
    }
    const refused = mergePairRefusal(survivor, loser, viewer._id);
    if (refused !== null) return { ok: false, ...refused };

    const load = await mergeLoadOf(ctx, loser, survivor);
    const moves = Object.fromEntries(
      MERGE_MOVE_KINDS.map((k) => [k, { ...load.moves[k] }]),
    ) as Record<MergeMoveKind, MergeCount>;
    // Each split as the merge splits it — by the merge's own functions over the merge's own reads
    // (`favoriteTwinOn`, `flaggedOnSurvivor`, `bayClashes`), so the two can't differ in verdict or
    // cost. Only over a kind the load counted whole: each read is then a point read a row the load
    // just charged (a favorite's twin, a flagger's flag per open status — never a scan of the
    // survivor's rows), or, for the bays, the two ranges the load charged whole — read only when the
    // load finished, since the survivor's bays are counted after the loser's. A kind it stopped short
    // of is said to be cut, not zeroed.
    const favoritesDeduped: MergeCount = { count: 0, capped: moves.favorites.capped };
    if (!moves.favorites.capped) {
      for await (const fav of ctx.db
        .query('waterBodyFavorites')
        .withIndex('by_water_body', (q) => q.eq('waterBodyId', loserId))) {
        if (await favoriteTwinOn(ctx, fav, survivorId)) favoritesDeduped.count++;
      }
      moves.favorites.count -= favoritesDeduped.count;
    }
    if (!moves.flags.capped) {
      let flagsLeft = 0;
      for (const status of OPEN_FLAG_STATUSES) {
        for await (const f of ctx.db
          .query('contentFlags')
          .withIndex('by_target_status_reason', (q) =>
            q.eq('targetType', 'waterbody').eq('targetId', loserId).eq('status', status),
          )) {
          if (await flaggedOnSurvivor(ctx, survivorId, f.flaggerId)) flagsLeft++;
        }
      }
      moves.flags.count -= flagsLeft;
    }
    const baysCounted = !moves.subAreas.capped && !load.tooBig;
    const baysClashing = { names: [] as string[], capped: !baysCounted };
    if (baysCounted) {
      const loserBays = await subAreasForBody(ctx, loserId);
      const clashes = bayClashes(await subAreasForBody(ctx, survivorId), loserBays);
      baysClashing.names = loserBays.filter((b) => clashes.has(b._id)).map((b) => b.name);
    }
    const lists = mergedModeratorLists(survivor, [loser]);
    const alerts = await ctx.db
      .query('accessAlerts')
      .withIndex('by_water_body_status_kind_expires_at', (q) => q.eq('waterBodyId', loserId))
      .take(STAYS_BEHIND_CAP + 1);
    const lots = await ctx.db
      .query('parkingAreaBodies')
      .withIndex('by_water_body', (q) => q.eq('waterBodyId', loserId))
      .take(STAYS_BEHIND_CAP + 1);
    // One row past the cap says there are more: the count stops at the cap and says it's a floor.
    const upTo = (rows: unknown[]): MergeCount => ({
      count: Math.min(rows.length, STAYS_BEHIND_CAP),
      capped: rows.length > STAYS_BEHIND_CAP,
    });
    return {
      ok: true,
      survivor: survivorRef,
      loser: loserRef,
      moves,
      favoritesDeduped,
      baysClashing,
      lists: {
        pins: lists.pins.length,
        aliases: lists.aliases.length,
        links: lists.links.length,
        caps: {
          pins: MAX_MODERATOR_TOWNS,
          aliases: MAX_MODERATOR_ALIASES,
          links: MAX_REFERENCE_LINKS,
        },
      },
      staysBehind: { accessAlerts: upTo(alerts), parkingLots: upTo(lots) },
      tooBig: load.tooBig,
      refusal: load.tooBig ? MERGE_TOO_BIG : null,
      code: load.tooBig ? 'tooBig' : null,
    };
  },
});
