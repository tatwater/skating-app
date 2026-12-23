/**
 * **A shared report's map, as an SVG** (B08 §8, §17): drawn on the server, rasterized to a PNG
 * (`convex/groupShareMap.ts`, resvg) and stored once per share, because a group's email can't run
 * the app's map. Everything here is pure: the frame, the outline narrowed to it, and the drawing.
 *
 * **The frame** ({@link shareMapFrame}), by what the report has:
 *
 * - **A track**: the track and the report's own pins (the put-in when it is shown, its hazards, its
 *   placed photos), with a margin. The lake's outline is drawn around it but never sets the frame,
 *   so a short skate on Lake Champlain isn't a speck on the whole lake.
 * - **No track, on a sub-area**: the sub-area and the pins.
 * - **Otherwise**: the whole lake and the pins.
 *
 * Never smaller than {@link SHARE_MAP_MIN_SPAN_M} across, and stretched on its short side to the
 * image's shape. **No map at all** when it would show nothing but the outline: no track, no put-in
 * shown, no hazard and no placed photo (the founder's sparse board, 2026-12-16).
 *
 * **The privacy rules are the caller's** and are the app's (Phase 04 #7, D58): the put-in only when
 * the report shows it, and the track's ends trimmed (`clipPathEnds`) when it doesn't.
 *
 * **One line of text, the device credit** (B09 §6.3). The lake's and the put-in's names are in the
 * email's HTML beside the image, and a photo pin's number is drawn as seven-segment strokes; the one
 * thing written into the image is a watch maker's credit, in a plate at the bottom left: the maker's
 * own mark, unaltered, and the device's model in Saira (the renderer is handed the font, with Noto
 * behind it, `packages/convex/fonts/`). The plate is laid out here from the fonts' advance widths
 * (`mapLettering.ts`), so the drawing stays pure; a model with a letter neither font has is left out,
 * and the plate shows the mark alone.
 *
 * Nothing here is a claim about the ice (D3): the map shows where the skater went and what they saw.
 */

import type { MultiPolygon, Polygon } from 'geojson';
import { type LngLat, silhouetteProjection } from './bodySilhouette';
import { type BBox, haversineMeters, outlineInBox, simplifyPath } from './geometry';
import {
  NOTO_ADVANCES,
  NOTO_UNITS_PER_EM,
  SAIRA_ADVANCES,
  SAIRA_ASCENT,
  SAIRA_DESCENT,
  SAIRA_UNITS_PER_EM,
} from './mapLettering';
import { type BrandMark, brandMarkDataUri, GARMIN_MARKS } from './marks/garmin';
import { creditModel, type WatchMakerId } from './watchMakers';

/** The image's size in CSS pixels; it is drawn at {@link SHARE_MAP_SCALE}× for sharp screens. */
export const SHARE_MAP_WIDTH = 600;
export const SHARE_MAP_HEIGHT = 320;
export const SHARE_MAP_SCALE = 2;

/** The smallest span a frame shows, in meters: a short skate still shows the shore around it. */
export const SHARE_MAP_MIN_SPAN_M = 500;

/** The margin around what sets the frame, as a share of its span on each side. */
export const SHARE_MAP_MARGIN = 0.12;

/** The most points one drawn line or ring keeps after simplifying to a pixel. */
export const SHARE_MAP_MAX_LINE_POINTS = 4_000;

/** What a report's map draws. Every list may be empty and every one-off absent. */
export interface ShareMapInput {
  /** The lake's outline, as stored. `null` when the lake has no usable polygon. */
  outline: Polygon | MultiPolygon | null;
  /** The report's sub-area's outer ring, when it is on one. */
  subArea?: readonly LngLat[] | null;
  /** The recorded skate, already trimmed by the privacy rule. */
  track?: readonly LngLat[] | null;
  /** The put-in, only when the report shows it. */
  putIn?: LngLat | null;
  /** The report's own hazards. */
  hazards?: readonly LngLat[];
  /** The report's placed photos, each with the number its thumbnail carries in the email. */
  photos?: readonly ShareMapPhoto[];
  /** The device credit, for a skate a watch maker delivered: drawn in a plate at the bottom left. */
  credit?: ShareMapCredit | null;
}

