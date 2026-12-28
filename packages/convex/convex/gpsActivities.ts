/**
 * **B — our own track store** (Phase 08, D44/D58/D59): the invariant hub of the A→B→C pipeline.
 *
 * Every recorded skate lands here, whatever captured it (today: the native recorder; later: the
 * deferred watch adapters) and whatever it's pushed to afterwards (today: Strava). The store is the
 * part we always own, and owning it is the whole point of the phase — a track that entered through
 * *our* recorder is first-party Developer Application Data, so we may aggregate it, draw it on a
 * public report, and (later) derive from it, with **none** of the restrictions that apply to data
 * pulled from Strava's API (L7). A track pulled from Strava could do none of that.
 *
 * Three responsibilities:
 *
 * 1. **Ingest** — normalize a track into `gpsActivities`, idempotent on `(provider,
 *    providerActivityId)` so a lost-ack replay of a three-hour skate returns the original row rather
 *    than a duplicate. The recorder's client-generated key *is* the `providerActivityId` for `native`.
 * 2. **Resolve to a lake (D44)** — which water body was this skate on? A track that matches nothing
 *    is not an error: that's the D14 "new water" case, and the row stays unresolved for the
 *    create-or-attach flow to pick up.
 * 3. **Link to a report** — `reports.activityId ↔ gpsActivities.linkedReportId`, the join that makes
 *    the path renderable on the report and (D58) eligible for the aggregate layer.
 *
 * **Reads are owner-scoped except through a report.** A raw activity is personal data — a minor may
 * record for themselves and never publish anything (D41/D58). The only way someone else's track
 * becomes visible is via a *public report* they chose to file, which is exactly the publish-is-consent
 * predicate D58 rests on.
 */

import {
  ACTIVITY_DEDUP_START_WINDOW_MS,
  type BBox,
  type CronReport,
  changedSomething,
  clipPathEnds,
  cronReportOf,
  type DedupActivity,
  dedupActivities,
  deviceCredit,
  FUTURE_REPORT_MESSAGE,
  freshnessRefusal,
  isAccountBoundTrackProvider,
  isMinor,
  isRegionTimeZone,
  isValidCoord,
  isWatchMaker,
  NOTIFICATIONS_COUNTS,
  NOTIFICATIONS_PROMPT_JOB,
  nearestBodyForPoint,
  POST_MAX_REPORTS,
  PUT_IN_CLIP_M,
  pointInPolygon,
  reminderDueAt,
  resolveSeason,
  STALE_REPORT_MESSAGE,
  samplePath,
  seasonEndMs,
  seasonOf,
  seasonStartMs,
  standingOf,
  trackPublishedStart,
  trackRecencyWeight,
  trackWindowEndMs,
  trackWindowStartMs,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import type { LineString, MultiPolygon, Polygon } from 'geojson';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  internalMutation,
  type MutationCtx,
  mutation,
  type QueryCtx,
  query,
} from './_generated/server';
import { addToTickRun } from './cronRuns';
import { failedAttempt } from './lib/attempts';
import { getCurrentProfile, requireContributor, requireProfile } from './lib/auth';
import { resolveSurvivor } from './lib/bodies';
import { deleteDeliveredSkate, dropInviteMap } from './lib/deliveredSkates';
import { ACTIVITY_PROMPT_STATES } from './lib/enums';
import { METERS_PER_DEG_LAT } from './lib/geoNear';
import { lakeTimeZone } from './lib/lakeTimeZone';
import { isListed } from './lib/listing';
import { addToNotificationDay } from './lib/notificationDays';
import { enqueueActorNotification } from './lib/notificationQueue';
import { traced } from './lib/readBudget';
import {
  affords,
  asItem,
  clearFailure,
  type ItemBudget,
  MiB,
  mirrorFailure,
  type Position,
  runIsolated,
} from './lib/recurringWork';
import { signedOut } from './lib/signedIn';
import { activateOnEvidence } from './lib/standing';
import { geoJson, literals } from './lib/validators';
import { watchPostingRefusal } from './lib/watchGate';
import { stampCandidates, trackSubAreaStamp } from './subAreas';
import { listedBodiesNearCoord } from './waterBodies';

/**
 * How far off a known body's polygon a track may still resolve to it — the same parking/approach
 * reasoning as `waterBodies.resolveBodyForCoord`, but tighter: a *skate* starts on the ice, and a
 * generous buffer here would snap a new pond onto the big lake next door and silently defeat D14.
 */
const TRACK_RESOLVE_BUFFER_M = 120;

/**
 * How many points along a track we test when looking for the bodies it spans. A skate can cross from
 * a lake into its channel and back; sampling a bounded number of points catches that without walking
 * a 3,000-point path against every candidate polygon (which is the read/CPU trap). The sampler
 * itself is `@skating/core`'s `samplePath`, shared with the bay stamp (A09).
 */
const SPAN_SAMPLE_POINTS = 24;

/**
 * Resolve a track to the water body (or bodies) it was skated on — **D44**.
 *
 * Returns the primary body (where most of the skate happened) plus every body the track touches, for
 * a skate that spans a lake and its channel. `null` primary means the track matched nothing known,
 * which is the D14 signal that this may be new water — never an error.
 */
export async function resolveTrackToBodies(
  ctx: QueryCtx | MutationCtx,
  path: LineString,
): Promise<{ primary: Id<'waterBodies'> | null; all: Id<'waterBodies'>[] }> {
  const samples = samplePath(path, SPAN_SAMPLE_POINTS);
  return rankSampleBodies(await resolveTrackSamples(ctx, samples));
}

/**
 * The primary body and every body touched, from what each sample counts toward. Count how many
 * sampled points fall on each body — "where was most of this skate" is a far better primary than
 * "where did it start", which would pick the channel you left from.
 */
export function rankSampleBodies(perSample: readonly (Id<'waterBodies'>[] | null)[]): {
  primary: Id<'waterBodies'> | null;
  all: Id<'waterBodies'>[];
} {
  const hits = new Map<Id<'waterBodies'>, number>();
  for (const bodies of perSample) {
    for (const id of bodies ?? []) hits.set(id, (hits.get(id) ?? 0) + 1);
  }
  if (hits.size === 0) return { primary: null, all: [] };

  const ranked = [...hits.entries()].sort((a, b) => b[1] - a[1]);
  const primary = ranked[0]?.[0] ?? null;
  return { primary, all: ranked.map(([id]) => id) };
}

/** A box `meters` around `p` on core's ruler (`lib/geoNear`'s `METERS_PER_DEG_LAT`). */
function discBox(p: { lat: number; lng: number }, meters: number): BBox {
  const lat = meters / METERS_PER_DEG_LAT;
  const lng = meters / (METERS_PER_DEG_LAT * Math.max(0.1, Math.cos((p.lat * Math.PI) / 180)));
  return { minLat: p.lat - lat, maxLat: p.lat + lat, minLng: p.lng - lng, maxLng: p.lng + lng };
}

/** Whether `inner` lies inside `outer`. */
function within(inner: BBox, outer: BBox): boolean {
  return (
    inner.minLat >= outer.minLat &&
    inner.maxLat <= outer.maxLat &&
    inner.minLng >= outer.minLng &&
    inner.maxLng <= outer.maxLng
  );
}

/**
 * **What each sampled point counts toward** (D44): the bodies whose outline holds it, or else the
 * nearest within {@link TRACK_RESOLVE_BUFFER_M} (a point just off the edge — GPS noise near shore, a
 * simplified boundary — so shoreline jitter doesn't read as new water), or `[]` for none — and
 * `null` where the lookups can't vouch for the answer, so the point counts toward nothing.
 *
 * Each point is looked up over its buffer (`waterBodies.listedBodiesNearCoord`, its coord's own cells
 * first) unless an earlier complete lookup's box already holds its whole buffer — so a path that
 * lingers on one spot costs one lookup, not twenty-four. The lookups share the transaction (`share`:
 * the distinct samples still to place). A point is placed by a complete read whose box holds its buffer (any
 * answer), or by its own lookup's whole read of its cells (a body holding it; no nearest-within-
 * buffer guess from a partial read), and otherwise not at all: never on a neighbor the partial read
 * happened to reach.
 */
export async function resolveTrackSamples(
  ctx: QueryCtx,
  samples: readonly { lat: number; lng: number }[],
): Promise<(Id<'waterBodies'>[] | null)[]> {
  return (await classifyTrackSamples(ctx, samples)).map((c) => {
    if (c === null) return null;
    if (c.inside.length > 0) return c.inside;
    if (!c.complete) return null;
    return c.near === null ? [] : [c.near];
  });
}

/** What one sampled point fell on: the bodies whose outline holds it, or the nearest within the buffer. */
export interface SampleClass {
  /** The listed bodies whose outline holds it. */
  inside: Id<'waterBodies'>[];
  /** Holding none, the nearest within {@link TRACK_RESOLVE_BUFFER_M}, from a read that reached it. */
  near: Id<'waterBodies'> | null;
  /** Whether a complete read's box held the point's whole buffer, so `near` can be trusted. */
  complete: boolean;
}

