/**
 * The on-ice alert session (D54 Layer 1) — the pure half of "being warned", kept out of the GPS
 * watcher so the banner rules are testable without a device fix or a map.
 *
 * `@skating/core`'s `evaluateOnIceAlert` answers *what is near me*. This answers the questions that
 * are specific to showing it to someone moving on ice: which single alert becomes a banner, when a
 * banner may be replaced, and what "already alerted" means across a session.
 *
 * ⚠ **Silence is not an all-clear (D3).** An empty result means "nothing *reported* nearby", never
 * "the ice is fine" — and in v1 the watcher only runs while the app is foregrounded, which makes the
 * statement weaker still. Every surface built on this says so out loud.
 */

import {
  DEFAULT_ALERT_BUFFER_M,
  type DirectionalFix,
  distanceToHazard,
  evaluateDirectionalAlert,
  evaluateOnIceAlert,
  type HazardAlert,
  type HazardQueueItem,
  type HazardShape,
  type HazardType,
  haversineMeters,
  hazardCenterPoint,
  type ProximityHazard,
} from '@skating/core';

/** The hazard fields the cached list gives us, as `hazards.listForBody` returns them. */
export interface HazardRow {
  _id: string;
  type: HazardType;
  geometryKind: HazardShape['geometryKind'];
  geometry: unknown;
  radiusMeters?: number;
  bufferMeters?: number;
  /** The body-clipped footprint (Phase 09b), when the server stored one. Broad, narrowed on use. */
  clippedFootprint?: unknown;
  confirmCount: number;
  /**
   * The **cluster's** distinct witnesses, when this pin shares one with another (A05c / D80). Absent for
   * the singleton case, which is nearly every hazard.
   */
  clusterConfirmCount?: number;
  /** When someone went through the ice there (D503): it warns in full, whoever has confirmed it. */
  wentThroughAt?: number;
}

/** Narrow a stored clipped footprint to the areal geometry the distance math measures against. */
function arealFootprint(value: unknown): ProximityHazard['clippedFootprint'] {
  if (
    value !== null &&
    typeof value === 'object' &&
    'type' in value &&
    ((value as { type: unknown }).type === 'Polygon' ||
      (value as { type: unknown }).type === 'MultiPolygon')
  ) {
    return value as ProximityHazard['clippedFootprint'];
  }
  return undefined;
}

/** Narrow the server rows to what the pure evaluator needs. */
export function toProximityHazards(rows: readonly HazardRow[]): ProximityHazard[] {
  return rows.map((r) => {
    const clippedFootprint = arealFootprint(r.clippedFootprint);
    return {
      id: r._id,
      type: r.type,
      // **The cluster's count, not the row's** (A05c / D80). This is the gate §1.2 of the phase plan
      // opens with: duplicates split corroboration, so three people marking one ridge across three
      // pins left every phone on the lake stuck at the soft "can you see it?" while the community had
      // plainly confirmed it. The escalation has to read what the cluster knows — and it is the
      // *only* re-derivation of `isProvisional` outside the server, so it is the only place this can
      // be got wrong. Absent ⇒ a singleton, where the two numbers are equal by construction.
      confirmCount: r.clusterConfirmCount ?? r.confirmCount,
      shape: {
        geometryKind: r.geometryKind,
        geometry: r.geometry as HazardShape['geometry'],
        ...(r.radiusMeters !== undefined ? { radiusMeters: r.radiusMeters } : {}),
        ...(r.bufferMeters !== undefined ? { bufferMeters: r.bufferMeters } : {}),
      },
      ...(clippedFootprint ? { clippedFootprint } : {}),
      ...(r.wentThroughAt !== undefined ? { wentThroughAt: r.wentThroughAt } : {}),
    };
  });
}

// ── An accident's pin still on this phone (D503) ──────────────────────────────────────────────────

