/**
 * Lake access: how you get onto the ice, as a set of pure rules (A06d / D72, D87, D143, D144).
 *
 * `putIns` has been a bare coordinate since Phase 04, and `directionsUrl` routes a car to it. For a
 * drive-up launch that is right; for a hike-in pond it hands a maps app a destination it cannot route
 * to, and the skater finds that out at the trailhead, in winter, an hour from home. This module holds
 * the vocabulary that fixes it — the approach classification, the association radii the OSM pass is
 * allowed to guess within, and the deterministic fallback label for a launch OSM never named.
 *
 * ## Why the thresholds are constants here rather than rows somewhere
 *
 * Every number below is a **product line**, not a measurement (D144). There is no dataset of where a
 * walk stops being a walk, so none of these can be fitted, and a database row would invite them to be
 * changed by whoever is annoyed by one this week. They live in code, move by founder call, and surface
 * read-only on the Phase 07-2 tuning page like every other constant in that family.
 *
 * The one exception is `PARKING_INFER_RADIUS_M`, which *is* a guess about geometry and *will* be
 * falsified by a dense state — see its own note.
 */

import { bearingDegrees, haversineMeters, type LatLng, simplifyPath } from './geometry';
import type { LandmarkKind } from './landmarks';
import { nearestLandmark, type SheetLandmark } from './landmarkWhere';
import type { PostedAccess } from './postedAccess';
import { compassSectorFor } from './sectorGeometry';
import { type Units, walkDistance } from './units';
import { COMPASS_WORDS } from './where';

/**
 * How you get from the car to the ice. Derived from a routed approach distance, with an operator
 * override for the cases where the number lies (a routed path that crosses private land, a lot whose
 * geometry puts its centroid on the far side of a building).
 */
export const APPROACH_KINDS = ['drive_up', 'short_walk', 'hike_in'] as const;
export type ApproachKind = (typeof APPROACH_KINDS)[number];

/**
 * At or under this, there is no approach worth a sentence — a pull-off and a bank.
 *
 * Set at 150 m rather than 0 because parking geometry is noisy: a lot is a polygon and we route from
 * its centroid, so a launch directly beside a lot routinely measures 40–120 m. Calling that a walk
 * would put a "short walk" chip on every drive-up boat ramp in the corpus, which is how a chip stops
 * meaning anything.
 */
export const DRIVE_UP_MAX_M = 150;

/**
 * Beyond this it is a hike, not a walk (D144).
 *
 * 800 m is roughly ten minutes in boots carrying skates, a chair and a shovel — the point where a trip
 * acquires a *decision* rather than a walk from the car. The founder's framing is the test: nobody
 * should discover this at the trailhead.
 */
export const SHORT_WALK_MAX_M = 800;

/**
 * Above this a human must **assert** `hike_in` rather than have it derived for them (D144).
 *
 * A mile, and it is the founder's own example of the lakes this phase exists for (*"you park at least a
 * mile from the ice"*). The asymmetry is what makes it a demand rather than a chip: everything else
 * here is derived from a routed distance and is wrong at worst by a category, but a **human-entered**
 * association at this range is the one input in this phase that costs its author nothing and costs a
 * stranger a night — mistyping a lot ten miles away sends someone to the wrong trailhead in the dark
 * (D72 amendment, ramification 4). Requiring the assertion means a long approach cannot be entered
 * silently: the author has to state the thing the chip will then tell everyone.
 */
export const HIKE_IN_ASSERT_M = 1600;

/**
 * How far the **OSM pass** will reach to guess that a lot serves a put-in with no human saying so.
 *
 * **This caps inference, never assertion** (D72 amendment). An operator or author may associate
 * parking with a body at any distance — a mile-away trailhead lot is not an edge case to tolerate, it
 * is the case the phase exists for.
 *
 * Unlike the three above, this one is a genuine guess about geometry rather than a product line, and
 * it should be eyeballed against one state's real output before a full run. Getting it wrong costs
 * some missed or spurious *inferences* and never a rejected human assertion, which is exactly the
 * bounded blast radius the amendment bought.
 */
export const PARKING_INFER_RADIUS_M = 250;

/**
 * How many photos one access point carries (A06d Workstream 4).
 *
 * Three, so it answers *"is this the right dirt road"* and does not become a gallery. The cap is also
 * the abuse surface: combined with minors being read-only (Phase 03), it bounds what any single point
 * can be turned into, which is half of why D88 could decline to invent a new posting permission.
 */
