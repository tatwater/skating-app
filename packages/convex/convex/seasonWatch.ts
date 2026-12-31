/**
 * The season watch's settings, its stored observations and the admin page's reads and writes (A06i,
 * D213). The daily decision itself stays in `imageryIngest.maybeCheckSeasonOpen`; this module is what
 * it reads its knobs from and writes its measurements to, and what `/admin/seasons` drives.
 *
 * ## Settings are versions, not a row that changes
 *
 * Every save inserts a new `seasonWatchSettings` version; the highest is current. A season row copies
 * the version that opened it, so tightening a threshold in January cannot rewrite why October's watch
 * began. With no version at all, {@link ensureSettings} seeds version 1 from the defaults, resolving
 * the roster by name and state exactly as the watcher did before A06i.
 *
 * ## ⚠ Air temperature, never ice (D3)
 *
 * Nothing here — no field, label or preview — may say a lake froze. A sentinel crossing a line is a
 * summit having a cold night. The field dates an admin enters are when people skated, recorded so the
 * preview can be compared against them, and they never leave `/admin`.
 */

import {
  addDaysIso,
  archiveSeasonAt,
  archiveSeasonLabel,
  callerNow,
  type DailyLow,
  DEFAULT_SEASON_WATCH_SETTINGS,
  dailyLowsFromOpenMeteo,
  daysBetween,
  EARLIEST_START_MONTH_DAY,
  expandLows,
  MAX_ROSTER_SITES,
  MAX_SAMPLE_SITES,
  mergeLows,
  resolveSeason,
  type SeasonWatchSettings,
  seasonFloorDate,
  seasonOf,
  seasonRecordSpan,
  seasonStartYear,
  skatedByItsEvidence,
  validateSeasonWatchSettings,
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
import { hasCapability, requireCapability, requireHeld } from './lib/auth';
import { resolveSurvivor } from './lib/bodies';
import { busyUntil, setBusyUntil } from './lib/dailyThrottle';
import { isListed } from './lib/listing';
import { OpenMeteoPacer } from './lib/openMeteo';
import { fetchHourlyRows, openMeteoMeter } from './lib/openMeteoHourly';
import { newYorkDate } from './lib/seasonWatchEmails';
import {
  rosterSite as rosterSiteValidator,
  seasonWatchSettings as settingsValidator,
} from './lib/seasonWatchValidators';
import { literals } from './lib/validators';

/**
 * A body the watcher always samples, found by name rather than by a hardcoded coordinate or a row
 * id — a coordinate drifts from the row and an id is minted per deployment, but the name is what
 * the community calls the place. `state` is part of the key because a name alone is not one:
 * the corpus holds eight bodies called Eagle Lake, and only the one on Mt Lafayette is a sentinel.
 *
 * Since A06i these seed version 1 of the settings, which then hold ids; an admin edits the roster on
 * `/admin/seasons`. Matched against the row's displayed `name` **and every `nameClaims` value**, so a
 * moderator picking another publisher's spelling does not silently drop a sentinel.
 */
export interface RosterEntry {
  name: string;
  state: string;
}

/**
 * §3.3's summit triggers — the first cold nights in the region. Any one of them firing opens the
 * watch (`ingestWindow`'s OR rule reads every `sentinel: true` site). Three rather than one since
 * 2026-09-21: a group leader's seasonal journal opens the season on Lakes of the Clouds *and* Eagle
 * Lake on the same October day, with Kinsman Pond a week behind — and a single named row is one
 * rename, merge or purge away from leaving the gate with no sentinel at all.
 */
export const SENTINELS: readonly RosterEntry[] = [
  { name: 'Upper Lake of the Clouds', state: 'NH' }, // 1,531 m, Mt Washington
  { name: 'Eagle Lake', state: 'NH' }, // 1,264 m, below Greenleaf Hut on Mt Lafayette
  { name: 'Kinsman Pond', state: 'NH' }, // 1,134 m, Kinsman Ridge
];

/**
 * Ordinary sites that ride along regardless of boost rank — Low Plains (Elkins), the same journal's
 * valley season opener. Not a sentinel: a valley pond freezing alone should not open a region's
 * season, which is the corpus rule's job.
 */
export const PINNED_SITES: readonly RosterEntry[] = [{ name: 'Low Plains', state: 'NH' }];

/** Search hits looked through for a roster entry's exact name ("Eagle Lake" has eight). */
const ROSTER_SEARCH_TAKE = 50;

/** The most boost-ordered rows the sample walk reads to find `sampleSize` listed ones. */
const SAMPLE_SCAN_CAP = 200;

/** The history fill's busy mark (one fill at a time), and the re-plan a fill asked for during one booked. */
const FILL_KEY = 'history-fill';
const REPLAN_KEY = 'history-fill-replan';

/** The first season the history fill reaches back to — the start of the imagery archive's reach. */
export const HISTORY_FIRST_SEASON_YEAR = 2016;

export interface RosterSite {
  waterBodyId: Id<'waterBodies'>;
  name: string;
  state?: string;
}

export interface WatchConfig {
  version: number;
  settings: SeasonWatchSettings;
  sentinels: RosterSite[];
  pinned: RosterSite[];
}

function rosterSite(b: Doc<'waterBodies'>, state?: string): RosterSite {
  const st = state ?? b.states?.[0];
  return { waterBodyId: b._id, name: b.name, ...(st ? { state: st } : {}) };
}

/**
 * Resolve a roster entry by exact name and state.
 *
 * ⚠ **A search hit is not a roster site until its name and state say so.** `withSearchIndex` ranks
 * by relevance and always answers if *anything* tokenises close enough, so `.take(1)` alone crowns
 * whichever lake scores highest on "lake" — and a valley lake freezing in November is a perfectly
 * plausible-looking `openedBy: ['sentinel']`. No match means no site; two matches (a duplicate the
 * dedup queue has not reached) mean none, since one pond must not vote twice. Listed rows only: a
 * merge tombstones the loser with its name intact.
 */
async function resolveByName(
  ctx: QueryCtx,
  entry: RosterEntry,
): Promise<Doc<'waterBodies'> | null> {
  const wanted = entry.name.toLowerCase();
  const exact = (
    await ctx.db
      .query('waterBodies')
      .withSearchIndex('search_name', (q) => q.search('searchText', entry.name))
      .take(ROSTER_SEARCH_TAKE)
  ).filter(
    (b) =>
      isListed(b) &&
      (b.states ?? []).includes(entry.state) &&
      [b.name, ...(b.nameClaims ?? []).map((c) => c.value)].some((n) => n.toLowerCase() === wanted),
  );
  return exact.length === 1 ? (exact[0] as Doc<'waterBodies'>) : null;
}

async function latestSettings(ctx: QueryCtx): Promise<Doc<'seasonWatchSettings'> | null> {
  return await ctx.db.query('seasonWatchSettings').withIndex('by_version').order('desc').first();
}

function configOf(row: Doc<'seasonWatchSettings'>): WatchConfig {
  return {
    version: row.version,
    settings: row.settings,
    sentinels: row.sentinels,
    pinned: row.pinned,
  };
}

/** The defaults, with the roster resolved by name — what version 1 is seeded from. */
async function defaultConfig(ctx: QueryCtx): Promise<Omit<WatchConfig, 'version'>> {
  const resolve = async (entries: readonly RosterEntry[]) =>
    (await Promise.all(entries.map(async (e) => ({ e, b: await resolveByName(ctx, e) }))))
      .filter((r): r is { e: RosterEntry; b: Doc<'waterBodies'> } => r.b !== null)
      .map((r) => rosterSite(r.b, r.e.state));
  return {
    settings: DEFAULT_SEASON_WATCH_SETTINGS,
    sentinels: await resolve(SENTINELS),
    pinned: await resolve(PINNED_SITES),
  };
}

/**
 * Stamp any season row opened before A06i — the legacy winter-2026-27 row — with what decided it.
 *
 * It was decided under the defaults D149 shipped with and the roster those names resolved to, which
 * is **version 0**: the settings before there were versions. Not version 1, which is whatever was
 * saved first — the defaults if `ensureSettings` seeded it, an admin's edit if they saved first — and
 * stamping that would rewrite why the season opened. Its opening email has already gone (as the old
 * "season has begun" message), so it is marked sent and the queue never re-sends it. Idempotent, and
 * run on every tick and every save, so the order those happen in after a deploy does not matter.
 */
async function stampLegacyRows(ctx: MutationCtx) {
  const legacy = (await ctx.db.query('imageryIngestSeasons').take(50)).filter(
    (r) => r.settingsVersion === undefined,
  );
  if (legacy.length === 0) return;
  const defaults = await defaultConfig(ctx);
  for (const row of legacy) {
    const sentOn = newYorkDate(row.detectedAt);
    await ctx.db.patch(row._id, {
      settingsVersion: 0,
      settings: defaults.settings,
      sentinels: defaults.sentinels,
      emailsSent: row.emailsSent ?? [{ kind: 'opened', sentOn, sentAt: row.detectedAt }],
      lastEmailOn: row.lastEmailOn ?? sentOn,
    });
  }
}

/** The current settings, seeding version 1 from the defaults on first use. */
export const ensureSettings = internalMutation({
  args: {},
  handler: async (ctx): Promise<WatchConfig> => {
    await stampLegacyRows(ctx);
    const row = await latestSettings(ctx);
    if (row) return configOf(row);
    const seeded = await defaultConfig(ctx);
    await ctx.db.insert('seasonWatchSettings', {
      version: 1,
      ...seeded,
      note: 'The defaults the watch shipped with (D149), seeded by A06i.',
      savedAt: Date.now(),
    });
    return { version: 1, ...seeded };
  },
});

/** The `i`th body by curated boost, most prominent first (`null` past the last). */
type BoostRanking = (i: number) => Promise<Doc<'waterBodies'> | null>;

/**
 * The bodies by curated boost, read lazily from one index scan and kept: two draws of the sample in
 * one transaction (a save comparing two versions, D426) read each body once, not twice.
 */
function boostRanking(ctx: QueryCtx): BoostRanking {
  const scan = ctx.db
    .query('waterBodies')
    .withIndex('by_curated_boost')
    .order('desc')
    [Symbol.asyncIterator]();
  const kept: Doc<'waterBodies'>[] = [];
  let ended = false;
  return async (i) => {
    while (kept.length <= i && !ended) {
      const next = await scan.next();
      if (next.done) ended = true;
      else kept.push(next.value);
    }
    return kept[i] ?? null;
  };
}

/**
 * The bodies to sample: the sentinels, the pinned sites, then the most prominent bodies we hold.
 *
 * ⚠ **Bounded reads, deliberately.** An even spatial stride over `waterBodies` is a full scan of
 * ~25,000 documents and exceeds the 16 MB read limit (measured 2026-08-25). One ordered index range
 * keeps this to a few dozen documents; `by_curated_boost` skews to popular northern lakes, so the
 * sample runs slightly cold and the gate opens a little early — the cheap direction to be wrong in.
 *
 * Roster ids follow merges to their survivor (D36) and must still be listed; a roster site that no
 * longer resolves is reported back as `missing`, with its role, rather than silently dropped.
 */
export async function sampleSites(
  ctx: QueryCtx,
  config: Pick<WatchConfig, 'sentinels' | 'pinned'> & { sampleSize: number },
  /** One {@link boostRanking} shared by several draws in a transaction, so each lake is read once. */
  ranking?: BoostRanking,
) {
  // ⚠ **A roster lake merged into another roster lake is reported**, not folded in: the survivor
  // already votes once, and folding would let a save drop the merged entry unseen. Entries that are
  // their own survivor claim their lake first, so it is the merged loser that is named, whichever
  // list each is in.
  const roster = [
    ...config.sentinels.map((site) => ({ site, role: 'sentinel' as const })),
    ...config.pinned.map((site) => ({ site, role: 'pinned' as const })),
  ];
  const resolved: {
    site: RosterSite;
    role: 'sentinel' | 'pinned';
    b: Doc<'waterBodies'> | null;
  }[] = [];
  for (const entry of roster) {
    const b = await resolveSurvivor(ctx, entry.site.waterBodyId);
    resolved.push({ ...entry, b: b && isListed(b) ? b : null });
  }
  // (An entry listed twice under its own id is the same lake twice, not a lost one: it folds, and
  // the save refuses duplicates anyway.)
  const claimed = new Set(
    resolved.filter((r) => r.b?._id === r.site.waterBodyId).map((r) => r.site.waterBodyId),
  );
  for (const r of resolved) {
    if (!r.b || r.b._id === r.site.waterBodyId) continue;
    if (claimed.has(r.b._id)) r.b = null;
    else claimed.add(r.b._id);
  }
  const ofRole = (role: 'sentinel' | 'pinned') => ({
    found: resolved.filter((r) => r.role === role && r.b).map((r) => r.b as Doc<'waterBodies'>),
    missing: resolved.filter((r) => r.role === role && !r.b).map((r) => r.site),
  });
  const sentinels = ofRole('sentinel');
  const pinned = ofRole('pinned');

  // ⚠ **Filter while reading, not after a fixed take** (Greptile, PR #74): every boosted tombstone
  // a fixed take spent would shrink the sample, and a shrinking sample is how one freezing pond comes
  // to clear `corpusFraction` alone. Roster rows are excluded — they are already in the output.
  const rosterIds = new Set([...sentinels.found, ...pinned.found].map((b) => b._id));
  const sample: Doc<'waterBodies'>[] = [];
  const read = ranking ?? boostRanking(ctx);
  for (let i = 0; i < SAMPLE_SCAN_CAP && sample.length < config.sampleSize; i++) {
    const b = await read(i);
    if (!b) break;
    if (isListed(b) && !rosterIds.has(b._id)) sample.push(b);
  }

  const sentinelIds = new Set(sentinels.found.map((b) => b._id));
  const pinnedIds = new Set(pinned.found.map((b) => b._id));
  const seen = new Set<string>();
  const sites: {
    siteId: Id<'waterBodies'>;
    role: 'sentinel' | 'pinned' | 'sample';
    sentinel: boolean;
    name: string;
    state?: string;
    lat: number;
    lng: number;
  }[] = [];
  for (const b of [...sentinels.found, ...pinned.found, ...sample]) {
    // `centroid` is required on every body, so there is always a point; `interiorPoint` is the better
    // one — `centroid` is Turf's pointOnFeature, which can land on the shoreline.
    const p = b.interiorPoint ?? b.centroid;
    if (seen.has(b._id)) continue;
    seen.add(b._id);
    const role = sentinelIds.has(b._id) ? 'sentinel' : pinnedIds.has(b._id) ? 'pinned' : 'sample';
    sites.push({
      siteId: b._id,
      role,
      sentinel: role === 'sentinel',
      name: b.name,
      ...(b.states?.[0] ? { state: b.states[0] } : {}),
      lat: p.lat,
      lng: p.lng,
    });
  }
  return {
    sites,
    missing: [
      ...sentinels.missing.map((m) => ({ ...m, role: 'sentinel' as const })),
      ...pinned.missing.map((m) => ({ ...m, role: 'pinned' as const })),
    ],
  };
}

export const gateSites = internalQuery({
  args: {
    sentinels: v.array(rosterSiteValidator),
    pinned: v.array(rosterSiteValidator),
    sampleSize: v.number(),
  },
  handler: async (ctx, args) => (await sampleSites(ctx, args)).sites,
});

/**
 * Fold a fetch into the stored lows (A06i §3). A refetched night replaces the stored one — the
 * forecast endpoint revises its past days as observations arrive — and nights not refetched stay.
 */
export const storeSeries = internalMutation({
  args: {
    season: v.string(),
    source: literals(['forecast', 'archive'] as const),
    sites: v.array(
      v.object({
        waterBodyId: v.id('waterBodies'),
        name: v.string(),
        state: v.optional(v.string()),
        lat: v.number(),
        lng: v.number(),
        days: v.array(v.object({ date: v.string(), minTempC: v.number() })),
      }),
    ),
  },
  handler: async (ctx, { season, source, sites }) => {
    const now = Date.now();
    const today = newYorkDate(now);
    const isCurrent = archiveSeasonAt(now) === season;
    for (const site of sites) {
      const existing = await ctx.db
        .query('seasonWatchSeries')
        .withIndex('by_season_body', (q) =>
          q.eq('season', season).eq('waterBodyId', site.waterBodyId),
        )
        .unique();
      // ⚠ **Today's low is a forecast** — the night is not over — so it is never stored, and so
      // never decided on (D140: observed, never forecast). Enforced here, at the one sink every
      // writer goes through, rather than at each fetch. The corpus is all US Eastern, so New York's
      // date is every site's date; kept would be a forecast 19 °F recording the one-way imagery-line
      // date, and sending its email, before the night had happened.
      const observed = site.days.filter((d) => d.date < today);
      // ⚠ **The archive fills gaps in what the live watch kept; it never replaces it.** Those forecast
      // nights are what the season was actually decided on, and a replay must reproduce the decision.
      const keepLive = existing?.source === 'forecast' && source === 'archive';
      const kept = keepLive ? new Set(expandLows(existing).map((d) => d.date)) : null;
      const days = kept ? observed.filter((d) => !kept.has(d.date)) : observed;
      const merged = mergeLows(existing, days as DailyLow[]);
      const fields = {
        name: site.name,
        ...(site.state ? { state: site.state } : {}),
        lat: site.lat,
        lng: site.lng,
        source: keepLive ? ('forecast' as const) : source,
        // `archiveFilledAt` means *the archive has been over the whole season, through June* — so
        // only a past season's pass sets it. The season under way is topped up only to yesterday,
        // and stamping it would leave its spring unfilled for good once the watch closes (Greptile,
        // PR #85); it is whole while it reaches back to its floor (`holdsSeason`). A site the
        // archive answered for is whole even if the answer held no nights to add.
        ...(keepLive && !isCurrent ? { archiveFilledAt: now } : {}),
        firstDate: merged.firstDate,
        lows: merged.lows,
        updatedAt: now,
      };
      if (existing) await ctx.db.patch(existing._id, fields);
      // ⚠ **The archive never starts a season under way.** Its document would read as a whole past
      // season once the watch closed, spring and all; it only fills gaps around what the live
      // watch keeps. A site with no live lows yet is still lacking, and asked again.
      else if (isCurrent && source === 'archive') continue;
      // An empty first write is skipped — except a past season's archive answer: it answered for
      // this site (`fillSeason` sends no other) and had no nights, which is worth keeping, or every
      // plan would ask it again.
      else if (merged.lows.length > 0 || source === 'archive') {
        await ctx.db.insert('seasonWatchSeries', {
          season,
          waterBodyId: site.waterBodyId,
          ...fields,
          firstDate: merged.firstDate || `${seasonStartYear(season)}-${EARLIEST_START_MONTH_DAY}`,
        });
      }
    }
    return null;
  },
});

/** Every stored series for one season — at most a few dozen documents. */
export const seasonSeries = internalQuery({
  args: { season: v.string() },
  handler: async (ctx, { season }) =>
    await ctx.db
      .query('seasonWatchSeries')
      .withIndex('by_season_body', (q) => q.eq('season', season))
      .take(200),
});

// ─── The admin page ─────────────────────────────────────────────────────────────────────────────

/** Where each default lives, so the page can say which file to change without an edit (D213). */
const DEFAULTS_IN_CODE = {
  settings: 'packages/core/src/seasonWatch.ts — DEFAULT_SEASON_WATCH_SETTINGS',
  rules: 'packages/core/src/ingestGate.ts — ingestWindow, winterOnOrAfter, thawClose',
  roster: 'packages/convex/convex/seasonWatch.ts — SENTINELS, PINNED_SITES',
  cron: 'packages/convex/convex/imageryIngest.ts — maybeCheckSeasonOpen',
  imagery: 'packages/convex/convex/imageryLive.ts — POLL_CAP, MAX_LIVE_MACHINES',
};

/** Everything `/admin/seasons` shows except the lows themselves, which {@link series} carries. */
export const overview = query({
  args: {},
  handler: async (ctx) => {
    await requireCapability(ctx, 'season.read');
    const versions = await ctx.db
      .query('seasonWatchSettings')
      .withIndex('by_version')
      .order('desc')
      .take(25);
    const current = versions[0]
      ? configOf(versions[0])
      : { version: 0, ...(await defaultConfig(ctx)) };
    const { sites, missing } = await sampleSites(ctx, {
      ...current,
      sampleSize: current.settings.sampleSize,
    });
    const seasons = await ctx.db.query('imageryIngestSeasons').take(50);
    const superseded = await ctx.db.query('imageryIngestSeasonsSuperseded').take(50);
    const fieldDates = await ctx.db.query('seasonFieldDates').take(500);
    return {
      current,
      versions: versions.map((r) => ({
        version: r.version,
        note: r.note ?? null,
        savedAt: r.savedAt,
        savedBy: r.savedBy ?? null,
        settings: r.settings,
        sentinels: r.sentinels,
        pinned: r.pinned,
      })),
      sites,
      missing,
      seasons: seasons.sort((a, b) => b.season.localeCompare(a.season)),
      superseded,
      fieldDates: fieldDates.sort((a, b) => a.date.localeCompare(b.date)),
      defaultsInCode: DEFAULTS_IN_CODE,
      historyFirstSeason: HISTORY_FIRST_SEASON_YEAR,
      // What *Fill history* covers, and how long it runs from nothing for the sites watched now —
      // the planner's own seasons and pacing, so the page's estimate cannot drift from it.
      historyFill: (() => {
        const seasons = fillSeasons(Date.now()).length;
        const perSeason = Math.ceil(sites.length / HISTORY_SITES_PER_REQUEST);
        return { seasons, spanMs: fillPacing(perSeason * seasons, seasons).spanMs };
      })(),
    };
  },
});

/**
 * The sites an edited roster and sample size would watch — {@link sampleSites} itself, so the preview
 * of an edit samples by the one rule the cron will use once it is saved: roster ids followed to their
 * survivors, and the sample re-drawn around the roster at the edited size. `null` for a sample size
 * the save would refuse.
 */
export const previewSites = query({
  args: {
    sentinels: v.array(rosterSiteValidator),
    pinned: v.array(rosterSiteValidator),
    sampleSize: v.number(),
  },
  handler: async (ctx, args) => {
    await requireCapability(ctx, 'season.read');
    const size = args.sampleSize;
    if (!Number.isInteger(size) || size < 1 || size > MAX_SAMPLE_SITES) return null;
    if (args.sentinels.length > MAX_ROSTER_SITES || args.pinned.length > MAX_ROSTER_SITES)
      return null;
    return await sampleSites(ctx, args);
  },
});

/**
 * Every stored low, every season — the preview replays these in the browser through the same
 * `evaluateSeason` the cron uses. ~30 sites × ~11 seasons of ~300 numbers: well under a megabyte.
 */
export const series = query({
  // ⚠ The page passes the season under way rather than the query reading the clock: a query is
  // cached on the rows it reads, and the July turnover changes none of them.
  args: { current: v.string() },
  handler: async (ctx, { current }) => {
    await requireCapability(ctx, 'season.read');
    const docs = await ctx.db.query('seasonWatchSeries').take(2_000);
    return docs.map((d) => ({
      season: d.season,
      waterBodyId: d.waterBodyId,
      name: d.name,
      state: d.state ?? null,
      source: d.source,
      // Whether a fill would leave it be (`holdsSeason`): the page counts one that is not as missing.
      whole: holdsSeason(d, d.season === current),
      firstDate: d.firstDate,
      lows: d.lows,
    }));
  },
});

/**
 * The lakes an edit brings into the watch (D426): those the edited version watches that the version
 * before it does not, both drawn by `sampleSites` at the same moment. So a lake added to the roster,
 * the ordinary lakes a larger sample takes in, and the one a promotion out of the sample pulls in all
 * count; a lake removed, a threshold edit, and the sample drifting since the last save do not.
 * What a save by an admin without the expensive-runs grant may fill. Kept to this one function so the
 * rule is easy to narrow (to the lakes the roster names, say) if the founder asks.
 */
export async function lakesTheEditBringsIn(
  ctx: QueryCtx,
  before: Pick<WatchConfig, 'settings' | 'sentinels' | 'pinned'>,
  after: Pick<WatchConfig, 'settings' | 'sentinels' | 'pinned'>,
): Promise<Id<'waterBodies'>[]> {
  const ranking = boostRanking(ctx);
  const watched = async (c: typeof before) =>
    (await sampleSites(ctx, { ...c, sampleSize: c.settings.sampleSize }, ranking)).sites.map(
      (s) => s.siteId,
    );
  const had = new Set<string>(await watched(before));
  return (await watched(after)).filter((id) => !had.has(id));
}

/**
 * Save a new settings version. Whatever the new settings watch but has no lows stored is filled in
 * the background — all of it for a holder of the expensive-runs grant, and for anyone else only the
 * lakes the edit brings in ({@link lakesTheEditBringsIn}).
 */
export const saveSettings = mutation({
  args: {
    settings: settingsValidator,
    sentinels: v.array(v.id('waterBodies')),
    pinned: v.array(v.id('waterBodies')),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const admin = await requireCapability(ctx, 'season.settings');
    const errors = validateSeasonWatchSettings(args.settings);
    if (new Set(args.sentinels).size !== args.sentinels.length)
      errors.push('A sentinel is listed twice.');
    if (new Set(args.pinned).size !== args.pinned.length)
      errors.push('A pinned lake is listed twice.');
    if (args.sentinels.some((id) => args.pinned.includes(id))) {
      errors.push('A lake cannot be both a sentinel and a pinned site.');
    }
    if (args.sentinels.length > MAX_ROSTER_SITES || args.pinned.length > MAX_ROSTER_SITES) {
      errors.push('At most ten sentinels and ten pinned sites.');
    }
    const snapshot = async (ids: Id<'waterBodies'>[]) => {
      const out: RosterSite[] = [];
      for (const id of ids) {
        const b = await ctx.db.get(id);
        if (!b || !isListed(b)) {
          errors.push(`${b?.name ?? 'One of the chosen lakes'} is not listed — remove it.`);
        } else out.push(rosterSite(b));
      }
      return out;
    };
    const sentinels = await snapshot(args.sentinels);
    const pinned = await snapshot(args.pinned);
    if (errors.length > 0) throw new ConvexError(errors.join(' '));

    await stampLegacyRows(ctx);
    const previous = await latestSettings(ctx);
    const version = (previous?.version ?? 0) + 1;
    // A save by an admin without the expensive-runs grant fills only the lakes its edit brings in
    // (D426), so it is asked before the new version lands: both versions are read at this moment.
    const holds = hasCapability(admin, 'machinery.expensive');
    const brought = holds
      ? null
      : await lakesTheEditBringsIn(ctx, previous ? configOf(previous) : await defaultConfig(ctx), {
          settings: args.settings,
          sentinels,
          pinned,
        });
    await ctx.db.insert('seasonWatchSettings', {
      version,
      settings: args.settings,
      sentinels,
      pinned,
      ...(args.note?.trim() ? { note: args.note.trim() } : {}),
      savedBy: admin._id,
      savedAt: Date.now(),
    });

    // ⚠ **A holder's save fills what is missing, not what the save names.** A larger sample, a lake
    // displaced from the sample, a merged sentinel's survivor (its past seasons stay under the
    // loser's id) and a fill request that failed all leave a watched lake without lows; only asking
    // the store finds every one. Scheduled, so the planner reads the version this transaction
    // committed. Anyone else's save fills only what its edit brought in, and nothing if it brought
    // in nothing; older gaps wait for *Fill history* (D426).
    if (brought === null) {
      await ctx.scheduler.runAfter(0, internal.seasonWatch.scheduleHistoryFill, {});
    } else if (brought.length > 0) {
      await ctx.scheduler.runAfter(0, internal.seasonWatch.scheduleHistoryFill, {
        onlySites: brought,
      });
    }
    return { version };
  },
});

const RESET_CONFIRMATION = 'reset';

/**
 * Reset a season's watch (D213): move its row whole into `imageryIngestSeasonsSuperseded` so the
 * next daily tick decides it again under the current settings. The weather sweep and live imagery
 * both stand down until it re-opens, which is the point — a reset is how a too-early opening is
 * postponed. The re-sent opening email names the notice it replaces.
 */
export const resetSeason = mutation({
  args: { season: v.string(), confirm: v.string() },
  handler: async (ctx, { season, confirm }) => {
    const admin = await requireCapability(ctx, 'season.settings');
    if (confirm.trim().toLowerCase() !== RESET_CONFIRMATION) {
      throw new ConvexError(`Type "${RESET_CONFIRMATION}" to confirm.`);
    }
    const row = await ctx.db
      .query('imageryIngestSeasons')
      .withIndex('by_season', (q) => q.eq('season', season))
      .unique();
    if (!row) throw new ConvexError(`No watch is recorded for ${season}.`);
    const { _id, _creationTime, ...fields } = row;
    await ctx.db.insert('imageryIngestSeasonsSuperseded', {
      ...fields,
      supersededAt: Date.now(),
      supersededBy: admin._id,
    });
    await ctx.db.delete(_id);
    return null;
  },
});

export const addFieldDate = mutation({
  args: {
    season: v.string(),
    kind: literals(['first_skated', 'last_skated'] as const),
    date: v.string(),
    waterBodyId: v.optional(v.id('waterBodies')),
    place: v.optional(v.string()),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const admin = await requireCapability(ctx, 'season.settings');
    try {
      seasonStartYear(args.season);
    } catch {
      throw new ConvexError(`Not a season: ${args.season}.`);
    }
    // A real calendar day (V8 rolls 2027-02-31 over to 3 March), inside the season it is filed under.
    const [y, m, d] = args.date.split('-').map(Number) as [number, number, number];
    const probe = new Date(Date.UTC(y, m - 1, d));
    const real =
      /^\d{4}-\d{2}-\d{2}$/.test(args.date) &&
      probe.getUTCFullYear() === y &&
      probe.getUTCMonth() === m - 1 &&
      probe.getUTCDate() === d;
    if (!real) throw new ConvexError('The date must be a real day, YYYY-MM-DD.');
    const year = seasonStartYear(args.season);
    if (args.date < `${year}-07-01` || args.date > `${year + 1}-06-30`) {
      throw new ConvexError(
        `${args.date} is not in ${args.season} (July ${year} – June ${year + 1}).`,
      );
    }
    const place = args.place?.trim();
    const note = args.note?.trim();
    return await ctx.db.insert('seasonFieldDates', {
      season: args.season,
      kind: args.kind,
      date: args.date,
      ...(args.waterBodyId ? { waterBodyId: args.waterBodyId } : {}),
      ...(place ? { place } : {}),
      ...(note ? { note } : {}),
      enteredBy: admin._id,
      enteredAt: Date.now(),
    });
  },
});

export const removeFieldDate = mutation({
  args: { id: v.id('seasonFieldDates') },
  handler: async (ctx, { id }) => {
    await requireCapability(ctx, 'season.settings');
    await ctx.db.delete(id);
    return null;
  },
});

/** The page's *Fill history* button: every season a site the watch reads now has no lows for. */
export const requestHistoryFill = mutation({
  args: {},
  handler: async (ctx) => {
    const me = await requireCapability(ctx, 'season.settings');
    // The whole fill. A settings save without the grant fills only what its edit brings in (D426).
    requireHeld(me, 'machinery.expensive');
    // A fill from nothing is ~6,000 weighted Open-Meteo calls spread over a day and a half; a click
    // during one is told when it ends (a save during one books a re-plan instead).
    const busy = await busyUntil(ctx, FILL_KEY);
    if (busy !== null && busy > Date.now()) {
      throw new ConvexError(
        `A history fill is still running, until ${new Date(busy).toUTCString()}.`,
      );
    }
    // Planned in this same transaction, so the busy mark and the scheduled requests commit
    // together: a second click sees it, and a planner that fails leaves no false hold behind.
    return await planHistoryFill(ctx);
  },
});

// ─── History ────────────────────────────────────────────────────────────────────────────────────

/**
 * Sites per planned fill request — one `fillSeason` action, which fetches them a few at a time
 * (`lib/openMeteoHourly`). 12 × ~22 weighted calls a request, 75 minutes apart.
 */
const HISTORY_SITES_PER_REQUEST = 12;

/**
 * Spacing between archive requests. A full fill is ~6,000 weighted calls, and the corpus sweep
 * already spends ~4,300 a day against a free ceiling of 10,000 — so the fill is spread over about a
 * day and a half rather than landing in one hour and starving the sweep.
 */
const HISTORY_SPACING_MS = 75 * 60_000;

/** Spacing for a small fill — at most one request per season — each request a few hundred calls. */
const SMALL_FILL_SPACING_MS = 2 * 60_000;

/**
 * The seasons a fill covers: the current one — once its floor can have come; between July and
 * 1 September it has no night a fill would keep — then every past season.
 */
function fillSeasons(nowMs: number): string[] {
  const current = archiveSeasonAt(nowMs);
  const floor = `${seasonStartYear(current)}-${EARLIEST_START_MONTH_DAY}`;
  return [...(newYorkDate(nowMs) > floor ? [current] : []), ...historySeasons(nowMs)];
}

/**
 * How a fill of `requests` over `seasons` seasons is paced. At most one request a season is small:
 * two minutes apart. More weighs like a fill from nothing on the shared daily Open-Meteo budget:
 * 75 minutes apart.
 */
function fillPacing(requests: number, seasons: number) {
  const large = requests > seasons;
  const spacing = large ? HISTORY_SPACING_MS : SMALL_FILL_SPACING_MS;
  return { large, spacing, spanMs: Math.max(0, requests - 1) * spacing };
}

/** The seasons history covers: the first archive season up to the one before the current. */
export function historySeasons(nowMs: number): string[] {
  const current = seasonStartYear(archiveSeasonAt(nowMs));
  const out: string[] = [];
  for (let y = HISTORY_FIRST_SEASON_YEAR; y < current; y++) out.push(archiveSeasonLabel(y));
  return out;
}

/**
 * Whether a stored season leaves a fill nothing to add. The current season: once its lows reach
 * back to the floor (the live watch keeps them up from there). A past season: once the archive has
 * been over it — a season the live watch kept ends at its close, and the spring a thaw rule replays
 * is still to fill.
 */
export function holdsSeason(
  doc: Pick<Doc<'seasonWatchSeries'>, 'season' | 'source' | 'archiveFilledAt' | 'firstDate'> | null,
  isCurrent: boolean,
): boolean {
  if (!doc) return false;
  // A past season's archive pass — the only writer of either — covered it through June.
  if (doc.source === 'archive' || doc.archiveFilledAt !== undefined) return true;
  // ⚠ **The season under way is whole only back to its floor.** The live watch keeps 92 days, so a
  // lake added in February starts in November: its autumn is still to fill from the archive
  // (Greptile, PR #85). A day or two of slack for an edge night the day-cutter drops.
  return isCurrent && doc.firstDate <= addDaysIso(seasonFloorOf(doc.season), 2);
}

/** A season's first night any fill keeps: 1 September of its start year. */
function seasonFloorOf(season: string): string {
  return `${seasonStartYear(season)}-${EARLIEST_START_MONTH_DAY}`;
}

/**
 * Plan a fill of every (site, season) the watch reads that {@link holdsSeason} says lacks lows —
 * which sites, which seasons, and when each request runs — in the caller's transaction. The current
 * season is filled from the forecast endpoint's past days (what the live watch reads), and only once
 * its floor can have come; past seasons from the archive.
 *
 * ⚠ **One fill at a time.** Every fill marks itself busy until its last request. A fill asked for
 * while one runs plans nothing now: it books one re-plan for when that fill ends, which then sees
 * only what the first left lacking — so holders' saves during a fill neither queue its work twice
 * nor stretch its hold. A fill of some lakes only (`onlySites`, a save without the grant) books its
 * own wait instead, unless the whole re-plan is booked: a few saves during a fill make a few small
 * fills after it, each re-booking behind the one before. A small fill (at most one request a season) runs two minutes apart; a larger one
 * weighs like a fill from nothing on the shared daily Open-Meteo budget and runs 75 minutes apart.
 */
async function planHistoryFill(
  ctx: MutationCtx,
  onlySites?: readonly Id<'waterBodies'>[],
): Promise<{ requests: number; deferredUntil?: number }> {
  const now = Date.now();
  const busy = await busyUntil(ctx, FILL_KEY);
  // A minute's slack, so the re-plan booked for a fill's end never reads itself as early.
  if (busy !== null && busy > now + 60_000) {
    const booked = await busyUntil(ctx, REPLAN_KEY);
    const wholeBooked = booked !== null && booked >= busy;
    if (onlySites) {
      // A fill of some lakes only (a save without the grant, D426) waits for the running one by its
      // own booking, still of those lakes: it never takes the whole re-plan's mark, so a holder's
      // save after it still books the whole one; and one already booked covers it.
      if (!wholeBooked) {
        await ctx.scheduler.runAt(busy, internal.seasonWatch.scheduleHistoryFill, {
          onlySites: [...onlySites],
        });
      }
    } else if (!wholeBooked) {
      await setBusyUntil(ctx, REPLAN_KEY, busy);
      await ctx.scheduler.runAt(busy, internal.seasonWatch.scheduleHistoryFill, {});
    }
    return { requests: 0, deferredUntil: busy };
  }

  const row = await latestSettings(ctx);
  const config = row ? configOf(row) : { version: 0, ...(await defaultConfig(ctx)) };
  const watched = (await sampleSites(ctx, { ...config, sampleSize: config.settings.sampleSize }))
    .sites;
  // Still watched when it runs, and among the lakes it was asked for — each followed to its
  // survivor, since a lake merged while the fill waited is watched under the survivor's id (D36).
  let only: Set<string> | null = null;
  if (onlySites) {
    only = new Set<string>();
    for (const id of onlySites) only.add((await resolveSurvivor(ctx, id))?._id ?? id);
  }
  const sites = only ? watched.filter((s) => only.has(s.siteId)) : watched;
  const current = archiveSeasonAt(now);
  const seasons = fillSeasons(now);

  const requests: { season: string; sites: typeof sites }[] = [];
  for (const season of seasons) {
    const held = new Set<string>(
      await heldIn(
        ctx,
        season,
        sites.map((s) => s.siteId),
        season === current,
      ),
    );
    const lacking = sites.filter((site) => !held.has(site.siteId));
    for (let i = 0; i < lacking.length; i += HISTORY_SITES_PER_REQUEST) {
      requests.push({ season, sites: lacking.slice(i, i + HISTORY_SITES_PER_REQUEST) });
    }
  }
  if (requests.length === 0) return { requests: 0 };

  const { large, spacing, spanMs } = fillPacing(requests.length, seasons.length);
  for (const [i, request] of requests.entries()) {
    await ctx.scheduler.runAfter(i * spacing, internal.seasonWatch.fillSeason, {
      season: request.season,
      sites: request.sites.map((s) => ({
        waterBodyId: s.siteId,
        name: s.name,
        ...(s.state ? { state: s.state } : {}),
        lat: s.lat,
        lng: s.lng,
      })),
    });
  }
  // Busy until the last request has had time to land.
  await setBusyUntil(ctx, FILL_KEY, now + spanMs + (large ? 60 * 60_000 : 10 * 60_000));
  return { requests: requests.length };
}

/**
 * The history fill a settings save asks for (`saveSettings`), and a re-plan a busy fill booked.
 * `onlySites`: a save without the expensive-runs grant fills those lakes only (D426).
 */
export const scheduleHistoryFill = internalMutation({
  args: { onlySites: v.optional(v.array(v.id('waterBodies'))) },
  handler: async (ctx, { onlySites }) => await planHistoryFill(ctx, onlySites),
});

/**
 * Which of these sites hold a season ({@link holdsSeason}) — one point lookup each, so the read is
 * the watched sites and nothing else. The planner and `fillSeason` both ask it.
 */
async function heldIn(
  ctx: QueryCtx,
  season: string,
  waterBodyIds: readonly Id<'waterBodies'>[],
  isCurrent: boolean,
): Promise<Id<'waterBodies'>[]> {
  const docs = await Promise.all(
    waterBodyIds.map((id) =>
      ctx.db
        .query('seasonWatchSeries')
        .withIndex('by_season_body', (q) => q.eq('season', season).eq('waterBodyId', id))
        .unique(),
    ),
  );
  return waterBodyIds.filter((_, i) => holdsSeason(docs[i] ?? null, isCurrent));
}

/** {@link heldIn}, for `fillSeason` to ask when it runs. */
export const heldSites = internalQuery({
  args: { season: v.string(), waterBodyIds: v.array(v.id('waterBodies')), isCurrent: v.boolean() },
  handler: async (ctx, { season, waterBodyIds, isCurrent }) =>
    await heldIn(ctx, season, waterBodyIds, isCurrent),
});

/** Fill one season for a handful of sites (`lib/openMeteoHourly` fetches them a few at a time). */
export const fillSeason = internalAction({
  args: {
    season: v.string(),
    sites: v.array(
      v.object({
        waterBodyId: v.id('waterBodies'),
        name: v.string(),
        state: v.optional(v.string()),
        lat: v.number(),
        lng: v.number(),
      }),
    ),
  },
  handler: async (ctx, { season, sites: planned }) => {
    // Planned perhaps hours ago: fetch only what is still missing when it runs.
    const now = Date.now();
    const isCurrent = archiveSeasonAt(now) === season;
    const held = new Set<string>(
      await ctx.runQuery(internal.seasonWatch.heldSites, {
        season,
        waterBodyIds: planned.map((s) => s.waterBodyId),
        isCurrent,
      }),
    );
    const sites = planned.filter((s) => !held.has(s.waterBodyId));
    if (sites.length === 0) return null;
    const year = seasonStartYear(season);
    // From the earliest floor the editor accepts (1 September), so a preview can move the floor
    // earlier than October and still have every night the live cron would count.
    const floor = seasonFloorOf(season);
    const today = newYorkDate(now);

    // The passes to make. A past season: the archive, floor to June. The season under way: the
    // forecast endpoint's last 92 days (what the live watch reads), and — once the floor is further
    // back than that — the archive for the rest, fetched second so it fills gaps around the kept
    // live nights without replacing them (`storeSeries`), and marks the season whole.
    // `source` is the Open-Meteo endpoint each pass asks (`lib/openMeteo` routes it, D355).
    const passes: { source: 'forecast' | 'archive'; range: Record<string, string> }[] = [];
    if (isCurrent) {
      passes.push({
        source: 'forecast',
        range: { past_days: '92', forecast_days: '1' },
      });
      if (addDaysIso(today, -92) > floor) {
        passes.push({
          source: 'archive',
          range: { start_date: floor, end_date: addDaysIso(today, -1) },
        });
      }
    } else {
      passes.push({
        source: 'archive',
        range: { start_date: floor, end_date: `${year + 1}-06-30` },
      });
    }

    const failures: string[] = [];
    // One pacer for every pass (D355): a stop in the forecast pass — the Worker refusing its key,
    // the hourly limit — leaves the archive pass unsent rather than sending it a wave of its own.
    const pacer = new OpenMeteoPacer();
    for (const pass of passes) {
      const params = new URLSearchParams({
        // Hourly, cut into days here (`dailyLowsFromOpenMeteo`): Open-Meteo's daily lows cut every
        // day at the offset in force when the request is made — the cut the daily tick refuses.
        hourly: 'temperature_2m',
        timezone: 'auto',
        timeformat: 'unixtime',
        temperature_unit: 'celsius',
        ...pass.range,
      });
      const days =
        pass.range.start_date && pass.range.end_date
          ? daysBetween(pass.range.start_date, pass.range.end_date) + 1
          : 93;
      const fetched = await fetchHourlyRows(
        pass.source,
        params,
        sites,
        days,
        openMeteoMeter(ctx, days),
        undefined,
        pacer,
      );
      const rows = fetched.rows;
      await ctx.runMutation(internal.seasonWatch.storeSeries, {
        season,
        source: pass.source,
        sites: sites.flatMap((site, i) => {
          // No answer for this site at all: send nothing, so it is still lacking and asked again.
          if (!rows[i]?.hourly?.time) return [];
          return [
            {
              ...site,
              days: dailyLowsFromOpenMeteo(rows[i], site.lng).filter((d) => d.date >= floor),
            },
          ];
        }),
      });
      if (fetched.failed > 0) {
        failures.push(`${fetched.lastError} (${fetched.failed} of ${fetched.requests} requests)`);
      }
    }
    // What came is stored; what did not stays lacking for the next plan — and the failure is seen.
    if (failures.length > 0) throw new Error(`${failures.join('; ')} filling ${season}`);
    return null;
  },
});

/** What `ingest-window` prints (A06i §7): the recorded watch and the settings, from the deployment. */
export const cliStatus = internalQuery({
  args: { season: v.string() },
  handler: async (ctx, { season }) => {
    const row = await latestSettings(ctx);
    const config = row ? configOf(row) : { version: 0, ...(await defaultConfig(ctx)) };
    const record = await ctx.db
      .query('imageryIngestSeasons')
      .withIndex('by_season', (q) => q.eq('season', season))
      .unique();
    return { config, record };
  },
});

// ─── B01 server reads: the season at a glance, for moderators ───────────────────────────────────
//
// The shell's season tape (H1) and the Overview's four season tiles (S3). `overview` above is the
// Seasons page's read: admin-only, and heavy (it samples the sites). These are neither: one season
// row, the settings version, and — for the tiles — the season's stored lows and a bounded look at
// its first reports. Nothing here says a lake froze or that ice is safe (D3): the watch is a
// schedule for the machines, winter is a share of overnight air lows, and the first skate is a
// report of a skate someone filed.

/** The most reports the first-skate look reads before it says *not recorded*. */
const FIRST_SKATE_SCAN = 500;

/** The most field-date rows a season's first-skated look reads (a handful a season). */
const FIELD_DATE_SCAN = 100;

/** How far the summary's caller clock may sit from the server's (`callerNow`), as Metrics' does. */
const SUMMARY_CLOCK_SLACK_MS = 5 * 60_000;

/** A season's watch record, or `null` while no night has opened it. */
async function watchRecord(ctx: QueryCtx, label: string) {
  return await ctx.db
    .query('imageryIngestSeasons')
    .withIndex('by_season', (q) => q.eq('season', label))
    .unique();
}

/** The settings a season's facts are read under: the version that decided it, else the current. */
async function settingsFor(
  ctx: QueryCtx,
  record: Doc<'imageryIngestSeasons'> | null,
): Promise<SeasonWatchSettings> {
  return record?.settings ?? (await latestSettings(ctx))?.settings ?? DEFAULT_SEASON_WATCH_SETTINGS;
}

/** The parts of the watch record the tape and the watch tile draw (`WatchRecord` in the web app). */
function watchFacts(record: Doc<'imageryIngestSeasons'>) {
  return {
    opensOn: record.opensOn,
    openedBy: record.openedBy,
    closesOn: record.closesOn ?? null,
    opening: record.opening ? { sentinels: record.opening.sentinels } : null,
    sentinels: record.sentinels ?? [],
  };
}

/**
 * The shell's season tape (H1): the watch's opening (for the *Day N* badge and its mark), the first
 * imagery-line night, the night winter set in region-wide, and the close. Dates are the record's
 * calendar days (`YYYY-MM-DD`); `countsFrom` is the floor nights count from while the watch waits.
 */
export const tape = query({
  args: { season: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await requireCapability(ctx, 'season.summary');
    const season = resolveSeason(args.season, seasonOf(Date.now()));
    const label = archiveSeasonLabel(season);
    const record = await watchRecord(ctx, label);
    const settings = await settingsFor(ctx, record);
    const nudgeLows = (record?.imageryNudgeSites ?? []).map((site) => site.lowC);
    const lastWinter = await firstSkate(ctx, season - 1, Date.now());
    return {
      season,
      countsFrom: seasonFloorDate(label, settings.startMonthDay),
      watch: record === null ? null : watchFacts(record),
      imageryNudgeOn: record?.imageryNudgeOn ?? null,
      /** The coldest sentinel low on the imagery-line night, °C; `null` without one. */
      imageryNudgeLowC: nudgeLows.length > 0 ? Math.min(...nudgeLows) : null,
      winterFrom: record?.winterFrom ?? null,
      /** Last winter's first skate, for the tape's ghost; `null` when none is known. */
      lastWinterFirst: typeof lastWinter === 'object' ? lastWinter : null,
    };
  },
});

/**
 * The Overview's four season tiles (S3): the watch, winter region-wide, imagery and the first skate.
 * Each is `null` where nothing records it; the web app's adapters (`seasonFacts.ts`) turn the
 * record's dates into the tiles' instants in the reader's zone.
 *
 * - `watch` — the record (`iceWatchFromRecord`'s input), `null` while waiting; `countsFrom` beside it.
 * - `winter` — `not-yet`, or the night it set in and the night it ended, if it has (D290); either way
 *   how many of the last `window` nights were winter nights, through the last night read — as the
 *   tick counted them (`winterTally` on the row), `null` before it has.
 * - `imagery` — not started, running, paused, or **ended** once the watch has closed (from the
 *   record) or, having started, its season is past; the granules cut (landed and empty); when the
 *   newest frame was indexed and when it was captured. When the cutter was pinned is not recorded.
 * - `firstSkate` — the season's first skate and last winter's: the first visible report from on the
 *   ice from 1 October; only for a season with none, the date staff entered (`seasonFieldDates`,
 *   `source: 'field'`). `null` when the bounded look can't say.
 *
 * `now` is the caller's clock — the page sends the start of its UTC day (`callerNow`). The first
 * skate's look ranges through today, and a cached read keeps that range: without the day as an
 * argument, a season's first on-ice report posted on a later day falls outside what the cached read
 * covered and the tile keeps saying there is none until some other row it read moves.
 */
export const homeSummary = query({
  args: { season: v.optional(v.number()), now: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await requireCapability(ctx, 'season.summary');
    const now = callerNow(args.now, Date.now(), SUMMARY_CLOCK_SLACK_MS);
    const season = resolveSeason(args.season, seasonOf(now));
    const label = archiveSeasonLabel(season);
    const record = await watchRecord(ctx, label);
    const settings = await settingsFor(ctx, record);

    return {
      season,
      countsFrom: seasonFloorDate(label, settings.startMonthDay),
      watch: record === null ? null : watchFacts(record),
      winter: winterSummary(record, (await latestSettings(ctx))?.settings ?? settings),
      imagery: await imagerySummary(ctx, label, record, season < seasonOf(now)),
      firstSkate: await firstSkateSummary(ctx, season, now),
    };
  },
});

/**
 * Winter as the tick last counted it (D290): the tick writes `winterTally` on the row from the lakes
 * and settings it decided on, so the tile never counts a set of its own. Without a tally yet — the
 * watch not open, or no tick since — the counts are `null`.
 */
function winterSummary(record: Doc<'imageryIngestSeasons'> | null, settings: SeasonWatchSettings) {
  const tally = record?.winterTally ?? null;
  const counts = {
    nights: tally?.nights ?? null,
    window: tally?.window ?? null,
    through: tally?.through ?? null,
    /**
     * The freezing line the nights were counted under, °C — the tile states it, never 32 °F. The
     * tally's own line: an edit since must not relabel nights counted under the old one.
     */
    freezeC: tally?.freezeC ?? settings.freezeC,
  };
  if (record === null || record.winterFrom === null) {
    return { state: 'not-yet' as const, needs: tally?.needs ?? null, ...counts };
  }
  return {
    state: 'set' as const,
    from: record.winterFrom,
    /** The night it ended, once the window emptied — the watch itself runs on to its own end. */
    endedOn: tally?.endedOn ?? null,
    ...counts,
  };
}

async function imagerySummary(
  ctx: QueryCtx,
  label: string,
  record: Doc<'imageryIngestSeasons'> | null,
  /** The season is over: the cutter only ever works the season now falls in. */
  past: boolean,
) {
  const counts = await ctx.db
    .query('imageryCounts')
    .withIndex('by_season', (q) => q.eq('season', label))
    .unique();
  // The season's newest frame by capture: its row's creation is when the index first saw it land.
  // Read within the season — the newest row overall may be another season's (a history fill).
  const newest = await ctx.db
    .query('imageryFrames')
    .withIndex('by_season', (q) => q.eq('season', label))
    .order('desc')
    .first();
  // A closed watch stops the cutter (`imageryLive`), so a season whose watch has closed has ended,
  // whatever its run marks still say — one that never started included: "starts when the watch
  // asks for it" is untrue of a watch that has closed. Nor does a past season's imagery still run
  // when its record never had a close: the poll and the pump work only the season now is in.
  const state =
    record?.closesOn !== undefined || (past && record?.imageryStartedAt !== undefined)
      ? ('ended' as const)
      : record?.imageryStartedAt === undefined
        ? ('not-started' as const)
        : record.imageryPausedAt !== undefined
          ? ('paused' as const)
          : ('running' as const);
  const capturedAt = newest === null ? Number.NaN : Date.parse(newest.capturedAt);
  return {
    state,
    granules: counts === null ? 0 : counts.landed + counts.empty,
    lastLandedAt: newest?._creationTime ?? null,
    lastFrameAt: Number.isFinite(capturedAt) ? capturedAt : null,
  };
}

/**
 * The first visible report whose author skated (`skatedByItsEvidence`: they said so, or said nothing and
 * it carries the track or both times) in a season's record window, or what the look found.
 */
async function firstOnIce(
  ctx: QueryCtx,
  season: number,
  now: number,
): Promise<{ at: number; body: string } | 'none' | 'unknown'> {
  const span = seasonRecordSpan(season, now);
  if (span === null) return 'none';
  // Stop at the first hit rather than taking the bound whole: the read then ends there, so a report
  // filed later in the season doesn't re-run the tiles.
  let hit: Doc<'reports'> | null = null;
  let scanned = 0;
  for await (const r of ctx.db
    .query('reports')
    .withIndex('by_moderation_and_skate_end_time', (q) =>
      q
        .eq('moderationStatus', 'visible')
        .gte('skateEndTime', span.from)
        .lt('skateEndTime', span.to),
    )) {
    if (skatedByItsEvidence(r)) {
      hit = r;
      break;
    }
    if (++scanned >= FIRST_SKATE_SCAN) return 'unknown';
  }
  if (hit === null) return 'none';
  const body = await ctx.db.get(hit.waterBodyId);
  return { at: hit.skateEndTime, body: body?.name ?? 'A body since removed' };
}

/**
 * A season's first skate: a calendar day staff entered (`source: 'field'`), or a report's instant
 * (`source: 'report'`). The client draws either in the reader's zone.
 */
export type SkateMark =
  | { source: 'field'; day: string; body: string | null }
  | { source: 'report'; at: number; body: string };

/** The first-skated date staff entered for a season, with where, or `null`. */
async function fieldFirstSkate(ctx: QueryCtx, season: number): Promise<SkateMark | null> {
  let scanned = 0;
  for await (const row of ctx.db
    .query('seasonFieldDates')
    .withIndex('by_season', (q) => q.eq('season', archiveSeasonLabel(season)))) {
    if (row.kind === 'first_skated') {
      const body = row.waterBodyId ? await ctx.db.get(row.waterBodyId) : null;
      return { source: 'field', day: row.date, body: body?.name ?? row.place ?? null };
    }
    if (++scanned >= FIELD_DATE_SCAN) break;
  }
  return null;
}

/**
 * A season's first skate (the founder, 2026-11-13: "I think we should rely on a first actual
 * report"): the first visible report of a skate from 1 October. The date staff entered on the Seasons
 * page is used only when the season has no such report at all — the launch season, when someone
 * skated before the app could record it — and is marked as staff's. A report always wins.
 * `unknown` when the report look ran out before it could say there is none.
 */
async function firstSkate(
  ctx: QueryCtx,
  season: number,
  now: number,
): Promise<SkateMark | 'none' | 'unknown'> {
  const report = await firstOnIce(ctx, season, now);
  if (typeof report === 'object') return { source: 'report', ...report };
  if (report === 'unknown') return 'unknown';
  return (await fieldFirstSkate(ctx, season)) ?? 'none';
}

async function firstSkateSummary(ctx: QueryCtx, season: number, now: number) {
  const thisSeason = await firstSkate(ctx, season, now);
  if (thisSeason === 'unknown') return null;
  const last = await firstSkate(ctx, season - 1, now);
  return {
    first: thisSeason === 'none' ? null : thisSeason,
    lastWinter: typeof last === 'object' ? last : null,
  };
}