const LOCAL_PREFIX = 'local:';
/** A pin on this phone alone: there is no hazard on the server to open or answer about. */
export const isLocalPin = (hazardId: string): boolean => hazardId.startsWith(LOCAL_PREFIX);

/** One spot, before the server had it and after. The instant is sent as it is, and so is the shape. */
const SAME_SPOT_M = 25;
function isSamePin(a: ProximityHazard, b: ProximityHazard): boolean {
  if (a.wentThroughAt === undefined || a.wentThroughAt !== b.wentThroughAt) return false;
  const from = hazardCenterPoint(a.shape.geometry);
  const to = hazardCenterPoint(b.shape.geometry);
  return from !== null && to !== null && haversineMeters(from, to) <= SAME_SPOT_M;
}

/**
 * The lake's hazards with the accident pins this phone hasn't sent yet, so the spot warns whoever
 * carries it from the moment it is placed, signal or none. One the server already has is the server's.
 */
export function withQueuedAccidentPins(
  rows: readonly ProximityHazard[],
  items: readonly HazardQueueItem[],
  waterBodyId: string | null,
): ProximityHazard[] {
  if (waterBodyId === null) return [...rows];
  const queued = items.flatMap((item) => {
    if (item.kind !== 'hazard' || item.status === 'done') return [];
    const { wentThroughAt } = item;
    if (wentThroughAt === undefined) return [];
    // Drawn with no lake named: its own place decides, as the flush's search for its lake will.
    if (item.waterBodyId !== undefined && item.waterBodyId !== waterBodyId) return [];
    const pin: ProximityHazard = {
      id: `${LOCAL_PREFIX}${item.id}`,
      type: item.type,
      confirmCount: 0,
      shape: item.shape,
      wentThroughAt,
    };
    return rows.some((row) => isSamePin(pin, row)) ? [] : [pin];
  });
  return [...rows, ...queued];
}

/**
 * The session once a pin of this phone's has reached the server and comes back under its own id: what
 * was said about it stays said, and a banner that is up can now open it.
 */
export function handOverSentPins(
  session: AlertSession,
  before: readonly ProximityHazard[],
  after: readonly ProximityHazard[],
): AlertSession {
  let next = session;
  for (const pin of before) {
    if (!isLocalPin(pin.id) || !session.alerted.has(pin.id)) continue;
    const sent = after.find((h) => !isLocalPin(h.id) && isSamePin(pin, h));
    if (sent === undefined) continue;
    next = {
      alerted: new Set([...next.alerted, sent.id]),
      approached: next.approached.has(pin.id)
        ? new Set([...next.approached, sent.id])
        : next.approached,
      banner:
        next.banner?.hazardId === pin.id ? { ...next.banner, hazardId: sent.id } : next.banner,
    };
  }
  return next;
}

/** Re-alert cadence (founder call, 2026-07-21) — how often the same hazard may alert you. */
export type RealertCadence =
  /** One alert per hazard for the whole armed session; if you leave and come back, you remember. */
  | 'once_per_session'
  /** Re-alert on each genuine re-approach — for people who want the reminder. */
  | 'every_approach';

/**
 * How far past a hazard's alert buffer the skater must get before **every-approach** mode re-arms it,
 * as a multiple of the alert buffer. This hysteresis is what keeps "every approach" from collapsing
 * into "every fix": a skater loitering at the edge of the buffer can't machine-gun the same alert,
 * because the pin only re-arms once they've clearly skated *away* (past buffer × this).
 */
export const DEFAULT_HYSTERESIS_MULTIPLIER = 2;

/** A raised alert — a Layer-1 proximity hit, or a Layer-2 directional one carrying its lead time. */
export interface SessionAlert extends HazardAlert {
  /** Present only for a directional (Layer-2) alert: seconds until the projected path reaches it. */
  secondsToEncounter?: number;
  /** When someone went through the ice there (D503), for the banner to say. */
  wentThroughAt?: number;
}

