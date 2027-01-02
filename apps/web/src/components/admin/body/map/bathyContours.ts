import { DEPTH_BAND_EDGES_FT, depthBandIndex } from '@skating/core';
import type * as maplibregl from 'maplibre-gl';
import { useEffect, useMemo, useRef } from 'react';

import { isFailed, type Loadable } from '@/components/admin/reads/consoleReads';
import { sayRefusal } from '@/components/admin/said';
import { toast } from '@/components/kit/toast';
import { contourLinesLayer } from '@/components/skater/map/mapLayers';
import {
  contourColorByBand,
  DEPTH_INDEX_INTERVAL_FT,
  type DepthRamp,
} from '@/components/skater/map/mapPalette';
import {
  CONTOUR_EVERY_LAKE_ZOOM,
  CONTOUR_LAYER_ID,
  CONTOUR_MIN_ZOOM,
  CONTOUR_OPACITY,
  CONTOUR_SOURCE_ID,
  CONTOUR_SOURCE_LAYER,
  type ContourFeatureProperties,
  contourBodyKey,
  contourCreditOf,
  contourFilter,
  contourSourceProps,
  contourSourceSpec,
  onContourData,
} from '@/lib/contourMap';
import type { BBoxLike } from '@/lib/mapSurface';
import { type AdminColorToken, adminToken, type BodyMapMode } from './bodyMapPalette';
import { contourAnchor } from './glLayers';
import type { BodyMapScene, MapContours } from './mapDescriptors';

/**
 * **The Body console's Bathy layer** — a body's bathymetric contour lines on the console map, from
 * the **same archive** the skater map draws them from (`VITE_BATHYMETRY_PMTILES_URL`), filtered to
 * the body by the **same key** (`contourBodyKey`), with the **same layer** (`contourLinesLayer`) and
 * the same reading of its tiles (`onContourData`, `contourSourceProps`, `contourCreditOf`). Lines
 * only: the skater map's band fills are opaque and need the water under them repainted to the
 * shallowest band, so on the console they would cover its own water and fight the hazards' dot
 * fields; the lines carry the depth on their own, quietly, under every line the console draws.
 *
 * - **The row** (`withBathy`): no row at all where the deployment has no archive; on offer where
 *   the body has contours on record (`consoleExtras.hasBathymetry`, from the coverage table); else
 *   disabled, as every rack row with nothing to draw is, and saying why on hover and focus.
 * - **Off until switched on**, like every row but the summer aerial's, and reset with the tab or
 *   the body as theirs are. The archive is read only while the switch is on — the layer and its
 *   source are added then and removed with it, so a map that never shows it never asks for it.
 * - **The coverage table and the archive can disagree** — the table's rows date from the first
 *   contour build, and the archive has been rebuilt since — so a body on record can have no lines
 *   in the tiles (or the reverse, which simply has no row on offer). Once the archive's tiles for the
 *   view are all in and none of them carries this body, a toast says *No contour lines in the
 *   current tiles* — the tiles in view, which is all the map knows. A failed read says so too, and
 *   the switch stays on; nothing here takes the map down.
 * - **Decoration, never a claim** (D82, D3): one hue varying in lightness, the skater map's ramp;
 *   nothing here says a word about ice. The credit the tiles carry joins the map's own credits while
 *   lines are drawn, as on the skater map.
 */

/** Every word the Bathy layer says. Checked against D3's list (`d3Words`) in its test. */
export const BATHY_WORDS = {
  /** A disabled row's reason, by why: the coverage read on its way, failed, or no contours. */
  checking: 'Checking for contour lines…',
  unchecked: 'Couldn’t check for contour lines',
  none: 'No contour lines on record for this water',
  emptyTitle: 'No contour lines in the current tiles',
  emptyBody: 'This water is on record as having them, but the tiles in view carry none for it.',
  zoomTitle: 'Zoom in to see the contour lines',
  zoomBody: 'They start a little closer than this view.',
  failedTitle: 'Contour lines couldn’t be loaded',
  failedBody: 'Bathy stays on. Reload the page to try again.',
} as const;

/** The scene item's id: one per scene, never lit. */
export const CONTOURS_ITEM_ID = 'contours';

/** The console's floor for the lines: every map's, which is the archive's own (D781). */
export const CONSOLE_CONTOUR_MIN_ZOOM = CONTOUR_MIN_ZOOM;

/**
 * What the frame knows of the body's contour coverage: `consoleExtras`, on its way (`undefined`),
 * failed, or answered — or `null`, withheld from this viewer's role.
 */
type Coverage = Loadable<{ hasBathymetry: boolean }> | null;

/** The Bathy layer's part of the frame's scene: its item, while offered, and the rack's note. */
export interface BathyScene {
  items: readonly MapContours[];
  notes: NonNullable<BodyMapScene['notes']>;
}

