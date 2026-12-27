/**
 * NWS active alerts — poll, cache, and serve per body (A06c Workstream §2.5, D74).
 *
 * **Polled per state on a cron, never per body per view.** Alerts are issued over counties and
 * forecast zones, so one state-level fetch serves every body in that state and the read cost stays
 * independent of corpus size. This is the `listInViewport` lesson applied before it can bite: the
 * per-body-per-view shape would be 24,953 potential fetches behind a map pan.
 *
 * **This never feeds a calculation (D74).** The decay math, the bounty gate and the contradiction
 * settle all read Open-Meteo and only Open-Meteo. Blending a second provider into any of them would
 * produce a worse number, not a better one, and would break the reproducibility the whole D56 model
 * rests on. Nothing here is imported by those paths.
 */

import {
  ALERT_AREA,
  alertCoversBody,
  alertPolygonForStorage,
  alertsForBody,
  alertZoneIdsIn,
  areaTouchesBox,
  type BBox,
  type BodyAlertPlace,
  bboxIntersects,
  type CronReport,
  isSkatingRelevantAlert,
  KNOWN_STATE_CODES,
  NWS_ALERTS_JOB,
  type NwsAlert,
  type NwsZoneKind,
  nwsZoneRef,
  weatherRunFailed,
  zoneIdFromUri,
  zoneShapeForStorage,
  zoneTestBox,
} from '@skating/core';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import {
  type ActionCtx,
  internalAction,
  internalMutation,
  internalQuery,
  type QueryCtx,
  query,
} from './_generated/server';
import { resolveSurvivor } from './lib/bodies';
import { errorClassOf } from './lib/readBudget';
import { asItem } from './lib/recurringWork';
import { bbox as bboxValidator, outlineGeometry } from './lib/validators';
import {
  CAUSE_WORDS,
  type CausedFailure,
  causedFetchFailure,
  StepTally,
  sampleTextOf,
  statusText,
  thrownText,
} from './lib/weatherReport';
import { standInBaseUrl } from './weather';

const NWS_ALERTS_URL = 'https://api.weather.gov/alerts/active';

/**
 * NWS requires a `User-Agent` identifying the application, and their docs ask for a contact address
 * in it so they can reach an operator whose client misbehaves. A generic agent is grounds for being
 * blocked, and the block would look exactly like the API being down.
 *
 * Their rate limits are unpublished; a 429 is retried once after a short pause. Their documentation
 * warns an API key may be required in future — worth knowing here rather than discovering it as an
 * outage.
 */
const NWS_USER_AGENT = '(wildice.app, support@wildice.app)';

/** How long an alert row survives without being seen in a poll before the sweep drops it. */
const ALERT_STALE_MS = 6 * 60 * 60 * 1000;

/**
 * The most zone rows one state can hold and still be read whole. New York, the largest, has some
 * 170 forecast zones and counties; a read that fills this is treated as not knowing the state's
 * zones at all (its alerts are shown), never as a short list.
 */
const ZONES_PER_STATE_CAP = 600;

/** NWS's GeoJSON alert feature, narrowed to what we read. */
interface NwsFeature {
  /** The alert's own outline, on the products that draw one. Read by `alertPolygonForStorage`. */
  geometry?: unknown;
  properties?: {
    id?: string;
    event?: string;
    headline?: string;
    severity?: string;
    areaDesc?: string;
    sent?: string;
    onset?: string;
    ends?: string;
    expires?: string;
    affectedZones?: string[];
    geocode?: { SAME?: string[]; UGC?: string[] };
  };
}

function parseMs(iso: string | undefined): number | undefined {
  if (!iso) return undefined;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : undefined;
}

/**
 * Map one NWS feature to our shape, or `null` when it is unusable.
 *
 * **Both id spaces are collected** — `affectedZones` (forecast zones, `VTZ001`) and `geocode.UGC` /
 * `geocode.SAME` (counties) — because some products are issued by county rather than by zone.
 * Handling only one silently misses a class of alerts, and a missing warning is indistinguishable
 * from no warning.
 */
