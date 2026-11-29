import type { MapItem, MapOutlineStyle } from '../../body/map/mapDescriptors';
import { frameBox, growBox, outlineCoords } from '../../inbox/map/inboxMapFrame';
import type { EmbedBody, InboxLegendRow, InboxMapView } from '../../inbox/map/inboxMapScene';
import { HEAD_MAP_GROW, HEAD_MAP_MIN_SPAN_M } from './headMapScene';

/**
 * **What B01-7b's head maps draw** (boards 4.1 and 4.5), pure builders over the Inbox embed's
 * vocabulary, as `headMapScene` is — the console map, never a second one, and no new style: the
 * boards' two inks (ice for A, gray for B; ice for the bay) are the console's grayscale, told
 * apart by line and named in the legend (color is rationed: nothing on the console map is ice but
 * what means it).
 *
 * - **The pair** (4.1, `OutlinePair`): both outlines, the one *on top* as the body's shore (solid,
 *   its water lifted), the other dashed in the bright ink over it — so where the two agree one line
 *   reads, and where they part both do. *A on top / B on top* swaps which is which; the frame is the
 *   two together, a fifth of their size round them.
 * - **The orphan bay and who could hold it** (4.5): the bay dashed in the bright ink over the
 *   holder picked (the shore, solid) and the other candidates (quiet, dashed), each named in the
 *   legend. The frame is the bay with half its size round it, so the shore it sits on shows; the
 *   holders only widen the reach.
 */

/** One side of a pair, as its map draws it. */
export type PairSide = 'a' | 'b';

export type PairMapInput = {
  a: EmbedBody;
  b: EmbedBody;
  /** Which outline is on top: the solid shore. */
  top: PairSide;
  /** The legend's words for each side ("A · OSM · 3,052 ac"); none draws no plate. */
  labels?: { a: string; b: string };
  /** Under the legend: the overlap as flagged ("Overlap 91 %"). */
  caption?: string;
};

/** The style each side takes: the side on top is the shore, the other the bright dashed line. */
export const pairStyle = (side: PairSide, top: PairSide): MapOutlineStyle =>
  side === top ? 'body' : 'candidate';

const outline = (b: EmbedBody, prefix: string, style: MapOutlineStyle): MapItem => ({
  kind: 'outline',
  id: `${prefix}:${b.id}`,
  layer: 'outline',
  geometry: b.outline,
  style,
});

/** The box of every point given, grown by `grow` of its size each side (at least the floor's span). */
function framed(coords: ReturnType<typeof outlineCoords>, grow: number) {
  const [first, ...rest] = coords;
  if (first === undefined) throw new Error('A head map needs an outline to frame.');
  return growBox(frameBox([first, ...rest], HEAD_MAP_MIN_SPAN_M), grow);
}

export function pairMapScene({ a, b, top, labels, caption }: PairMapInput): InboxMapView {
  const coords = [...outlineCoords(a.outline), ...outlineCoords(b.outline)];
  const frame = framed(coords, HEAD_MAP_GROW);
  const items: MapItem[] = [
    outline(a, 'a', pairStyle('a', top)),
    outline(b, 'b', pairStyle('b', top)),
  ];
  const legend: InboxLegendRow[] =
    labels === undefined
      ? []
      : [
          { label: labels.a, stroke: { kind: 'outline', style: pairStyle('a', top) } },
          { label: labels.b, stroke: { kind: 'outline', style: pairStyle('b', top) } },
        ];
  return {
    frame,
    reach: null,
    scene: { items, lit: null, layers: { outline: true } },
    legend,
    caption: caption ?? null,
  };
}

/** The room round an orphan bay: half its size each side, so the shore it sits on shows. */
export const BAY_MAP_GROW = 0.5;

export type BayMapInput = {
  bay: EmbedBody;
  /** The bodies that could hold it (the item's best holders), each drawn and named. */
  holders: readonly EmbedBody[];
  /** The holder picked (the bar's parent): drawn as the shore. */
  picked: string | null;
  /** The legend's words: the bay's and the picked holder's (the others go by their names). */
  labels?: { bay: string; picked?: string };
};

export function bayMapScene({ bay, holders, picked, labels }: BayMapInput): InboxMapView {
  const frame = framed(outlineCoords(bay.outline), BAY_MAP_GROW);
  const drawn = holders.filter((h) => outlineCoords(h.outline).length > 0);
  const styleOf = (h: EmbedBody): MapOutlineStyle => (h.id === picked ? 'body' : 'neighbor');
  const items: MapItem[] = [
    ...drawn.map((h) => outline(h, 'holder', styleOf(h))),
    outline(bay, 'bay', 'candidate'),
  ];
  const reachCoords = drawn.flatMap((h) => outlineCoords(h.outline));
  const reach =
    reachCoords.length > 0
      ? frameBox([[frame.minLng, frame.minLat], [frame.maxLng, frame.maxLat], ...reachCoords])
      : null;
  // The legend names every body drawn (no name on the water itself: a holder's shore runs through
  // the bay, so a name there would sit over the very water in question).
  const legend: InboxLegendRow[] =
    labels === undefined
      ? []
      : [
          { label: labels.bay, stroke: { kind: 'outline', style: 'candidate' } },
          ...drawn.map(
            (h): InboxLegendRow => ({
              label: h.id === picked ? (labels.picked ?? h.name) : h.name,
              stroke: { kind: 'outline', style: styleOf(h) },
            }),
          ),
        ];
  return {
    frame,
    reach,
    scene: { items, lit: null, layers: { outline: true } },
    legend,
    caption: null,
  };
}