export const MAX_ACCESS_PHOTOS = 3;

/**
 * How close a standalone amenity — a toilet block — must be to a lot to count as *at* that lot.
 *
 * Much tighter than `PARKING_INFER_RADIUS_M`, and the asymmetry is deliberate: 250 m is a plausible
 * walk from a car to a launch, and it is not a plausible distance to a toilet you would describe as
 * being at the parking area. Getting this too generous attaches a village's public convenience to a
 * boat launch across the road from it, which is a small lie that a skater plans a trip with children
 * around.
 */
export const AMENITY_NEAR_PARKING_M = 150;

/**
 * How close an OSM access feature must be to a body's shoreline to attach to it.
 *
 * Tight on purpose, and it can afford to be: a slipway, beach or pier is *on* the water by
 * definition, so the only slack needed is the disagreement between OSM's shoreline and ours (we
 * simplify to ~5 m, and post-A07a a body's outline may come from NHD rather than OSM at all). A loose
 * radius here does not find more launches, it finds the *wrong lake* — which is the one failure mode
 * that produces a wrong answer instead of no answer.
 */
export const PUTIN_SHORE_RADIUS_M = 30;

/**
 * How far *outside* a body an operator's put-in click may land before the write is refused (A06f).
 *
 * **Not `PUTIN_SHORE_RADIUS_M`, and the difference is the whole point.** That one is the ETL's
 * tolerance for deciding whether an OSM slipway belongs to *this lake or the next one over* — a
 * question about identity, where being loose produces a confidently wrong answer. This is a human
 * saying "here" on a canvas locked to one lake, where identity is already settled and the only
 * question is how badly they missed. Thirty meters would reject an ordinary click at a wide zoom.
 *
 * Every put-in is snapped to the shoreline before it is stored, so the *inside* case needs no bound
 * at all: `distanceToPolygonMeters` reads 0 anywhere on the water, and a click in the middle of
 * Champlain snaps five kilometers to the nearest shore with no complaint, which is right — mid-water
 * is the obvious "I meant the edge nearest here" gesture, and it is exactly what a floating pin is.
 *
 * The bound exists for the other direction: a click well inland is not a missed shoreline, it is
 * someone marking a trailhead or a lot, and snapping it half a kilometer onto the water would turn a
 * mistake into a plausible-looking wrong answer that directions would then send someone to. Refusing
 * beats silently relocating, especially since there is no "move this put-in" — correcting one means
 * hiding it, which leaves a suppression row behind.
 */
export const OPERATOR_PUT_IN_SNAP_MAX_M = 500;

/**
 * The approach kind implied by a distance, or `undefined` when there is no distance to imply one
 * from.
 *
 * `undefined` rather than a default is deliberate and it is the same discipline D68 applies to depth:
 * *"no parking is associated, so we cannot tell you about the walk"* and *"you can drive up"* are
 * different statements, and defaulting the first to the second would tell a skater they can park at
 * the ice on every one of the ~25k bodies OSM has never heard of. A missing approach renders as
 * nothing at all.
 */
export function approachKindFor(approachMeters: number | undefined): ApproachKind | undefined {
  if (approachMeters === undefined || !Number.isFinite(approachMeters) || approachMeters < 0) {
    return undefined;
  }
  if (approachMeters <= DRIVE_UP_MAX_M) return 'drive_up';
  if (approachMeters <= SHORT_WALK_MAX_M) return 'short_walk';
  return 'hike_in';
}

/**
 * The kind actually shown: an operator's override wins over the derived value, always.
 *
 * Kept as one function rather than resolved at each call site because "which one wins" is exactly the
 * kind of rule that gets re-implemented slightly differently on the third screen — the same reasoning
 * that put the depth ladder in one place.
 */
export function resolveApproachKind(
  approachMeters: number | undefined,
  override: ApproachKind | undefined,
): ApproachKind | undefined {
  return override ?? approachKindFor(approachMeters);
}

/**
 * Must a human explicitly assert `hike_in` for an association at this distance (D144)?
 *
 * Answers a **UI gate**, not a validation rule — the mutation still stores what it is told, because
 * refusing the write would make a legitimate mile-away trailhead unenterable. What this changes is
 * that the author has to say the words rather than have them inferred.
 */
export function requiresHikeInAssertion(approachMeters: number | undefined): boolean {
  return approachMeters !== undefined && approachMeters > HIKE_IN_ASSERT_M;
}