export function alertFromFeature(feature: NwsFeature, state: string): NwsAlert | null {
  const p = feature.properties;
  if (!p?.id || !p.event) return null;

  const zones = new Set<string>();
  for (const uri of p.affectedZones ?? []) {
    const id = zoneIdFromUri(uri);
    if (id) zones.add(id);
  }
  for (const ugc of p.geocode?.UGC ?? []) zones.add(ugc);
  for (const same of p.geocode?.SAME ?? []) zones.add(same);

  const alert: NwsAlert = {
    id: p.id,
    event: p.event,
    severity: p.severity ?? 'Unknown',
    zones: [...zones],
    states: [state],
  };
  if (p.headline) alert.headline = p.headline;
  if (p.areaDesc) alert.areaDesc = p.areaDesc;
  // NWS's own version marker — see `alertVersionRank`. Preferred over our fetch clock when picking
  // between two states' copies of the same alert.
  const sentMs = parseMs(p.sent);
  if (sentMs !== undefined) alert.sentMs = sentMs;
  const onsetMs = parseMs(p.onset);
  if (onsetMs !== undefined) alert.onsetMs = onsetMs;
  const endsMs = parseMs(p.ends ?? p.expires);
  if (endsMs !== undefined) alert.endsMs = endsMs;
  // NWS's own outline of the warned area (D510): where it is drawn, it places the alert.
  const polygon = alertPolygonForStorage(feature.geometry);
  if (polygon !== undefined) alert.polygon = polygon;
  return alert;
}

/**
 * The alerts endpoint the poll asks: NWS's, unless `NWS_BASE_URL` names a local stand-in for a proof
 * on a throwaway backend (`weather.standInBaseUrl`: honored only on a local backend; the stand-in
 * serves `/alerts/active` under its base).
 */
export function nwsAlertsUrl(env: Record<string, string | undefined> = process.env): string {
  const base = standInBaseUrl('NWS_BASE_URL', env);
  return base === null ? NWS_ALERTS_URL : `${base}/alerts/active`;
}

/** A zone to fetch: its id, and the kind NWS files it under. */
export interface OwedZone {
  zoneId: string;
  kind: NwsZoneKind;
}

/** Where NWS serves one zone's shape (the same stand-in rule as {@link nwsAlertsUrl}). */
export function nwsZoneUrl(
  zone: OwedZone,
  env: Record<string, string | undefined> = process.env,
): string {
  const base = standInBaseUrl('NWS_BASE_URL', env) ?? 'https://api.weather.gov';
  return `${base}/zones/${zone.kind}/${zone.zoneId}`;
}

/** One state's poll: its alerts, or why it got none (B01-8c: the cause the run reports). */
type StateAnswer = { alerts: NwsAlert[] } | { failed: CausedFailure };

/**
 * Fetch and parse one state's active alerts. A failure is the state skipped — it keeps the rows it
 * had — and comes back with its cause, so the run can say why.
 */
