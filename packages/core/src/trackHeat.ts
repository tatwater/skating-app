/**
 * The community tracks layer as a heat map of recent skates (D486, amends D58 and D59).
 *
 * The layer used to draw every published path of the season as its own line, faded by its report's
 * freshness. The founder's ruling (2026-12-21): a path older than about ten days is "basically
 * useless", so only the last ten days count, the newest strongest; and the layer draws as soft heat,
 * not as lines, so no one skate can be traced out of it. Heat is stronger where skates are recent
 * and where several cross the same spot, weaker where they are older or rarer.
 *
 * Everything here is shared by the server (the window it reads, the weight old phone builds draw as
 * line opacity), the web map and the phone map, so they cannot disagree about how old is too old.
 * The knobs are one settings block, `TRACK_HEAT`, so the look can be tuned without a hunt.
 *
 * What the heat says is where posted reports went lately, nothing more. It is not a rating of the
 * ice, and an empty lake means no posted skate with a path in the window, never "all clear" (D3).
 */

import type { LineString } from 'geojson';
import { haversineMeters } from './geometry';
import { SKATE_TIME_FUTURE_TOLERANCE_MS } from './report';
import { PUT_IN_CLIP_M } from './track';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Every knob of the layer, in one place. Starting values, to be tuned once real skates are on it.
 */
export const TRACK_HEAT = {
  /** How far back a skate counts, by its own start time. Older skates are not read at all. */
  windowDays: 10,
  /** A skate counts in full for this long after it started. */
  fullStrengthHours: 48,
  /**
   * What a skate counts for at the very end of the window. `0` fades it to nothing by the cutoff,
   * so nothing pops off the map the moment it turns ten days old.
   */
  endWeight: 0,
  /** The fade's shape between full strength and the cutoff: 1 is linear, above 1 drops off sooner. */
  fadeExponent: 1,
  /** Distance between the points a path is sampled into, in meters along the path. */
  sampleSpacingMeters: 25,
  /**
   * The most points the whole layer is sampled into. A busy lake's paths are sampled further apart
   * past it, with each point weighted up to match, so the heat keeps its strength and the map its
   * frame rate.
   */
  maxSamples: 40_000,
  /**
   * How far one point's heat spreads on the ground, in meters, at `referenceLatitude` and the zooms
   * where a lake is looked at closely. Kept so the heat's whole reach stays under the put-in clip
   * (`PUT_IN_CLIP_M`), so it reaches no further from a clipped path's kept end than a skater could
   * have gone in a straight line along the stretch that was cut; `trackHeat.test.ts` holds that.
   */
  radiusMeters: 110,
  /**
   * The smallest the spread gets on screen, in pixels, when the map is zoomed far out. Below it the
   * ground radius would shrink to nothing visible.
   */
  minRadiusPx: 8,
  /**
   * How dense one fresh path's heat is along its middle, on the color ramp's 0–1 scale. Two or three
   * fresh paths over the same spot reach the top of the ramp.
   */
  singlePathDensity: 0.45,
  /**
   * The latitude the zoom stops are worked out at, and the southernmost the clip guard holds for.
   * MapLibre spreads a point over the same pixels everywhere, and a pixel covers less ground the
   * further north, so the spread is widest at the south: set here, south of any lake the app has,
   * it is `radiusMeters` there and a little less everywhere else (about 100 m at 44°N).
   */
  referenceLatitude: 38,
  /** The heat layer's overall opacity. */
  opacity: 0.85,
  /**
   * How often a map re-weighs the heat as skates age, in minutes. Hourly is far finer than a
   * ten-day fade can show, and spares the map re-sampling every path each time its clock ticks.
   */
  clockMinutes: 60,
} as const;

export type TrackHeatSettings = { readonly [K in keyof typeof TRACK_HEAT]: number };

/** `now`, held to the start of its `clockMinutes` step: the clock a map weighs the heat at. */
export function trackHeatClock(now: number, settings: TrackHeatSettings = TRACK_HEAT): number {
  const step = Math.max(1, settings.clockMinutes) * 60_000;
  return Math.floor(now / step) * step;
}

/** The window as a duration. */
export function trackHeatWindowMs(settings: TrackHeatSettings = TRACK_HEAT): number {
  return settings.windowDays * DAY_MS;
}

/** The first instant a skate may start and still count, at `now`. */
export function trackHeatWindowStartMs(
  now: number,
  settings: TrackHeatSettings = TRACK_HEAT,
): number {
  return now - trackHeatWindowMs(settings);
}