/**
 * Each sample's bodies, inside and near apart (B09 §4.1): {@link resolveTrackSamples}' one lookup,
 * before it folds the two together. A watch maker's delivery asks both questions of it — near a lake
 * to be invited, inside an outline to keep a track. `null` where the lookups can't vouch for the
 * point at all.
 */
export async function classifyTrackSamples(
  ctx: QueryCtx,
  samples: readonly { lat: number; lng: number }[],
): Promise<(SampleClass | null)[]> {
  const byId = new Map<Id<'waterBodies'>, Doc<'waterBodies'>>();
  const complete: BBox[] = [];
  const trust: ('complete' | 'point' | 'none')[] = [];
  for (const [k, sample] of samples.entries()) {
    const reach = discBox(sample, TRACK_RESOLVE_BUFFER_M);
    if (complete.some((box) => within(reach, box))) {
      trust.push('complete');
      continue;
    }
    const share = new Set(samples.slice(k).map((p) => `${p.lat},${p.lng}`)).size;
    const near = await listedBodiesNearCoord(ctx, sample, TRACK_RESOLVE_BUFFER_M, { share });
    for (const [id, body] of near.byId) byId.set(id, body);
    if (!near.truncated && within(reach, near.box)) {
      complete.push(near.box);
      trust.push('complete');
    } else trust.push(near.pointComplete ? 'point' : 'none');
  }
  const shaped = [...byId.values()].map((b) => ({
    ref: b._id,
    polygon: b.polygon as unknown as Polygon | MultiPolygon,
    surfaceAreaSqM: b.surfaceAreaSqM ?? 0,
  }));
  return samples.map((sample, k) => {
    const how = trust[k];
    if (how === 'none') return null;
    const holding = shaped.filter((c) => pointInPolygon(sample, c.polygon)).map((c) => c.ref);
    const complete = how === 'complete';
    // Nothing holds it: the nearest within the buffer, only from a read that reached the buffer.
    const near =
      holding.length === 0 && complete
        ? nearestBodyForPoint(sample, shaped, TRACK_RESOLVE_BUFFER_M)
        : null;
    return { inside: holding, near, complete };
  });
}

/**
 * The key `planGpxImport` mints for a file (`gpx:<report>:<start>:<end>:<points>`). Every client that
 * imports a GPX goes through that plan, so the prefix is what marks an import from a phone that
 * predates the `provider` argument, and what finds the imports stored as `native` before it existed.
 */
const GPX_KEY_PREFIX = 'gpx:';
/** The first string after every `gpx:` key: `;` is the code unit after `:`. */
const GPX_KEY_END = 'gpx;';

/**
 * Most points a stored track can hold: Convex refuses an array past 8,192 values, so a longer one could
 * only ever fail at the insert, with an error no skater can read. Long enough for a recorder that keeps a
 * point per 5 m of movement to run about 40 km.
 */
export const MAX_TRACK_POINTS = 8192;

/**
 * Why a track can't be stored, or `null` when it can — one set of checks for a recording and an
 * imported file (B03 §11). The argument validator only says a position is an array of numbers, so a
 * `NaN`, an out-of-range degree or a position with no latitude arrives unless this refuses it.
 */
export function trackRefusal(args: {
  path: { type: string; coordinates: unknown };
  startTime: number;
  endTime: number;
  elapsedSeconds?: number;
}): string | null {
  if (args.path.type !== 'LineString') return 'A recorded track must be a LineString';
  const coordinates = args.path.coordinates as number[][];
  if (coordinates.length < 2) return 'Track has too few points';
  if (coordinates.length > MAX_TRACK_POINTS) return 'Track has too many points';
  for (const position of coordinates) {
    const [lng, lat, elevation] = position as [number, number, number?];
    if (
      position.length < 2 ||
      position.length > 3 ||
      !isValidCoord({ lat, lng }) ||
      (elevation !== undefined && !Number.isFinite(elevation))
    ) {
      return 'Track has an invalid point';
    }
  }
  if (!Number.isFinite(args.startTime) || !Number.isFinite(args.endTime)) {
    return 'Track has an invalid time';
  }
  if (!(args.endTime > args.startTime)) return 'Track ends before it starts';
  if (
    args.elapsedSeconds !== undefined &&
    !(Number.isFinite(args.elapsedSeconds) && args.elapsedSeconds >= 0)
  ) {
    return 'Track has an invalid moving time';
  }
  return null;
}

/**
 * Ingest a track: the native recorder's flush target, and an imported GPX file (`provider: 'gpx'`).
 *
 * Idempotent on `(provider, providerActivityId)` via `by_provider_activity`: the recorder mints the
 * key at session start and carries it across every retry, so a replayed flush returns the original
 * activity. Resolution to a lake happens here, at write time, so every downstream read (report link,
 * bounty eligibility, the aggregate layer) sees a resolved row without re-deriving it.
 *
 * **No `distanceMeters` argument, on purpose.** The client's distance comes from `trackStats` over the
 * same points it sends as `path`, so it is `trackStats(path).distanceMeters` exactly — accepting it
 * would let a client assert a number that contradicts the geometry we store, and accepting-then-ignoring
 * it (which is what this did before 2026-07-25) reads as though a distance is persisted when none is.
 * Derive it where it's needed; denormalize only when a read appears that can't afford to.
 */
export const ingestTrack = mutation({
  args: {
    /** The client-generated session or file key — becomes `providerActivityId`. */
    idempotencyKey: v.string(),
    /** Absent means `native`, unless the key says it is an import (`GPX_KEY_PREFIX`). */
    provider: v.optional(v.union(v.literal('native'), v.literal('gpx'))),
    path: geoJson,
    startTime: v.number(),
    endTime: v.number(),
    /** Moving time in seconds (excludes pauses) — see the schema note on why it isn't end − start. */
    elapsedSeconds: v.optional(v.number()),
    /** Resolved on-device from the offline body cache; re-checked server-side. */
    waterBodyId: v.optional(v.id('waterBodies')),
  },
  handler: async (ctx, args) => {
    const profile = await requireContributor(ctx);
    const now = Date.now();
    // D239 (temporary — revert to seed-and-author-only when a native import path lands): an imported
    // file is fully trusted, exactly as a recording is, though it can be drawn by hand. It takes every
    // path `native` takes from here on: the lake hint, the public path through a report, the aggregate
    // layer, the standing evidence. Only the label differs, and the label is what the revert will key on.
    const provider =
      args.provider === 'gpx' || args.idempotencyKey.startsWith(GPX_KEY_PREFIX) ? 'gpx' : 'native';

    // Idempotency short-circuit, before any work: a re-flushed skate returns its original row.
    // Scoped to the owner so a key collision can never hand back someone else's track.
    const byKey = (stored: 'native' | 'gpx') =>
      ctx.db
        .query('gpsActivities')
        .withIndex('by_provider_activity', (q) =>
          q.eq('provider', stored).eq('providerActivityId', args.idempotencyKey),
        )
        .unique();
    // An import stored as `native` before the label existed is the same file under its old label (its
    // key carries the prefix, which is all `backfillGpxProvider` reads). Until that has relabeled it, a
    // replay must still find it: a second row minted here would collide with it once relabeled, and
    // every later `.unique()` on the key would throw. Any other key keeps the two spaces apart.
    const legacyImport = provider === 'gpx' && args.idempotencyKey.startsWith(GPX_KEY_PREFIX);
    const existing = (await byKey(provider)) ?? (legacyImport ? await byKey('native') : null);
    if (existing) {
      if (existing.userId !== profile._id) throw new ConvexError('Idempotency key conflict');
      return existing._id;
    }

    const refusal = trackRefusal(args);
    if (refusal !== null) throw new ConvexError(refusal);
    const path = args.path as LineString;

    // The D199 window, for a file (a recording flushed late is still a record of a skate; it just can't
    // become a report). An old import has no other use than a report that would be refused, and it would
    // otherwise ask "Add a report?" about it and count as fresh evidence for a dormant lake.
    if (provider === 'gpx') {
      const stale = freshnessRefusal(args.endTime, now);
      if (stale === 'too_old') throw new ConvexError(STALE_REPORT_MESSAGE);
      if (stale === 'in_future') throw new ConvexError(FUTURE_REPORT_MESSAGE);
    }

    // Resolve to a lake (D44). A client-supplied id is only a hint — re-resolve unless it checks out,
    // because the device's offline cache can be stale and the body may since have been merged away.
    let resolved: { primary: Id<'waterBodies'> | null; all: Id<'waterBodies'>[] };
    const hinted = args.waterBodyId ? await resolveSurvivor(ctx, args.waterBodyId) : null;
    if (hinted && isListed(hinted)) {
      resolved = { primary: hinted._id, all: [hinted._id] };
    } else {
      resolved = await resolveTrackToBodies(ctx, path);
    }

    // And the bays of that body the track ran through (A09 / D175): majority-of-samples primary,
    // every bay touched, and whether it ran past a bay's drawn mouth. One `by_parent` read on the
    // body just resolved, returning nothing on the ~99% with no bays.
    const bays = await bayStampFor(ctx, resolved.primary, path);

    const activityId = await ctx.db.insert('gpsActivities', {
      userId: profile._id,
      provider,
      providerActivityId: args.idempotencyKey,
      sportType: 'IceSkate',
      startTime: args.startTime,
      endTime: args.endTime,
      ...(args.elapsedSeconds !== undefined ? { elapsedSeconds: args.elapsedSeconds } : {}),
      path,
      ...(resolved.primary !== null ? { waterBodyId: resolved.primary } : {}),
      // Only stored when the skate genuinely spanned more than one body — a single-element array
      // would be noise on every ordinary row.
      ...(resolved.all.length > 1 ? { waterBodyIds: resolved.all } : {}),
      ...(bays.subAreaId !== undefined ? { subAreaId: bays.subAreaId } : {}),
      ...(bays.subAreaIds !== undefined ? { subAreaIds: bays.subAreaIds } : {}),
      ...(bays.leftSubArea !== undefined ? { leftSubArea: bays.leftSubArea } : {}),
      // `pending` = recorded but not yet offered as a report. The recorder prompts on stop; a skate
      // that resolves to nothing goes down the D14 create-or-attach path instead.
      promptState: 'pending',
      detectedAt: now,
    });
    // Standing (A07b): a recorded skate is the strongest evidence there is — someone *was* here — so
    // every body the track resolved to yields if the machine had shelved it.
    for (const bodyId of resolved.all) await activateOnEvidence(ctx, bodyId, 'track');
    return activityId;
  },
});