async function fetchStateAlerts(state: string): Promise<StateAnswer> {
  const url = `${nwsAlertsUrl()}?area=${encodeURIComponent(state)}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': NWS_USER_AGENT, Accept: 'application/geo+json' },
      });
      if (res.status === 429) {
        // Their limits are unpublished; a short pause and one retry is the documented courtesy.
        await new Promise((resolve) => setTimeout(resolve, 5_000));
        continue;
      }
      if (!res.ok) {
        console.warn(`NWS alerts for ${state} failed: ${res.status}`);
        return {
          failed: causedFetchFailure({ status: res.status }, statusText('NWS', res.status)),
        };
      }
      const json = (await res.json()) as { features?: NwsFeature[] };
      const out: NwsAlert[] = [];
      for (const feature of json.features ?? []) {
        const alert = alertFromFeature(feature, state);
        // Filtered here rather than at render so the table stays small and the drawer stays dumb.
        if (alert && isSkatingRelevantAlert(alert)) out.push(alert);
      }
      return { alerts: out };
    } catch (err) {
      console.warn(`NWS alerts for ${state} threw`, err);
      return { failed: causedFetchFailure({ error: err }, thrownText(err)) };
    }
  }
  // Both attempts were turned away.
  return { failed: causedFetchFailure({ status: 429 }, statusText('NWS', 429)) };
}

/**
 * Replace the cached alert set for the states that answered.
 *
 * **Per state, not wholesale.** A poll where Vermont answered and Maine timed out must not clear
 * Maine's warnings — that would turn one provider blip into every Maine skater seeing no advisory at
 * all, which is the failure direction this feature exists to avoid. States that failed keep whatever
 * they had until they answer again or the staleness sweep retires it.
 */
export const replaceStateAlerts = internalMutation({
  args: {
    state: v.string(),
    alerts: v.array(
      v.object({
        id: v.string(),
        event: v.string(),
        headline: v.optional(v.string()),
        severity: v.string(),
        areaDesc: v.optional(v.string()),
        sentMs: v.optional(v.number()),
        onsetMs: v.optional(v.number()),
        endsMs: v.optional(v.number()),
        zones: v.array(v.string()),
        polygon: v.optional(outlineGeometry),
        states: v.array(v.string()),
      }),
    ),
    fetchedAt: v.number(),
  },
  handler: async (
    ctx,
    { state, alerts, fetchedAt },
  ): Promise<{ written: number; started: string[]; ended: string[] }> => {
    const existing = await ctx.db
      .query('weatherAlerts')
      .withIndex('by_state', (q) => q.eq('state', state))
      .collect();
    // What changed in this state (B01-8c), from the rows it already reads: the poll's report.
    const had = new Set(existing.map((row) => row.alertId));
    const now = new Set(alerts.map((alert) => alert.id));
    const started = [...now].filter((id) => !had.has(id));
    const ended = [...had].filter((id) => !now.has(id));
    for (const row of existing) await ctx.db.delete(row._id);
    for (const alert of alerts) {
      // **Field by field, not a spread.** `NwsAlert.id` is NWS's id and the column is `alertId`, so
      // `{ ...alert, alertId: alert.id }` carries a stray `id` the table has never declared — which
      // Convex rejects outright, and which would otherwise have been a silent extra field on a
      // schema that tolerated it.
      await ctx.db.insert('weatherAlerts', {
        state,
        alertId: alert.id,
        event: alert.event,
        ...(alert.headline !== undefined ? { headline: alert.headline } : {}),
        severity: alert.severity,
        ...(alert.areaDesc !== undefined ? { areaDesc: alert.areaDesc } : {}),
        ...(alert.sentMs !== undefined ? { sentMs: alert.sentMs } : {}),
        ...(alert.onsetMs !== undefined ? { onsetMs: alert.onsetMs } : {}),
        ...(alert.endsMs !== undefined ? { endsMs: alert.endsMs } : {}),
        zones: alert.zones,
        ...(alert.polygon !== undefined ? { polygon: alert.polygon } : {}),
        states: alert.states,
        fetchedAt,
      });
    }
    return { written: alerts.length, started, ended };
  },
});

/** Drop alert rows no poll has refreshed in a long while — a state that has gone quiet or broken. */
export const sweepStaleAlerts = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - ALERT_STALE_MS;
    const stale = await ctx.db
      .query('weatherAlerts')
      .withIndex('by_fetched_at', (q) => q.lt('fetchedAt', cutoff))
      .take(500);
    for (const row of stale) await ctx.db.delete(row._id);
    return stale.length;
  },
});

/** One state's zone rows, or `null` when the read filled its cap (see {@link ZONES_PER_STATE_CAP}). */
async function zonesOfState(ctx: QueryCtx, state: string) {
  const rows = await ctx.db
    .query('nwsZones')
    .withIndex('by_state', (q) => q.eq('state', state))
    .take(ZONES_PER_STATE_CAP);
  return rows.length < ZONES_PER_STATE_CAP ? rows : null;
}

/**
 * Of the zones this poll's alerts named, the ones to fetch now (D510): never fetched first, then
 * held ones gone old, oldest first, `ALERT_AREA.zonesPerPoll` at most. What is left over is asked
 * for again by the next poll that still names it.
 */
export const zonesOwed = internalQuery({
  args: { zoneIds: v.array(v.string()), now: v.number() },
  handler: async (ctx, { zoneIds, now }): Promise<OwedZone[]> => {
    const wanted = new Map<string, Map<string, NwsZoneKind>>();
    for (const id of zoneIds) {
      const ref = nwsZoneRef(id);
      if (!ref) continue;
      const ids = wanted.get(ref.state) ?? new Map<string, NwsZoneKind>();
      ids.set(id, ref.kind);
      wanted.set(ref.state, ids);
    }
    const missing: OwedZone[] = [];
    const old: (OwedZone & { fetchedAt: number })[] = [];
    for (const [state, ids] of wanted) {
      const rows = await zonesOfState(ctx, state);
      // A state past its cap can't be read whole, and fetching into it would only grow it.
      if (rows === null) continue;
      const held = new Map(rows.map((row) => [row.zoneId, row]));
      for (const [zoneId, kind] of ids) {
        const row = held.get(zoneId);
        if (!row) {
          missing.push({ zoneId, kind });
          continue;
        }
        const keepMs = row.bbox ? ALERT_AREA.zoneFreshMs : ALERT_AREA.zoneRetryMs;
        if (now - row.fetchedAt > keepMs) old.push({ zoneId, kind, fetchedAt: row.fetchedAt });
      }
    }
    missing.sort((a, b) => a.zoneId.localeCompare(b.zoneId));
    old.sort((a, b) => a.fetchedAt - b.fetchedAt || a.zoneId.localeCompare(b.zoneId));
    return [...missing, ...old.map(({ zoneId, kind }) => ({ zoneId, kind }))].slice(
      0,
      ALERT_AREA.zonesPerPoll,
    );
  },
});

/**
 * Keep one zone as NWS answered for it: with its shape, or without one (`bbox` and `polygon`
 * absent: NWS had none we could use). A shape replaces whatever was held under the id. **An answer
 * without one never replaces a held shape:** NWS answers 404 for a live zone now and then, and
 * dropping the shape would show the zone's alerts to the whole state until the retry. The row is
 * restamped, so the zone is asked for again when it is next old.
 */
export const storeZone = internalMutation({
  args: {
    zoneId: v.string(),
    name: v.optional(v.string()),
    bbox: v.optional(bboxValidator),
    polygon: v.optional(outlineGeometry),
    fetchedAt: v.number(),
  },
  handler: async (ctx, { zoneId, name, bbox, polygon, fetchedAt }): Promise<void> => {
    const ref = nwsZoneRef(zoneId);
    if (!ref) return;
    const shaped = bbox !== undefined && polygon !== undefined;
    const rows = await ctx.db
      .query('nwsZones')
      .withIndex('by_zone_id', (q) => q.eq('zoneId', zoneId))
      .collect();
    const held = shaped ? undefined : rows.find((row) => row.bbox !== undefined);
    if (held) {
      await ctx.db.patch(held._id, { fetchedAt });
      return;
    }
    for (const row of rows) await ctx.db.delete(row._id);
    for (const row of await ctx.db
      .query('nwsZoneShapes')
      .withIndex('by_zone_id', (q) => q.eq('zoneId', zoneId))
      .collect()) {
      await ctx.db.delete(row._id);
    }
    await ctx.db.insert('nwsZones', {
      zoneId,
      state: ref.state,
      ...(name !== undefined ? { name } : {}),
      ...(shaped ? { bbox } : {}),
      fetchedAt,
    });
    if (shaped) await ctx.db.insert('nwsZoneShapes', { zoneId, polygon });
  },
});

/** NWS's answer for one zone: its shape (or none), or that it could not be asked just now. */
type ZoneAnswer =
  | { name?: string; shape: ReturnType<typeof zoneShapeForStorage> }
  | { failed: string; stop: boolean };

/**
 * Fetch one zone. **A 404 is an answer** (NWS retired the id, or says so of a live one for a
 * while): a zone we hold no shape for is held without one, so it is not asked for on every poll. Anything else that goes wrong is not an answer, and the zone is
 * asked for again by the next poll that names it; a 429 also ends this poll's asking. Each request
 * has a deadline (`ALERT_AREA.zoneFetchMs`), and running out of it is one more thing gone wrong.
 */
async function fetchZone(zone: OwedZone): Promise<ZoneAnswer> {
  try {
    const res = await fetch(nwsZoneUrl(zone), {
      headers: { 'User-Agent': NWS_USER_AGENT, Accept: 'application/geo+json' },
      // The deadline holds through the body's reading: a stalled NWS costs this zone, not the poll.
      signal: AbortSignal.timeout(ALERT_AREA.zoneFetchMs),
    });
    if (res.status === 404) return { shape: null };
    if (!res.ok) return { failed: statusText('NWS', res.status), stop: res.status === 429 };
    const json = (await res.json()) as { geometry?: unknown; properties?: { name?: unknown } };
    const name = json.properties?.name;
    return {
      ...(typeof name === 'string' && name.length > 0 ? { name } : {}),
      shape: zoneShapeForStorage(json.geometry),
    };
  } catch (err) {
    // Through the sample's rule, as a state's failure is: the text ends up on the run's log line,
    // and a parse error quotes the body it choked on.
    return { failed: sampleTextOf(thrownText(err)), stop: false };
  }
}

/**
 * Fetch and keep the shapes of the zones this poll's alerts named and we don't hold (D510). Never
 * throws: a poll whose zone work fails has still refreshed its alerts, and an alert whose zone has
 * no shape is shown to its whole state, as every alert was before. Nor does it hold the poll up:
 * the fetching stops at `ALERT_AREA.zonesBudgetMs`, and what is left waits for the next poll, so
 * the sweep and the run's report are never far behind the alerts. (`asItem` is the tests' seam, as
 * it is for a state's write.)
 */
async function refreshZones(
  ctx: ActionCtx,
  named: ReadonlySet<string>,
  tally: StepTally,
): Promise<{ fetched: number; failed: number }> {
  let fetched = 0;
  let failed = 0;
  if (named.size === 0) return { fetched, failed };
  let owed: OwedZone[];
  try {
    owed = await asItem('zones owed', () =>
      ctx.runQuery(internal.weatherAlerts.zonesOwed, {
        zoneIds: [...named].sort(),
        now: Date.now(),
      }),
    );
  } catch (err) {
    tally.line('warn', `the zones to fetch couldn't be read (${errorClassOf(err)})`);
    return { fetched, failed: 1 };
  }
  const until = Date.now() + ALERT_AREA.zonesBudgetMs;
  for (const [at, zone] of owed.entries()) {
    if (Date.now() >= until) {
      tally.line('warn', `zone shapes ran out of time: ${owed.length - at} wait for the next poll`);
      break;
    }
    const answer = await fetchZone(zone);
    if ('failed' in answer) {
      failed++;
      tally.line('warn', `zone ${zone.zoneId}'s shape wasn't fetched (${answer.failed})`);
      if (answer.stop) break;
      continue;
    }
    try {
      await asItem(zone.zoneId, () =>
        ctx.runMutation(internal.weatherAlerts.storeZone, {
          zoneId: zone.zoneId,
          ...(answer.name !== undefined ? { name: answer.name } : {}),
          ...(answer.shape ? { bbox: answer.shape.bbox, polygon: answer.shape.polygon } : {}),
          fetchedAt: Date.now(),
        }),
      );
      fetched++;
    } catch (err) {
      failed++;
      tally.line('warn', `zone ${zone.zoneId}'s shape couldn't be kept (${errorClassOf(err)})`);
    }
  }
  return { fetched, failed };
}

