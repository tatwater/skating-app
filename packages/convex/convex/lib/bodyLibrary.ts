/**
 * **The one writer of the Bodies library** (B01-3) — `bodyLibraryRows` and the `bodyLibraryCounts`
 * that move with them. The design is in B01 §12.8, *The Bodies library on the server*.
 *
 * ## Recomputed from the records, never patched by a caller
 *
 * {@link refreshBodyLibrary} reads the body and what its completeness, asks and reports figures need,
 * builds every row the body is listed under (one per scope), writes only what changed, and applies
 * the difference between the old rows' count keys and the new ones in the same transaction. Nothing
 * else writes either table, so a count is the tally of the rows by construction (`countDeltas` in
 * `@skating/core`, fast-checked there). It is idempotent: a second call in one mutation reads what
 * the first wrote and changes nothing.
 *
 * ## Where it is called
 *
 * - **`writeAudit`** — every audited action whose target belongs to a body ({@link bodiesOfTarget}),
 *   but for the targets it only links ({@link refreshesTheBody}: hazards, Reports, alerts and the like).
 *   A moderator's action on the body, its bays, landmarks or put-ins also stamps *Changed*. Inline
 *   for the first {@link INLINE_AUDIT_REFRESHES} of a transaction; a bulk writer's rest are queued.
 * - **`recomputeBodySummary`** — every report write and report moderation already calls it.
 * - **{@link queueLibraryRefresh}** — the machine's bulk writes that leave no audit row; the minute
 *   cron drains the queue ({@link drainLibraryQueue}).
 *
 * ## Every read is bounded
 *
 * By rows (each `take` below has its cap) and by weight: the heaviest is the body itself (its
 * polygon — ~300 KB for Champlain) and its newest {@link REPORT_SCAN} reports, read once and shared by
 * the season's count and the put-ins a report cluster derives.
 */

import {
  type BodyNames,
  bodyAliasesFor,
  bodyCompleteness,
  COVERAGE_VERSION,
  type CountFootprint,
  completeOption,
  countDeltas,
  countKeysOf,
  currentSeason,
  type LibraryFacetFacts,
  type LibraryStanding,
  laneOf,
  libraryScopes,
  librarySearchText,
  libraryStandingOf,
  nameSortKey,
  parseCountAddress,
  REQUEST_KINDS,
  SCOPE_ALL,
  seasonRecordSpan,
  sizeOption,
  storedDepthSource,
  typedStateNames,
  unknownLastKeys,
  waterBodyClassLabel,
} from '@skating/core';
import { ConvexError } from 'convex/values';
import { internal } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { MAX_ACCESS_ROWS_PER_BODY } from './accessLimits';
import type { ModerationAction, ModerationTargetType } from './audit';
import { geoFactsOf, placesOf, townNamesOf } from './bodyGeo';
import { syncBodyNameKeys } from './bodyNameKeys';
import { hasContourCoverage } from './contourCoverage';
import { OPEN_FLAG_STATUSES } from './openFlags';
import { PUT_IN_REPORT_SCAN, putInMarkersForBody } from './putInMarkers';
import { readInWaves } from './readBudget';

/** The newest reports a refresh reads: the season's count and the put-in clusters share them. */
export const REPORT_SCAN = 300;
/** The further window read when every newest report is hidden. */
const OLDER_REPORT_SCAN = 1_000;
/** The most open asks of one kind a refresh counts. */
const ASK_CAP = 100;
/**
 * An unchanged row's `refreshedAt` is moved on when older than this (the drift repair's progress),
 * and the drift repair reads only rows at least this old — a row it would re-read without marking.
 */
export const REFRESHED_STALE_MS = 86_400_000;

// The drift repair's lap (Ma76, Ma91; D465) lives in core, so the console states the lap the
// server keeps; re-exported here for the server's callers.
export {
  DRIFT_BATCH_MAX,
  DRIFT_BATCH_MIN,
  DRIFT_EVERY_MINUTES,
  DRIFT_LAP_DAYS,
  driftBatchFor,
  driftLapDays,
} from '@skating/core';

/** The most rows one body can have (every state it touches, and `*`). */
const MAX_SCOPES = 16;

type Row = Doc<'bodyLibraryRows'>;
type RowFields = Omit<Row, '_id' | '_creationTime'>;

// ── The facts ────────────────────────────────────────────────────────────────────────────────

/**
 * Whether contours were drawn for the body (`bathymetryCoverage`, under the body's own catalog and
 * id — `hasContourCoverage`, the one rule every coverage reader uses, D371).
 */
export async function hasContoursFor(
  ctx: QueryCtx,
  body: Pick<Doc<'waterBodies'>, 'source' | 'externalId'>,
): Promise<boolean> {
  return hasContourCoverage(ctx, body);
}

/** Whether a visible lot serves the body. Asserted links first, as `loadParkingForBody` reads them. */
export async function hasLotFor(ctx: QueryCtx, waterBodyId: Id<'waterBodies'>): Promise<boolean> {
  for (const inferred of [false, true]) {
    const links = await ctx.db
      .query('parkingAreaBodies')
      .withIndex('by_water_body_inferred', (q) =>
        q.eq('waterBodyId', waterBodyId).eq('inferred', inferred),
      )
      .take(MAX_ACCESS_ROWS_PER_BODY);
    for (const link of links) {
      const lot = await ctx.db.get(link.parkingAreaId);
      if (lot?.status === 'visible') return true;
    }
  }
  return false;
}