/** Imports relabeled per pass. Each is one read and one write. */
const GPX_RELABEL_BATCH = 200;

/**
 * Relabel the GPX imports stored as `native` (B03 §11). Importing a file has worked since A10-7, through
 * `ingestTrack`, which could then only write `native`; D239's revert has to be able to find every one of
 * them. Keyed on the file key's prefix, in the index, so it reads only imports. Idempotent: a relabeled
 * row leaves the range. `pnpm exec convex run gpsActivities:backfillGpxProvider`, after the schema that
 * widens the provider has deployed.
 */
export const backfillGpxProvider = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ relabeled: number }> => {
    const rows = await ctx.db
      .query('gpsActivities')
      .withIndex('by_provider_activity', (q) =>
        q
          .eq('provider', 'native')
          .gte('providerActivityId', GPX_KEY_PREFIX)
          .lt('providerActivityId', GPX_KEY_END),
      )
      .take(GPX_RELABEL_BATCH);
    for (const row of rows) await ctx.db.patch(row._id, { provider: 'gpx' });
    if (rows.length === GPX_RELABEL_BATCH) {
      await ctx.scheduler.runAfter(0, internal.gpsActivities.backfillGpxProvider, {});
    }
    return { relabeled: rows.length };
  },
});

/**
 * The bay stamp for a track on a resolved body (A09) — the read around `trackSubAreaStamp`, which is
 * the rule. Empty when the track resolved to nothing or the body has no bays.
 */
export async function bayStampFor(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'> | null,
  path: LineString,
): Promise<ReturnType<typeof trackSubAreaStamp>> {
  const none = { subAreaId: undefined, subAreaIds: undefined, leftSubArea: undefined };
  if (waterBodyId === null) return none;
  const candidates = await stampCandidates(ctx, waterBodyId);
  if (candidates.length === 0) return none;
  const parent = await ctx.db.get(waterBodyId);
  if (!parent) return none;
  return trackSubAreaStamp(path, candidates, parent.polygon as unknown as Polygon | MultiPolygon);
}

/**
 * Move an activity through its report-prompt lifecycle (`pending → prompted → converted | dismissed`).
 * Owner-only: this is a personal record of where someone skated.
 */
export const setPromptState = mutation({
  args: {
    activityId: v.id('gpsActivities'),
    promptState: literals(ACTIVITY_PROMPT_STATES),
  },
  handler: async (ctx, args) => {
    const profile = await requireProfile(ctx);
    const activity = await ctx.db.get(args.activityId);
    if (!activity) throw new ConvexError('Activity not found');
    if (activity.userId !== profile._id) throw new ConvexError('Not your activity');
    // A watch maker's skate is `converted` exactly while a report holds it (B09 §4.3): the 14-day
    // expiry reads every other state, so neither side of that may be written from here.
    // A posted one stays as it is (a late dismissal has nothing left to quiet).
    if (isWatchMaker(activity.provider)) {
      if (activity.linkedReportId !== undefined) return;
      if (args.promptState === 'converted') {
        throw new ConvexError('Post a report to use this skate.');
      }
    }
    await ctx.db.patch(args.activityId, { promptState: args.promptState });
    // Answered by its owner: out of the sweep, so its failing prompt is no longer Machinery's (D258).
    if (args.promptState !== 'pending') await clearPromptMirror(ctx, activity);
  },
});

/**
 * How long a recorded skate sits `pending` before the sweep asks about it (A08 §2.4). Long enough that
 * the recorder's own stop-prompt and a same-day flush from the offline queue get first go, and that
 * a second source of the same skate (a watch syncing when it feels like it) has usually arrived —
 * the dedup below needs both copies in the table before it can pick one. Same idea as the D169 settle
 * window, at a longer timescale.
 */
export const ACTIVITY_PROMPT_DELAY_MS = 3 * 60 * 60 * 1000;
/**
 * Due activities a pass reads at most. A pass continues itself until the run's due range is done
 * (D258), and reads only while it can still afford a skater's prompt at its whole limits, so a heavy
 * window costs a pass, not the run — it used to be one transaction of fifty rows and fifty windows,
 * which a throw (or a read past the limit) failed whole, re-reading the same rows every hour for ever.
 */
const PROMPT_SWEEP_CAP = 50;
/**
 * Rows read per due row's start-time window. A window is ±`ACTIVITY_DEDUP_START_WINDOW_MS` — twenty
 * minutes of one person's skating — so this is a safety bound, not a working size: a window that
 * fills it holds fifty copies of the same skate.
 */
const CANDIDATE_WINDOW_CAP = 50;

/**
 * The `activity_detected` producer (A08 §2.4): find skates still `pending` after the delay, dedup each
 * user's batch first (A08 §2.4a), and file one notification per winner — "You skated on Lake Morey on
 * Tuesday. Add a report?" — flipping the row to `prompted` so it fires once.
 *
 * **Why this exists.** `ingestTrack` inserts every recorded track as `pending`, and the recorder
 * prompts on stop. When the app dies before prompting, or the track flushes from the offline queue
 * hours later on a different screen, that prompt never happens — a completed skate sits in the table
 * that nobody was ever asked about. A06f's `UnreportedSkates` list on the You tab is where the skate
 * *lives*; this is the nudge that says it's there.
 *
 * **Our recorder's skates.** A watch maker's are invited sooner, by the five-minute sweep
 * (`skateInvitations.sweepSkateInvitations`, B09 §5.1), so by this one's delay they have left
 * `pending`; one that hasn't (that sweep fell behind) is invited here through the same step, which
 * re-reads each row, so a skate is never asked about twice.
 *
 * Runs hourly from `crons.ts`. The notification rides the settle queue like every other producer, with
 * no extra debounce: it has already waited hours, and the flush re-checks the activity is still
 * un-linked and un-dismissed before delivering.
 */