/** A watch maker's credit: whose mark, and the device's model as stored. */
export interface ShareMapCredit {
  maker: WatchMakerId;
  model?: string;
}

/** A placed photo: where, and the number its thumbnail carries (1 first). */
export interface ShareMapPhoto {
  at: LngLat;
  n: number;
}

/** What set the frame. */
export type ShareMapFrameKind = 'track' | 'subArea' | 'lake';

export interface ShareMapFrame {
  kind: ShareMapFrameKind;
  /** The box the image shows, already at its shape and margin. */
  box: BBox;
}

const isPoint = (p: unknown): p is LngLat =>
  Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);

function pinsOf(input: ShareMapInput): LngLat[] {
  const pins: LngLat[] = [];
  if (isPoint(input.putIn)) pins.push(input.putIn);
  for (const p of input.hazards ?? []) if (isPoint(p)) pins.push(p);
  for (const p of input.photos ?? []) if (isPoint(p.at)) pins.push(p.at);
  return pins;
}

function trackOf(input: ShareMapInput): LngLat[] | null {
  const line = (input.track ?? []).filter(isPoint);
  return line.length >= 2 ? line : null;
}

function boxOf(points: readonly LngLat[]): BBox | null {
  if (points.length === 0) return null;
  let minLng = Number.POSITIVE_INFINITY;
  let minLat = Number.POSITIVE_INFINITY;
  let maxLng = Number.NEGATIVE_INFINITY;
  let maxLat = Number.NEGATIVE_INFINITY;
  for (const [lng, lat] of points) {
    minLng = Math.min(minLng, lng);
    maxLng = Math.max(maxLng, lng);
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
  }
  return { minLng, minLat, maxLng, maxLat };
}

function outlinePoints(outline: Polygon | MultiPolygon): LngLat[] {
  const parts = outline.type === 'Polygon' ? [outline.coordinates] : outline.coordinates;
  const out: LngLat[] = [];
  for (const rings of parts) {
    for (const p of rings[0] ?? []) if (isPoint(p)) out.push([p[0], p[1]] as LngLat);
  }
  return out;
}

const metersPerDegLat = 111_320;

/**
 * The box grown by the margin, to at least the minimum span, and out on its short side to the
 * image's shape (in meters, so a degree of longitude counts what it measures there).
 */
function shapeBox(box: BBox): BBox {
  const midLat = (box.minLat + box.maxLat) / 2;
  const cos = Math.max(Math.cos((midLat * Math.PI) / 180), 1e-6);
  const cx = (box.minLng + box.maxLng) / 2;
  const cy = (box.minLat + box.maxLat) / 2;
  let wM = (box.maxLng - box.minLng) * cos * metersPerDegLat;
  let hM = (box.maxLat - box.minLat) * metersPerDegLat;
  wM = Math.max(wM * (1 + 2 * SHARE_MAP_MARGIN), SHARE_MAP_MIN_SPAN_M);
  hM = Math.max(hM * (1 + 2 * SHARE_MAP_MARGIN), SHARE_MAP_MIN_SPAN_M);
  const aspect = SHARE_MAP_WIDTH / SHARE_MAP_HEIGHT;
  if (wM / hM < aspect) wM = hM * aspect;
  else hM = wM / aspect;
  const halfLng = wM / 2 / (cos * metersPerDegLat);
  const halfLat = hM / 2 / metersPerDegLat;
  return { minLng: cx - halfLng, maxLng: cx + halfLng, minLat: cy - halfLat, maxLat: cy + halfLat };
}