/**
 * The last instant a skate may start and count, at `now`: the hour of clock skew a report's skate
 * time is allowed (`SKATE_TIME_FUTURE_TOLERANCE_MS`), and no more. A start further out is a wrong
 * clock or a made-up file; read, it would count in full until ten days past that date and take the
 * top of the newest-first scan.
 */
export function trackHeatWindowEndMs(now: number): number {
  return now + SKATE_TIME_FUTURE_TOLERANCE_MS;
}

/**
 * A skate's start as the tracks layer gives it out: held to the start of its hour (`clockMinutes`).
 * The layer is a public read, and a map only weighs skates by the hour, so the minute someone set
 * out is not the layer's to publish; their report shows it to people signed in.
 */
export function trackHeatPublishedStart(
  startTime: number,
  settings: TrackHeatSettings = TRACK_HEAT,
): number {
  return trackHeatClock(startTime, settings);
}

/**
 * The layer menu's line under "Tracks", with the window's length taken from the settings so the
 * words and the query cannot drift apart.
 */
export function tracksLayerLine(settings: TrackHeatSettings = TRACK_HEAT): string {
  return `Where reports from the last ${settings.windowDays} days skated`;
}

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}

/**
 * How much a skate that started at `startTime` counts at `now`, on 0–1: in full for its first
 * `fullStrengthHours`, then fading to `endWeight` at the end of the window, then nothing at all.
 *
 * Never increases with age. A start in the future (a skewed clock) counts in full. A non-finite
 * input counts for nothing, so a bad row draws nothing rather than drawing at full strength.
 */
export function trackRecencyWeight(
  startTime: number,
  now: number,
  settings: TrackHeatSettings = TRACK_HEAT,
): number {
  const age = now - startTime;
  if (!Number.isFinite(age)) return 0;
  const windowMs = trackHeatWindowMs(settings);
  if (age >= windowMs) return 0;
  const fullMs = Math.min(Math.max(settings.fullStrengthHours, 0) * HOUR_MS, windowMs);
  if (age <= fullMs) return 1;
  const t = (age - fullMs) / (windowMs - fullMs);
  const end = clamp01(settings.endWeight);
  const exponent = settings.fadeExponent > 0 ? settings.fadeExponent : 1;
  return clamp01(end + (1 - end) * (1 - t) ** exponent);
}

/**
 * Points every `spacingMeters` along a path, measured on the ground: the first vertex, then one
 * point each `spacingMeters` of travel, then the last vertex. Each point lies on one of the path's
 * own segments, between two of its own vertices, so sampling never reaches past either end of what
 * it was given: a clipped path samples only the part that was kept.
 *
 * Even spacing is what makes the heat honest about how many skates crossed a spot: a path recorded
 * with a fix every meter would otherwise count for more than one recorded every ten.
 */
export function samplePathEvenly(
  coordinates: readonly (readonly number[])[],
  spacingMeters: number,
): [number, number][] {
  const coords: [number, number][] = [];
  for (const [lng, lat] of coordinates) {
    if (Number.isFinite(lng) && Number.isFinite(lat)) coords.push([lng as number, lat as number]);
  }
  const first = coords[0];
  if (!first) return [];
  const out: [number, number][] = [[first[0], first[1]]];
  if (coords.length === 1 || !(spacingMeters > 0)) return out;
  // Distance still to travel before the next sample.
  let toNext = spacingMeters;
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1] as readonly [number, number];
    const b = coords[i] as readonly [number, number];
    const length = haversineMeters({ lat: a[1], lng: a[0] }, { lat: b[1], lng: b[0] });
    let along = 0;
    while (length - along >= toNext) {
      along += toNext;
      const f = along / length;
      out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
      toNext = spacingMeters;
    }
    toNext -= length - along;
  }
  const last = coords[coords.length - 1] as readonly [number, number];
  const tail = out[out.length - 1] as [number, number];
  if (tail[0] !== last[0] || tail[1] !== last[1]) out.push([last[0], last[1]]);
  return out;
}

/** A path's length on the ground, in meters. */
export function pathLengthMeters(coordinates: readonly (readonly number[])[]): number {
  let total = 0;
  for (let i = 1; i < coordinates.length; i++) {
    const a = coordinates[i - 1] as readonly number[];
    const b = coordinates[i] as readonly number[];
    const d = haversineMeters(
      { lat: a[1] as number, lng: a[0] as number },
      { lat: b[1] as number, lng: b[0] as number },
    );
    if (Number.isFinite(d)) total += d;
  }
  return total;
}

/** The furthest apart samples ever get: half the heat's ground radius (never under the nominal). */
export function maxSampleSpacingMeters(settings: TrackHeatSettings = TRACK_HEAT): number {
  return Math.max(settings.sampleSpacingMeters, settings.radiusMeters / 2);
}