export const sweepUnpromptedActivities = internalMutation({
  args: {
    now: v.optional(v.number()),
    /**
     * The run (D258): every pass of a run reads what was due by the moment it started, walking
     * forward from where the last pass stopped (`after`) — so a run tries each row once.
     */
    cutoff: v.optional(v.number()),
    after: v.optional(v.object({ value: v.number(), creationTime: v.number() })),
    /**
     * The tick's clock (B01-8g-2): the first pass's, carried by each continuation so its counts reach
     * the tick's run (`cronRuns.addToTickRun`, the window rule: an hourly cron). Absent on the tick,
     * and on a pass scheduled before the deploy (which then records nothing).
     */
    tickAt: v.optional(v.number()),
  },
  handler: (ctx, args): Promise<PromptSweepResult> =>
    traced(
      'gpsActivities.sweepUnpromptedActivities',
      args,
      async (): Promise<PromptSweepResult> => {
        const now = args.now ?? Date.now();
        // The cron's own tick reads what is due now; a continuation carries its run's cutoff.
        const isTick = args.cutoff === undefined;
        const tickAt = isTick ? Date.now() : args.tickAt;
        const cutoff = args.cutoff ?? now;
        const dueBefore = cutoff - ACTIVITY_PROMPT_DELAY_MS;
        // The batch: due rows from where the last pass stopped, read while the pass can still afford a
        // skater's prompt at its whole limits past them. A row that failed earlier in this run (a pass
        // that stopped part-way re-reads behind its stop) is passed: one attempt a run.
        const read: Doc<'gpsActivities'>[] = [];
        let position: Position | undefined = args.after;
        let exhausted = false;
        while (read.length < PROMPT_SWEEP_CAP && (await affords(ctx, SKATER_READ))) {
          const row = await nextDueActivity(ctx, position, dueBefore);
          if (!row) {
            exhausted = true;
            break;
          }
          position = { value: row.detectedAt, creationTime: row._creationTime };
          read.push(row);
        }
        // Each skater's due rows together — the dedup decides across them — in their own nested
        // transaction, so one skater whose prompt fails never holds up anyone else's.
        const byUser = new Map<Id<'profiles'>, Doc<'gpsActivities'>[]>();
        for (const row of read) {
          if (row.promptFailedRun === cutoff) continue;
          const rows = byUser.get(row.userId);
          if (rows) rows.push(row);
          else byUser.set(row.userId, [row]);
        }
        const out = { prompted: 0, superseded: 0, settled: 0, failed: 0, parked: 0 };
        let stoppedAt: Doc<'gpsActivities'> | undefined;
        for (const [userId, dueRows] of byUser) {
          if (!(await affords(ctx, SKATER_ITEM))) {
            stoppedAt = dueRows[0];
            break;
          }
          const one = await runIsolated<PromptCounts>(
            ctx,
            internal.gpsActivities.promptSkater,
            { userId, dueIds: dueRows.map((r) => r._id), now },
            SKATER_ITEM.limits,
          );
          if (one.ok) {
            out.prompted += one.value.prompted;
            out.superseded += one.value.superseded;
            out.settled += one.value.settled;
            continue;
          }
          out.failed++;
          for (const row of dueRows) {
            const r = await recordPromptFailure(ctx, row, one.errorClass, now, { cutoff });
            if (r === 'parked') out.parked++;
          }
          console.error(`gpsActivities.sweep: a skater's prompt failed (${one.errorClass})`);
        }
        // A stop part-way resumes at the first skater not reached: the rows behind it were settled
        // (out of the range) or failed in this run (passed).
        if (stoppedAt !== undefined) {
          const i = read.indexOf(stoppedAt);
          const before = i > 0 ? read[i - 1] : undefined;
          position = before
            ? { value: before.detectedAt, creationTime: before._creationTime }
            : args.after;
        }
        const more = !exhausted || stoppedAt !== undefined;
        // A fresh transaction always affords a skater; a pass that read and tried nothing and still has
        // work would reschedule itself over the same place for ever.
        if (more && read.length === 0 && byUser.size === 0) {
          throw new Error('gpsActivities.sweepUnpromptedActivities: a pass made no progress');
        }
        if (more && stoppedAt === read[0] && read.length > 0) {
          throw new Error(
            'gpsActivities.sweepUnpromptedActivities: a pass could not afford one skater',
          );
        }
        if (more) {
          await ctx.scheduler.runAfter(0, internal.gpsActivities.sweepUnpromptedActivities, {
            cutoff,
            ...(position !== undefined ? { after: position } : {}),
            ...(args.now !== undefined ? { now: args.now } : {}),
            ...(tickAt !== undefined ? { tickAt } : {}),
          });
        }
        const result = { scanned: read.length, ...out, more };
        // What it reports (D386): a tick that prompted, superseded or settled is a run; a
        // pass adds to its tick's run, and to the day only when it reached the run (N3: `prompted`).
        const spec = NOTIFICATIONS_COUNTS[NOTIFICATIONS_PROMPT_JOB];
        const counts: Record<string, number> = { scanned: read.length, ...out };
        if (!isTick) {
          if (tickAt === undefined) return result;
          const pass = { ...counts, passes: 1 };
          if (await addToTickRun(ctx, NOTIFICATIONS_PROMPT_JOB, tickAt, pass)) {
            await addToNotificationDay(ctx, 'prompt', tickAt, pass);
          }
          return result;
        }
        if (changedSomething(spec, counts) && tickAt !== undefined) {
          await addToNotificationDay(ctx, 'prompt', tickAt, counts);
        }
        return {
          ...result,
          cronReport: cronReportOf(spec, counts, {
            lines: [
              {
                kind: out.failed > 0 ? 'warn' : 'line',
                text: `sweep scanned=${read.length} prompted=${out.prompted} superseded=${out.superseded} settled=${out.settled} failed=${out.failed} parked=${out.parked}${more ? ' (continuing in a new pass)' : ''}`,
                loggedAt: Date.now(),
              },
            ],
          }),
        };
      },
    ),
});

/** What one pass of the prompt sweep did. */
type PromptSweepResult = {
  scanned: number;
  prompted: number;
  superseded: number;
  settled: number;
  failed: number;
  parked: number;
  more: boolean;
  /** The tick's report (core's `NOTIFICATIONS_COUNTS`); a continuation's counts go to the run. */
  cronReport?: CronReport;
};

/** What one skater's prompt did. */
type PromptCounts = { prompted: number; superseded: number; settled: number };

/**
 * One skater's prompt, isolated (D258): the dedup across their candidates and the nudge — generous
 * for any real skater (a window is twenty minutes of one person's skating).
 */
const SKATER_ITEM: ItemBudget = {
  limits: { bytesRead: 8 * MiB, documentsRead: 3000, databaseQueries: 300, documentsWritten: 300 },
  reserve: { bytesRead: 1 * MiB, documentsRead: 200, databaseQueries: 100, documentsWritten: 200 },
};
/** Reading one more due row (a recording is at most a document) with a skater's prompt past it. */
const SKATER_READ: ItemBudget = {
  limits: SKATER_ITEM.limits,
  reserve: { ...SKATER_ITEM.reserve, bytesRead: SKATER_ITEM.reserve.bytesRead + MiB },
};

/** The next due, unparked row after `at` (`by_prompt_parked_detected`: detected, then created). */
async function nextDueActivity(
  ctx: MutationCtx,
  at: Position | undefined,
  dueBefore: number,
): Promise<Doc<'gpsActivities'> | null> {
  if (at !== undefined) {
    const tied = await ctx.db
      .query('gpsActivities')
      .withIndex('by_prompt_parked_detected', (q) =>
        q
          .eq('promptState', 'pending')
          .eq('promptParkedAt', undefined)
          .eq('detectedAt', at.value)
          .gt('_creationTime', at.creationTime),
      )
      .first();
    if (tied && tied.detectedAt <= dueBefore) return tied;
  }
  return ctx.db
    .query('gpsActivities')
    .withIndex('by_prompt_parked_detected', (q) => {
      const head = q.eq('promptState', 'pending').eq('promptParkedAt', undefined);
      return at !== undefined
        ? head.gt('detectedAt', at.value).lte('detectedAt', dueBefore)
        : head.lte('detectedAt', dueBefore);
    })
    .first();
}

/**
 * Record a failed prompt on a row, by the rule (`lib/attempts`): one more in a row, its class, the
 * run it failed in (so the run passes it); parked at the third — out of the due range, still on the
 * skater's own list of unreported skates, tried again by the daily retry.
 */
export async function recordPromptFailure(
  ctx: MutationCtx,
  row: Doc<'gpsActivities'>,
  errorClass: string,
  now: number,
  opts: { cutoff?: number; byDailyRetry?: boolean },
): Promise<'failed' | 'parked'> {
  const { next, parked } = failedAttempt(
    {
      attempts: row.promptAttempts,
      errorClass: row.promptErrorClass,
      parkedAt: row.promptParkedAt,
      retriedAt: row.promptRetriedAt,
    },
    errorClass,
    now,
    opts.byDailyRetry,
  );
  await ctx.db.patch(row._id, {
    promptAttempts: next.attempts,
    promptErrorClass: next.errorClass,
    promptParkedAt: next.parkedAt,
    promptRetriedAt: next.retriedAt,
    ...(opts.cutoff !== undefined ? { promptFailedRun: opts.cutoff } : {}),
  });
  await mirrorFailure(ctx, 'prompts', row._id, next, now);
  return parked ? 'parked' : 'failed';
}

/**
 * A row that leaves `pending` some way other than its own prompt (its owner answered, a report took
 * it, the dedup settled it as another copy's) takes its mirrored failure with it (D258), so Machinery
 * never counts a prompt nobody will try again. A small read only for a row that had failed.
 */
async function clearPromptMirror(
  ctx: MutationCtx,
  row: Pick<Doc<'gpsActivities'>, '_id' | 'promptAttempts'>,
): Promise<void> {
  if (row.promptAttempts !== undefined) await clearFailure(ctx, 'prompts', row._id);
}

/** A row's attempt state, cleared: its prompt went through (`lib/attempts`, progress). */
const CLEARED_PROMPT = {
  promptAttempts: undefined,
  promptErrorClass: undefined,
  promptParkedAt: undefined,
  promptRetriedAt: undefined,
  promptFailedRun: undefined,
};

/**
 * **One skater's due rows, prompted** — as its own nested transaction (D258). The rows are re-read: a
 * row already settled (by a link, a dismissal, or this skater's prompt from another pass) is skipped.
 * What it does is the sweep's rule as it always was (A08 §2.4, §2.4a): a linked row is `converted`,
 * an already-superseded one `dismissed`; the rest are deduped against everything of the skater's
 * that could be the same skate, and each winner is asked once.
 */