/**
 * **The frame for a report's map**, or `null` when it would show nothing but the outline (or
 * nothing at all). See the module's note for the rule.
 */
export function shareMapFrame(input: ShareMapInput): ShareMapFrame | null {
  const track = trackOf(input);
  const pins = pinsOf(input);
  if (track === null && pins.length === 0) return null;
  if (track !== null) {
    return { kind: 'track', box: shapeBox(boxOf([...track, ...pins]) as BBox) };
  }
  const sub = (input.subArea ?? []).filter(isPoint);
  if (sub.length >= 3) {
    return { kind: 'subArea', box: shapeBox(boxOf([...sub, ...pins]) as BBox) };
  }
  const lake = input.outline ? outlinePoints(input.outline) : [];
  return { kind: 'lake', box: shapeBox(boxOf([...lake, ...pins]) as BBox) };
}

// ── The drawing ──────────────────────────────────────────────────────────────────────────────────

/** The map's colors: the light palette's water and shore, the ice accent and the hazard red. */
export const SHARE_MAP_COLORS = {
  land: '#F6F6F6',
  water: '#DDE8F0',
  shore: '#8FA6B9',
  subArea: '#006C88',
  track: '#006C88',
  putIn: '#006C88',
  hazard: '#C80B23',
  pin: '#0A0A0A',
  halo: '#FFFFFF',
  frame: '#E1E1E1',
} as const;

const fmt = (n: number): string => (Math.round(n * 10) / 10).toString();

/** The box's span across, in meters: what one pixel is worth when simplifying. */
function spanMeters(box: BBox): number {
  return Math.max(
    haversineMeters({ lat: box.minLat, lng: box.minLng }, { lat: box.minLat, lng: box.maxLng }),
    1,
  );
}

/** A line simplified to about a pixel of the frame, within {@link SHARE_MAP_MAX_LINE_POINTS}. */
function simplifyToPixel(line: readonly LngLat[], meterPerPx: number): LngLat[] {
  let tolerance = meterPerPx;
  let kept = line.map(([lng, lat]) => ({ lat, lng }));
  for (let pass = 0; pass < 8; pass++) {
    kept = simplifyPath(
      line.map(([lng, lat]) => ({ lat, lng })),
      tolerance,
    );
    if (kept.length <= SHARE_MAP_MAX_LINE_POINTS) break;
    tolerance *= 2;
  }
  return kept.map((p): LngLat => [p.lng, p.lat]);
}

/** The outline's rings inside the frame (and a little past it), each simplified to a pixel. */
export function shareMapRings(
  outline: Polygon | MultiPolygon | null,
  box: BBox,
  meterPerPx: number,
): LngLat[][] {
  if (!outline) return [];
  const padLng = (box.maxLng - box.minLng) * 0.05;
  const padLat = (box.maxLat - box.minLat) * 0.05;
  const window = {
    minLng: box.minLng - padLng,
    maxLng: box.maxLng + padLng,
    minLat: box.minLat - padLat,
    maxLat: box.maxLat + padLat,
  };
  const inside = outlineInBox(outline, window);
  if (!inside) return [];
  const rings: LngLat[][] = [];
  for (const part of inside.coordinates) {
    for (const ring of part) {
      const points = ring.filter(isPoint).map((p) => [p[0], p[1]] as LngLat);
      const kept = simplifyToPixel(points, meterPerPx);
      if (kept.length >= 3) rings.push(kept);
    }
  }
  return rings;
}

/**
 * The seven segments of a digit, lit: `a` top, `b` upper right, `c` lower right, `d` bottom, `e`
 * lower left, `f` upper left, `g` middle.
 */
const SEGMENTS: Record<string, string> = {
  '0': 'abcdef',
  '1': 'bc',
  '2': 'abged',
  '3': 'abgcd',
  '4': 'fgbc',
  '5': 'afgcd',
  '6': 'afgedc',
  '7': 'abc',
  '8': 'abcdefg',
  '9': 'abcdfg',
};