/** Whether a live landmark is on the body. */
export async function hasLandmarkFor(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<boolean> {
  const live = await ctx.db
    .query('bodyLandmarks')
    .withIndex('by_water_body_removed', (q) =>
      q.eq('waterBodyId', waterBodyId).eq('removedAt', undefined),
    )
    .first();
  return live !== null;
}

/**
 * What is asked of a body and still open: skaters' corpus requests, flags on the body, and the
 * email corpus's place names. `waiting` is whether a person is waiting on one — a request or a flag
 * (a place name from the email corpus has nobody waiting on an answer).
 */
export async function openAsksFor(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<{ count: number; waiting: boolean; capped: boolean }> {
  let capped = false;
  let requests = 0;
  for (const kind of REQUEST_KINDS) {
    const rows = await ctx.db
      .query('waterBodyRequests')
      .withIndex('by_water_body', (q) =>
        q.eq('waterBodyId', waterBodyId).eq('kind', kind).eq('status', 'open'),
      )
      .take(ASK_CAP + 1);
    if (rows.length > ASK_CAP) capped = true;
    requests += Math.min(rows.length, ASK_CAP);
  }
  let flags = 0;
  for (const status of OPEN_FLAG_STATUSES) {
    const rows = await ctx.db
      .query('contentFlags')
      .withIndex('by_target_status_reason', (q) =>
        q.eq('targetType', 'waterbody').eq('targetId', waterBodyId).eq('status', status),
      )
      .take(ASK_CAP + 1);
    if (rows.length > ASK_CAP) capped = true;
    flags += Math.min(rows.length, ASK_CAP);
  }
  const names = await ctx.db
    .query('corpusPlaceNames')
    .withIndex('by_water_body_status', (q) => q.eq('waterBodyId', waterBodyId).eq('status', 'open'))
    .take(ASK_CAP + 1);
  if (names.length > ASK_CAP) capped = true;
  // `capped`: some source holds more than its cap (each read probes one past it, so exactly the cap
  // is whole), and `count` is a floor, never presented as whole.
  return {
    count: requests + flags + Math.min(names.length, ASK_CAP),
    waiting: requests + flags > 0,
    capped,
  };
}

/**
 * The reports figures: visible reports in the current season's record (empty from 1 July to 30
 * September — the new season's record opens 1 October), and whether the body was ever reported.
 * Returns the newest reports read, for the put-in derivation.
 */
export async function reportFactsFor(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
  now: number,
): Promise<{
  reports: number;
  /** The scan stopped inside the season's record: `reports` is a floor. */
  reportsCapped: boolean;
  season: number;
  everReported: boolean;
  newest: Doc<'reports'>[];
}> {
  const season = currentSeason(now);
  const span = seasonRecordSpan(season, now);
  // One past the scan, so a body with exactly that many reports is not read as capped.
  const read = await ctx.db
    .query('reports')
    .withIndex('by_water_body_skate_end_time', (q) => q.eq('waterBodyId', waterBodyId))
    .order('desc')
    .take(REPORT_SCAN + 1);
  const more = read.length > REPORT_SCAN;
  const newest = read.slice(0, REPORT_SCAN);
  // The first report the scan left unread: the count is a floor only when it is inside the record.
  const unread = read[REPORT_SCAN];
  const visible = newest.filter((r) => r.moderationStatus === 'visible');
  const reports =
    span === null
      ? 0
      : visible.filter((r) => r.skateEndTime >= span.from && r.skateEndTime < span.to).length;
  const oldest = newest[newest.length - 1];
  const reportsCapped = span !== null && unread !== undefined && unread.skateEndTime >= span.from;
  let everReported = visible.length > 0;
  if (!everReported && oldest !== undefined && more) {
    // Every newest report is hidden: an older visible one still counts. Read one bounded window
    // further back; a body with more hidden reports than that reads as not reported (the facet's
    // "never reported" is about visible reports, and this is the rare edge of an edge).
    const older = await ctx.db
      .query('reports')
      .withIndex('by_water_body_skate_end_time', (q) =>
        q.eq('waterBodyId', waterBodyId).lt('skateEndTime', oldest.skateEndTime),
      )
      .order('desc')
      .take(OLDER_REPORT_SCAN);
    everReported = older.some((r) => r.moderationStatus === 'visible');
  }
  return { reports, reportsCapped, season, everReported, newest };
}

/**
 * The names a body is also known by — `@skating/core`'s `bodyAliasesFor`, the one rule skater search
 * (`waterBodies.searchText`) reads too (B01-3h): every claim but its displayed name, then a
 * moderator's own aliases, once each, case aside.
 */
export function aliasesOf(
  body: Pick<Doc<'waterBodies'>, 'name' | 'nameClaims' | 'moderatorAliases'>,
): string[] {
  return bodyAliasesFor(body as BodyNames);
}

/** The fields a body's search text is built from: its names and every id it is found by. */
export type BodySearchFields = Pick<Doc<'waterBodies'>, '_id' | 'name'> &
  Partial<
    Pick<
      Doc<'waterBodies'>,
      | 'nameClaims'
      | 'moderatorAliases'
      | 'waterBodyKey'
      | 'externalId'
      | 'osmId'
      | 'nhdId'
      | 'threeDhpId'
      | 'gnisId'
    >
  >;

/** Every id a body is found by: ours, its key, and each catalog's. */
export function idsOf(body: BodySearchFields): string[] {
  return [
    body._id,
    body.waterBodyKey,
    body.externalId,
    body.osmId,
    body.nhdId,
    body.threeDhpId,
    body.gnisId,
  ].filter((id): id is string => id !== undefined && id !== '');
}

/**
 * **What a body is found by, as one search string** — its shown name, every other name it goes by
 * ({@link aliasesOf}) and every id ({@link idsOf}). One rule for the library's rows and the Corpus
 * tasks' (`lib/corpusTasks.ts`), so a lane's search finds a task by exactly what the library finds
 * its body by.
 */
export function bodyLibrarySearchText(body: BodySearchFields): string {
  return librarySearchText(body.name, aliasesOf(body), idsOf(body));
}

/**
 * What a lake is found by when where it is was typed too ("Pleasant Lake NH", "New London"): its
 * names, its towns, and its states by code and in full. No ids: nobody types a place with one.
 */
export function bodyPlaceText(
  name: string,
  aliases: readonly string[],
  towns: readonly string[],
  states: readonly string[],
): string {
  return [name, ...aliases, ...towns, ...typedStateNames(states)].join(' ');
}

/**
 * What a lake is found by when its county was typed with its name ("Long Pond Kennebec"): its names
 * and its counties' own names. "County" is left off, since every one of them ends in it.
 */
export function bodyCountyText(
  name: string,
  aliases: readonly string[],
  counties: readonly string[],
): string {
  return [name, ...aliases, ...counties.map((county) => county.replace(/\s+County$/i, ''))].join(
    ' ',
  );
}

/** Awaiting enrichment: activated, and an enrichment pass hasn't given it elevation, wind or depth. */
export function awaitingEnrichment(body: Doc<'waterBodies'>): boolean {
  if (body.activatedAt === undefined) return false;
  return (
    body.elevationM === undefined ||
    body.windRose === undefined ||
    (body.meanDepthM === undefined && body.maxDepthM === undefined)
  );
}

/** A body's rows, minus the scope and the change date — what every scope shares. */
export async function libraryFieldsFor(
  ctx: QueryCtx,
  body: Doc<'waterBodies'>,
  standing: LibraryStanding,
  now: number,
): Promise<Omit<RowFields, 'scope' | 'changedAt' | 'changedAsc' | 'changedDesc'>> {
  const reportFacts = await reportFactsFor(ctx, body._id, now);
  const putIns = await putInMarkersForBody(ctx, body, {
    reports: reportFacts.newest.slice(0, PUT_IN_REPORT_SCAN),
    firstOnly: true,
  });
  const lots = await hasLotFor(ctx, body._id);
  const landmarks = await hasLandmarkFor(ctx, body._id);
  const hasContours = await hasContoursFor(ctx, body);
  const asks = await openAsksFor(ctx, body._id);
  const complete = bodyCompleteness({
    polygon: body.polygon as { type: string; coordinates: unknown },
    name: body.name,
    publicAccess: body.publicAccess ?? null,
    accessKind: body.accessKind ?? null,
    maxDepthM: body.maxDepthM,
    meanDepthM: body.meanDepthM,
    elevationM: body.elevationM,
    windRose: body.windRose,
    putIns: putIns.length,
    lots: lots ? 1 : 0,
    landmarks: landmarks ? 1 : 0,
    hasContours,
  });
  const aliases = aliasesOf(body);
  const states = libraryScopes(body.states).slice(1);
  const area =
    body.surfaceAreaSqM !== undefined && body.surfaceAreaSqM > 0 ? body.surfaceAreaSqM : null;
  const areaKeys = unknownLastKeys(area);
  const size = sizeOption(area);
  const depthSource = storedDepthSource(body);
  const places = placesOf(await geoFactsOf(ctx, body._id));
  const towns = townNamesOf(places) ?? [];
  const counties = [...(places?.counties ?? [])];
  return {
    waterBodyId: body._id,
    lane: laneOf(standing),
    standing,
    name: body.name,
    nameKey: nameSortKey(body.name),
    aliases,
    searchText: bodyLibrarySearchText(body),
    towns,
    placeText: bodyPlaceText(body.name, aliases, towns, states),
    counties,
    ...(counties.length > 0 ? { countyText: bodyCountyText(body.name, aliases, counties) } : {}),
    bodyClass: body.type,
    classKey: waterBodyClassLabel(body.type).toLocaleLowerCase('en-US'),
    states,
    statesKey: states.join(' '),
    ...(area !== null ? { areaSqM: area } : {}),
    areaAsc: areaKeys.asc,
    areaDesc: areaKeys.desc,
    ...(size !== null ? { size } : {}),
    outline: (body.geometrySource ?? body.source) === 'user' ? 'drawn' : 'catalog',
    hasPutIns: putIns.length > 0,
    completeHave: complete.have,
    completeOf: complete.of,
    missing: complete.missing,
    complete: completeOption(complete.have, complete.of),
    asks: asks.count,
    asksCapped: asks.capped,
    asksWaiting: asks.waiting,
    reports: reportFacts.reports,
    reportsCapped: reportFacts.reportsCapped,
    reportsSeason: reportFacts.season,
    everReported: reportFacts.everReported,
    curated: (body.curatedBoost ?? 0) > 0,
    intake: body.reviewReason !== undefined,
    awaitingEnrichment: awaitingEnrichment(body),
    ...(depthSource !== null ? { depthSource } : {}),
    // Counted under the coverage keys from this write on (D352): the deltas add them once.
    coverageV: COVERAGE_VERSION,
    refreshedAt: now,
  };
}

// ── Footprints and counts ────────────────────────────────────────────────────────────────────

/**
 * The facet facts a stored row was filed under, and — **only for a row stamped with a coverage
 * version** — its coverage facts (D352). The gate is the whole correctness of the coverage keys'
 * rollout: a row from before them has `missing` but was never counted under them, so its footprint
 * must not claim them, or the refresh that stamps it would move nothing and the counts would stay
 * short forever. Read from the row as stored, so a footprint is always what was added.
 */
export function factsOfRow(
  row: Pick<
    Row,
    | Exclude<keyof LibraryFacetFacts, 'coverage'>
    | 'areaSqM'
    | 'missing'
    | 'depthSource'
    | 'coverageV'
  >,
): LibraryFacetFacts {
  return {
    coverage:
      row.coverageV === undefined
        ? null
        : {
            version: row.coverageV,
            depth: !row.missing.includes('depth'),
            elevation: !row.missing.includes('elevation'),
            wind: !row.missing.includes('wind'),
            contours: !row.missing.includes('bathymetry'),
            depthSource: row.depthSource ?? null,
          },
    bodyClass: row.bodyClass,
    areaSqM: row.areaSqM ?? null,
    outline: row.outline,
    hasPutIns: row.hasPutIns,
    reports: row.reports,
    everReported: row.everReported,
    completeHave: row.completeHave,
    completeOf: row.completeOf,
    curated: row.curated,
    asks: row.asks,
    intake: row.intake,
    awaitingEnrichment: row.awaitingEnrichment,
  };
}

/**
 * The counts a body's rows add (its `*` row's lane and facts, under each of its scopes). Exported for
 * the deployment filter (`rulings/libraryCounts.ts`), which takes a dropped body's rows out of the
 * carried counts.
 */
export function footprintOf(rows: readonly RowFields[]): CountFootprint | null {
  const all = rows.find((r) => r.scope === SCOPE_ALL);
  if (all === undefined) return null;
  return { lane: all.lane, scopes: rows.map((r) => r.scope), keys: countKeysOf(factsOfRow(all)) };
}

/** Apply count deltas: each count moves in place; a count of zero is deleted. */
export async function applyCountDeltas(
  ctx: MutationCtx,
  deltas: ReadonlyMap<string, number>,
): Promise<void> {
  for (const [address, delta] of deltas) {
    if (delta === 0) continue;
    const { lane, scope, key } = parseCountAddress(address);
    const row = await ctx.db
      .query('bodyLibraryCounts')
      .withIndex('by_lane_scope_key', (q) => q.eq('lane', lane).eq('scope', scope).eq('key', key))
      .first();
    const next = (row?.count ?? 0) + delta;
    if (row === null) {
      // A decrement of a count never written is drift; it stays at zero rather than going negative.
      if (next > 0) await ctx.db.insert('bodyLibraryCounts', { lane, scope, key, count: next });
    } else if (next <= 0) {
      await ctx.db.delete(row._id);
    } else {
      await ctx.db.patch(row._id, { count: next });
    }
  }
}

// ── The refresh ──────────────────────────────────────────────────────────────────────────────

/** Whether two stored rows say the same thing, ignoring when they were refreshed. */
function sameRow(a: RowFields, b: RowFields): boolean {
  const { refreshedAt: _a, ...ra } = a;
  const { refreshedAt: _b, ...rb } = b;
  return JSON.stringify(ra, Object.keys(ra).sort()) === JSON.stringify(rb, Object.keys(rb).sort());
}

function stripSystem(row: Row): RowFields {
  const { _id, _creationTime, ...rest } = row;
  return rest;
}

/**
 * Recompute one body's library rows from its records and move the counts with them — **in the
 * caller's transaction**, so a throw here fails the caller. Every caller outside this module goes
 * through {@link refreshBodyLibrary}, which runs this in a nested transaction of its own.
 *
 * - `changedAt` — stamp *Changed* (a moderator acted on the body or its bays, landmarks, put-ins).
 *   The rows take the latest of it, the stored date and the one the queue entry carries
 *   ({@link changedDateOf}).
 *
 * A body that is gone or merged loses its rows. Writes only what changed, and **returns whether it
 * changed anything**: a row written, replaced or deleted, or a name key moved — never a bare
 * `refreshedAt` (an unchanged row read again), which is what the drift repair's *fixed* counts.
 */
export async function rebuildBodyLibrary(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  opts: { changedAt?: number; now?: number } = {},
): Promise<boolean> {
  const now = opts.now ?? Date.now();
  const existing = await ctx.db
    .query('bodyLibraryRows')
    .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId))
    .take(MAX_SCOPES);
  const body = await ctx.db.get(waterBodyId);
  const standing = body ? libraryStandingOf(body) : null;
  const before = footprintOf(existing.map(stripSystem));

  if (!body || standing === null) {
    for (const row of existing) await ctx.db.delete(row._id);
    // Gone or merged: it goes by no name a namesake read should find (B01-7c).
    const keys = await syncBodyNameKeys(ctx, waterBodyId, null);
    await applyCountDeltas(ctx, countDeltas(before, null));
    await clearQueued(ctx, waterBodyId);
    return existing.length > 0 || keys.inserted + keys.deleted > 0;
  }

  const shared = await libraryFieldsFor(ctx, body, standing, now);
  // Its folded name keys follow the row they are read from: the names, states and standing (B01-7c).
  const keys = await syncBodyNameKeys(ctx, waterBodyId, {
    name: shared.name,
    aliases: shared.aliases,
    states: shared.states,
    standing: shared.standing,
  });
  const storedChange = existing.reduce<number | undefined>(
    (latest, r) =>
      r.changedAt === undefined ? latest : Math.max(latest ?? r.changedAt, r.changedAt),
    undefined,
  );
  // A *Changed* a deferred refresh left on the queue entry — whatever path refreshes the body next
  // writes it before the entry is cleared, never only the drain.
  const queued = await ctx.db
    .query('bodyLibraryQueue')
    .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId))
    .first();
  const changedAt = changedDateOf(storedChange, queued?.changedAt, opts.changedAt);
  const changedKeys = unknownLastKeys(changedAt);
  const next: RowFields[] = libraryScopes(body.states).map((scope) => ({
    ...shared,
    scope,
    ...(changedAt !== undefined ? { changedAt } : {}),
    changedAsc: changedKeys.asc,
    changedDesc: changedKeys.desc,
  }));

  const byScope = new Map(existing.map((r) => [r.scope, r]));
  let changed = keys.inserted + keys.deleted > 0;
  for (const row of next) {
    const old = byScope.get(row.scope);
    byScope.delete(row.scope);
    if (old === undefined) {
      await ctx.db.insert('bodyLibraryRows', row);
      changed = true;
    } else if (!sameRow(stripSystem(old), row)) {
      // `replace` rather than `patch`: a field that became unknown (an area cleared) is dropped.
      await ctx.db.replace(old._id, row);
      changed = true;
    } else if (old.refreshedAt < now - REFRESHED_STALE_MS) {
      // Unchanged, but read again: say so, at most daily, so the drift repair moves on from it.
      await ctx.db.patch(old._id, { refreshedAt: now });
    }
  }
  for (const stale of byScope.values()) {
    await ctx.db.delete(stale._id);
    changed = true;
  }
  await applyCountDeltas(ctx, countDeltas(before, footprintOf(next)));
  await clearQueued(ctx, waterBodyId);
  return changed;
}