const refreshAlertsArgs = {};

/**
 * The cron entry point: poll every covered state, replace each independently.
 *
 * (Its body is exported as `refreshAlertsHandler`, so the cron dispatcher runs it in-process:
 * `cronRuns.tickAction`, D347.)
 */
export async function refreshAlertsHandler(
  ctx: ActionCtx,
): Promise<{ statesRefreshed: number; statesFailed: number; cronReport: CronReport }> {
  let refreshed = 0;
  const failed: { key: string; errorClass: string }[] = [];
  const written: string[] = [];
  // The run's report (B01-8c): observation only — nothing below reads it.
  const tally = new StepTally();
  const active = new Set<string>();
  const started = new Set<string>();
  const ended = new Set<string>();
  // The covered states' zones named by alerts that are placed by zone (D510).
  const zonesNamed = new Set<string>();
  for (const state of KNOWN_STATE_CODES) {
    const answer = await fetchStateAlerts(state);
    if ('failed' in answer) {
      tally.fail(answer.failed, state);
      tally.line(
        'warn',
        `${state} wasn't refreshed (${CAUSE_WORDS[answer.failed.cause]}): its alerts are kept`,
      );
      continue; // see `replaceStateAlerts` — a blip must not clear a state
    }
    const { alerts } = answer;
    // **One state whose write throws no longer skips the states after it** (D258): it keeps the
    // alerts it had, exactly as a state that did not answer does, and the rest are written. Each
    // failure is counted (never parked: a state is polled every tick).
    try {
      // **Stamped per state, after that state's response, not once before the loop.** The poll is
      // sequential and a 429 costs a 5 s pause, so five states can span minutes — long enough for
      // NWS to re-issue an alert in between. One shared timestamp would mark two genuinely
      // different versions as equally fresh, and the dedupe would then pick between them by
      // insertion order.
      const change: { written: number; started: string[]; ended: string[] } = await asItem(
        state,
        () =>
          ctx.runMutation(internal.weatherAlerts.replaceStateAlerts, {
            state,
            alerts,
            fetchedAt: Date.now(),
          }),
      );
      written.push(state);
      refreshed++;
      for (const alert of alerts) {
        active.add(alert.id);
        if (alert.polygon === undefined) {
          for (const id of alertZoneIdsIn(alert, KNOWN_STATE_CODES)) zonesNamed.add(id);
        }
      }
      for (const id of change.started) started.add(id);
      for (const id of change.ended) ended.add(id);
    } catch (err) {
      // `asItem` has logged it; only its class is kept here.
      const errorClass = errorClassOf(err);
      failed.push({ key: state, errorClass });
      tally.fail({ cause: 'writeFailed', text: errorClass }, state);
      tally.line(
        'warn',
        `${state}'s alerts couldn't be written (${errorClass}): its alerts are kept`,
      );
    }
  }
  const zones = await refreshZones(ctx, zonesNamed, tally);
  const swept: number = await ctx.runMutation(internal.weatherAlerts.sweepStaleAlerts, {});
  const { keys }: { keys: string[] } = await ctx.runQuery(internal.recurringJobs.failingKeys, {
    job: 'nwsAlerts',
  });
  const recovered = written.filter((s) => keys.includes(s));
  if (failed.length > 0 || recovered.length > 0) {
    await ctx.runMutation(internal.recurringJobs.settle, {
      job: 'nwsAlerts',
      failed,
      succeeded: recovered,
      park: false,
    });
  }
  // `statesFailed` keeps its meaning (a write that threw); the report counts every state that
  // wasn't refreshed, whatever stopped it.
  const statesFailed = tally.failures();
  tally.add('states', refreshed);
  tally.add('statesFailed', statesFailed);
  tally.add('active', active.size);
  tally.add('started', started.size);
  tally.add('ended', ended.size);
  tally.add('swept', swept);
  // Named only on a poll that had zone work, so a quiet tick's report reads as it always has.
  if (zones.fetched > 0 || zones.failed > 0) {
    tally.add('zonesFetched', zones.fetched);
    tally.add('zonesFailed', zones.failed);
  }
  const causes = tally.causes();
  const cronReport: CronReport = {
    // A run row only on a change or a failure: 96 ticks a day stay ticks.
    worked:
      statesFailed > 0 ||
      started.size > 0 ||
      ended.size > 0 ||
      swept > 0 ||
      zones.fetched > 0 ||
      zones.failed > 0,
    // No state refreshed and one failed: the run failed (core's one rule for the weather jobs).
    ...(weatherRunFailed(NWS_ALERTS_JOB, tally.counts, causes)
      ? { outcome: 'failed' as const }
      : {}),
    detail:
      statesFailed > 0
        ? `${refreshed} of ${KNOWN_STATE_CODES.length} states refreshed`
        : `${KNOWN_STATE_CODES.length} states refreshed`,
    counts: tally.counts,
    ...(causes.length > 0 ? { causes } : {}),
    ...(tally.lines.length > 0 ? { lines: tally.lines } : {}),
  };
  return { statesRefreshed: refreshed, statesFailed: failed.length, cronReport };
}