/** One digit's strokes as a path, in a `w × h` cell at `(x, y)`. */
function digitPath(digit: string, x: number, y: number, w: number, h: number): string {
  const lit = SEGMENTS[digit] ?? '';
  const mid = y + h / 2;
  const seg: Record<string, string> = {
    a: `M${fmt(x)} ${fmt(y)}H${fmt(x + w)}`,
    b: `M${fmt(x + w)} ${fmt(y)}V${fmt(mid)}`,
    c: `M${fmt(x + w)} ${fmt(mid)}V${fmt(y + h)}`,
    d: `M${fmt(x)} ${fmt(y + h)}H${fmt(x + w)}`,
    e: `M${fmt(x)} ${fmt(mid)}V${fmt(y + h)}`,
    f: `M${fmt(x)} ${fmt(y)}V${fmt(mid)}`,
    g: `M${fmt(x)} ${fmt(mid)}H${fmt(x + w)}`,
  };
  return [...lit].map((s) => seg[s]).join('');
}

/** A number drawn as seven-segment strokes, centered on `(cx, cy)`, `h` tall. */
export function segmentNumber(n: number, cx: number, cy: number, h: number): string {
  const text = String(Math.max(0, Math.floor(n)));
  const w = h * 0.5;
  const gap = h * 0.3;
  const total = text.length * w + (text.length - 1) * gap;
  let x = cx - total / 2;
  const y = cy - h / 2;
  const parts: string[] = [];
  for (const d of text) {
    parts.push(digitPath(d, x, y, w, h));
    x += w + gap;
  }
  return parts.join('');
}

/**
 * **The map as an SVG document**, `SHARE_MAP_WIDTH × SHARE_MAP_HEIGHT` at `SHARE_MAP_SCALE`×: the
 * land, the lake's water and shore (narrowed to the frame), the sub-area's edge when it set the
 * frame, the track, then the pins on top: hazards as red triangles, the put-in as an open ice square,
 * the photos as dark squares carrying their thumbnails' numbers.
 */