/**
 * **The Bathy row's one rule**, as a scene: with no archive, or coverage withheld from the
 * viewer's role, no row (`notes.bathy: null`); with contours on record, the item that draws them
 * (so the row is on offer, by the rack's own rule); otherwise the row's reason — still checking,
 * the check failed, or none on record.
 */
export function bathyScene(
  archive: string,
  coverage: Coverage,
  body: { _id: string; externalId?: string },
): BathyScene {
  if (archive === '' || coverage === null) return { items: [], notes: { bathy: null } };
  if (isFailed(coverage)) return { items: [], notes: { bathy: BATHY_WORDS.unchecked } };
  if (coverage === undefined) return { items: [], notes: { bathy: BATHY_WORDS.checking } };
  if (!coverage.hasBathymetry) return { items: [], notes: { bathy: BATHY_WORDS.none } };
  const item: MapContours = {
    kind: 'contours',
    id: CONTOURS_ITEM_ID,
    layer: 'bathy',
    archive,
    bodyKey: contourBodyKey(body.externalId, body._id),
  };
  return { items: [item], notes: {} };
}

/** The frame's scene with the Bathy layer's item and note laid in. */
export function withBathy(scene: BodyMapScene, bathy: ReturnType<typeof bathyScene>): BodyMapScene {
  return {
    ...scene,
    items: [...scene.items, ...bathy.items],
    notes: { ...scene.notes, ...bathy.notes },
  };
}

// ── The paint ────────────────────────────────────────────────────────────────────────────────

/** Band `i`'s token for a fill, a contour, or an index contour: the admin surface's depth ramp. */
const depthToken = (i: number, suffix: '' | '-line' | '-index') =>
  `depth-${i}${suffix}` as AdminColorToken;

/**
 * The depth ramp the lines are colored from, in the map's ink mode — the admin surface's own depth
 * tokens (the skater surface's values), resolved as every console layer's paint is.
 */
export function consoleDepthRamp(mode: BodyMapMode): DepthRamp {
  const band = (suffix: '' | '-line' | '-index') =>
    DEPTH_BAND_EDGES_FT.map((_, i) => adminToken(mode, depthToken(i, suffix)));
  return { fills: band(''), lines: band('-line'), indexes: band('-index') };
}

/**
 * One line's stroke on a still, as the GL layer paints it (`contourColorByBand`,
 * `contourWidthByBand`): its band's line token, or the band's index token a touch heavier on a
 * multiple of the index interval.
 */
export function contourStroke(depthFt: number): { token: AdminColorToken; width: number } {
  const band = depthBandIndex(depthFt);
  const index = depthFt > 0 && depthFt % DEPTH_INDEX_INTERVAL_FT === 0;
  return index
    ? { token: depthToken(band, '-index'), width: 1.2 }
    : { token: depthToken(band, '-line'), width: 0.8 };
}

// ── On the live map ──────────────────────────────────────────────────────────────────────────

/** Whether the map shows the whole body, in a real box: the only view whose tiles can say "none". */
function wholeBodyInView(map: maplibregl.Map, bbox: BBoxLike): boolean {
  const box = map.getContainer();
  if (box.clientWidth <= 0 || box.clientHeight <= 0) return false;
  const view = map.getBounds();
  return (
    view.getWest() <= bbox.minLng &&
    view.getEast() >= bbox.maxLng &&
    view.getSouth() <= bbox.minLat &&
    view.getNorth() >= bbox.maxLat
  );
}

/**
 * The Bathy layer on a live console map, while the scene hands one (`drawn.contours`): the source
 * and the layer added for this body, the lines faded in once any are readable, the credit they
 * carry handed to `onCredit` (`null` while none are drawn), and a toast for each thing that would
 * otherwise leave the switch on over an empty map — a view under the lines' floor, a failed read
 * before any line was drawn, or a body the archive's tiles don't carry (judged only with the whole
 * body in view, in a real box, so a stretch of shore the lines don't cross never reads as "none").
 * Every write is to the live map; a map taken down with its style (a theme switch) has nothing to
 * remove, and the new one gets the layer anew.
 */