export const refreshAlerts = internalAction({
  args: refreshAlertsArgs,
  handler: refreshAlertsHandler,
});

/** Every cached alert. Bounded by design — five states of active winter products is tens of rows. */
export const listAll = internalQuery({
  args: {},
  handler: async (ctx) => await ctx.db.query('weatherAlerts').take(500),
});

/**
 * Where a body sits among the zones its alerts name (D510): which of `zoneIds` we hold a shape
 * for, and which of those the body's box touches. A shape is read only when the zone's box meets
 * the body's, so a lake page reads a handful of shapes however many zones its state's alerts name.
 */
async function placeBody(
  ctx: QueryCtx,
  bbox: BBox,
  states: readonly string[],
  zoneIds: ReadonlySet<string>,
): Promise<BodyAlertPlace> {
  const placed = new Set<string>();
  const touching = new Set<string>();
  if (zoneIds.size === 0) return { bbox, placed, touching };
  const box = zoneTestBox(bbox);
  for (const state of states) {
    // A state past its cap is one we can't place anything in: its alerts are all shown.
    for (const zone of (await zonesOfState(ctx, state)) ?? []) {
      if (!zoneIds.has(zone.zoneId) || zone.bbox === undefined) continue;
      if (!bboxIntersects(zone.bbox, box)) {
        placed.add(zone.zoneId);
        continue;
      }
      const shape = await ctx.db
        .query('nwsZoneShapes')
        .withIndex('by_zone_id', (q) => q.eq('zoneId', zone.zoneId))
        .first();
      // A row that says it has a shape and has none is a zone we can't place.
      if (!shape) continue;
      placed.add(zone.zoneId);
      if (areaTouchesBox(shape.polygon, box)) touching.add(zone.zoneId);
    }
  }
  return { bbox, placed, touching };
}