// ── Isolation: one body's failure never fails its caller ─────────────────────────────────────

/**
 * Attempts a body's refresh gets before it is parked: skipped by the drain, the repair and the
 * season turning. One attempt per transaction, however often a writer refreshes the body in it.
 */
export const MAX_REFRESH_ATTEMPTS = 3;

/** A class name the queue keeps: a bare word, or the generic one. */
const ERROR_CLASS = /^[A-Za-z]{1,40}$/;

/**
 * An error's class for the queue — its kind only, never its message (which can carry content).
 * A failure from `refreshOne` arrives as the {@link RefreshFailure} it threw: an error crossing a
 * nested call is rebuilt as a plain `Error` (or a `ConvexError` with its data), so the class the
 * nested call caught rides across as data.
 */
export function errorClassOf(err: unknown): string {
  if (err instanceof ConvexError) {
    const data: unknown = err.data;
    if (typeof data === 'object' && data !== null && 'refreshFailed' in data) {
      const named = (data as RefreshFailure).refreshFailed;
      return typeof named === 'string' && ERROR_CLASS.test(named) ? named : 'Error';
    }
    return 'ConvexError';
  }
  if (err instanceof Error) return ERROR_CLASS.test(err.name) ? err.name : 'Error';
  return 'unknown';
}