export function useBathyContours({
  liveMap,
  contours,
  bbox,
  inks,
  onCredit,
}: {
  liveMap: () => maplibregl.Map | null;
  contours: MapContours | null;
  /** The body's box: the view the archive's silence is judged in. */
  bbox: BBoxLike;
  /** The mode the map draws its own inks in: the page's, or the dark map's over the summer aerial. */
  inks: BodyMapMode;
  onCredit: (line: string | null) => void;
}): void {
  const ramp = useMemo(() => consoleDepthRamp(inks), [inks]);
  const rampRef = useRef(ramp);
  rampRef.current = ramp;
  const onCreditRef = useRef(onCredit);
  onCreditRef.current = onCredit;
  const bboxRef = useRef(bbox);
  bboxRef.current = bbox;
  const archive = contours?.archive ?? null;
  const bodyKey = contours?.bodyKey ?? null;

  useEffect(() => {
    const map = liveMap();
    if (!map || archive === null || bodyKey === null) return;
    const filter = contourFilter(bodyKey);
    if (!map.getSource(CONTOUR_SOURCE_ID)) {
      map.addSource(CONTOUR_SOURCE_ID, contourSourceSpec(archive));
    }
    if (!map.getLayer(CONTOUR_LAYER_ID)) {
      map.addLayer(
        contourLinesLayer(rampRef.current, {
          filter,
          minzoom: CONSOLE_CONTOUR_MIN_ZOOM,
          visible: true,
        }),
        contourAnchor(map.getLayersOrder()),
      );
    }
    let drawn = false;
    // A tile of the archive has arrived: until one has, "loaded" can mean only that none was asked.
    let tiled = false;
    let failed = false;
    let saidEmpty = false;
    let saidZoom = false;
    let credit: string | null = null;
    const read = (e?: maplibregl.MapSourceDataEvent) => {
      if (e?.tile !== undefined) tiled = true;
      const lines = contourSourceProps<Partial<ContourFeatureProperties>>(
        map,
        CONTOUR_SOURCE_LAYER,
        filter,
      );
      if (lines.length > 0) {
        if (!drawn) {
          drawn = true;
          // Faded in once readable (A06b: popping in reads as a bug).
          map.setPaintProperty(CONTOUR_LAYER_ID, 'line-opacity', CONTOUR_OPACITY);
        }
        const next = contourCreditOf(lines);
        if (next !== credit) {
          credit = next;
          onCreditRef.current(next);
        }
        return;
      }
      if (drawn || failed || saidEmpty || !tiled) return;
      // Under the floor no tile is asked for, so the archive's silence there says nothing.
      if (map.getZoom() < CONSOLE_CONTOUR_MIN_ZOOM || !map.isSourceLoaded(CONTOUR_SOURCE_ID))
        return;
      // Out here only the lakes that open this wide are in the tiles, so silence is about the zoom.
      if (map.getZoom() < CONTOUR_EVERY_LAKE_ZOOM) {
        sayZoom();
        return;
      }
      if (!wholeBodyInView(map, bboxRef.current)) return;
      saidEmpty = true;
      toast({
        id: `bathy-empty:${bodyKey}`,
        title: BATHY_WORDS.emptyTitle,
        description: BATHY_WORDS.emptyBody,
      });
    };
    // Nothing is drawn: said once, so the switch is never on over nothing unsaid.
    const sayZoom = () => {
      if (saidZoom) return;
      const box = map.getContainer();
      if (box.clientWidth <= 0 || box.clientHeight <= 0) return;
      saidZoom = true;
      toast({
        id: `bathy-zoom:${bodyKey}`,
        title: BATHY_WORDS.zoomTitle,
        description: BATHY_WORDS.zoomBody,
      });
    };
    // Under the floor no tile is asked for, so there's none to wait for.
    const underFloor = () => {
      if (!drawn && map.getZoom() < CONSOLE_CONTOUR_MIN_ZOOM) sayZoom();
    };
    // A source's failure reaches the map's `error` with the source's id (its header, a tile). Once
    // lines are drawn, a tile that didn't come leaves them standing: nothing to say over them.
    const onError = (e: maplibregl.ErrorEvent) => {
      if ((e as { sourceId?: string }).sourceId !== CONTOUR_SOURCE_ID || failed || drawn) return;
      failed = true;
      // A failed read is said as a refusal is (D268): its own toast, held until dismissed.
      sayRefusal({
        id: `bathy-failed:${bodyKey}`,
        title: BATHY_WORDS.failedTitle,
        description: BATHY_WORDS.failedBody,
      });
    };
    map.on('error', onError);
    map.on('moveend', underFloor);
    const stop = onContourData(map, read);
    underFloor();
    return () => {
      stop();
      map.off('error', onError);
      map.off('moveend', underFloor);
      onCreditRef.current(null);
      // A map taken down with its style (a theme switch, the page left) has nothing to remove.
      if (liveMap() !== map) return;
      if (map.getLayer(CONTOUR_LAYER_ID)) map.removeLayer(CONTOUR_LAYER_ID);
      if (map.getSource(CONTOUR_SOURCE_ID)) map.removeSource(CONTOUR_SOURCE_ID);
    };
  }, [liveMap, archive, bodyKey]);

  // The ink mode repaints in place (the summer aerial switched), as every console layer does.
  useEffect(() => {
    const map = liveMap();
    if (!map?.getLayer(CONTOUR_LAYER_ID)) return;
    map.setPaintProperty(CONTOUR_LAYER_ID, 'line-color', contourColorByBand(ramp) as never);
  }, [ramp, liveMap]);
}