/**
 * Public: the alerts covering a body, most severe first.
 *
 * A plain query with no fetch in it — the cron owns the network, so a drawer-open costs one bounded
 * table read regardless of how many skaters open the same lake at once.
 */
export const listForBody = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }) => {
    // `resolveSurvivor`, matching every other per-body query in the codebase (bounties, hazards,
    // put-ins): a deep link to a merged body follows the merge rather than reading a tombstone's
    // row. The drawer already resolves before it gets here, so this is consistency insurance rather
    // than a live fix — but a per-body query that behaves differently from its neighbors is how the
    // next caller gets surprised.
    const body = await resolveSurvivor(ctx, waterBodyId);
    if (!body || body.removedAt) return [];
    const rows = await ctx.db.query('weatherAlerts').take(500);
    const alerts: NwsAlert[] = rows.map((row) => {
      const alert: NwsAlert = {
        id: row.alertId,
        event: row.event,
        severity: row.severity,
        zones: row.zones,
        states: row.states,
        // Carried so `alertsForBody` can prefer the freshest copy of a multi-state alert — after a
        // partial poll failure the per-state rows diverge, and without this the matcher cannot tell
        // which one NWS updated most recently.
        fetchedAt: row.fetchedAt,
      };
      if (row.headline) alert.headline = row.headline;
      if (row.areaDesc) alert.areaDesc = row.areaDesc;
      if (row.sentMs !== undefined) alert.sentMs = row.sentMs;
      if (row.onsetMs !== undefined) alert.onsetMs = row.onsetMs;
      if (row.endsMs !== undefined) alert.endsMs = row.endsMs;
      if (row.polygon !== undefined) alert.polygon = row.polygon;
      return alert;
    });
    // Two steps, both core's (D510): the alerts polled under the body's states, then of those the
    // ones whose own area the body is in. An alert we cannot place is kept.
    const states = body.states ?? [];
    const inState = alertsForBody({ states }, alerts);
    const zoneIds = new Set<string>();
    for (const alert of inState) {
      if (alert.polygon === undefined) {
        for (const id of alertZoneIdsIn(alert, states)) zoneIds.add(id);
      }
    }
    const place = await placeBody(ctx, body.bbox, states, zoneIds);
    return inState
      .filter((alert) => alertCoversBody(alert, states, place))
      .map(({ polygon: _polygon, ...alert }) => alert);
  },
});