/**
 * One skating session's alert state.
 *
 * `alerted` persists for the whole session rather than resetting per fix: skating laps on a pond
 * would otherwise re-fire the same banner every circuit and train the skater to ignore it, which is
 * worse than never alerting at all. It is **shared across the foreground banner and the background
 * notification path** (via the `onIceMode` store), so a hazard warned about one way never re-fires the
 * other. In every-approach mode it is selectively released; in once-per-session it never is.
 */
export interface AlertSession {
  alerted: ReadonlySet<string>;
  banner: SessionAlert | null;
  /**
   * The subset of `alerted` the skater has actually been *within proximity of* (inside the alert buffer)
   * since it fired — the "has entered its vicinity" flag that gates every-approach re-arming. Only a
   * hazard that's been approached can later be *left*, which is what stops a **directional** alert — one
   * that fires 30–60 s ahead, i.e. far — from being released (distance > hysteresis is trivially true out
   * there) and re-firing on every fix while the skater is merely still approaching it.
   */
  approached: ReadonlySet<string>;
}

export function emptyAlertSession(): AlertSession {
  return { alerted: new Set(), banner: null, approached: new Set() };
}

export interface AdvanceOnIceOptions {
  /** Once per session (default) vs re-alert on each genuine re-approach. */
  cadence?: RealertCadence;
  /**
   * Include the Layer-2 directional "hazard ahead" projection. Off (default) is Layer-1 proximity
   * only — the unarmed foreground behavior. On is armed on-ice mode.
   */
  directional?: boolean;
  alertBufferMeters?: number;
  confirmThreshold?: number;
  leadMinSec?: number;
  leadMaxSec?: number;
  minSpeedMps?: number;
  sampleStepMeters?: number;
  /** Override the every-approach release distance; defaults to `alertBufferMeters × multiplier`. */
  hysteresisMeters?: number;
}

export interface AdvanceOnIceResult extends AlertSession {
  /** The alert newly raised on this fix (to show as a banner or fire as a notification), else null. */
  fired: SessionAlert | null;
}

/**
 * Fold one GPS fix into the session — the unified Layer-1 (proximity) + Layer-2 (directional) step.
 * Pure, so the foreground banner and the background notification path run *identical* rules against one
 * shared dedup set, and so all of it is unit-tested without a device or a map.
 *
 * **A showing banner is never replaced.** Someone moving across ice generates a fix every couple of
 * seconds; swapping the banner underneath them would make it unreadable and, worse, could swap the
 * message between a warning and a confirm-prompt mid-tap. The current banner stands until it's
 * dismissed or acted on, and newly-seen hazards simply wait their turn. (The background path clears the
 * banner — there is nothing visible to protect — so a notification fires instead; see `onIceMode`.)
 *
 * A hazard is marked alerted the moment it fires, not when the banner is dismissed — otherwise a skater
 * who ignores it would be re-alerted forever. `fired` is what the caller presents (banner or
 * notification) and is null when nothing new fired.
 */