/** What `refreshOne` throws when the rebuild fails: the class of what it caught, never the message. */
export type RefreshFailure = { refreshFailed: string };

/** The error `refreshOne` throws for a failed rebuild — it still rolls the nested call back. */
export function refreshFailure(err: unknown): ConvexError<RefreshFailure> {
  return new ConvexError({ refreshFailed: errorClassOf(err) });
}

/** A body's queue entry, cleared: its rows are current (a refresh that succeeded un-parks it). */
async function clearQueued(ctx: MutationCtx, waterBodyId: Id<'waterBodies'>): Promise<void> {
  const rows = await ctx.db
    .query('bodyLibraryQueue')
    .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId))
    .take(4);
  for (const row of rows) await ctx.db.delete(row._id);
}

/**
 * Record a failed refresh: one more attempt, its error class, and to the back of the queue; parked
 * after {@link MAX_REFRESH_ATTEMPTS}. Written in the caller's transaction, after the nested one that
 * failed rolled back. A *Changed* stamp the refresh carried rides on the entry, so the drain writes
 * it even for a body with no rows yet.
 */
export async function recordRefreshFailure(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  err: unknown,
  now: number,
  changedAt?: number,
): Promise<void> {
  const row = await ctx.db
    .query('bodyLibraryQueue')
    .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId))
    .first();
  const attempts = (row?.attempts ?? 0) + 1;
  const carried = changedDateOf(row?.changedAt, changedAt);
  const fields = {
    queuedAt: now,
    attempts,
    lastErrorClass: errorClassOf(err),
    ...(carried !== undefined ? { changedAt: carried } : {}),
    ...(attempts >= MAX_REFRESH_ATTEMPTS ? { parkedAt: row?.parkedAt ?? now } : {}),
  };
  if (row === null) await ctx.db.insert('bodyLibraryQueue', { waterBodyId, ...fields });
  else await ctx.db.patch(row._id, fields);
}

/**
 * **A body's *Changed*: the one rule.** The latest of every date that says a moderator acted — the
 * one a write supplies, the one its rows hold, the one its queue entry carries — so no path that
 * writes rows or rewrites a queue entry can lose a later one. Every such path decides it here.
 */
export function changedDateOf(...dates: (number | undefined)[]): number | undefined {
  let latest: number | undefined;
  for (const d of dates) if (d !== undefined && (latest === undefined || d > latest)) latest = d;
  return latest;
}

/** Bodies whose refresh failed in this transaction (the mutation's `ctx`): one attempt each. */
const failedIn = new WeakMap<object, Set<Id<'waterBodies'>>>();

const MiB = 1024 * 1024;

/**
 * **What one body's refresh may read** — its nested transaction's own limits. Generous for any real
 * body (Champlain is a ~300 KB outline and its newest {@link REPORT_SCAN} reports), so a refresh that
 * runs past it is a body broken for the writer, recorded and in time parked like a throw.
 */
export const REFRESH_LIMITS = {
  bytesRead: 6 * MiB,
  documentsRead: 4_000,
  databaseQueries: 500,
  documentsWritten: 500,
};
/**
 * Headroom a refresh must leave its caller after spending its whole {@link REFRESH_LIMITS}: room to
 * record the outcome and to finish the caller's own page (a bulk writer's audited rows, a report
 * write), whose budget was sized before this refresh existed.
 */
const REFRESH_RESERVE = {
  bytesRead: 4 * MiB,
  documentsRead: 8_000,
  databaseQueries: 1_500,
  documentsWritten: 2_000,
};

/**
 * Whether this transaction can still afford a body's refresh at its full {@link REFRESH_LIMITS}, with
 * room to record the outcome. A loop stops here rather than starve a healthy body into failing: what
 * it didn't reach waits in the queue for the next run.
 */
export async function hasRefreshBudget(ctx: MutationCtx): Promise<boolean> {
  const m = await ctx.meta.getTransactionMetrics();
  return (
    m.bytesRead.remaining >= REFRESH_LIMITS.bytesRead + REFRESH_RESERVE.bytesRead &&
    m.documentsRead.remaining >= REFRESH_LIMITS.documentsRead + REFRESH_RESERVE.documentsRead &&
    m.databaseQueries.remaining >=
      REFRESH_LIMITS.databaseQueries + REFRESH_RESERVE.databaseQueries &&
    m.documentsWritten.remaining >=
      REFRESH_LIMITS.documentsWritten + REFRESH_RESERVE.documentsWritten
  );
}

