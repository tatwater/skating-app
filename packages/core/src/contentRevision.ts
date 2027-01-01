/**
 * What an author changed (D205, A10-5) — the moderator's comparison.
 *
 * `contentRevisions` holds what a Post or a Report *used to say*, or where a hazard *used to be drawn*;
 * the live row says what it says now. Reading a stack of raw snapshots is not the question a moderator has, though. The question
 * is narrow and almost always about one field: **did this edit change a claim?** A thickness that
 * went from 2 inches to 6, a *don't go* that became *good*, a hazard note that lost its warning —
 * those are the edits worth a second look. A reworded sentence is not.
 *
 * So the comparison is a per-field list of what changed, in the sheet's own words, oldest edit
 * first, with the fields that carry a safety claim marked. Nothing here decides anything about the
 * content; it only says what moved, and lets a person read it (D3 — no score, no verdict).
 */

import { type Accident, accidentRevisionLine } from './accident';
import { haversineMeters, type LatLng } from './geometry';
import { hazardCenterPoint } from './hazardGeometry';
import { formatThicknessReading, type ThicknessReading } from './reportView';
import { thicknessTypedUnit } from './thicknessShown';
import { type ThinIceContext, thinIceContextLine } from './thinIce';
import type { ObservedFrom } from './types';
import { aboutLength, formatHeight, type Units } from './units';
import { seenOffIce } from './whenSeen';
import { describeChipPlace, describeSightingPlace } from './where';

/** A field on the content block, as a moderator reads it. */
export interface RevisionChange {
  field: string;
  /** The field's name in the sheet's words ("Thickness", "Who is it for?"). */
  label: string;
  /** What it said before this edit; `null` when it said nothing. */
  before: string | null;
  /** What it said after; `null` when the edit cleared it. */
  after: string | null;
  /**
   * Does this field carry a claim about the ice? Marked, never ranked — a moderator decides, and
   * the mark is only there so a thickness change is not lost in a list of reworded notes (D3).
   */
  claim: boolean;
}

/** One edit: when it replaced what came before, and every field it moved. */
export interface RevisionStep {
  replacedAt: number;
  changes: RevisionChange[];
}

/** The fields a content block can carry, in the order the sheet asks for them. */
const FIELDS: { key: string; label: string; claim: boolean }[] = [
  { key: 'title', label: 'Title', claim: false },
  { key: 'body', label: 'The story', claim: false },
  { key: 'skateQuality', label: 'How was it?', claim: true },
  { key: 'suitability', label: 'Who is it for?', claim: true },
  { key: 'observedFrom', label: 'How did you see it?', claim: true },
  { key: 'sightings', label: 'What did you see?', claim: true },
  { key: 'skateEndTime', label: 'Off the ice', claim: true },
  { key: 'skateStartTime', label: 'On the ice', claim: false },
  { key: 'skateEndPrecision', label: 'How exact the end time is', claim: false },
  { key: 'iceTypes', label: 'Ice', claim: true },
  { key: 'surfaceTags', label: 'Surface', claim: true },
  { key: 'snow', label: 'Snow', claim: true },
  { key: 'iceThickness', label: 'Thickness', claim: true },
  { key: 'thinIceContext', label: 'How they were out there', claim: false },
  { key: 'accident', label: 'Went through the ice', claim: true },
  { key: 'notes', label: 'The note about this lake', claim: false },
  { key: 'conditions', label: 'Weather', claim: false },
  { key: 'point', label: 'Where on the lake', claim: false },
  { key: 'putInId', label: 'Put-in', claim: false },
  { key: 'parkingAreaId', label: 'Parking lot', claim: false },
  { key: 'showPutIn', label: 'Put-in shown', claim: false },
  { key: 'photoIds', label: 'Photos', claim: false },
  { key: 'photoCaptions', label: 'Under the photos', claim: false },
  // A hazard's drawing (D543): where a warning stands is a claim about the ice.
  { key: 'geometry', label: 'Where it is', claim: true },
  { key: 'geometryKind', label: 'Drawn as', claim: true },
  { key: 'radiusMeters', label: 'Out from its middle', claim: true },
  { key: 'bufferMeters', label: 'To each side', claim: true },
  { key: 'description', label: 'What it says', claim: false },
];

const DRAWN_AS: Readonly<Record<string, string>> = {
  point_radius: 'a spot',
  line: 'a line',
  polygon: 'an area',
};

/** How many points a drawing has: an area's corners, its closing one not counted twice. */
function pointsIn(geometry: { type?: unknown; coordinates?: unknown }): number {
  const c = geometry.coordinates as unknown[];
  if (geometry.type === 'LineString') return c.length;
  const parts = (geometry.type === 'Polygon' ? [c] : c) as unknown[][][];
  return parts.flat().reduce((n, ring) => n + ring.length - 1, 0);
}