export const promptSkater = internalMutation({
  args: {
    userId: v.id('profiles'),
    dueIds: v.array(v.id('gpsActivities')),
    now: v.number(),
  },
  handler: (ctx, { userId, dueIds, now }): Promise<PromptCounts> =>
    asItem(userId, async () => {
      let settled = 0;
      const dueRows: Doc<'gpsActivities'>[] = [];
      for (const id of dueIds) {
        const row = await ctx.db.get(id);
        if (row?.promptState !== 'pending' || row.userId !== userId) continue;
        // Its prompt is going through: whatever it failed with before is cleared, in this write.
        const cleared = row.promptAttempts !== undefined || row.promptParkedAt !== undefined;
        if (cleared) {
          await ctx.db.patch(row._id, CLEARED_PROMPT);
          await clearFailure(ctx, 'prompts', row._id);
        }
        // Link first: a linked row is `converted` whether or not it was also superseded (the loser
        // loop below leaves a loser its link when the winner has a report of its own).
        if (row.linkedReportId !== undefined) {
          await ctx.db.patch(row._id, { promptState: 'converted' });
          settled++;
          continue;
        }
        if (row.supersededByActivityId !== undefined) {
          await ctx.db.patch(row._id, { promptState: 'dismissed' });
          settled++;
          continue;
        }
        dueRows.push(row);
      }
      let prompted = 0;
      let superseded = 0;
      if (dueRows.length === 0) return { prompted, superseded, settled };
      const candidates = await sameSkateCandidates(ctx, userId, dueRows);
      const candidateById = new Map(candidates.map((c) => [c._id, c]));
      const result = dedupActivities(candidates.map(toDedupActivity));
      // A loser the user had already been asked about (`prompted`) or had waved off (`dismissed`)
      // settles the *skate*, not the row: the winner inherits that answer, so a phone copy that
      // flushes a day after the watch copy was prompted doesn't ask a second time about the same
      // afternoon — the double prompt A08 §2.4a exists to prevent.
      const inherited = new Map<Id<'gpsActivities'>, 'prompted' | 'dismissed'>();
      // A watch maker's winner over a copy already reported from, whose link couldn't move onto it
      // (D485): the skate is reported, so the watch copy has nothing left to invite. It goes below,
      // and the reported copy stands on its own. Winner → the reported copy.
      const reportedElsewhere = new Map<Id<'gpsActivities'>, Id<'gpsActivities'>>();
      for (const { loser, winner } of result.superseded) {
        const loserId = loser.id as Id<'gpsActivities'>;
        const winnerId = winner.id as Id<'gpsActivities'>;
        const loserRow = candidateById.get(loserId);
        if (!loserRow) continue;
        if (loserRow.promptState === 'dismissed') inherited.set(winnerId, 'dismissed');
        else if (loserRow.promptState === 'prompted' && !inherited.has(winnerId)) {
          inherited.set(winnerId, 'prompted');
        }
        // The link moves rather than breaks: a report must never lose its path to a dedup. Moved,
        // not copied — a loser that kept `linkedReportId` would survive account deletion as a
        // "published" track, and the winner's report would render the loser's path. Only an intact
        // pair moves: the report must point back at this loser, the winner must be free, and the
        // winner must be able to *carry* what the report renders — a stub with no path (a watch
        // that reported "started 14:02" and nothing else) would leave the report's map empty, which
        // is the loss this move exists to prevent. When it can't move — both copies were reported
        // from, or the winner is a stub — the loser keeps its link and stays `converted` (below);
        // `listTracksForBody` skips superseded rows, so the skate still draws once on the aggregate
        // layer. The winner is re-read rather than taken from the pre-loop snapshot, because two
        // losers of one winner would otherwise both see it unlinked and the second would overwrite
        // the first's link.
        let moved = false;
        if (loserRow.linkedReportId !== undefined) {
          const winnerRow = await ctx.db.get(winnerId);
          const report = await ctx.db.get(loserRow.linkedReportId);
          if (
            winnerRow &&
            winnerRow.linkedReportId === undefined &&
            (winnerRow.path !== undefined || loserRow.path === undefined) &&
            // Never onto a copy that goes with the account (D485): it would take the report's track
            // with it at deletion, where the copy the report was filed from would have stayed.
            !isAccountBoundTrackProvider(winnerRow.provider) &&
            report &&
            report.activityId === loserId
          ) {
            await ctx.db.patch(winnerId, {
              linkedReportId: loserRow.linkedReportId,
              promptState: 'converted',
              // The aggregate layer reaches a track through its body (`by_water_body_start_time`),
              // so a winner the resolver couldn't place would take the link and vanish from the
              // lake. It inherits the loser's lake instead — the match rule already vouched for it
              // (equal, or one side unresolved).
              ...(winnerRow.waterBodyId === undefined && loserRow.waterBodyId !== undefined
                ? {
                    waterBodyId: loserRow.waterBodyId,
                    ...(loserRow.waterBodyIds !== undefined
                      ? { waterBodyIds: loserRow.waterBodyIds }
                      : {}),
                    // And the lake's bays with it (A09): the stamp is a fact about the same skate.
                    ...(loserRow.subAreaId !== undefined ? { subAreaId: loserRow.subAreaId } : {}),
                    ...(loserRow.subAreaIds !== undefined
                      ? { subAreaIds: loserRow.subAreaIds }
                      : {}),
                    ...(loserRow.leftSubArea !== undefined
                      ? { leftSubArea: loserRow.leftSubArea }
                      : {}),
                  }
                : {}),
            });
            await ctx.db.patch(report._id, { activityId: winnerId });
            moved = true;
          }
        }
        const winnerProvider = candidateById.get(winnerId)?.provider;
        if (
          !moved &&
          loserRow.linkedReportId !== undefined &&
          winnerProvider !== undefined &&
          isWatchMaker(winnerProvider) &&
          !reportedElsewhere.has(winnerId)
        ) {
          reportedElsewhere.set(winnerId, loserId);
        }
        // A watch maker's copy that lost holds nothing anyone can use (the founder's answer 9): it is
        // deleted as it loses, its bell rows handed to the copy that stayed, unless it is still the
        // track of a report the link couldn't move from.
        if (isWatchMaker(loserRow.provider) && (moved || loserRow.linkedReportId === undefined)) {
          if (moved) await ctx.db.patch(loserId, { linkedReportId: undefined });
          await clearPromptMirror(ctx, loserRow);
          const current = await ctx.db.get(loserId);
          if (current) await deleteDeliveredSkate(ctx, current, { handTo: winnerId });
          superseded++;
          continue;
        }
        await ctx.db.patch(loserId, {
          supersededByActivityId: winnerId,
          // `dismissed` takes it off every list and out of the sweep's range. A loser whose link
          // could *not* move (the winner has a report of its own) is still a reported skate and stays
          // `converted` — a linked row reading `dismissed` would contradict the lifecycle
          // `linkActivityToReport` writes, and `dismissed` is not what the person said about it.
          promptState: !moved && loserRow.linkedReportId !== undefined ? 'converted' : 'dismissed',
          ...(moved ? { linkedReportId: undefined } : {}),
        });
        await clearPromptMirror(ctx, loserRow);
        superseded++;
      }

      for (const [winnerId, reportedId] of reportedElsewhere) {
        const winnerRow = await ctx.db.get(winnerId);
        if (winnerRow === null || winnerRow.linkedReportId !== undefined) continue;
        await clearPromptMirror(ctx, winnerRow);
        await deleteDeliveredSkate(ctx, winnerRow, { handTo: reportedId });
        superseded++;
      }

      // Who the nudge would go to — and whether they could act on it. A minor can record for
      // themselves but can never file a report (D41), and a restricted poster (D57) can't either, so
      // "Add a report?" would be a call to action the app then refuses. The row is still flipped to
      // `prompted` below ("considered"), for the same reason a switched-off toggle flips it.
      const recipient = await ctx.db.get(userId);
      const canReport =
        recipient !== null &&
        !isMinor(recipient.dateOfBirth, now) &&
        recipient.canPostReports !== false;

      const dueIdSet = new Set(dueRows.map((r) => r._id));
      // Each lake's zone read once, however many of its skates are invited here.
      const lakeZones = new Map<Id<'waterBodies'>, string | null>();
      for (const winner of result.winners) {
        const id = winner.id as Id<'gpsActivities'>;
        const answered = inherited.get(id);
        // A winner that isn't due yet waits for a later tick — unless a loser handed it an answer,
        // which has to land *now*: that loser was superseded above and is out of the candidate set
        // from here on, so an answer not applied on this tick is gone, and the winner would be asked
        // about a skate the person already answered for (the very double prompt A08 §2.4a exists to stop).
        if (answered === undefined && !dueIdSet.has(id)) continue;
        const row = await ctx.db.get(id);
        // Re-read: a link or a dismissal may have landed above, or between the scan and here.
        if (row?.promptState !== 'pending' || row.linkedReportId !== undefined) continue;
        if (answered !== undefined) {
          await ctx.db.patch(id, { promptState: answered });
          // A winner outside this run's due rows (parked, say) leaves `pending` here.
          await clearPromptMirror(ctx, row);
          continue;
        }
        // A watch skate's invitation carries its evening reminder's hour with it (B09 §5.1).
        const remindAt =
          canReport && isWatchMaker(row.provider)
            ? reminderDueAt(now, await reminderZone(ctx, row, recipient, lakeZones))
            : null;
        await ctx.db.patch(id, {
          promptState: 'prompted',
          ...(remindAt !== null ? { reminderDueAt: remindAt } : {}),
        });
        prompted++;
        if (!canReport) continue;
        await enqueueActorNotification(ctx, {
          recipientId: userId,
          targetId: id,
          trigger: { kind: 'activity', activityId: id },
          now,
          flushAfter: now, // already waited hours; the next flush tick delivers
        });
      }
      return { prompted, superseded, settled };
    }),
});