/**
 * **Refresh one body's library rows, isolated**: {@link rebuildBodyLibrary} in a nested transaction
 * with its own {@link REFRESH_LIMITS}, so a body whose refresh throws — or reads past its limits —
 * rolls back only its own work: never the moderator's write, the report, or the rest of a drain,
 * repair or backfill page. A failure is recorded on the body's queue entry
 * ({@link recordRefreshFailure}), once per transaction: a body that already failed in this one is not
 * tried again in it. A transaction without the budget for a refresh queues the body instead (its
 * *Changed* carried) — and with `unpark` (an audited write, which is what tries a parked body
 * again) releases a parked one to the queue, as the audit hook does past its inline cap. Returns
 * whether the rows were refreshed now.
 */
export async function refreshBodyLibrary(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  opts: { changedAt?: number; now?: number; unpark?: boolean } = {},
): Promise<boolean> {
  return (await refreshBodyLibraryOutcome(ctx, waterBodyId, opts)) !== 'notRefreshed';
}

/**
 * What one isolated refresh came to: its rows `changed` (a row or name key written), read again and
 * `unchanged`, or `notRefreshed` (it failed, or waited in the queue for want of budget).
 */
export type RefreshOutcome = 'changed' | 'unchanged' | 'notRefreshed';

/**
 * {@link refreshBodyLibrary}, saying whether the rows changed — what the drift repair needs, since a
 * drift tick is a run only when it moved a row (the founder's ruling for the Lists page).
 */
export async function refreshBodyLibraryOutcome(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  opts: { changedAt?: number; now?: number; unpark?: boolean } = {},
): Promise<RefreshOutcome> {
  const now = opts.now ?? Date.now();
  const failed = failedIn.get(ctx) ?? new Set<Id<'waterBodies'>>();
  failedIn.set(ctx, failed);
  const tried = failed.has(waterBodyId);
  if (tried || !(await hasRefreshBudget(ctx))) {
    await queueLibraryRefresh(ctx, [waterBodyId], now, {
      ...(opts.changedAt !== undefined ? { changedAt: opts.changedAt } : {}),
      // A body that failed in this transaction was tried: its failure stands, parked or not.
      ...(opts.unpark === true && !tried ? { unpark: true } : {}),
    });
    if (opts.changedAt !== undefined) await stampChanged(ctx, waterBodyId, opts.changedAt);
    return 'notRefreshed';
  }
  try {
    const { changed } = await ctx.runMutation(
      internal.bodyLibrary.refreshOne,
      { waterBodyId, now, ...(opts.changedAt !== undefined ? { changedAt: opts.changedAt } : {}) },
      { transactionLimits: REFRESH_LIMITS },
    );
    return changed ? 'changed' : 'unchanged';
  } catch (err) {
    await recordRefreshFailure(ctx, waterBodyId, err, now, opts.changedAt);
    failed.add(waterBodyId);
    // The stamp the failed refresh would have written, on rows that exist; the queue carries it too.
    if (opts.changedAt !== undefined) await stampChanged(ctx, waterBodyId, opts.changedAt);
    return 'notRefreshed';
  }
}

// ── Which body an audited action belongs to ──────────────────────────────────────────────────

/** Targets a moderator's action on stamps *Changed* (the ruling: the body, its bays, landmarks, put-ins). */
const CHANGES_THE_BODY: ReadonlySet<ModerationTargetType> = new Set([
  'waterbody',
  'waterBodySubArea',
  'bodyLandmark',
  'putIn',
]);

/** Whether a moderator's action on this kind of target stamps its body's *Changed*. */
export const changesTheBody = (targetType: ModerationTargetType): boolean =>
  CHANGES_THE_BODY.has(targetType);

/** The most bodies one lot's audit row refreshes. */
const LOT_BODY_CAP = 16;
/**
 * The most bodies one lot's audit row is linked to (`auditBodyLinks`). Wider than the refresh's cap:
 * a refresh is a budget, but a link is the row's place in a body's History, and a body the link
 * misses never shows the row. History once read up to 64 lots per body; this keeps that reach.
 */
export const LOT_LINK_CAP = 64;

/**
 * **Targets linked to their bodies but never refreshing them** (Bo44): hazards, patterns, Reports,
 * Posts, comments, photos and access alerts. A row on one of them belongs in its body's History,
 * but none is a fact the library counts that its own write doesn't already refresh: a Report's
 * write and its moderation recompute the body (`recomputeBodySummary`), and the library counts no
 * hazard, pattern, alert, comment or photo. Refreshing here as well would add a refresh to some of
 * the most frequent audited writes (a Post's takedown audits each member), for nothing.
 */
const LINK_ONLY: ReadonlySet<ModerationTargetType> = new Set([
  'hazard',
  'hazardRecurrence',
  'report',
  'post',
  'comment',
  'photo',
  'accessAlert',
]);

/**
 * Whether an audited action on this kind of target refreshes the bodies it is linked to. The library
 * counts no camera, so a lake cam's row is linked and refreshes nothing.
 */
export const refreshesTheBody = (targetType: ModerationTargetType): boolean =>
  !LINK_ONLY.has(targetType) && targetType !== 'lakeCam';

/** Whether a target kind is one `auditLinks:backfillContent` links (and the whole-log one leaves). */
export const isContentTarget = (targetType: ModerationTargetType): boolean =>
  LINK_ONLY.has(targetType);

/**
 * Read budget a resolution keeps back before reading a Post's member Reports, each priced at a
 * document's worst: the writer's own transaction is already part spent, and a link is never worth
 * failing it. A member past it is left unread (its body unlinked), never read over the limit.
 */
export const MEMBER_READ_RESERVE = 4 * 1024 * 1024;

/**
 * **The body an audit row recorded for its target** (Bo44): the target's own body at the write,
 * kept on the rows a target can outlive or move away from — an erasure (`erase`: a Report, hazard or
 * alert, Pe25), a hazard merge (`waterBodyId`) and its unmerge (`prev.waterBodyId`), a pattern's
 * suppression and an alert's retraction. Only an id, never anything the target said; validated as a
 * body's id and nothing more (no read): a body merged away since is still the body the row was
 * written on, and History reads a survivor's absorbed bodies with it, as for every other link.
 * `null` when the row recorded none.
 */
export function recordedBodyOf(ctx: QueryCtx, metadata: unknown): Id<'waterBodies'> | null {
  if (typeof metadata !== 'object' || metadata === null) return null;
  const m = metadata as { waterBodyId?: unknown; prev?: { waterBodyId?: unknown } | null };
  const raw =
    typeof m.waterBodyId === 'string'
      ? m.waterBodyId
      : typeof m.prev === 'object' && m.prev !== null && typeof m.prev.waterBodyId === 'string'
        ? m.prev.waterBodyId
        : null;
  return raw === null ? null : ctx.db.normalizeId('waterBodies', raw);
}

/** A Report's body, or `null` for a Report that is gone. */
async function reportBody(
  ctx: QueryCtx,
  reportId: Id<'reports'> | undefined,
): Promise<Id<'waterBodies'> | null> {
  if (reportId === undefined) return null;
  return (await ctx.db.get(reportId))?.waterBodyId ?? null;
}