/** Where a drawing is, by its middle, and how many points it has. */
function describeDrawing(value: unknown): string | null {
  const at = hazardCenterPoint(value);
  if (at === null) return null;
  const geometry = value as { type?: unknown; coordinates?: unknown };
  const where = `${at.lat.toFixed(5)}, ${at.lng.toFixed(5)}`;
  return geometry.type === 'Point' ? where : `${where}, through ${pointsIn(geometry)} points`;
}

/** Every point of a drawing, in the order it's drawn. */
function pointsOf(value: unknown): LatLng[] {
  const flat = (value as { coordinates: unknown[] }).coordinates.flat(3) as number[];
  return flat.flatMap((lng, i) => (i % 2 === 0 ? [{ lat: flat[i + 1] as number, lng }] : []));
}

/** Is `after` the same drawing picked up whole and put down elsewhere: every point gone the same way? */
function carriedWhole(before: unknown, after: unknown, off: number): boolean {
  const [was, now] = [pointsOf(before), pointsOf(after)];
  const [from, to] = [was[0], now[0]];
  if (from === undefined || to === undefined || was.length !== now.length) return false;
  // Degrees of longitude are shorter further north, and a drawing is carried by meters: a little slack.
  const slack = Math.max(1, off * 0.02);
  const lngShrink = Math.cos((from.lat * Math.PI) / 180) / Math.cos((to.lat * Math.PI) / 180);
  return was.every((point, i) => {
    const landed = {
      lat: to.lat + (point.lat - from.lat),
      lng: to.lng + (point.lng - from.lng) * lngShrink,
    };
    return haversineMeters(landed, now[i] as LatLng) <= slack;
  });
}

/** What an edit did to a drawing, after where it is now: moved whole, or drawn differently. */
function movedWords(before: unknown, after: unknown, units: Units | undefined): string {
  const [from, to] = [hazardCenterPoint(before), hazardCenterPoint(after)];
  const off = from === null || to === null ? 0 : haversineMeters(from, to);
  if (off < 1) return 'redrawn in place';
  const far = `about ${aboutLength(off, units)}`;
  return carriedWhole(before, after, off)
    ? `moved ${far}`
    : `redrawn, its middle ${far} from before`;
}

type Block = Record<string, unknown>;

/**
 * The fields that hold the author's own prose. Every other string on the block is an enum — a
 * `dont_go`, a `black_ice` — which reads better with its underscores opened out. Prose must not
 * get that treatment: it would show a moderator words the author never wrote, and an edit that
 * only changed `a_b` to `a b` would render identically at both ends and report as no change.
 */
const FREE_TEXT = new Set(['title', 'body', 'notes', 'description']);

function isLocated(
  value: unknown,
): value is { type: string; where?: Parameters<typeof describeChipPlace>[0] } {
  return typeof value === 'object' && value !== null && 'type' in value;
}

/** How a history is read: the lake's clock, its bays' names, and the reader's units (US on the console, D562). */
export interface RevisionReading {
  timeZone?: string;
  bayNames?: Record<string, string>;
  units?: Units;
}