export function advanceOnIceSession(
  session: AlertSession,
  fix: DirectionalFix,
  hazards: readonly ProximityHazard[],
  options: AdvanceOnIceOptions = {},
): AdvanceOnIceResult {
  const {
    cadence = 'once_per_session',
    directional = false,
    alertBufferMeters = DEFAULT_ALERT_BUFFER_M,
    confirmThreshold,
    leadMinSec,
    leadMaxSec,
    minSpeedMps,
    sampleStepMeters,
    hysteresisMeters = alertBufferMeters * DEFAULT_HYSTERESIS_MULTIPLIER,
  } = options;

  // Every-approach: re-arm a suppressed hazard for a genuine re-approach, but only once the skater has
  // *left* it — which means they first *entered* it. Distance is to the footprint edge (0 inside), the
  // same measure the alert uses. Two transitions per fix:
  //   1. enter → mark `approached` once the skater is within the alert buffer (its vicinity);
  //   2. leave → release (drop from both sets) once an *approached* hazard is past the hysteresis band.
  // The enter-gate is what fixes the directional double-fire: an "ahead" alert fires ~45 s out, far
  // beyond hysteresis, so without step 1 it would be "released" and re-fired on the very next fix while
  // the skater is still closing in. Requiring an entry first means it stays suppressed through the whole
  // approach and only re-arms after the skater has actually passed through and moved on.
  // Once-per-session never releases: you're expected to remember where the danger was.
  let alerted = session.alerted;
  let approached = session.approached;
  if (cadence === 'every_approach' && alerted.size > 0) {
    const nextAlerted = new Set(alerted);
    const nextApproached = new Set(approached);
    let changed = false;
    for (const hazard of hazards) {
      if (!nextAlerted.has(hazard.id)) continue;
      let distance: number;
      try {
        distance = distanceToHazard(fix.coord, hazard.shape, hazard.clippedFootprint);
      } catch {
        continue;
      }
      if (!Number.isFinite(distance)) continue;
      if (distance <= alertBufferMeters && !nextApproached.has(hazard.id)) {
        nextApproached.add(hazard.id); // entered its vicinity — now it can be "left"
        changed = true;
      } else if (nextApproached.has(hazard.id) && distance > hysteresisMeters) {
        nextAlerted.delete(hazard.id); // left after entering — re-arm for the next approach
        nextApproached.delete(hazard.id);
        changed = true;
      }
    }
    if (changed) {
      alerted = nextAlerted;
      approached = nextApproached;
    }
  }

  const proximity = evaluateOnIceAlert(fix.coord, hazards, alerted, {
    alertBufferMeters,
    confirmThreshold,
  });
  const ahead: SessionAlert[] = directional
    ? evaluateDirectionalAlert(fix, hazards, alerted, {
        leadMinSec,
        leadMaxSec,
        minSpeedMps,
        sampleStepMeters,
        confirmThreshold,
      })
    : [];
  // Nearest current edge wins: a proximity hit (distance = how far you are *now*) sorts ahead of a
  // directional one (distance = where the path meets the footprint), so "you're on it" beats "it's
  // ahead" when both apply to the same fix.
  const merged: SessionAlert[] = [...proximity, ...ahead];
  const nearest = merged.sort((a, b) => a.distanceMeters - b.distanceMeters)[0];
  const wentThroughAt = hazards.find((h) => h.id === nearest?.hazardId)?.wentThroughAt;
  const top: SessionAlert | undefined =
    nearest && wentThroughAt !== undefined ? { ...nearest, wentThroughAt } : nearest;

  if (!top) return { alerted, approached, banner: session.banner, fired: null };
  if (session.banner) return { alerted, approached, banner: session.banner, fired: null };
  // A proximity hit fires *because* the skater is within the buffer, so it's "approached" from the moment
  // it fires (leaving past hysteresis then re-arms it — the original every-approach behavior). A
  // directional hit fires far ahead and is *not* yet approached; it becomes so once the skater closes in.
  const nextApproached =
    top.secondsToEncounter === undefined ? new Set([...approached, top.hazardId]) : approached;
  return {
    alerted: new Set([...alerted, top.hazardId]),
    approached: nextApproached,
    banner: top,
    fired: top,
  };
}

/**
 * Dismiss the banner without saying anything about the hazard.
 *
 * Dismissing is emphatically **not** a verdict. "I swiped a banner away" and "that hazard is gone"
 * are different claims, and collapsing them is the D3 failure mode — so this touches the banner only
 * and never the hazard's lifecycle.
 */
export function dismissBanner(session: AlertSession): AlertSession {
  return { alerted: session.alerted, banner: null, approached: session.approached };
}