/**
 * The bodies an audited action's target belongs to, and whether it counts as a change to them.
 * A target that is not about a body (a person, a ticket, the machinery) belongs to none. A lot
 * belongs to the first `lotCap` bodies it serves.
 *
 * For the {@link LINK_ONLY} kinds, the body the row itself recorded (`metadata`,
 * {@link recordedBodyOf}) comes first: it is the body at the write, which the target may have left
 * (a refile, a body merge) or taken with it (an erasure). Without one the target is read as it
 * stands: a hazard, pattern, Report or alert its own body; a comment its Report's; a photo its
 * Report's, or the put-in's or lot's it documents; a Post its member Reports' (each read only while
 * the transaction can afford it at a document's worst, past {@link MEMBER_READ_RESERVE}). A target
 * that is gone and recorded no body belongs to none — never guessed.
 */
export async function bodiesOfTarget(
  ctx: QueryCtx,
  targetType: ModerationTargetType,
  targetId: string,
  lotCap: number = LOT_BODY_CAP,
  metadata?: unknown,
): Promise<{
  bodies: Id<'waterBodies'>[];
  changes: boolean;
  /** A Post whose members weren't all read (the transaction's budget): `bodies` may lack some. */
  partial?: true;
}> {
  const changes = CHANGES_THE_BODY.has(targetType);
  const one = (id: Id<'waterBodies'> | undefined | null) => ({
    bodies: id ? [id] : [],
    changes,
  });
  if (LINK_ONLY.has(targetType)) {
    const recorded = recordedBodyOf(ctx, metadata);
    if (recorded !== null) return one(recorded);
  }
  switch (targetType) {
    case 'waterbody':
      return one(ctx.db.normalizeId('waterBodies', targetId));
    case 'waterBodySubArea': {
      const id = ctx.db.normalizeId('waterBodySubAreas', targetId);
      return one(id ? (await ctx.db.get(id))?.waterBodyId : null);
    }
    case 'bodyLandmark': {
      const id = ctx.db.normalizeId('bodyLandmarks', targetId);
      return one(id ? (await ctx.db.get(id))?.waterBodyId : null);
    }
    case 'putIn': {
      const id = ctx.db.normalizeId('putIns', targetId);
      return one(id ? (await ctx.db.get(id))?.waterBodyId : null);
    }
    case 'bodyFeature': {
      const id = ctx.db.normalizeId('bodyFeatures', targetId);
      return one(id ? (await ctx.db.get(id))?.waterBodyId : null);
    }
    case 'waterBodyRequest': {
      const id = ctx.db.normalizeId('waterBodyRequests', targetId);
      return one(id ? (await ctx.db.get(id))?.waterBodyId : null);
    }
    case 'corpusPlaceName': {
      const id = ctx.db.normalizeId('corpusPlaceNames', targetId);
      return one(id ? (await ctx.db.get(id))?.waterBodyId : null);
    }
    case 'lakeCam': {
      // The lake its row recorded (a removed camera's is nowhere else), and the one an edit took it
      // off, so a move is in both lakes' History.
      const { waterBodyId, prev } = (metadata ?? {}) as {
        waterBodyId?: unknown;
        prev?: { waterBodyId?: unknown };
      };
      const recorded = [waterBodyId, prev?.waterBodyId].flatMap((raw) =>
        typeof raw === 'string' ? (ctx.db.normalizeId('waterBodies', raw) ?? []) : [],
      );
      if (recorded.length > 0) return { bodies: [...new Set(recorded)], changes };
      const id = ctx.db.normalizeId('lakeCams', targetId);
      return one(id ? (await ctx.db.get(id))?.waterBodyId : null);
    }
    case 'contentFlag': {
      // A flag on a body is one of its asks, and one on a lake cam is about the lake it looks at; a flag
      // on anything else is not about a body.
      const id = ctx.db.normalizeId('contentFlags', targetId);
      const flag = id ? await ctx.db.get(id) : null;
      if (flag?.targetType === 'lakeCam') {
        const cameraId = ctx.db.normalizeId('lakeCams', flag.targetId);
        return one(cameraId ? (await ctx.db.get(cameraId))?.waterBodyId : null);
      }
      return one(
        flag?.targetType === 'waterbody' ? ctx.db.normalizeId('waterBodies', flag.targetId) : null,
      );
    }
    case 'parkingArea': {
      const id = ctx.db.normalizeId('parkingAreas', targetId);
      if (!id) return { bodies: [], changes };
      const links = await ctx.db
        .query('parkingAreaBodies')
        .withIndex('by_parking_area', (q) => q.eq('parkingAreaId', id))
        .take(lotCap);
      return { bodies: [...new Set(links.map((l) => l.waterBodyId))], changes };
    }
    case 'hazard': {
      const id = ctx.db.normalizeId('hazards', targetId);
      return one(id ? (await ctx.db.get(id))?.waterBodyId : null);
    }
    case 'hazardRecurrence': {
      const id = ctx.db.normalizeId('hazardRecurrence', targetId);
      return one(id ? (await ctx.db.get(id))?.waterBodyId : null);
    }
    case 'report':
      return one(await reportBody(ctx, ctx.db.normalizeId('reports', targetId) ?? undefined));
    case 'accessAlert': {
      const id = ctx.db.normalizeId('accessAlerts', targetId);
      return one(id ? (await ctx.db.get(id))?.waterBodyId : null);
    }
    case 'comment': {
      const id = ctx.db.normalizeId('comments', targetId);
      const comment = id ? await ctx.db.get(id) : null;
      return one(await reportBody(ctx, comment?.reportId));
    }
    case 'photo': {
      const id = ctx.db.normalizeId('photos', targetId);
      const photo = id ? await ctx.db.get(id) : null;
      if (photo === null || id === null) return { bodies: [], changes };
      if (photo.reportId !== undefined) return one(await reportBody(ctx, photo.reportId));
      // A put-in's or a lot's photo (`accessPhotos`); a hazard's has no back-link and stays unlinked.
      const access = await ctx.db
        .query('accessPhotos')
        .withIndex('by_photo', (q) => q.eq('photoId', id))
        .first();
      if (access?.putInId !== undefined) {
        return { bodies: (await bodiesOfTarget(ctx, 'putIn', access.putInId)).bodies, changes };
      }
      if (access?.parkingAreaId !== undefined) {
        const lot = await bodiesOfTarget(ctx, 'parkingArea', access.parkingAreaId, lotCap);
        return { bodies: lot.bodies, changes };
      }
      return { bodies: [], changes };
    }
    case 'post': {
      const id = ctx.db.normalizeId('posts', targetId);
      const post = id ? await ctx.db.get(id) : null;
      if (post === null) return { bodies: [], changes };
      const bodies = await readInWaves(ctx, post.reportIds, (r) => reportBody(ctx, r), {
        reserve: MEMBER_READ_RESERVE,
      });
      return {
        bodies: [...new Set(bodies.filter((b): b is Id<'waterBodies'> => b != null))],
        changes,
        // A member the budget couldn't reach: its body may be missing (said, never guessed).
        ...(bodies.includes(undefined) ? { partial: true as const } : {}),
      };
    }
    default:
      return { bodies: [], changes: false };
  }
}

/**
 * Link an audit row to every body it concerns (`auditBodyLinks`) — written beside the row, from the
 * same resolution the library refresh makes, so a body's History is an indexed range. Idempotent: a
 * row already linked to a body is not linked again.
 */