/** One path from the server, as the heat reads it. */
export interface HeatTrackInput {
  path: LineString;
  /**
   * When the skate started. Absent from servers older than the heat layer; `opacity` then stands
   * in for the weight.
   */
  startTime?: number;
  /** The server's weight for the skate at the moment it answered: the fallback. */
  opacity: number;
}

export interface HeatPointProperties {
  weight: number;
}

/**
 * The heat layer's points: every path in the window sampled evenly, each point carrying its skate's
 * recency weight. Weighted at the viewer's own `now`, so a skate fades and leaves on time even when
 * the server's answer is days old.
 *
 * When the paths would need more than `maxSamples` points, all of them are sampled further apart,
 * evenly, and each point's weight rises by the same factor: heat is points × weight per meter, so
 * it reads the same either way.
 */
export function trackHeatPoints(
  tracks: readonly HeatTrackInput[],
  now: number,
  settings: TrackHeatSettings = TRACK_HEAT,
): GeoJSON.FeatureCollection<GeoJSON.Point, HeatPointProperties> {
  const weighted = tracks
    .map((t) => ({
      coords: t.path.coordinates,
      weight:
        t.startTime === undefined
          ? clamp01(Number.isFinite(t.opacity) ? t.opacity : 0)
          : trackRecencyWeight(t.startTime, now, settings),
    }))
    .filter((t) => t.weight > 0);
  const total = weighted.reduce((sum, t) => sum + pathLengthMeters(t.coords), 0);
  const nominal = settings.sampleSpacingMeters;
  const budget = Math.max(1, settings.maxSamples - 2 * weighted.length);
  // Never further apart than half the heat's radius, or the heat would break into beads: past that
  // the budget gives way rather than the look.
  const spacing = Math.min(maxSampleSpacingMeters(settings), Math.max(nominal, total / budget));
  const scale = spacing / nominal;
  const features: GeoJSON.Feature<GeoJSON.Point, HeatPointProperties>[] = [];
  for (const t of weighted) {
    const weight = t.weight * scale;
    for (const coordinates of samplePathEvenly(t.coords, spacing)) {
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates },
        properties: { weight },
      });
    }
  }
  return { type: 'FeatureCollection', features };
}

// ── Drawing ───────────────────────────────────────────────────────────────────────────────────

/**
 * How MapLibre draws one heat point (the same shader on the web and on the phone): its value at a
 * distance `d` radii from the point is `weight × intensity × GAUSS × exp(−4.5 d²)`, and it is cut off
 * where that falls under 1/4080 of the ramp. Summed along a line of points `s` apart, the middle of
 * the line comes to `weight × intensity × radius / (3 s)`, which is how `heatIntensityAt` aims one
 * fresh path at `singlePathDensity`.
 */
const GAUSS = 0.3989422804014327;
const HEAT_ZERO = 1 / 255 / 16;
/** The world's circumference at the equator, over MapLibre's 512-pixel tile at zoom 0. */
const METERS_PER_PIXEL_Z0 = 40_075_016.686 / 512;
/** The zoom range the stops cover; past either end MapLibre holds the last value. */
export const TRACK_HEAT_MIN_ZOOM = 0;
export const TRACK_HEAT_MAX_ZOOM = 22;

/** Ground meters per screen pixel at a zoom and latitude, on MapLibre's 512-pixel tiles. */
export function metersPerPixel(zoom: number, latitude: number): number {
  return (METERS_PER_PIXEL_Z0 * Math.cos((latitude * Math.PI) / 180)) / 2 ** zoom;
}

/** The heat radius on screen at a zoom: the ground radius, but never under `minRadiusPx`. */
export function heatRadiusPxAt(zoom: number, settings: TrackHeatSettings = TRACK_HEAT): number {
  const mpp = metersPerPixel(zoom, settings.referenceLatitude);
  return Math.max(settings.minRadiusPx, settings.radiusMeters / mpp);
}

/** The heat radius on the ground at a zoom: `radiusMeters`, or more where the pixel floor holds. */
export function heatRadiusMetersAt(zoom: number, settings: TrackHeatSettings = TRACK_HEAT): number {
  return heatRadiusPxAt(zoom, settings) * metersPerPixel(zoom, settings.referenceLatitude);
}

/**
 * The intensity at a zoom that puts one fresh path's middle at `singlePathDensity`. Where the pixel
 * floor widens the spread, the same points overlap more, so the intensity comes down to match.
 */
export function heatIntensityAt(zoom: number, settings: TrackHeatSettings = TRACK_HEAT): number {
  const radius = heatRadiusMetersAt(zoom, settings);
  return (3 * settings.singlePathDensity * settings.sampleSpacingMeters) / radius;
}