/**
 * The zone a watch skate's evening is read in (B09 §5.1): its lake's (`lib/lakeTimeZone`), else the
 * person's own, else none, and no reminder follows. `lakeZones` keeps each lake's answer for the
 * call, since a lake's document can be most of a megabyte.
 */
async function reminderZone(
  ctx: MutationCtx,
  row: Doc<'gpsActivities'>,
  person: Doc<'profiles'> | null,
  lakeZones: Map<Id<'waterBodies'>, string | null>,
): Promise<string | null> {
  let lake: string | null = null;
  if (row.waterBodyId !== undefined) {
    const known = lakeZones.get(row.waterBodyId);
    if (known !== undefined) lake = known;
    else {
      const body = await ctx.db.get(row.waterBodyId);
      lake = body ? await lakeTimeZone(ctx, body) : null;
      lakeZones.set(row.waterBodyId, lake);
    }
  }
  if (lake !== null) return lake;
  const own = person?.timezone;
  return own !== undefined && isRegionTimeZone(own) ? own : null;
}

/**
 * Everything of this user's that the dedup should see alongside the due rows: every activity of
 * theirs that *could* be the same skate as a due row, `pending` or not — a converted watch copy is
 * still the better copy of a skate the phone recorded, and a copy that was prompted a week ago is
 * the answer the winner inherits.
 *
 * Read as one start-time window per due row (`by_user_start_time`, ±`ACTIVITY_DEDUP_START_WINDOW_MS`
 * — the dedup's own rule for "could be the same skate"), so the set is exact whatever else the
 * person has recorded since. It used to be their fifty most recently *inserted* rows, which is a
 * different set: an already-prompted watch copy behind fifty later syncs fell out of it, the sweep
 * couldn't inherit its answer, and the skate was asked about twice (PR #53 review). The due rows are
 * always in the set regardless of the window cap: a due row the read didn't reach would never be a
 * winner or a loser, so it would never leave the `pending` range, and the sweep would re-read it
 * every hour for ever. (The superseded filter below can't strand a due row for the same reason: the
 * sweep settles superseded due rows before it gets here.)
 */
async function sameSkateCandidates(
  ctx: MutationCtx,
  userId: Id<'profiles'>,
  dueRows: Doc<'gpsActivities'>[],
): Promise<Doc<'gpsActivities'>[]> {
  const byId = new Map<Id<'gpsActivities'>, Doc<'gpsActivities'>>();
  for (const row of dueRows) byId.set(row._id, row);
  for (const due of dueRows) {
    const nearby = await ctx.db
      .query('gpsActivities')
      .withIndex('by_user_start_time', (q) =>
        q
          .eq('userId', userId)
          .gte('startTime', due.startTime - ACTIVITY_DEDUP_START_WINDOW_MS)
          .lte('startTime', due.startTime + ACTIVITY_DEDUP_START_WINDOW_MS),
      )
      .take(CANDIDATE_WINDOW_CAP);
    for (const row of nearby) byId.set(row._id, row);
  }
  return [...byId.values()].filter((r) => r.supersededByActivityId === undefined);
}

/** A row as the same-skate rule (core's `activitiesMatch`) reads it. */
export function toDedupActivity(row: Doc<'gpsActivities'>): DedupActivity {
  return {
    id: row._id,
    userId: row.userId,
    provider: row.provider,
    startTime: row.startTime,
    ...(row.endTime !== undefined ? { endTime: row.endTime } : {}),
    ...(row.waterBodyId !== undefined ? { waterBodyId: row.waterBodyId } : {}),
    ...(row.waterBodyIds !== undefined ? { waterBodyIds: row.waterBodyIds } : {}),
  };
}

/**
 * How far `linkActivityToReport` and `listTracksForBody` follow `supersededByActivityId` before
 * giving up. A chain is a winner that was itself out-ranked on a later tick — two or three rows in
 * the worst plausible case — and the bound is only so a cycle written by some future bug can't spin
 * a function.
 */
const MAX_SUPERSESSION_HOPS = 8;

/**
 * Wire an activity to the report it backs — the join `reports.create` calls after inserting a report
 * with an `activityId`. Kept as a helper (not a public mutation) so the two sides can only ever be
 * written together, inside one transaction: a half-linked pair would render a path on a report the
 * activity doesn't point back to, and the aggregate layer's privacy predicate reads the *activity*
 * side (`linkedReportId`), so a missing back-link would silently drop a track from the map.
 *
 * **A superseded copy hands the link to its winner** (A08 §2.4a), the same move `sweepUnpromptedActivities`
 * makes when it finds a linked loser — only here the order is reversed: the sweep ran first and the
 * link arrives after. The report form can hold an activity id for hours (drive home, fill it in), and
 * the hourly sweep may have picked a better copy of that skate in between. Linking the loser would
 * leave the winner un-linked and `pending`, to be prompted later about a skate already reported — the
 * double prompt A08 §2.4a exists to stop — and the skate off the aggregate layer, which skips superseded
 * rows. Redirecting keeps `reports.activityId` and `linkedReportId` pointing at each other, which is
 * the invariant this helper exists for.
 */
export async function linkActivityToReport(
  ctx: MutationCtx,
  activityId: Id<'gpsActivities'>,
  reportId: Id<'reports'>,
  userId: Id<'profiles'>,
): Promise<void> {
  const requested = await ctx.db.get(activityId);
  if (!requested) throw new ConvexError('Activity not found');
  if (requested.userId !== userId) throw new ConvexError('Not your activity');
  // D199 holds for an imported track at the link as well as the ingest: a file imported within the window
  // can be attached days later, under a report whose own end time says something fresher. A watch
  // maker's held skate the same way: offered only while it can still be posted (the founder's answer 2).
  if (
    (requested.provider === 'gpx' || isWatchMaker(requested.provider)) &&
    freshnessRefusal(requested.endTime ?? requested.startTime, Date.now()) === 'too_old'
  ) {
    throw new ConvexError({ code: 'stale_report', message: STALE_REPORT_MESSAGE });
  }
  // Posting from a watch maker's skate has a switch of its own (B09 §9), closed until opened.
  if (isWatchMaker(requested.provider)) {
    const closed = await watchPostingRefusal(ctx, userId, requested.provider);
    if (closed !== null) throw new ConvexError(closed);
  }
  let activity = requested;
  for (
    let hops = 0;
    activity.supersededByActivityId !== undefined && hops < MAX_SUPERSESSION_HOPS;
    hops++
  ) {
    const winner = await ctx.db.get(activity.supersededByActivityId);
    // A dangling pointer (the winner went with an account-deletion pass) leaves the link where it
    // was asked for; the ownership check is belt-and-braces, since the sweep dedups within a user.
    if (!winner || winner.userId !== userId) break;
    // The report's path must survive the redirect: a stub winner (start and end, no track) does not
    // take the link off a copy that has one — the same rule the sweep's move applies.
    if (winner.path === undefined && activity.path !== undefined) break;
    // Nor onto a copy that goes with the account (D485), as in the sweep's move: the report keeps
    // the copy it was filed from, which outlives the account where that one wouldn't.
    if (isAccountBoundTrackProvider(winner.provider)) break;
    activity = winner;
  }
  // A winner already carrying another report keeps it, and this report links the copy it was filed
  // from — the state the sweep leaves when a link cannot move (both copies reported from): the
  // aggregate layer draws the winner's track, this report still shows its own. Refusing here would
  // block a report over a dedup the person never saw.
  if (
    activity._id !== requested._id &&
    activity.linkedReportId !== undefined &&
    activity.linkedReportId !== reportId
  ) {
    activity = requested;
  }
  if (activity.linkedReportId !== undefined && activity.linkedReportId !== reportId) {
    throw new ConvexError('This skate is already attached to another report');
  }
  await ctx.db.patch(activity._id, { linkedReportId: reportId, promptState: 'converted' });
  await clearPromptMirror(ctx, activity);
  // Posting drops a watch skate's per-point times (B09 §4.2): the report keeps when it started and
  // ended, and nothing else needs them once the photos are placed.
  // Its invitation's map and any evening reminder go too: the skate is reported.
  if (isWatchMaker(activity.provider)) {
    await dropHeldTimes(ctx, activity._id);
    await dropInviteMap(ctx, activity, { keepRow: true });
    if (activity.reminderDueAt !== undefined) {
      await ctx.db.patch(activity._id, { reminderDueAt: undefined });
    }
  }
  if (activity._id !== activityId) await ctx.db.patch(reportId, { activityId: activity._id });
}