export async function linkAuditRow(
  ctx: MutationCtx,
  row: {
    actionId: Id<'moderationActions'>;
    action: ModerationAction;
    targetType: ModerationTargetType;
    targetId: string;
    createdAt: number;
    /** Who wrote it — `undefined` for the machine (History's *Who* filter). */
    actorId: Id<'profiles'> | undefined;
  },
  bodies: readonly Id<'waterBodies'>[],
): Promise<number> {
  if (bodies.length === 0) return 0;
  const existing = await ctx.db
    .query('auditBodyLinks')
    .withIndex('by_action', (q) => q.eq('actionId', row.actionId))
    .take(LOT_LINK_CAP + 1);
  const have = new Set(existing.map((l) => l.waterBodyId as string));
  let written = 0;
  for (const waterBodyId of new Set(bodies)) {
    if (have.has(waterBodyId)) continue;
    await ctx.db.insert('auditBodyLinks', {
      actionId: row.actionId,
      waterBodyId,
      action: row.action,
      self: row.targetType === 'waterbody' && row.targetId === waterBodyId,
      createdAt: row.createdAt,
      actor: row.actorId ?? 'machine',
      targetType: row.targetType,
    });
    written++;
  }
  return written;
}

/**
 * Audit-driven refreshes one transaction runs inline. A refresh is ~20 index reads, the body's
 * polygon and its newest {@link REPORT_SCAN} reports, so the bulk writers that audit row after row —
 * a request's siblings closed together (up to 200 on one body), a rollover or prune page demoting
 * 100–500 bodies, a seed's bays — would otherwise spend the 4,096-read and 16 MiB budgets their
 * pages were sized against. A single moderator action audits a handful of rows and stays inline.
 */
export const INLINE_AUDIT_REFRESHES = 4;

/** Inline refreshes run so far, per transaction (the mutation's `ctx`, as `UNDOING` keys it). */
const auditRefreshes = new WeakMap<object, number>();

/**
 * The audit hook: refresh the bodies an action belongs to, stamping *Changed* when a moderator acted
 * on the body or its bays, landmarks or put-ins. Called by `writeAudit` after the row is written.
 * Past {@link INLINE_AUDIT_REFRESHES} in one transaction, the body is queued for the minute cron
 * instead — its *Changed* stamped now, so the drain carries it.
 */
export async function noteAuditedAction(
  ctx: MutationCtx,
  entry: {
    actionId?: Id<'moderationActions'>;
    action?: ModerationAction;
    actorId?: Id<'profiles'>;
    targetType: ModerationTargetType;
    targetId: string;
    createdAt: number;
    /** The row's metadata: the body it recorded for its target, when it did (`recordedBodyOf`). */
    metadata?: unknown;
  },
): Promise<void> {
  // Linked to every body it concerns (to the link cap); refreshed for the first of them only, and
  // only for a target the library counts (`refreshesTheBody`: a Report's row is linked, not refreshed).
  const {
    bodies: concerned,
    changes,
    partial,
  } = await bodiesOfTarget(ctx, entry.targetType, entry.targetId, LOT_LINK_CAP, entry.metadata);
  if (partial === true) {
    // The writer's transaction was too spent to read every member of a Post: the row is linked to
    // the bodies read, and `auditLinks:backfillContent` writes the rest (it writes only links missing).
    console.warn(
      `bodyLibrary.noteAuditedAction: audit row ${entry.actionId ?? '(none)'} on a post left some members' bodies unlinked (read budget); auditLinks:backfillContent links them`,
    );
  }
  if (entry.actionId !== undefined && entry.action !== undefined) {
    await linkAuditRow(
      ctx,
      {
        actionId: entry.actionId,
        action: entry.action,
        targetType: entry.targetType,
        targetId: entry.targetId,
        createdAt: entry.createdAt,
        actorId: entry.actorId,
      },
      concerned,
    );
  }
  const bodies = refreshesTheBody(entry.targetType) ? concerned.slice(0, LOT_BODY_CAP) : [];
  const stamp = changes && entry.actorId !== undefined;
  for (const id of bodies) {
    const used = auditRefreshes.get(ctx) ?? 0;
    if (used < INLINE_AUDIT_REFRESHES) {
      auditRefreshes.set(ctx, used + 1);
      // Tried now; a transaction too spent to try it queues it, releasing a parked body all the same.
      await refreshBodyLibrary(ctx, id, {
        ...(stamp ? { changedAt: entry.createdAt } : {}),
        unpark: true,
      });
    } else {
      // Past the inline cap: queued, its *Changed* carried — and a parked body released, since an
      // audited write is what tries a parked body again.
      if (stamp) await stampChanged(ctx, id, entry.createdAt);
      await queueLibraryRefresh(ctx, [id], entry.createdAt, {
        ...(stamp ? { changedAt: entry.createdAt } : {}),
        unpark: true,
      });
    }
  }
}

/**
 * Stamp *Changed* on a body's rows when `at` is later than what they hold (*Changed* is no facet, so
 * no count moves). A body with no rows yet carries the stamp on its queue entry instead, so the
 * refresh that builds its rows writes it ({@link changedDateOf}).
 */
export async function stampChanged(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  at: number,
): Promise<void> {
  const rows = await ctx.db
    .query('bodyLibraryRows')
    .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId))
    .take(MAX_SCOPES);
  if (rows.length === 0) {
    // In line from now, never from `at`: the audit-log backfill's dates are months old, and the
    // queue drains oldest first — they would jump every refresh already waiting.
    await queueLibraryRefresh(ctx, [waterBodyId], Date.now(), { changedAt: at });
    return;
  }
  for (const row of rows) {
    const next = changedDateOf(row.changedAt, at) as number;
    if (next === row.changedAt) continue;
    const keys = unknownLastKeys(next);
    await ctx.db.patch(row._id, { changedAt: next, changedAsc: keys.asc, changedDesc: keys.desc });
  }
}

/**
 * Close a body's rows on an earlier season: zero reports in `season`'s record (the record a parked
 * body can't be re-counted for), the counts moved by the difference. The season turn's write for a
 * body it can't refresh — the honest figure for a season whose record nothing has counted into.
 */
export async function closeSeasonFor(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  season: number,
): Promise<void> {
  const rows = await ctx.db
    .query('bodyLibraryRows')
    .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId))
    .take(MAX_SCOPES);
  const stale = rows.filter((r) => r.reportsSeason !== season);
  if (stale.length === 0) return;
  const before = footprintOf(rows.map(stripSystem));
  const next = rows.map((r) =>
    r.reportsSeason === season
      ? stripSystem(r)
      : { ...stripSystem(r), reports: 0, reportsCapped: false, reportsSeason: season },
  );
  for (const r of stale) {
    await ctx.db.patch(r._id, { reports: 0, reportsCapped: false, reportsSeason: season });
  }
  await applyCountDeltas(ctx, countDeltas(before, footprintOf(next)));
}

