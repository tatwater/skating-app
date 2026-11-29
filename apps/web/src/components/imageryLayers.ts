/**
 * **Where a raster goes in the basemap's stack** — the two facts every imagery layer on a map shares:
 * the anchor a photograph is inserted beneath, and the freeze-up frames' layer-id prefix, which the
 * summer aerial reads to stay under any winter frame.
 *
 * They lived in `useImageryReveal` (the USGS aerial's reveal) and moved here verbatim when B05-2
 * replaced that path with our own archive: the winter passes (`useFreezeUpFrame`, `useFreezeUpSeam`)
 * and the console's summer aerial (`consoleAerialAnchor`) still need them, and the reveal is deleted.
 */

import type * as maplibregl from 'maplibre-gl';

/**
 * The basemap layer the photograph is inserted beneath.
 *
 * **Anchored on `water`, and the first version's anchor was subtly wrong.** It took the first layer
 * whose id started with `roads`, on the reasonable assumption that roads come after water. In the
 * Protomaps order they do not — **`roads_runway` is index 11 and `water` is index 14** — so the
 * photograph was inserted below the basemap's own water fill, and the lake's polygon painted over the
 * imagery exactly inside the shoreline. The symptom was a photograph visible only as a fringe in the
 * buffer ring, which reads as the clip being wrong rather than the z-order.
 *
 * So: find `water`, then the first road layer *after* it. That leaves buildings under the photograph,
 * where a vector footprint drawn on a picture of that building belongs.
 *
 * Every step degrades rather than throws: no road layer after water ⇒ sit directly on top of water;
 * no `water` at all ⇒ the old behavior; no style yet ⇒ append, which is v1's look and not a crash.
 */
export function insertBeforeLayerId(map: maplibregl.Map): string | undefined {
  const layers = map.getStyle()?.layers ?? [];
  const waterIndex = layers.findIndex((layer) => layer.id === 'water');
  if (waterIndex >= 0) {
    const road = layers.slice(waterIndex + 1).find((layer) => layer.id.startsWith('roads'));
    if (road) return road.id;
    return layers[waterIndex + 1]?.id;
  }
  const anyRoad = layers.find((layer) => layer.id.startsWith('roads'));
  if (anyRoad) return anyRoad.id;
  return map.getLayer('water-fill') ? 'water-fill' : undefined;
}

/**
 * The freeze-up rasters' layer-id prefix, and **the reason it is declared here rather than beside
 * the hook that adds them.**
 *
 * The aerial and the freeze-up frames are two rasters over one lake, so their order relative to each
 * other is a fact about the shared stack — not something either hook can decide alone. Keeping the
 * prefix here makes the summer aerial's anchor (`consoleAerialAnchor`; `useImageryReveal`'s
 * `aerialAnchorId` until it goes) and `useFreezeUpFrame`'s `frameAnchorId` read the same string, so
 * the two halves of the contract cannot drift apart. `useFreezeUpFrame` imports
 * `insertBeforeLayerId` from here too, so the dependency stays one-directional.
 */
export const FREEZE_UP_LAYER_PREFIX = 'freeze-up-frame-raster';