export function shareMapSvg(input: ShareMapInput, frame: ShareMapFrame): string {
  const s = SHARE_MAP_SCALE;
  const W = SHARE_MAP_WIDTH * s;
  const H = SHARE_MAP_HEIGHT * s;
  const projection = silhouetteProjection(frame.box, W, H, 0);
  const meterPerPx = spanMeters(frame.box) / W;
  const xy = (p: LngLat) => projection.toXY(p);
  const pathOf = (line: readonly LngLat[], close: boolean): string => {
    if (line.length < 2) return '';
    const d = line
      .map((p, i) => {
        const [x, y] = xy(p);
        return `${i === 0 ? 'M' : 'L'}${fmt(x)} ${fmt(y)}`;
      })
      .join('');
    return close ? `${d}Z` : d;
  };
  const c = SHARE_MAP_COLORS;
  const out: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`,
    `<rect width="${W}" height="${H}" fill="${c.land}"/>`,
  ];
  const rings = shareMapRings(input.outline, frame.box, meterPerPx);
  if (rings.length > 0) {
    const d = rings.map((r) => pathOf(r, true)).join('');
    out.push(
      `<path d="${d}" fill="${c.water}" fill-rule="evenodd" stroke="${c.shore}" stroke-width="${2 * s}" stroke-linejoin="round"/>`,
    );
  }
  const sub = (input.subArea ?? []).filter(isPoint);
  if (frame.kind === 'subArea' && sub.length >= 3) {
    out.push(
      `<path d="${pathOf(simplifyToPixel(sub, meterPerPx), true)}" fill="none" stroke="${c.subArea}" stroke-width="${1.5 * s}" stroke-dasharray="${6 * s} ${4 * s}"/>`,
    );
  }
  const track = trackOf(input);
  if (track !== null) {
    const d = pathOf(simplifyToPixel(track, meterPerPx), false);
    out.push(
      `<path d="${d}" fill="none" stroke="${c.halo}" stroke-width="${6 * s}" stroke-linecap="round" stroke-linejoin="round" stroke-opacity="0.8"/>`,
      `<path d="${d}" fill="none" stroke="${c.track}" stroke-width="${3 * s}" stroke-linecap="round" stroke-linejoin="round"/>`,
    );
  }
  for (const p of (input.hazards ?? []).filter(isPoint)) {
    const [x, y] = xy(p);
    const r = 8 * s;
    out.push(
      `<path d="M${fmt(x)} ${fmt(y - r)}L${fmt(x + r)} ${fmt(y + r * 0.75)}H${fmt(x - r)}Z" fill="${c.hazard}" stroke="${c.halo}" stroke-width="${1.5 * s}" stroke-linejoin="round"/>`,
    );
  }
  if (isPoint(input.putIn)) {
    const [x, y] = xy(input.putIn);
    const r = 6 * s;
    out.push(
      `<rect x="${fmt(x - r)}" y="${fmt(y - r)}" width="${2 * r}" height="${2 * r}" fill="${c.halo}" stroke="${c.putIn}" stroke-width="${2 * s}"/>`,
    );
  }
  for (const photo of input.photos ?? []) {
    if (!isPoint(photo.at)) continue;
    const [x, y] = xy(photo.at);
    const r = 8 * s;
    out.push(
      `<rect x="${fmt(x - r)}" y="${fmt(y - r)}" width="${2 * r}" height="${2 * r}" fill="${c.pin}" stroke="${c.halo}" stroke-width="${1.5 * s}"/>`,
      `<path d="${segmentNumber(photo.n, x, y, 8 * s)}" fill="none" stroke="${c.halo}" stroke-width="${1.5 * s}" stroke-linecap="square"/>`,
    );
  }
  if (input.credit) out.push(...creditPlate(input.credit, W, H, s));
  out.push(
    `<rect x="${s / 2}" y="${s / 2}" width="${W - s}" height="${H - s}" fill="none" stroke="${c.frame}" stroke-width="${s}"/>`,
    '</svg>',
  );
  return out.join('');
}

// ── The credit's plate ───────────────────────────────────────────────────────────────────────────

/** Each maker's mark, as the plate draws it: on white, so the dark one. */
const MAKER_MARKS: Record<WatchMakerId, BrandMark> = { garmin: GARMIN_MARKS.tagBlack };

/**
 * The plate's measures, in the image's CSS pixels (the boards' sizes): `inset` from the left and
 * bottom edges, its `height`, the padding before the mark and after the text, the `gap` between
 * them, the mark's height, and the text's size and letter spacing (a share of its size).
 */
export const SHARE_MAP_CREDIT = {
  inset: 12,
  height: 47,
  padStart: 7,
  padEnd: 15,
  gap: 11,
  markHeight: 33,
  fontSize: 18.5,
  letterSpacing: 0.01,
  text: '#0A0A0A',
  fill: '#FFFFFF',
  ring: '#E1E1E1',
} as const;

/** The font families the renderer is handed, in the order it falls back through them. */
export const SHARE_MAP_FONT_FAMILY = "Saira, 'Noto Sans'";

let advanceTables: { saira: Map<number, number>; noto: Map<number, number> } | null = null;

function parseAdvances(runs: string): Map<number, number> {
  const out = new Map<number, number>();
  for (const run of runs.split(';')) {
    const [first, list] = run.split(':') as [string, string];
    let cp = Number.parseInt(first, 36);
    for (const adv of list.split(',')) out.set(cp++, Number.parseInt(adv, 36));
  }
  return out;
}

function tables(): { saira: Map<number, number>; noto: Map<number, number> } {
  advanceTables ??= { saira: parseAdvances(SAIRA_ADVANCES), noto: parseAdvances(NOTO_ADVANCES) };
  return advanceTables;
}

/**
 * **A line's width** at `size` pixels with `spacing` between letters, as the renderer draws it:
 * in Saira when Saira has every letter of it, otherwise in Noto when Noto has them all (the renderer
 * sets a line in the first of its fonts that can write the whole line). `null` when neither can, so
 * the line isn't drawn.
 */
export function shareMapTextWidth(text: string, size: number, spacing: number): number | null {
  const { saira, noto } = tables();
  const letters = [...text].map((ch) => ch.codePointAt(0) as number);
  const fonts: [Map<number, number>, number][] = [
    [saira, SAIRA_UNITS_PER_EM],
    [noto, NOTO_UNITS_PER_EM],
  ];
  for (const [advances, perEm] of fonts) {
    if (!letters.every((cp) => advances.has(cp))) continue;
    return letters.reduce(
      (width, cp) => width + ((advances.get(cp) as number) / perEm) * size + spacing,
      0,
    );
  }
  return null;
}

const escapeXml = (text: string): string =>
  text.replace(/[&<>"']/g, (ch) => `&#${ch.codePointAt(0)};`);

/**
 * The plate at the bottom left: a white box with a hairline ring, the maker's mark, and the model
 * beside it when there is one the fonts can write. A model too long for the image is cut with an
 * ellipsis.
 */
function creditPlate(credit: ShareMapCredit, W: number, H: number, s: number): string[] {
  const m = SHARE_MAP_CREDIT;
  const mark = MAKER_MARKS[credit.maker];
  const markH = m.markHeight * s;
  const markW = (mark.width / mark.height) * markH;
  const size = m.fontSize * s;
  const spacing = m.letterSpacing * size;
  const x = m.inset * s;
  const h = m.height * s;
  const y = H - m.inset * s - h;
  // Room for the text: the image's width less the plate's insets, padding, mark and gap.
  const room = W - 2 * x - (m.padStart + m.gap + m.padEnd) * s - markW;
  let text = creditModel(credit.maker, credit.model);
  let textW = text === undefined ? null : shareMapTextWidth(text, size, spacing);
  if (text !== undefined && textW !== null && textW > room) {
    const letters = [...text];
    while (letters.length > 0) {
      letters.pop();
      const cut = `${letters.join('').trimEnd()}…`;
      const width = shareMapTextWidth(cut, size, spacing);
      if (width !== null && width <= room) {
        text = cut;
        textW = width;
        break;
      }
    }
    if (letters.length === 0) textW = null;
  }
  const writes = text !== undefined && textW !== null;
  const w = writes
    ? (m.padStart + m.gap + m.padEnd) * s + markW + (textW as number)
    : 2 * m.padStart * s + markW;
  const out = [
    `<rect x="${fmt(x - s)}" y="${fmt(y - s)}" width="${fmt(w + 2 * s)}" height="${fmt(h + 2 * s)}" fill="${m.ring}"/>`,
    `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" fill="${m.fill}"/>`,
    `<image x="${fmt(x + m.padStart * s)}" y="${fmt(y + (h - markH) / 2)}" width="${fmt(markW)}" height="${fmt(markH)}" href="${brandMarkDataUri(mark)}"/>`,
  ];
  if (writes) {
    // A line one em tall, centered in the plate, as the boards' flex row sets it.
    const baseline = y + h / 2 + ((SAIRA_ASCENT - SAIRA_DESCENT) / 2 / SAIRA_UNITS_PER_EM) * size;
    out.push(
      `<text x="${fmt(x + m.padStart * s + markW + m.gap * s)}" y="${fmt(baseline)}" font-family="${SHARE_MAP_FONT_FAMILY}" font-weight="600" font-size="${size}" letter-spacing="${Math.round(spacing * 100) / 100}" fill="${m.text}">${escapeXml(text as string)}</text>`,
    );
  }
  return out;
}
