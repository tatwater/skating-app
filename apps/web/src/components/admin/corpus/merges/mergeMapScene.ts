import type { MapItem } from '../../body/map/mapDescriptors';
import { boxOf, frameBox, growBox, outlineCoords } from '../../inbox/map/inboxMapFrame';
import type { InboxLegendRow, InboxMapView } from '../../inbox/map/inboxMapScene';
import { HEAD_MAP_GROW, HEAD_MAP_MIN_SPAN_M } from '../map/headMapScene';
import { MERGES_WORDS as W } from './mergesWords';

/**
 * **What a hazard merge's map draws** (Co2), pure, over the console map's own styles — the two
 * pins told apart by line, as the boards draw them:
 *
 * - **The lake's shore** as the body, when its read gave it; it is the reach.
 * - **What the map draws now** as the hazard red (`hazardArea`): the kept pin's union while merged,
 *   one area (*On the map now · as one pin*); each pin's own once apart, two (*two pins*); on a past
 *   winter, *as it was shown*.
 * - **Each pin's own drawing** over it: while merged, the kept pin's solid in the bright ink
 *   (`pin`) and the folded pin's dashed in the quiet one (`pinFolded`); once apart, both solid.
 * - **A pin erased since** is not drawn: its legend row says so, dimmed, with no layer.
 * - **The frame**: both drawings with a fifth of their size round them, never under the head maps'
 *   100 m.
 *
 * Nothing here is about the ice (D3): every outline is what a skater drew, or the merge of two, and
 * the red is where a hazard pin is drawn — never what the ice is.
 */

type Outline = GeoJSON.Polygon | GeoJSON.MultiPolygon;
type PinShape = { drawn: Outline | null; shown: Outline | null } | null;

export type MergeMapInput = {
  /** The lake's stored outline, or `null` while it can't be drawn. */
  lake: Outline | null;
  kept: PinShape;
  folded: PinShape;
  /** Merged (this winter), merged on a past winter's record, or apart. */
  mode: 'merged' | 'then' | 'apart';
  /** Whose pins they are, by first name, for the legend. */
  names: { kept: string; folded: string };
  /**
   * Whether each pin is drawn for skaters now (active, shown, not withdrawn): only what is drawn is
   * shaded as *on the map now*. Absent: both are. A past winter shades *as it was shown* regardless.
   */
  shows?: { kept: boolean; folded: boolean };
};

const outline = (
  id: string,
  geometry: Outline,
  style: 'body' | 'hazardArea' | 'pin' | 'pinFolded',
): MapItem => ({
  kind: 'outline',
  id,
  layer: 'outline',
  geometry,
  style,
});

/** The merge's map, or `null` when neither pin has a drawing to frame. */
export function mergeMapScene({
  lake,
  kept,
  folded,
  mode,
  names,
  shows = { kept: true, folded: true },
}: MergeMapInput): InboxMapView | null {
  const keptDrawn = kept?.drawn ?? null;
  const foldedDrawn = folded?.drawn ?? null;
  const [first, ...rest] = [keptDrawn, foldedDrawn].flatMap((g) =>
    g === null ? [] : outlineCoords(g),
  );
  if (first === undefined) return null;
  const frame = growBox(frameBox([first, ...rest], HEAD_MAP_MIN_SPAN_M), HEAD_MAP_GROW);
  const apart = mode === 'apart';
  // Only what skaters see now is shaded: a pin hidden, withdrawn or archived draws nothing (its own
  // drawing stays, as a line, for comparison). A past winter's map is as it was shown.
  const seen = mode === 'then' ? { kept: true, folded: true } : shows;
  const shown = apart
    ? [seen.kept ? (kept?.shown ?? null) : null, seen.folded ? (folded?.shown ?? null) : null]
    : [seen.kept ? (kept?.shown ?? keptDrawn) : null];
  const items: MapItem[] = [
    ...(lake === null ? [] : [outline('lake', lake, 'body')]),
    ...shown.flatMap((g, i) => (g === null ? [] : [outline(`now:${i}`, g, 'hazardArea')])),
    ...(foldedDrawn === null ? [] : [outline('folded', foldedDrawn, apart ? 'pin' : 'pinFolded')]),
    ...(keptDrawn === null ? [] : [outline('kept', keptDrawn, 'pin')]),
  ];
  const legend: InboxLegendRow[] = [
    ...(keptDrawn === null
      ? []
      : [
          {
            label: apart ? W.legendOwn(names.kept) : W.legendKept(names.kept),
            stroke: { kind: 'outline', style: 'pin' },
          } satisfies InboxLegendRow,
        ]),
    ...(folded === null
      ? // The folded pin erased since: named, never drawn.
        [{ label: W.legendErased, stroke: { kind: 'none' } } satisfies InboxLegendRow]
      : foldedDrawn === null
        ? []
        : [
            {
              label: apart ? W.legendOwnAgain(names.folded) : W.legendFolded(names.folded),
              stroke: { kind: 'outline', style: apart ? 'pin' : 'pinFolded' },
            } satisfies InboxLegendRow,
          ]),
    // With the folded pin erased, the area is the kept pin's own: the board names only the two pins.
    ...(folded === null || shown.every((g) => g === null)
      ? []
      : [
          {
            label:
              apart && shown.every((g) => g !== null)
                ? W.legendNowTwo
                : mode === 'then'
                  ? W.legendThen
                  : apart
                    ? W.legendNowOne
                    : W.legendNow,
            stroke: { kind: 'plate', style: 'hazardArea' },
          } satisfies InboxLegendRow,
        ]),
  ];
  const lakeBox = lake === null ? null : boxOf(outlineCoords(lake));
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