/**
 * Is a walk long enough to be worth telling a skater about before they drive?
 *
 * The chip's predicate, shared by the map card, the drawer and the feed card so the three cannot
 * disagree about which lakes are hike-in — which they would, since each has its own reason to round.
 */
export function isHikeIn(kind: ApproachKind | undefined): boolean {
  return kind === 'hike_in';
}

/**
 * What to call a launch nobody has named, by the side of the lake it's on: *"South side launch"* (D744).
 *
 * Deterministic, so it's worked out again on every import and never drifts, and it needs no storage. The
 * bearing is taken off the body's interior point rather than its `centroid`, because `centroid` is Turf's
 * `pointOnFeature` and lands *on the shoreline*: a launch measured against a point already on the shore
 * gives a bearing that is noise.
 *
 * In the eight words people say. It had sixteen points, as letters, so that two launches on one side of a
 * narrow lake had different names; "SSE launch" told them apart for nobody who reads it out loud. Two on
 * one lake that would read alike are told apart where they're named (`launchNames`).
 */
export function compassSideLabel(point: LatLng, interiorPoint: LatLng): string {
  const side = COMPASS_WORDS[compassSectorFor(bearingDegrees(interiorPoint, point))];
  return `${side.charAt(0).toUpperCase()}${side.slice(1)} side launch`;
}

/**
 * What's out on the water or the far side of it, so never where a launch ashore stands: one across a
 * channel from Goat Island isn't "Goat Island launch". One on the island itself is called by its side.
 */
const NEVER_A_LAUNCH_AT: ReadonlySet<LandmarkKind> = new Set(['island']);

/** What a launch's name asks of a landmark. */
export type LaunchLandmark = Pick<SheetLandmark, 'name' | 'point' | 'kind'>;

/** The landmark a launch or a lot stands at: as near as a tap takes one's name, and never an island. */
export const nearLaunch = (
  point: LatLng,
  landmarks: readonly LaunchLandmark[],
): LaunchLandmark | null =>
  nearestLandmark(
    point,
    landmarks.filter(({ kind }) => !NEVER_A_LAUNCH_AT.has(kind)),
  );

/** A landmark that's named as the launch itself, so "launch" after it would say it twice. */
const NAMED_AS_LAUNCH = /\b(?:launch|ramp|landing|access|put-?in)$/i;

/**
 * What to call one by the place it stands at: *"Cummings Beach launch"*. `null` with none that near. As near
 * as a tap takes a landmark's name on the sheet (`LANDMARK_SNAP_M`), so the two say the same of one spot.
 */
export function landmarkLaunchLabel(
  point: LatLng,
  landmarks: readonly LaunchLandmark[],
): string | null {
  const near = nearLaunch(point, landmarks);
  if (near === null) return null;
  return NAMED_AS_LAUNCH.test(near.name.trim()) ? near.name.trim() : `${near.name.trim()} launch`;
}

/**
 * The name to show for a put-in: its own where it has one, else the place it stands at, else the side of the
 * lake it's on (D744).
 *
 * A single resolver so no surface can accidentally render a blank where a label was available, and
 * so the *absence* of a stored name is never mistaken for the absence of a lake to measure against.
 * When there is no interior point to take a bearing from (a body whose geometry never loaded), the
 * answer is `undefined` and the caller falls back to whatever it says for an unnamed marker, rather
 * than to a side computed from nothing.
 *
 * `landmarks` are the lake's. A caller without them in hand gets the side alone, so one that could read them
 * should: a launch called one thing on the map and another on the report is two launches to whoever reads
 * both.
 */
