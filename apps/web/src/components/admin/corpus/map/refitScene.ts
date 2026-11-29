import type { MapItem } from '../../body/map/mapDescriptors';
import { boxOf, frameBox, growBox, outlineCoords } from '../../inbox/map/inboxMapFrame';
import type { InboxLegendRow, InboxMapView } from '../../inbox/map/inboxMapScene';
import { HEAD_MAP_GROW, HEAD_MAP_MIN_SPAN_M } from './headMapScene';

/**
 * **What Chord re-fits' maps draw** (board 4.6), pure: the row's thumbnail as an SVG drawing and the
 * inspector's map as the Inbox embed's scene — the console map, never a second one, and no new style.
 *
 * - **The inspector's map** draws the Body console's own convention: the lake's shore now as the
 *   body (solid, the brightest), the bay as drawn as a bay (dashed: where it meets the shore the shore
 *   wins), the re-fit as a candidate (dashed in the bright ink, not ours yet), each mouth's chord as a
 *   mouth, and the shore before the move — where the campaign recorded it — as quiet open lines, the
 *   window it was cut to left out (`shoreRuns`).
 *   *As drawn | Re-fit | Both* keeps one outline and its mouth, or both. The frame is the two outlines
 *   with a fifth of their size round them; the lake is the reach.
 * - **The row's thumbnail** draws only the two outlines and their chords from the rings the row
 *   serves (simplified, GR25), never the lake's shore: a page can't read a lake per row.
 *
 * Nothing here is about the ice (D3): an outline and a mouth are the bay's record.
 */

/** A ring as the server serves it: `[lng, lat]` pairs. */
export type RefitRing = readonly (readonly [number, number])[];
/** A chord's two ends, as the server serves them. */
export type ChordEnds = readonly [{ lat: number; lng: number }, { lat: number; lng: number }];

/** Which outline the map shows: one with its mouth, or both. */
export type RefitShow = 'drawn' | 'refit' | 'both';
export const REFIT_SHOWS: readonly RefitShow[] = ['drawn', 'refit', 'both'];

/** A ring closed (its last point its first), as GeoJSON wants it. */
function closed(ring: RefitRing): [number, number][] {
  const out = ring.map(([lng, lat]) => [lng, lat] as [number, number]);
  const first = out[0];
  const last = out.at(-1);
  if (first !== undefined && last !== undefined && (first[0] !== last[0] || first[1] !== last[1])) {
    out.push([first[0], first[1]]);
  }
  return out;
}

/** Served rings as a polygon (the first ring the shell, any after it holes); `null` for none. */
export function ringsPolygon(rings: readonly RefitRing[] | null): GeoJSON.Polygon | null {
  const kept = (rings ?? []).filter((r) => r.length >= 3);
  if (kept.length === 0) return null;
  return { type: 'Polygon', coordinates: kept.map(closed) };
}

export type RefitSceneInput = {
  /** The lake's stored outline (its shore now), or `null` while it can't be drawn. */
  lake: GeoJSON.Polygon | GeoJSON.MultiPolygon | null;
  drawn: readonly RefitRing[] | null;
  refit: readonly RefitRing[] | null;
  /** The shore before the move, clipped near the bay; `null` where not recorded. */
  shoreBefore: readonly RefitRing[] | null;
  chords: { drawn: ChordEnds | null; refit: ChordEnds | null };
  show: RefitShow;
  /** The legend's words for each line drawn; none draws no plate. */
  labels?: { drawn: string; refit: string; before: string; now: string };
};

/**
 * **The old shore as lines, its window's cut edges left out** (B01-7c). The server clips the shore
 * before the move to a window round the bay, so each served ring closes along the window's edges,
 * which were never shore: drawn as an outline, those edges would read as a straight shoreline. A
 * segment lying along the rings' outermost box — both ends on one of its sides, as only a cut edge
 * does — is dropped, and what is left is drawn as open runs of real shore.
 */