/**
 * The farthest one point's heat can paint, in ground meters, at a zoom: where the shader cuts its
 * kernel off, for the strongest point the layer can hold (full recency, sampled at the widest
 * spacing) at the highest intensity it uses, and never assuming less than a strength of 1.
 */
export function heatReachMetersAt(zoom: number, settings: TrackHeatSettings = TRACK_HEAT): number {
  let peak = 0;
  for (let z = TRACK_HEAT_MIN_ZOOM; z <= TRACK_HEAT_MAX_ZOOM; z++) {
    peak = Math.max(peak, heatIntensityAt(z, settings));
  }
  const heaviest = maxSampleSpacingMeters(settings) / settings.sampleSpacingMeters;
  const strength = Math.max(peak * heaviest, 1);
  const cutoff = Math.sqrt(-2 * Math.log(HEAT_ZERO / (strength * GAUSS))) / 3;
  return cutoff * heatRadiusMetersAt(zoom, settings);
}

/**
 * The size on screen below which a clipped stretch says nothing: a put-in mark is 16 px, so a
 * stretch shorter than one cannot point at a door.
 */
export const CLIP_UNRESOLVED_PX = 16;

/**
 * Whether heat from a path clipped for a withheld put-in stays inside what the clip allows, at a
 * zoom (D58, D486): either it cannot reach `clipMeters` from the nearest point kept, or the map is
 * so far out that the whole clipped stretch is smaller on screen than a put-in mark. Worked out at
 * `referenceLatitude`, where the spread is widest; north of it the reach is shorter.
 *
 * The clip cuts `clipMeters` of travel, so this is a promise about a straight start: a skater who
 * set out and turned, or came back past where they started, has kept points nearer their put-in than
 * that, and the heat around those points can reach it. So could the line the heat replaced, whose
 * kept points were the same; the heat adds nothing the server sent. The clipped points never leave
 * it, the samples lie on the kept path, and a blur centered on kept points has no direction to it.
 */
export function heatRespectsClipAt(
  zoom: number,
  settings: TrackHeatSettings = TRACK_HEAT,
  clipMeters: number = PUT_IN_CLIP_M,
): boolean {
  if (heatReachMetersAt(zoom, settings) < clipMeters) return true;
  return clipMeters / metersPerPixel(zoom, settings.referenceLatitude) < CLIP_UNRESOLVED_PX;
}

/**
 * The color at no strength: the same color, fully clear. MapLibre blends a ramp's colors without
 * premultiplying, so a ramp that started at clear black would gray the heat's faint edges.
 * A color that isn't `#rgb` or `#rrggbb` starts from clear black.
 */
export function clearOf(color: string): string {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim())?.[1];
  if (!hex) return 'rgba(0,0,0,0)';
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
  const [r, g, b] = [0, 2, 4].map((i) => Number.parseInt(full.slice(i, i + 2), 16));
  return `rgba(${r},${g},${b},0)`;
}

function zoomStops(at: (zoom: number) => number): number[] {
  const stops: number[] = [];
  for (let z = TRACK_HEAT_MIN_ZOOM; z <= TRACK_HEAT_MAX_ZOOM; z++) {
    stops.push(z, Number(at(z).toPrecision(4)));
  }
  return stops;
}

/**
 * The heat layer's id on both maps. It sits on the water, over the depth contours and any imagery,
 * under the shore line and everything after it; the phone anchors its imagery and contours to it.
 */
export const TRACK_HEAT_LAYER_ID = 'track-heat';

/** The paint for the heat layer, the same on the web and on the phone; `color` is the track color. */
export function trackHeatPaint(
  color: string,
  settings: TrackHeatSettings = TRACK_HEAT,
): Record<string, unknown> {
  return {
    'heatmap-weight': ['coalesce', ['get', 'weight'], 0],
    // Exponential base 2 between whole zooms: a constant ground radius doubles in pixels per zoom.
    'heatmap-radius': [
      'interpolate',
      ['exponential', 2],
      ['zoom'],
      ...zoomStops((z) => heatRadiusPxAt(z, settings)),
    ],
    'heatmap-intensity': [
      'interpolate',
      ['linear'],
      ['zoom'],
      ...zoomStops((z) => heatIntensityAt(z, settings)),
    ],
    // One hue, rising from clear: strength is how much, never a color that reads as a verdict (D3).
    'heatmap-color': [
      'interpolate',
      ['linear'],
      ['heatmap-density'],
      0,
      clearOf(color),
      0.6,
      color,
      1,
      color,
    ],
    'heatmap-opacity': settings.opacity,
  };
}