export function resolvePutInName(
  storedName: string | undefined,
  point: LatLng,
  interiorPoint: LatLng | undefined,
  landmarks: readonly LaunchLandmark[] = [],
): string | undefined {
  const trimmed = storedName?.trim();
  if (trimmed) return trimmed;
  return (
    landmarkLaunchLabel(point, landmarks) ??
    (interiorPoint ? compassSideLabel(point, interiorPoint) : undefined)
  );
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// The approach leg (D87) — walked, not flown
// ─────────────────────────────────────────────────────────────────────────────────────────────────

/** The subset of an ORS directions response the approach leg reads. */
export interface OrsRouteResponse {
  features?: {
    properties?: {
      summary?: { distance?: number; duration?: number };
      ascent?: number;
      descent?: number;
    };
    /**
     * The line ORS walked. `elevation: true` makes these **three**-element positions
     * (`[lng, lat, meters]`), which is why the reader indexes rather than destructures a pair.
     */
    geometry?: { type?: string; coordinates?: number[][] };
  }[];
}

/**
 * How finely the approach line is kept.
 *
 * Five meters, matching the corpus shoreline's own simplification — a walking route is drawn beside a
 * lake outline already generalized to that, and keeping the path finer than the shore it runs along
 * would store precision the map cannot show. An ORS foot route through a switchbacked trail arrives
 * with several hundred vertices; this typically takes a few dozen.
 */
export const APPROACH_PATH_TOLERANCE_M = 5;

/**
 * The vertex ceiling for a stored approach.
 *
 * A bound rather than a target, and it exists for the same reason `HAZARD_MAX_VERTICES` does: a
 * pathological route (a lakeside loop trail ORS decides to follow the long way round) must not be
 * able to put an unbounded array in a document every drawer read pays for. Simplification gets almost
 * everything under this on its own; the cap is what makes "almost" not matter.
 */
export const APPROACH_PATH_MAX_VERTICES = 256;

/** A resolved approach: how far, how much climb, and whether anybody actually routed it. */
export interface ApproachLeg {
  meters: number;
  ascentM?: number;
  /** `false` ⇒ straight-line. The number is a **floor**, not an estimate — say "at least". */
  routed: boolean;
  /**
   * The line the walk actually follows, parking → put-in, simplified (A06e Workstream 0).
   *
   * **Absent on a straight-line leg**, deliberately: drawing a crow-flies segment between a lot and a
   * launch would render a trail that does not exist, straight through whatever lies between them,
   * and it would look exactly like the routed lines beside it. The distance can honestly say *"at
   * least 900 m"* because a number carries its own hedge; a line on a map cannot.
   *
   * Present only where it was asked for — the geometry is dropped from a leg nobody will draw, which
   * is what keeps a 40 m drive-up ramp from carrying a path array (see `parseOrsFootHikingRoute`).
   */
  path?: LatLng[];
}

/**
 * Should this leg's line be kept?
 *
 * The line exists to be drawn and to be buffered into A06e's mask, and both of those want the walk a
 * skater has to think about. Below the hike-in line a path is a few meters of tarmac between a car
 * and a bank — invisible at any zoom the drawer uses, invisible inside a 30 m mask buffer, and paid
 * for on every read of the row.
 *
 * Stated as a predicate rather than inlined at the two call sites so the ETL's re-request decision
 * and the parser's keep/drop decision cannot drift apart — if they did, a leg would be re-routed
 * against the quota and then have its geometry thrown away.
 */
export function approachPathWanted(meters: number): boolean {
  return meters > SHORT_WALK_MAX_M;
}

/**
 * The request body for one parking → put-in leg.
 *
 * **Exactly two coordinates, and never a `round_trip` option.** This is the guard D87 asked for in as
 * many words: ORS has known oddities in how `ascent`/`descent` resolve on out-and-back routes, and the
 * figure we want is the **one-way** climb from the car to the ice — the return trip's climb is the
 * descent, and the skater can infer it. Building the body here rather than at the call site is what
 * makes "we never asked for a round trip" a property of the code instead of a thing somebody
 * remembered.
 *
 * `elevation: true` is not optional: without it ORS returns no `ascent` at all, which would silently
 * turn every approach into a distance with no climb — a plausible-looking answer, and exactly wrong
 * for the half of the founder's question that motivated the routing in the first place.
 */
export function orsFootHikingBody(from: LatLng, to: LatLng): Record<string, unknown> {
  return {
    coordinates: [
      [from.lng, from.lat],
      [to.lng, to.lat],
    ],
    elevation: true,
  };
}

/**
 * Pull the one-way distance and ascent out of an ORS `foot-hiking` response.
 *
 * Reads `summary.distance` — the total for the *requested* route — rather than summing `segments`,
 * which is the shape that produces a doubled figure the moment anything adds a via-point. Returns
 * `null` when ORS found no path (an unmapped herd path routes to nothing, which is the A06d §2.4 caveat
 * arriving in a different form), so the caller can fall back rather than record a zero.
 */
export function parseOrsFootHikingRoute(response: OrsRouteResponse): ApproachLeg | null {
  const feature = response.features?.[0];
  const properties = feature?.properties;
  const meters = properties?.summary?.distance;
  if (typeof meters !== 'number' || !Number.isFinite(meters) || meters < 0) return null;
  const ascent = properties?.ascent;
  const path = approachPathWanted(meters)
    ? approachPathFrom(feature?.geometry?.coordinates)
    : undefined;
  return {
    meters,
    ascentM: typeof ascent === 'number' && Number.isFinite(ascent) ? ascent : undefined,
    routed: true,
    ...(path ? { path } : {}),
  };
}

/**
 * The stored line, out of ORS's raw positions.
 *
 * Three things happen here and each of them has cost us something before:
 *
 * - **The third ordinate is dropped.** `elevation: true` is mandatory for `ascent` (see
 *   `orsFootHikingBody`), so every position arrives as `[lng, lat, meters]`. A `LatLng` reader that
 *   destructured a pair would silently keep the elevation as nothing at all; one that stored the
 *   triple would put a third of the array's weight into a number no map reads. The climb is already
 *   on the row as `approachAscentM`.
 * - **It is simplified**, because the raw line is finer than the shoreline it runs beside.
 * - **A path that still exceeds the cap after simplification is dropped rather than truncated.** A
 *   truncated line is a route that stops in the woods, which is a wrong answer wearing the shape of a
 *   right one; no line at all falls back to the distance, which is honest.
 */
function approachPathFrom(coordinates: number[][] | undefined): LatLng[] | undefined {
  if (!coordinates || coordinates.length < 2) return undefined;
  const points: LatLng[] = [];
  for (const position of coordinates) {
    const lng = position[0];
    const lat = position[1];
    if (typeof lat !== 'number' || typeof lng !== 'number') continue;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    points.push({ lat, lng });
  }
  if (points.length < 2) return undefined;
  const simplified = simplifyPath(points, APPROACH_PATH_TOLERANCE_M);
  return simplified.length > APPROACH_PATH_MAX_VERTICES ? undefined : simplified;
}

/**
 * The longest routed leg that is still a walk to the ice.
 *
 * **Not a tuning value — a shape in the data.** Sorted, the corpus's routed approaches run
 * continuously out to 4,061 m and then jump: 4.9 km, a cluster at 5.2–5.7 km, then 8 km, 17 km,
 * 26 km, and three legs of **99 km**. Every one of those long ones is a lot within
 * `PARKING_INFER_RADIUS_M` of its launch — 250 meters — that ORS could only reach by walking around
 * an inlet, a river with no bridge, or an entire lake.
 *
 * The number ORS returns is *correct*: that genuinely is the shortest walk. It is not an **approach**,
 * because nobody parks 250 m from the ice and walks 99 km to it. The honest reading of a leg like that
 * is that there is no walking route between the car and the launch, which is what the straight-line
 * fallback already says.
 *
 * 5 km, because that is where the distribution breaks and because it is already three times the
 * distance at which D144 makes a *human* assert what they are claiming.
 */
export const MAX_PLAUSIBLE_APPROACH_M = 5_000;

/**
 * Demote a routed leg that is not a walk to the ice (A06e Workstream 0).
 *
 * Applied to cached legs as well as fresh ones, deliberately: 30 of these were already stored by
 * A06d's routing pass, so a rule that only ran on new requests would leave *"about 99 km on foot"* on
 * the surfaces that already render it — and, once the line is drawn, a dashed trail crossing three
 * counties from a lake's parking marker.
 *
 * Demoted rather than dropped: the pairing itself is still good evidence (somebody mapped a lot 250 m
 * from a launch), so the row keeps its lot and falls back to *"at least 250 m on foot"*. What it
 * loses is the number that was wrong and the line that would have drawn it.
 */
export function plausibleApproach(leg: ApproachLeg, from: LatLng, to: LatLng): ApproachLeg {
  if (!leg.routed || leg.meters <= MAX_PLAUSIBLE_APPROACH_M) return leg;
  return straightLineApproach(from, to);
}

/**
 * The fallback rung: crow-flies, **flagged as such** (D87 ladder rung 2).
 *
 * The flag is the whole point. A straight line between a lot and a launch **under-reports** a real
 * walk — trails weave, and the more they weave the more it under-reports — so the difference between
 * this and a routed number is the difference between *"about 900 m on foot"* and *"at least 900 m on
 * foot"*. Reporting it unflagged would understate exactly the trips that most need not to be
 * understated.
 *
 * No ascent: we have no terrain model of our own, and a zero would read as "flat" rather than as
 * "unknown".
 */
export function straightLineApproach(from: LatLng, to: LatLng): ApproachLeg {
  return { meters: haversineMeters(from, to), routed: false };
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// Choosing where to send the car, and what to say about the rest of the trip
// ─────────────────────────────────────────────────────────────────────────────────────────────────

/** A put-in as the access resolver sees it. Ids are opaque strings so both clients can pass their own. */
export interface AccessPutIn {
  id: string;
  coord: LatLng;
  name?: string;
  source: 'derived' | 'osm' | 'official';
  parkingAreaId?: string;
  approachMeters?: number;
  approachAscentM?: number;
  approachRouted?: boolean;
  /**
   * The walk, as a line to draw (A06e Workstream 0). Only ever present on a routed hike-in leg —
   * see `ApproachLeg.path` for why a straight-line approach deliberately carries none.
   */
  approachPath?: LatLng[];
  approachKindOverride?: ApproachKind;
  /**
   * What the sign on *this launch* says (A06e).
   *
   * Carried here so the drawer can render it beside the launch it governs, and read by nothing in the
   * resolver: `chooseAccessTarget` must not prefer an open launch over a shut one. A posted rule
   * annotates and never suppresses, and silently routing someone around a closure would be the
   * strongest form of suppression — the launch would simply stop being mentioned.
   */
  postedAccess?: PostedAccess;
}

/** A parking area as the access resolver sees it. */
export interface AccessParking {
  id: string;
  coord: LatLng;
  name?: string;
  source: 'osm' | 'official';
  /** What the sign on *this lot* says (A06e). Not read by the resolver — see `AccessPutIn`. */
  postedAccess?: PostedAccess;
}

/** Where to send the car, and everything the drawer needs to describe the rest of the trip. */
export interface AccessTarget {
  /** The coordinate the directions deep link is aimed at. */
  coord: LatLng;
  /** What that coordinate *is* — the fix D72 exists for. */
  via: 'parking' | 'put_in';
  putIn: AccessPutIn;
  parking?: AccessParking;
  approachMeters?: number;
  approachAscentM?: number;
  approachRouted?: boolean;
  approachKind?: ApproachKind;
  /** A live access alert names this launch or its lot. Annotates; never suppresses (open question 3). */
  alerted: boolean;
}

/**
 * **Whether a launch can be made official on its own row** (`putIns.promote`): a stored row — it has
 * an id; a live cluster of report points has none to change — that isn't official already. One rule
 * for the write and for every control that offers it (the console's Access tab, the old editor's
 * Put-ins list), so a button is never drawn that the write refuses, nor missing where it accepts.
 * The write also refuses a hidden or suppressed row, which no list draws.
 */
export function canMakeOfficial<
  L extends { id?: string | undefined; source: 'derived' | 'osm' | 'official' },
>(launch: L): launch is L & { id: string; source: 'derived' | 'osm' } {
  return launch.id !== undefined && launch.source !== 'official';
}

/** Rank order for the put-in ladder — higher wins. Mirrors `PUTIN_SOURCES`, weakest first. */
const PUTIN_RANK: Record<AccessPutIn['source'], number> = { derived: 0, osm: 1, official: 2 };

/**
 * Does a live access alert name this launch or the lot it parks at? One copy, because the order and
 * the chosen target's `alerted` flag have to agree about what "blocked" means.
 */
function isBlockedPutIn(p: AccessPutIn, blockedIds: ReadonlySet<string>): boolean {
  return blockedIds.has(p.id) || (p.parkingAreaId !== undefined && blockedIds.has(p.parkingAreaId));
}

/**
 * The order the lake's launches are offered in — **one list, used twice**: the drawer's *Getting
 * there* list reads it top to bottom, and `chooseAccessTarget` takes its first row as the one to
 * route to. They were separate before, which let the card at the top of the list and the launch the
 * Directions button aimed at be two different places.
 *
 * The ladder, strongest rule first:
 *
 * 1. **Unblocked before blocked.** A live access alert on a launch or its lot pushes it down, never
 *    out (open question 3) — if every way in is alerted, the best one is still first, flagged.
 * 2. **The source ladder** (`PUTIN_SOURCES`): an operator's `official` pin beats an OSM feature
 *    beats a marker derived from reports. `official` is the only rung a human vouched for.
 * 3. **A launch with a lot beats one without.** The founder's rule, and it follows D72: a launch
 *    with parking is one a car can actually be routed to, and a bare shore node on a dead-end
 *    street is not a place to send somebody in winter. "With a lot" means *a lot the caller
 *    actually has* — see `knownParkingIds`.
 * 4. **The shorter walk**, with an unmeasured walk last (`approachRank`).
 *
 * What it deliberately does *not* read is `postedAccess`: a posted rule annotates a launch, and
 * sorting around a closure would quietly stop mentioning it. See `AccessPutIn.postedAccess`.
 */
export function orderAccessPutIns(
  putIns: readonly AccessPutIn[],
  blockedIds: ReadonlySet<string> = new Set(),
  /**
   * The lots the caller can resolve — `accessForBody`'s `parking`, keyed by id.
   *
   * **A `parkingAreaId` is not a lot.** The server drops a lot a moderator has hidden
   * (`status !== 'visible'`) while the launch's row keeps pointing at it, so a dangling reference
   * would win rung 3 and then route a car *at the launch* with no walk to describe — precisely the
   * pre-A06d behavior D72 exists to fix, now with a promotion attached. Omitted means "I don't
   * know", and then the id alone counts, which is the ladder's old behavior.
   */
  knownParkingIds?: ReadonlySet<string>,
): AccessPutIn[] {
  const isBlocked = (p: AccessPutIn) => isBlockedPutIn(p, blockedIds);
  const hasLot = (p: AccessPutIn) =>
    p.parkingAreaId !== undefined &&
    (knownParkingIds === undefined || knownParkingIds.has(p.parkingAreaId));
  return [...putIns].sort((a, b) => {
    const blocked = Number(isBlocked(a)) - Number(isBlocked(b));
    if (blocked !== 0) return blocked;
    const rank = PUTIN_RANK[b.source] - PUTIN_RANK[a.source];
    if (rank !== 0) return rank;
    const lot = Number(hasLot(b)) - Number(hasLot(a));
    if (lot !== 0) return lot;
    return approachRank(a) - approachRank(b);
  });
}

/**
 * The walk's sort value. **An unmeasured approach sorts last, not as zero** — the bug this replaces
 * read `approachMeters ?? 0`, which said "no measurement" and "no walk" with the same number, so
 * every bare OSM node outranked every measured launch on the lake. On Mascoma that put a dead-end
 * street at the top of the list ahead of the boat launch everybody actually uses.
 */
function approachRank(p: AccessPutIn): number {
  return p.approachMeters ?? Number.POSITIVE_INFINITY;
}

/**
 * Pick the access point to route to, and resolve the walk that follows it.
 *
 * **The routing rule (D72), and the whole bug this phase exists to fix.** For a hike-in pond we have
 * been handing a maps app the *launch* coordinate — a destination it cannot route a car to — and the
 * skater finds out at the trailhead, in winter, an hour from home. So directions target the **parking
 * area** when the launch has one, and the drawer shows the remainder: *"park here, then about 400 m on
 * foot."* `directionsUrl` itself is unchanged; its call sites pick a better target.
 *
 * **Alerts de-prioritize but never suppress** (open question 3). A launch with a live "gate locked" on
 * it sorts below one without, so directions prefer the way in that still works — but if every launch
 * is alerted the best one is still returned, flagged. A lake with three launches and one blocked gate
 * is still a lake worth telling someone about, which is the same never-hide invariant hazards hold.
 *
 * The order itself is `orderAccessPutIns`, shared with the drawer's list so the launch at the top of
 * *Getting there* and the launch the directions aim at are the same launch — one rule, one answer.
 *
 * Returns `null` only when there is no access point at all, which is most of the corpus and is
 * honestly nothing rather than a centroid to route into the middle of a lake.
 */
export function chooseAccessTarget(
  putIns: readonly AccessPutIn[],
  parking: readonly AccessParking[],
  blockedIds: ReadonlySet<string> = new Set(),
): AccessTarget | null {
  if (putIns.length === 0) return null;
  const parkingById = new Map(parking.map((p) => [p.id, p]));

  // The lots are in hand here, so the order is told about them: a launch pointing at a lot this
  // caller can't resolve must not be promoted for a lot it then can't route to.
  const best = orderAccessPutIns(putIns, blockedIds, new Set(parkingById.keys()))[0];
  if (!best) return null;

  const lot = best.parkingAreaId ? parkingById.get(best.parkingAreaId) : undefined;
  return {
    coord: lot?.coord ?? best.coord,
    via: lot ? 'parking' : 'put_in',
    putIn: best,
    parking: lot,
    approachMeters: lot ? best.approachMeters : undefined,
    approachAscentM: lot ? best.approachAscentM : undefined,
    approachRouted: lot ? best.approachRouted : undefined,
    // Derived even without a lot, because an operator's override is a claim about the trip rather than
    // about the measurement — a launch a moderator marked `hike_in` says so with no parking on record.
    approachKind: lot
      ? resolveApproachKind(best.approachMeters, best.approachKindOverride)
      : best.approachKindOverride,
    alerted: isBlockedPutIn(best, blockedIds),
  };
}

/**
 * The approach sentence — *"park here, then about 1.1 km on foot, 90 m of climb."*
 *
 * Two things it is careful about, both D87's:
 *
 * - **"about" vs "at least".** A straight-line fallback under-reports, because trails weave. Saying
 *   "about" over a floor would understate exactly the trips that most need not to be understated.
 * - **Climb is omitted, not zeroed.** No ascent on the row means ORS did not return one; rendering
 *   "0 m of climb" would assert flat ground we never measured.
 *
 * Returns `null` when there is no walk to describe, so a caller renders nothing rather than an empty
 * clause — and specifically for `drive_up`, where the honest thing to say is nothing at all.
 */
export function describeApproach(target: AccessTarget, units: Units = 'us'): string | null {
  const meters = target.approachMeters;
  if (meters === undefined || target.approachKind === 'drive_up') return null;

  const hedge = target.approachRouted === false ? 'at least' : 'about';
  const distance = walkDistance(meters, units);

  const climb =
    target.approachAscentM === undefined || target.approachAscentM < 5
      ? ''
      : units === 'metric'
        ? `, ${Math.round(target.approachAscentM)} m of climb`
        : `, ${Math.round(target.approachAscentM * 3.28084)} ft of climb`;

  return `Park here, then ${hedge} ${distance} on foot${climb}.`;
}

/** Easiest first — the order `bodyAccessKind` minimizes over. */
const APPROACH_EASE: Record<ApproachKind, number> = { drive_up: 0, short_walk: 1, hike_in: 2 };

/**
 * One body's access kind: **the easiest way onto it that we know of.**
 *
 * The minimum rather than the maximum, and that is the whole content of the rule. The chip is a
 * warning about the trip — *you cannot park at the ice here* — and a lake with one drive-up boat ramp
 * and one remote hike-in launch does not deserve it, because the trip a skater will actually make is
 * the easy one. Taking the maximum would put a Hike-In chip on Lake Champlain.
 *
 * `undefined` when no launch has a known approach, which is most of the corpus and renders as nothing.
 */
export function bodyAccessKind(
  kinds: readonly (ApproachKind | undefined)[],
): ApproachKind | undefined {
  const known = kinds.filter((k): k is ApproachKind => k !== undefined);
  if (known.length === 0) return undefined;
  return known.reduce((best, k) => (APPROACH_EASE[k] < APPROACH_EASE[best] ? k : best));
}

/**
 * Where a bay's drive-time is measured from (A09 kickoff call 2): its **best put-in** — `official`
 * over `osm` over `derived`, the same ladder as `chooseAccessTarget` — else the bay's own
 * `representativePoint`, and **never the parent's**. The parent's representative point is Turf's
 * `pointOnFeature`, which lands on the shoreline wherever the ray-cast happens to hit it: Champlain's
 * sits 30.7 km off mid-lake, and a bay banded from there is banded for a place nobody launches from.
 *
 * Bands are per-viewer polygon tests against a coordinate, so choosing a different coordinate per
 * bay costs no extra cache — A02's "multiplied cache" objection was mistaken about the mechanism.
 */
export function subAreaDriveCoord(
  bay: { representativePoint?: LatLng; centroid: LatLng },
  putIns: readonly { coord: LatLng; source: AccessPutIn['source'] }[],
): LatLng {
  let best: { coord: LatLng; rank: number } | null = null;
  for (const putIn of putIns) {
    const rank = PUTIN_RANK[putIn.source];
    if (best === null || rank > best.rank) best = { coord: putIn.coord, rank };
  }
  return best?.coord ?? bay.representativePoint ?? bay.centroid;
}