/** One value in the sheet's words. `null` when the field said nothing. */
export function describeRevisionValue(
  field: string,
  value: unknown,
  opts: RevisionReading = {},
): string | null {
  if (value === undefined || value === null) return null;
  if (field === 'skateEndTime' || field === 'skateStartTime') {
    return typeof value === 'number'
      ? new Intl.DateTimeFormat('en-US', {
          ...(opts.timeZone !== undefined ? { timeZone: opts.timeZone } : {}),
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(value)
      : null;
  }
  if (field === 'iceThickness') {
    const block = value as { readings?: readonly ThicknessReading[]; scope?: string };
    const readings = (block.readings ?? [])
      // Each in the unit it was typed in: 8 cm corrected to 8.4 is a change that inches would round away.
      .map((r) => formatThicknessReading(r, thicknessTypedUnit(r) === 'cm' ? 'metric' : 'us'))
      .filter((line): line is string => line !== null);
    if (readings.length === 0) return null;
    const scope = block.scope === undefined ? '' : ` — ${block.scope.replace(/_/g, ' ')}`;
    return `${readings.join('; ')}${scope}`;
  }
  if (field === 'iceTypes' || field === 'surfaceTags' || field === 'sightings') {
    const list = Array.isArray(value) ? value : [];
    if (list.length === 0) return null;
    return list
      .map((chip) => {
        if (typeof chip === 'string') return chip.replace(/_/g, ' ');
        if (!isLocated(chip)) return String(chip);
        const where =
          field === 'sightings'
            ? describeSightingPlace(chip, opts.bayNames)
            : chip.where && describeChipPlace(chip.where, opts.bayNames);
        return where ? `${chip.type.replace(/_/g, ' ')} (${where})` : chip.type.replace(/_/g, ' ');
      })
      .join(', ');
  }
  if (field === 'thinIceContext') return thinIceContextLine(value as ThinIceContext);
  if (field === 'accident') return accidentRevisionLine(value as Accident);
  if (field === 'photoIds') {
    const list = Array.isArray(value) ? value : [];
    return list.length === 0 ? null : `${list.length} photo${list.length === 1 ? '' : 's'}`;
  }
  if (field === 'photoCaptions') {
    // Theirs, word for word, each told from the next by its quotes.
    const said = (Array.isArray(value) ? value : []) as { caption: string }[];
    return said.length === 0 ? null : said.map(({ caption }) => `“${caption}”`).join(', ');
  }
  if (field === 'geometry') return describeDrawing(value);
  if (field === 'geometryKind') return DRAWN_AS[String(value)] ?? String(value);
  if (field === 'radiusMeters' || field === 'bufferMeters') {
    if (typeof value !== 'number')
      // To the foot or the meter: rounded further, a small change of size would read as none.
      return null;
    return value > 0 ? `about ${formatHeight(value, opts.units)}` : 'none';
  }
  if (field === 'point') {
    const p = value as { lat?: number; lng?: number };
    return typeof p.lat === 'number' && typeof p.lng === 'number'
      ? `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`
      : null;
  }
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (typeof value === 'string') {
    if (value.trim() === '') return null;
    return FREE_TEXT.has(field) ? value : value.replace(/_/g, ' ');
  }
  if (typeof value === 'number') return String(value);
  // Snow, the weather block, anything else object-shaped: its set fields, in a stable order.
  if (typeof value === 'object') {
    const entries = Object.entries(value as Block)
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k.replace(/([A-Z])/g, ' $1').toLowerCase()}: ${String(v)}`);
    return entries.length === 0 ? null : entries.join(', ');
  }
  return String(value);
}

/**
 * A block as this build names its fields. A revision snapshotted before D210 holds the single
 * `sighting`; read as the list it became, so an edit that never touched it — compared against a
 * live row or a later snapshot holding `sightings` — does not report a claim cleared and re-made.
 * A block holding both (an edit under the widened schema) keeps its list, as the backfill did.
 */
function currentShape(block: Block): Block {
  const { sighting, ...rest } = block;
  if (sighting === undefined) return block;
  return 'sightings' in rest ? rest : { ...rest, sightings: [{ type: sighting }] };
}

/**
 * What changed between two content blocks, field by field. Order is the sheet's, not the object's,
 * so two edits read the same way down the page.
 */
export function diffContentBlocks(
  beforeBlock: Block,
  afterBlock: Block,
  opts: RevisionReading = {},
): RevisionChange[] {
  const before = currentShape(beforeBlock);
  const after = currentShape(afterBlock);
  const out: RevisionChange[] = [];
  for (const { key, label, claim } of FIELDS) {
    const wasSet = key in before;
    const isSet = key in after;
    if (!wasSet && !isSet) continue;
    const was = describeRevisionValue(key, before[key], opts);
    let now = describeRevisionValue(key, after[key], opts);
    if (key === 'geometry') {
      // Two drawings can have the same middle and as many points, and still not be the same one.
      if (JSON.stringify(before[key]) === JSON.stringify(after[key])) continue;
      if (was !== null && now !== null)
        now = `${now} (${movedWords(before[key], after[key], opts.units)})`;
    } else if (was === now) continue;
    // The time of a look isn't one anybody got off the ice at.
    const seen = key === 'skateEndTime' && seenOffIce(after.observedFrom as ObservedFrom);
    out.push({ field: key, label: seen ? 'Seen' : label, before: was, after: now, claim });
  }
  return out;
}

/**
 * The whole history of one row, oldest edit first: each stored snapshot compared with what
 * replaced it — the next snapshot, and for the last one, the live row.
 *
 * `revisions` may arrive in any order; they are sorted by `replacedAt` here, because "what did this
 * edit change" is only answerable against the block that came *next*, and a mis-ordered list would
 * pair an old snapshot with a newer one and report the change backwards.
 */
export function revisionHistory(
  revisions: readonly { replacedAt: number; snapshot: Block }[],
  live: Block,
  opts: RevisionReading = {},
): RevisionStep[] {
  const ordered = [...revisions].sort((a, b) => a.replacedAt - b.replacedAt);
  return ordered.map((revision, i) => ({
    replacedAt: revision.replacedAt,
    changes: diffContentBlocks(revision.snapshot, ordered[i + 1]?.snapshot ?? live, opts),
  }));
}

/** Did any edit in this history move a field that carries a claim about the ice? */
export function touchedAClaim(steps: readonly RevisionStep[]): boolean {
  return steps.some((step) => step.changes.some((change) => change.claim));
}