export function shoreRuns(rings: readonly RefitRing[] | null): [number, number][][] {
  const all = (rings ?? []).flat();
  if (all.length === 0) return [];
  const lngs = all.map((p) => p[0]);
  const lats = all.map((p) => p[1]);
  const box = {
    minLng: Math.min(...lngs),
    maxLng: Math.max(...lngs),
    minLat: Math.min(...lats),
    maxLat: Math.max(...lats),
  };
  const onSide = (a: readonly [number, number], b: readonly [number, number]) =>
    (a[0] === b[0] && (a[0] === box.minLng || a[0] === box.maxLng)) ||
    (a[1] === b[1] && (a[1] === box.minLat || a[1] === box.maxLat));
  const runs: [number, number][][] = [];
  for (const ring of rings ?? []) {
    const pts = closed(ring);
    if (pts.length < 2) continue;
    const segments = pts.slice(1).map((b, i) => [pts[i] as [number, number], b] as const);
    // Start the walk just after a cut edge, so a run of shore never splits at the ring's seam.
    const cut = segments.findIndex(([a, b]) => onSide(a, b));
    const order = cut < 0 ? segments : [...segments.slice(cut + 1), ...segments.slice(0, cut + 1)];
    let run: [number, number][] = [];
    for (const [a, b] of order) {
      if (onSide(a, b)) {
        if (run.length >= 2) runs.push(run);
        run = [];
        continue;
      }
      if (run.length === 0) run.push(a);
      run.push(b);
    }
    if (run.length >= 2) runs.push(run);
  }
  return runs;
}

const chordLine = (id: string, ends: ChordEnds): MapItem => ({
  kind: 'line',
  id,
  layer: 'outline',
  path: ends.map((e) => [e.lng, e.lat] as const),
  style: 'mouth',
});

/** The inspector's map: `null` when there is nothing to frame (no outline of the bay on file). */
export function refitMapScene({
  lake,
  drawn,
  refit,
  shoreBefore,
  chords,
  show,
  labels,
}: RefitSceneInput): InboxMapView | null {
  const drawnPoly = ringsPolygon(drawn);
  const refitPoly = ringsPolygon(refit);
  const before = shoreRuns(shoreBefore);
  const showDrawn = drawnPoly !== null && (show !== 'refit' || refitPoly === null);
  const showRefit = refitPoly !== null && (show !== 'drawn' || drawnPoly === null);
  // The frame is the bay's, both outlines together whatever is shown, so a switch never moves it.
  const coords = [
    ...(drawnPoly === null ? [] : outlineCoords(drawnPoly)),
    ...(refitPoly === null ? [] : outlineCoords(refitPoly)),
  ];
  const [first, ...rest] = coords;
  if (first === undefined) return null;
  const frame = growBox(frameBox([first, ...rest], HEAD_MAP_MIN_SPAN_M), HEAD_MAP_GROW);
  const lakeBox = lake === null ? null : boxOf(outlineCoords(lake));
  const items: MapItem[] = [
    ...(lake === null
      ? []
      : [
          {
            kind: 'outline',
            id: 'lake',
            layer: 'outline',
            geometry: lake,
            style: 'body',
          } satisfies MapItem,
        ]),
    ...before.map(
      (path, i) =>
        ({
          kind: 'line',
          id: `before:${i}`,
          layer: 'outline',
          path,
          style: 'oldShore',
        }) satisfies MapItem,
    ),
    ...(showRefit && refitPoly !== null
      ? [
          {
            kind: 'outline',
            id: 'refit',
            layer: 'outline',
            geometry: refitPoly,
            style: 'candidate',
          } satisfies MapItem,
        ]
      : []),
    ...(showDrawn && drawnPoly !== null
      ? [
          {
            kind: 'outline',
            id: 'drawn',
            layer: 'outline',
            geometry: drawnPoly,
            style: 'bay',
          } satisfies MapItem,
        ]
      : []),
    ...(showRefit && chords.refit !== null ? [chordLine('mouth:refit', chords.refit)] : []),
    ...(showDrawn && chords.drawn !== null ? [chordLine('mouth:drawn', chords.drawn)] : []),
  ];
  const legend: InboxLegendRow[] =
    labels === undefined
      ? []
      : [
          ...(showDrawn ? [{ label: labels.drawn, stroke: outline('bay') }] : []),
          ...(showRefit ? [{ label: labels.refit, stroke: outline('candidate') }] : []),
          ...(before.length === 0 ? [] : [{ label: labels.before, stroke: outline('neighbor') }]),
          ...(lake === null ? [] : [{ label: labels.now, stroke: outline('body') }]),
        ];
  return {
    frame,
    reach:
      lakeBox === null
        ? null
        : {
            minLng: Math.min(lakeBox.minLng, frame.minLng),
            minLat: Math.min(lakeBox.minLat, frame.minLat),
            maxLng: Math.max(lakeBox.maxLng, frame.maxLng),
            maxLat: Math.max(lakeBox.maxLat, frame.maxLat),
          },
    scene: { items, lit: null, layers: { outline: true } },
    legend,
    caption: null,
  };
}