/**
 * Resolve which lake the skater is on from the two available sources (Phase 09a §Mobile "on-ice state").
 *
 * The **server** answer is authoritative and covers any listed lake, including one never opened on this
 * device. It arrives as `undefined` while loading and forever when offline, so until it answers we
 * go by what the device has, surest first: the cached lake this very spot is **on**, then the lake the
 * server last named **near here**, so asking again a hundred meters on doesn't take the lake (and the
 * hazards that warn on it) away for the length of a request, or trade it for a cached neighbor's; then the
 * nearest cached lake, which is what keeps no-signal capture resolving from the car. Pure so the
 * precedence is unit-tested rather than tangled into an effect.
 */
export function resolveOnIceBody(
  onlineBodyId: string | null | undefined,
  device: { cachedHere: string | null; lastNearby: string | null; cachedNearest: string | null },
): string | null {
  if (onlineBodyId !== undefined) return onlineBodyId;
  return device.cachedHere ?? device.lastNearby ?? device.cachedNearest;
}

/** Inputs to the once-per-open auto-select decision. */
export interface AutoSelectInput {
  resolvedBodyId: string | null;
  alreadyAutoSelected: boolean;
  /** True only when the app opened on the bare map (not a deep link into a drawer). */
  openedOnBareMap: boolean;
  /** The live route — auto-select must not fire once the skater has navigated somewhere themselves. */
  onBareMapNow: boolean;
}

/**
 * Whether to auto-select (navigate to) the on-ice lake. Fires at most once per app-open, only when the
 * app opened on the bare map and the skater hasn't since navigated away — so it frames the lake you're
 * standing on without ever yanking you out of something you deliberately opened.
 */
export function shouldAutoSelectOnIce(input: AutoSelectInput): boolean {
  return (
    input.resolvedBodyId !== null &&
    !input.alreadyAutoSelected &&
    input.openedOnBareMap &&
    input.onBareMapNow
  );
}

/** What the on-ice control is showing right now — see `onIceControlMode`. */
export type OnIceControlMode =
  /** Not on screen at all. */
  | 'hidden'
  /** The collapsed "On ice" button: an offer to start. */
  | 'button'
  /** The open panel: a session is running (alerting and/or recording) and must stay reachable. */
  | 'panel';

export interface OnIceControlInput {
  /** The lake the skater's own GPS resolved to, or `null` off the ice. */
  onIceWaterBodyId: string | null;
  /** The lake whose sheet is open — the map's highlight — or `null` on the bare map. */
  selectedWaterBodyId: string | null;
  /** On-ice mode is armed. */
  armed: boolean;
  /** A recording is running/paused, or a just-finished one is still waiting for an answer. */
  sessionActive: boolean;
  /** A hazard is being captured; the adjust bar owns the bottom of the screen. */
  capturingHazard: boolean;
}

/**
 * What the on-ice control shows, given where the skater is and what's already running (founder,
 * 2026-08-26 — the pass that folded "start on-ice mode" and "record my skate" into one action).
 *
 * **The offer is gated on the skater having selected the water they're standing on.** That's the exact
 * mirror of `BackToLakeButton`, which appears only when they *haven't*: between them, the lake you're on
 * always has exactly one affordance on screen, never two and never none. Before this, both buttons sat
 * on the map permanently, on every route, over everything.
 *
 * ⚠ **A running session is never hidden by walking away from it.** Once armed or recording, the panel
 * stays regardless of what's selected — a skater who panned to another lake still has to be able to
 * reach Stop, and the alerts are still firing. Only a hazard capture takes the screen back, and only
 * because that flow ends in a tap or two.
 */
export function onIceControlMode(input: OnIceControlInput): OnIceControlMode {
  if (input.capturingHazard) return 'hidden';
  if (input.armed || input.sessionActive) return 'panel';
  if (input.onIceWaterBodyId === null) return 'hidden';
  return input.selectedWaterBodyId === input.onIceWaterBodyId ? 'button' : 'hidden';
}