/** A watch skate's held times, gone (B09 §4.2): at its posting, and with the skate. */
async function dropHeldTimes(ctx: MutationCtx, activityId: Id<'gpsActivities'>): Promise<void> {
  for (const row of await ctx.db
    .query('heldTrackTimes')
    .withIndex('by_activity', (q) => q.eq('activityId', activityId))
    .take(4)) {
    await ctx.db.delete(row._id);
  }
}

/** The shape the map layers consume — a path plus the metadata the drawer shows. */
export interface ActivityPathView {
  activityId: Id<'gpsActivities'>;
  path: LineString;
  /**
   * Whether the ends were trimmed because this report withheld its put-in — the same flag the
   * aggregate layer returns, so a client can say "start and end hidden" rather than drawing a
   * shortened line that reads as the whole skate.
   */
  clipped: boolean;
  startTime: number;
  endTime?: number;
  elapsedSeconds?: number;
  /**
   * The device credit (B09 §6): *Garmin fēnix 8*, for a skate a watch maker delivered; absent on our
   * own recordings and imports. Every display of the track to anyone carries it.
   */
  credit?: string;
}

/**
 * The recorded path behind a report, for the report-detail map (display-only — there is no "draw"
 * action anywhere in the app; a path only ever comes from a recorded track).
 *
 * Visible to anyone who can see the report: publishing a report *is* the consent for its path (D58).
 * Returns `null` when the report has no track, which is the common case (D24 — a report never
 * requires a path).
 *
 * **Put-in clipping applies here too (A03, 2026-07-27).** It didn't, and the gap was the kind that hides
 * in plain sight: `showPutIn === false` was honored by `listTracksForBody` 60 lines below (clipping
 * `PUT_IN_CLIP_M` off both ends) and by `putIns.listForBody` (hiding the pin), while this query — the
 * simpler one, sitting right next to them — returned the raw path to *every* viewer. The doc comment on
 * the aggregate layer even claimed this view showed "its **author** their full path", but there was no
 * owner check to make that true. So a skater who withheld their put-in still had the first and last
 * 150 m of their track — the part that starts at a door — drawn on a public page.
 *
 * The author and moderators still see the whole line (the author needs their own track back; a
 * moderator judging a report needs what it actually claims). Everyone else gets what the aggregate
 * layer would have given them, so the two paths can no longer disagree about the same track.
 */
export const getForReport = query({
  args: { reportId: v.id('reports') },
  handler: async (ctx, args): Promise<ActivityPathView | null> => {
    if (await signedOut(ctx)) return null;
    const report = await ctx.db.get(args.reportId);
    if (!report || report.activityId === undefined) return null;
    // Resolved once and reused by both gates below — the moderation check and the clip ask the same
    // "is this the author or a moderator?" question, and a second `getCurrentProfile` would be a
    // second read for an answer we already have.
    const viewer = await getCurrentProfile(ctx);
    const privileged =
      (viewer !== null && viewer._id === report.authorId) ||
      viewer?.role === 'moderator' ||
      viewer?.role === 'admin';
    // Moderation-hidden reports don't leak their path either.
    if (report.moderationStatus !== 'visible' && !privileged) return null;

    const activity = await ctx.db.get(report.activityId);
    if (activity === null) return null;
    if (activity.path?.type !== 'LineString') return null;

    const path =
      report.showPutIn === false && !privileged
        ? clipPathEnds(activity.path as LineString, PUT_IN_CLIP_M)
        : (activity.path as LineString);
    // Entirely-endpoints tracks come back null — the same call `listTracksForBody` makes, for the same
    // reason: a stub that is only the clipped region points straight at what the clip protects.
    if (path === null) return null;

    return {
      activityId: activity._id,
      path,
      clipped: path !== activity.path,
      startTime: activity.startTime,
      ...(activity.endTime !== undefined ? { endTime: activity.endTime } : {}),
      ...(activity.elapsedSeconds !== undefined ? { elapsedSeconds: activity.elapsedSeconds } : {}),
      ...creditOf(activity),
    };
  },
});

/** `{ credit }` for a watch maker's skate, else nothing (B09 §6.1). */
function creditOf(activity: Pick<Doc<'gpsActivities'>, 'provider' | 'deviceModel'>): {
  credit?: string;
} {
  const credit = deviceCredit(activity.provider, activity.deviceModel);
  return credit !== null ? { credit } : {};
}

/**
 * The signed-in user's own recent skates — the recorder's history and the source of the "turn this
 * into a report?" prompt. Owner-scoped by construction: there is no query anywhere that returns
 * another person's unpublished tracks.
 */
export const listMine = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const profile = await getCurrentProfile(ctx);
    if (!profile) return [];
    const limit = Math.min(Math.max(args.limit ?? 20, 1), 50);
    const activities = await ctx.db
      .query('gpsActivities')
      .withIndex('by_user', (q) => q.eq('userId', profile._id))
      .order('desc')
      // A superseded copy is skipped — the better copy is in the list already — and skipped *before*
      // the take, so it doesn't eat a slot and hand back fewer than `limit` while older skates exist.
      .filter((q) => q.eq(q.field('supersededByActivityId'), undefined))
      .take(limit);
    return await Promise.all(
      activities.map(async (a) => {
        const body = a.waterBodyId ? await ctx.db.get(a.waterBodyId) : null;
        return {
          activityId: a._id,
          startTime: a.startTime,
          endTime: a.endTime,
          elapsedSeconds: a.elapsedSeconds,
          promptState: a.promptState,
          linkedReportId: a.linkedReportId,
          waterBodyId: a.waterBodyId,
          waterBodyIds: a.waterBodyIds,
          waterBodyName: body?.name ?? null,
          path: a.path ?? null,
        };
      }),
    );
  },
});

/**
 * **What these skates of the signed-in person's are**: when, and on which lakes, for telling one from
 * another copy of it (core's `activitiesMatch`). By id, where `listMine` has the newest few: a draft
 * can hold one from longer ago, or one the dedup has since set aside. Anyone else's is left out.
 */
export const mineByIds = query({
  args: { activityIds: v.array(v.id('gpsActivities')) },
  handler: async (ctx, { activityIds }) => {
    const profile = await getCurrentProfile(ctx);
    if (!profile) return [];
    // One Post's worth.
    const rows = await Promise.all(
      activityIds.slice(0, POST_MAX_REPORTS).map((id) => ctx.db.get(id)),
    );
    return rows.flatMap((row) =>
      row === null || row.userId !== profile._id
        ? []
        : [
            {
              activityId: row._id,
              startTime: row.startTime,
              endTime: row.endTime,
              waterBodyId: row.waterBodyId,
              waterBodyIds: row.waterBodyIds,
            },
          ],
    );
  },
});

/**
 * Cap on the tracks returned for one body. A giant, popular lake (Champlain) will eventually
 * accumulate more paths than are worth drawing, and past a certain density the overlay says the same
 * thing with 200 lines as with 2,000. Newest first, so the cap drops the faintest, not the freshest.
 *
 * The count of what was dropped is returned alongside — a silently truncated map reads as "this is
 * everything", which is exactly the sort of quiet lie the Phase 07 "no silent caps" rule exists to stop.
 */
const MAX_TRACKS_PER_BODY = 200;
/**
 * Rows the aggregate read may scan to fill its `limit`. The scan skips for five reasons — no path,
 * no link, a hidden report, an opted-out author, a superseded copy whose winner draws — and a skip
 * used to spend one of the `limit` slots, so a lake with enough undrawable rows at the top of the
 * index returned fewer tracks than it had (PR #53 review). The scan now runs until `limit` drawable
 * tracks are in hand, and this bounds it: at ~2 reads per row it is a quarter of the read budget.
 */
const TRACK_SCAN_CAP = 2 * MAX_TRACKS_PER_BODY;

/** One aggregated public track, with how much it counts. */
export interface AggregateTrackView {
  activityId: Id<'gpsActivities'>;
  path: LineString;
  /**
   * How much the skate counts at the moment the server answered, on 0–1, by its own age
   * (`trackRecencyWeight`, D488). Phone builds from before D488 draw it as the line's
   * opacity; a map that has `startTime` weighs the skate at its own clock instead.
   */
  opacity: number;
  /**
   * When the skate started, held to the start of its hour (`trackPublishedStart`) — the clock
   * its weight is on (D488). Added in D488; an older client ignores it.
   */
  startTime: number;
  /** Whether this track was clipped at the ends because its report withheld its put-in. */
  clipped: boolean;
}