const outline = (style: 'bay' | 'candidate' | 'neighbor' | 'body') =>
  ({ kind: 'outline', style }) as const;

// ── The row's thumbnail ──────────────────────────────────────────────────────────────────────────────

/** The thumbnail's box, px (the board's 76 × 60). */
export const THUMB = { width: 76, height: 60 } as const;

export type ThumbDrawing = {
  /** SVG path data for each outline (`''` where not recorded). */
  drawn: string;
  refit: string;
  /** Each chord as a line, and its two ends (for the end squares). */
  chords: { drawn: ThumbChord | null; refit: ThumbChord | null };
};
export type ThumbChord = { x1: number; y1: number; x2: number; y2: number };

/**
 * **The row's thumbnail, north up**: both outlines framed together with 12 % of the larger span
 * round them, east–west scaled by the latitude's cosine so a bay keeps its shape. `null` when the row
 * serves no ring (a review with no side row): the cell draws nothing rather than a guess.
 */
export function thumbDrawing(
  drawn: readonly RefitRing[] | null,
  refit: readonly RefitRing[] | null,
  chords: { drawn: ChordEnds | null; refit: ChordEnds | null },
  size: { width: number; height: number } = THUMB,
): ThumbDrawing | null {
  const all = [...(drawn ?? []), ...(refit ?? [])].flat();
  const box = boxOf(all.map(([lng, lat]) => [lng, lat] as const));
  if (box === null) return null;
  const k = Math.cos((((box.minLat + box.maxLat) / 2) * Math.PI) / 180);
  const spanX = Math.max((box.maxLng - box.minLng) * k, 1e-9);
  const spanY = Math.max(box.maxLat - box.minLat, 1e-9);
  const pad = 0.12;
  const scale = Math.min(
    size.width / (spanX * (1 + 2 * pad)),
    size.height / (spanY * (1 + 2 * pad)),
  );
  const cx = (box.minLng + box.maxLng) / 2;
  const cy = (box.minLat + box.maxLat) / 2;
  const x = (lng: number) => round(size.width / 2 + (lng - cx) * k * scale);
  const y = (lat: number) => round(size.height / 2 - (lat - cy) * scale);
  const d = (rings: readonly RefitRing[] | null) =>
    (rings ?? [])
      .filter((r) => r.length >= 2)
      .map((r) => `M${r.map(([lng, lat]) => `${x(lng)} ${y(lat)}`).join('L')}Z`)
      .join('');
  const chord = (ends: ChordEnds | null): ThumbChord | null =>
    ends === null
      ? null
      : { x1: x(ends[0].lng), y1: y(ends[0].lat), x2: x(ends[1].lng), y2: y(ends[1].lat) };
  return {
    drawn: d(drawn),
    refit: d(refit),
    chords: { drawn: chord(chords.drawn), refit: chord(chords.refit) },
  };
}

const round = (n: number) => Math.round(n * 10) / 10;