// ── The queue: the machine's bulk writes ─────────────────────────────────────────────────────
//
// What each path does to each field a queue entry carries — `changedAt`, `attempts`,
// `lastErrorClass`, `parkedAt` (and `queuedAt`, its place in line):
//
// | path | changedAt | attempts · lastErrorClass | parkedAt |
// | --- | --- | --- | --- |
// | a refresh that succeeds (inline, drain, repair, turn, backfill) | written to the rows (`changedDateOf`), then the entry is cleared | cleared with it | cleared with it |
// | a refresh that fails (`recordRefreshFailure`) | kept, or the later of it and the write's | +1 · this failure's class | set at the last attempt, else kept |
// | a refresh deferred for budget, or past the inline cap | kept, or the later | kept | kept; an audited write releases it |
// | a bulk write's queueing (`queueLibraryRefresh`) | kept, or the later | kept | kept |
// | `stampChanged` on a body with no rows (`backfillChangedAt`) | kept, or the later | kept | kept |
// | `retryParked` | kept | reset to 0 · kept | cleared |
// | the daily retry failing it again (`recurringJobs`' `retryLibraryBody`) | kept, or the later | +1 · this failure's class | re-stamped: when it was last tried |
// | the drift repair passing a parked body (`markRead`) | untouched (rows only) | untouched | untouched |
// | the season turn closing a parked body (`closeSeasonFor`) | untouched (rows only) | untouched | untouched |

/**
 * Queue bodies for a refresh by the minute cron: one entry each, whatever the number of writes. A
 * body already queued keeps its entry (a later *Changed* stamp rides on it); a parked one stays
 * parked unless `unpark` — an audited write — releases it with its attempts reset.
 */
export async function queueLibraryRefresh(
  ctx: MutationCtx,
  ids: Iterable<Id<'waterBodies'>>,
  now: number = Date.now(),
  opts: { changedAt?: number; unpark?: boolean } = {},
): Promise<void> {
  for (const waterBodyId of new Set(ids)) {
    const queued = await ctx.db
      .query('bodyLibraryQueue')
      .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId))
      .first();
    if (queued === null) {
      await ctx.db.insert('bodyLibraryQueue', {
        waterBodyId,
        queuedAt: now,
        ...(opts.changedAt !== undefined ? { changedAt: opts.changedAt } : {}),
      });
      continue;
    }
    const carried = changedDateOf(queued.changedAt, opts.changedAt);
    const release = opts.unpark === true && queued.parkedAt !== undefined;
    if (carried !== queued.changedAt || release) {
      await ctx.db.patch(queued._id, {
        ...(carried !== undefined ? { changedAt: carried } : {}),
        ...(release ? { parkedAt: undefined, attempts: 0, queuedAt: now } : {}),
      });
    }
  }
}

/**
 * Refresh up to `limit` queued bodies, oldest first, parked ones skipped. Each refresh is isolated:
 * a body that throws goes to the back with one more attempt and the rest of the batch goes on.
 * `parked` counts the bodies this run's failure parked (their last attempt).
 */
export async function drainLibraryQueue(
  ctx: MutationCtx,
  limit: number,
): Promise<{ refreshed: number; failed: number; parked: number; more: boolean }> {
  const due = await ctx.db
    .query('bodyLibraryQueue')
    .withIndex('by_parked_queued', (q) => q.eq('parkedAt', undefined))
    .take(limit + 1);
  const batch = due.slice(0, limit);
  const now = Date.now();
  let refreshed = 0;
  let tried = 0;
  let parked = 0;
  for (const row of batch) {
    // Out of budget for another full refresh: stop, the rest wait for the next run.
    if (!(await hasRefreshBudget(ctx))) break;
    tried++;
    const opts = row.changedAt !== undefined ? { now, changedAt: row.changedAt } : { now };
    if (await refreshBodyLibrary(ctx, row.waterBodyId, opts)) refreshed++;
    else if (await isParked(ctx, row.waterBodyId)) parked++;
  }
  return { refreshed, failed: tried - refreshed, parked, more: due.length > tried };
}

/** The most queued bodies a count reads: past it the console reads *500+*. */
export const QUEUE_COUNT_CAP = 500;

/**
 * Bodies waiting in the queue, parked ones apart — counted to {@link QUEUE_COUNT_CAP}, `capped`
 * past it. Read by equality on the non-sparse index: an entry with no `parkedAt` is waiting.
 */
export async function queueWaiting(ctx: QueryCtx): Promise<{ count: number; capped: boolean }> {
  const rows = await ctx.db
    .query('bodyLibraryQueue')
    .withIndex('by_parked_queued', (q) => q.eq('parkedAt', undefined))
    .take(QUEUE_COUNT_CAP + 1);
  return { count: Math.min(rows.length, QUEUE_COUNT_CAP), capped: rows.length > QUEUE_COUNT_CAP };
}

/**
 * Parked bodies, counted to {@link QUEUE_COUNT_CAP}. A lower bound on the non-sparse index: an
 * entry lacking `parkedAt` sorts first and is never counted here.
 */
export async function queueParked(ctx: QueryCtx): Promise<{ count: number; capped: boolean }> {
  const rows = await ctx.db
    .query('bodyLibraryQueue')
    .withIndex('by_parked_queued', (q) => q.gt('parkedAt', 0))
    .take(QUEUE_COUNT_CAP + 1);
  return { count: Math.min(rows.length, QUEUE_COUNT_CAP), capped: rows.length > QUEUE_COUNT_CAP };
}

/** Whether a body's refresh is parked. */
export async function isParked(ctx: QueryCtx, waterBodyId: Id<'waterBodies'>): Promise<boolean> {
  const row = await ctx.db
    .query('bodyLibraryQueue')
    .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId))
    .first();
  return row?.parkedAt !== undefined;
}

/**
 * Move a body's rows' `refreshedAt` on, so the drift repair passes it (a parked or failed body) — and
 * **count its coverage from the rows as stored** when they were never counted under the current
 * coverage version (D352). A body the repair can't refresh would otherwise never be counted, and
 * Enrichment's head would read *Counting · N−k of N* forever. The counts follow the rows, not the
 * body: a parked row keeps its old facets and is counted under them, so its coverage is read from
 * the same stored `missing` the library shows for it, with the depth's source from the body (one
 * point read) only where that row says a depth is on file. Its next successful refresh moves every
 * key to the body's truth, as for any row.
 */
export async function markRead(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  now: number,
): Promise<void> {
  const rows = await ctx.db
    .query('bodyLibraryRows')
    .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId))
    .take(MAX_SCOPES);
  if (rows.length === 0 || rows.every((r) => r.coverageV === COVERAGE_VERSION)) {
    for (const row of rows) await ctx.db.patch(row._id, { refreshedAt: now });
    return;
  }
  const body = await ctx.db.get(waterBodyId);
  const source = body === null ? null : storedDepthSource(body);
  const before = rows.map(stripSystem);
  const after = before.map((row): RowFields => {
    const { depthSource: _old, ...rest } = row;
    const hasDepth = !row.missing.includes('depth');
    return {
      ...rest,
      ...(hasDepth && source !== null ? { depthSource: source } : {}),
      coverageV: COVERAGE_VERSION,
      refreshedAt: now,
    };
  });
  for (const [i, row] of rows.entries()) await ctx.db.replace(row._id, after[i] as RowFields);
  await applyCountDeltas(ctx, countDeltas(footprintOf(before), footprintOf(after)));
}

/** The rows a lane, scope and key count, read as the library's lanes and facets use them. */
export async function readCount(
  ctx: QueryCtx,
  lane: string,
  scope: string,
  key: string,
): Promise<number> {
  const row = await ctx.db
    .query('bodyLibraryCounts')
    .withIndex('by_lane_scope_key', (q) => q.eq('lane', lane).eq('scope', scope).eq('key', key))
    .first();
  return row?.count ?? 0;
}

export type { Row as LibraryRow };