/**
 * The **aggregate tracks layer** for one water body (D58) — where people skated lately: skates that
 * started in the last ten days (D488), newest first, each with the weight its age gives it. The maps
 * draw them as hexagons on a lattice; phone builds from before D488 draw each as a fading line.
 *
 * Privacy here is structural, not a filter someone has to remember to write. Four things gate it, and
 * every one of them is a property of data that already exists rather than a new consent surface:
 *
 * 1. **Publish-is-consent.** Only tracks linked to a **visible** report aggregate. Filing a public
 *    report *is* the act of sharing — there's no separate `sharedToAggregate` flag, because a second
 *    flag would let the two disagree and would ask people to consent twice to one thing.
 * 2. **Minors excluded by construction.** Minors can't post reports (D41), so their tracks never link
 *    to one and can never reach here. Nothing checks an age; the exclusion falls out of the model.
 * 3. **Put-in-gated clipping.** The report's existing `showPutIn` opt-out doubles as the clipping
 *    consent: shared put-in ⇒ full path (it's a declared public access point we *want* to surface);
 *    withheld ⇒ the first and last 150 m are cut, so a skate that started in a back yard can't point
 *    at the house. The report's own detail view still shows its author their full path.
 * 4. **Global opt-out.** `profiles.excludeTracksFromAggregate` drops a person's tracks retroactively.
 *
 * Deliberately **no k-anonymity threshold** (D58): a single skater's public path renders. A public
 * report is meant to be shared, the path is already on it, and a contributor-count gate would render
 * an empty map for the entire alpha while protecting nothing that publishing hadn't already decided.
 *
 * Scoped **per body**, like Phase 09a hazards — never a cross-viewport spatial scan, which is the
 * read-cap-fragile path `listInViewport` has already had to be fixed for twice.
 */
export const listTracksForBody = query({
  args: {
    waterBodyId: v.id('waterBodies'),
    limit: v.optional(v.number()),
    /**
     * Which season's paths (D63) — absent ⇒ this one. Only skates from the last ten days are ever
     * returned (D488), so a past season answers with none. Kept so phone builds that browse a past
     * season still get an answer. See `by_water_body_start_time` for the field.
     */
    season: v.optional(v.number()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    tracks: AggregateTrackView[];
    truncated: number;
    /**
     * The watch makers among the drawn skates (B09 §6.4), sorted, each once: the layer's credit
     * line (core's `tracksCreditLine`). Never which mark is whose, never a device model.
     */
    makers: string[];
  }> => {
    const body = await resolveSurvivor(ctx, args.waterBodyId);
    // Reachable and not removed (A07b): a dormant lake's tracks are its history and the reason it may
    // come back; a taken-down pond's would publish exactly the ground somebody asked us to stop
    // showing.
    if (!body || !isListed(body) || standingOf(body).standing === 'removed') {
      return { tracks: [], truncated: 0, makers: [] };
    }

    const limit = Math.min(Math.max(args.limit ?? MAX_TRACKS_PER_BODY, 1), MAX_TRACKS_PER_BODY);
    // Sanitized, not trusted: a `NaN` off the wire is an index bound that matches nothing, which would
    // draw an empty lake rather than refusing the question.
    const now = Date.now();
    const season = resolveSeason(args.season, seasonOf(now));
    // The last ten days, inside the season asked for (D488, D63): an older skate says nothing useful
    // about the ice today, and is not read at all. A past season's window is empty, so it reads
    // nothing. The bound is in the index, so a busy lake's older rows never spend the scan.
    // `+ 1`: a skate exactly ten days old counts for nothing (`trackRecencyWeight`), so it isn't read.
    // And not past the hour of clock skew a skate time may have: a start further out would count in
    // full until ten days after a date that hasn't come (`trackWindowEndMs`). That bound is a filter,
    // not the index's: an index range ending at `now` would leave every later skate outside what an
    // open map's subscription read, and a skate posted while the lake is open would never arrive.
    const from = Math.max(seasonStartMs(season), trackWindowStartMs(now) + 1);
    const until = seasonEndMs(season);
    const latest = trackWindowEndMs(now);
    if (from >= until) return { tracks: [], truncated: 0, makers: [] };
    const scanned = await ctx.db
      .query('gpsActivities')
      .withIndex('by_water_body_start_time', (q) =>
        q.eq('waterBodyId', body._id).gte('startTime', from).lt('startTime', until),
      )
      .order('desc')
      // A superseded copy that carries no link never draws — publish-is-consent would skip it anyway,
      // so it is filtered in the index scan rather than costing a row of the scan cap. A superseded
      // copy that *kept* its link is the rare case and is decided against its winner below. A start
      // dated past the clock skew is skipped here too, so a run of them can't spend the scan cap.
      .filter((q) =>
        q.and(
          q.lt(q.field('startTime'), latest),
          q.or(
            q.eq(q.field('supersededByActivityId'), undefined),
            q.neq(q.field('linkedReportId'), undefined),
          ),
        ),
      )
      .take(TRACK_SCAN_CAP);

    const optOutCache = new Map<Id<'profiles'>, boolean>();
    const reportCache = new Map<Id<'reports'>, Doc<'reports'> | null>();
    /** The row's linked report if the row can draw on its own terms — a track, a link, a visible report. */
    async function drawableReport(row: Doc<'gpsActivities'>): Promise<Doc<'reports'> | null> {
      if (row.path?.type !== 'LineString') return null;
      // (1) Publish-is-consent: no linked report ⇒ never aggregates. This is also what keeps a
      // minor's recording out, since a minor can't have filed the report it would need (D41).
      if (row.linkedReportId === undefined) return null;
      let report = reportCache.get(row.linkedReportId);
      if (report === undefined) {
        report = await ctx.db.get(row.linkedReportId);
        reportCache.set(row.linkedReportId, report);
      }
      return report?.moderationStatus === 'visible' ? report : null;
    }
    const tracks: AggregateTrackView[] = [];
    const makers = new Set<string>();
    // Scan until one more than `limit` is drawable: the extra is the `truncated` flag, and finding
    // it is the only honest way to say "there is more" (the `cap + 1` trick from `lib/scan.ts`).
    let drawable = 0;
    for (const activity of scanned) {
      if (drawable > limit) break;
      const report = await drawableReport(activity);
      if (!report) continue;
      // (1b) A superseded copy that kept its link — the dedup (`sweepUnpromptedActivities`) couldn't
      // move it, because the winner had a report of its own or had no path to give the report.
      // Draw each skate once, from the copy that *can* draw it: if the winner draws on its own terms
      // it is the one on the map and this loser is skipped; if the winner is a path-less stub, or
      // its report has since been hidden, this loser is the only drawable copy of a published skate
      // and must not vanish (PR #53 review). Its report always shows its own path (`getForReport`).
      // The whole chain is walked, not one hop: a winner out-ranked on a later tick is a chain, and
      // an intermediate that can't draw must not let this copy render *alongside* the terminal
      // winner that can. The rule is "the highest-ranked copy that can draw", so this copy yields
      // to any drawable copy above it.
      let yields = false;
      let above = activity.supersededByActivityId;
      for (let hops = 0; above !== undefined && hops < MAX_SUPERSESSION_HOPS; hops++) {
        const winner = await ctx.db.get(above);
        if (!winner) break;
        if (await drawableReport(winner)) {
          yields = true;
          break;
        }
        above = winner.supersededByActivityId;
      }
      if (yields) continue;

      // (4) Global opt-out, cached per author across the loop.
      let optedOut = optOutCache.get(activity.userId);
      if (optedOut === undefined) {
        const author = await ctx.db.get(activity.userId);
        optedOut = author?.excludeTracksFromAggregate === true;
        optOutCache.set(activity.userId, optedOut);
      }
      if (optedOut) continue;

      // (3) Put-in-gated clipping. `showPutIn === false` is the author withholding their access
      // point; anything else (shared, or never asked) leaves the path whole.
      const clipped = report.showPutIn === false;
      const path = clipped
        ? clipPathEnds(activity.path as LineString, PUT_IN_CLIP_M)
        : (activity.path as LineString);
      // A path that is entirely endpoints comes back null — dropping it is the point (see clipPathEnds).
      if (!path) continue;

      drawable++;
      if (drawable > limit) break;

      // The skate's own age decides how much it counts (D488, amending D59): the layer answers
      // "where did people go lately", which the skate's own time answers, not its report's thumbs.
      // Given out to the hour: this read needs no sign-in, and the minute is the report's to show.
      const startTime = trackPublishedStart(activity.startTime);
      tracks.push({
        activityId: activity._id,
        path,
        opacity: trackRecencyWeight(startTime, now),
        startTime,
        clipped,
      });
      if (isWatchMaker(activity.provider)) makers.add(activity.provider);
    }

    // `truncated` is a flag with a count's shape (it has only ever been 0 or 1): a drawable track
    // past the limit, or a scan that hit its cap before it could tell — reported as truncated rather
    // than complete, because "this is everything" is the wrong direction to be wrong in (D5).
    const truncated = drawable > limit || scanned.length === TRACK_SCAN_CAP ? 1 : 0;
    return { tracks, truncated, makers: [...makers].sort() };
  },
});
