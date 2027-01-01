import type { BBox } from '@skating/core';

import { boundsForBody } from '@/lib/waterMap';

import type { MapFit, MapOverlay } from '../map/mapSpec';

/**
 * What a card's map frames on a phone (row 9), where the card's sheet covers the foot of the map.
 *
 * Beside a column the lake keeps its own fit key, so opening a card from the lake never frames it
 * again (board 2.1). Over a sheet that would leave the thing just opened under the sheet, or off
 * wherever the skater had panned to: so each card frames its own subject, once, under its own key,
 * and `SkaterMap` puts it in the part of the map that shows (`fitPaddingFor`).
 *
 * A report does that beside a column too, where it's about a small part of its lake (`partOfLake`): a big lake
 * framed whole hid the track and the readings under its put-ins.
 */

/** The least a frame spans, degrees of latitude: about half a mile, so one pin isn't a blank zoom. */
const LEAST_SPAN = 0.008;

/** The least that counts as near a lake, degrees: a pond's road and its lot are. */
const LEAST_REACH = 0.02;

/**
 * As far from a lake as something can be and still belong on a map of it: the lake's own length away. A photo
 * taken at home, or a track that began there, would leave the lake a speck.
 */
export function reachOf(lake: BBox): BBox {
  const far = Math.max(lake.maxLat - lake.minLat, lake.maxLng - lake.minLng, LEAST_REACH);
  return {
    minLat: lake.minLat - far,
    maxLat: lake.maxLat + far,
    minLng: lake.minLng - far,
    maxLng: lake.maxLng + far,
  };
}

export const isWithin = (box: BBox, { lng, lat }: { lng: number; lat: number }): boolean =>
  lng >= box.minLng && lng <= box.maxLng && lat >= box.minLat && lat <= box.maxLat;

/**
 * The box around everything the overlays draw near `lake`; `null` when they draw nothing there. With no lake to go
 * by, everything.
 */
export function overlaysBox(
  lake: BBox | null | undefined,
  ...overlays: readonly (MapOverlay | null)[]
): BBox | null {
  const reach = lake ? reachOf(lake) : null;
  let box: BBox | null = null;
  const add = ([lng, lat]: readonly number[]) => {
    if (lng === undefined || lat === undefined) return;
    if (reach !== null && !isWithin(reach, { lng, lat })) return;
    box =
      box === null
        ? { minLng: lng, maxLng: lng, minLat: lat, maxLat: lat }
        : {
            minLng: Math.min(box.minLng, lng),
            maxLng: Math.max(box.maxLng, lng),
            minLat: Math.min(box.minLat, lat),
            maxLat: Math.max(box.maxLat, lat),
          };
  };
  for (const overlay of overlays) {
    for (const { geometry } of overlay?.data.features ?? []) {
      if (geometry.type === 'Point') add(geometry.coordinates);
      else if (geometry.type === 'LineString') geometry.coordinates.forEach(add);
    }
  }
  return box;
}

function atLeast(box: BBox, span: number): BBox {
  const lat = Math.max(0, span - (box.maxLat - box.minLat)) / 2;
  const lng = Math.max(0, span - (box.maxLng - box.minLng)) / 2;
  return {
    minLat: box.minLat - lat,
    maxLat: box.maxLat + lat,
    minLng: box.minLng - lng,
    maxLng: box.maxLng + lng,
  };
}

/** Frames a box under a card's own key, once. */
export function cardFit(cardKey: string, box: BBox | null | undefined): MapFit | undefined {
  if (!box) return undefined;
  return {
    kind: 'bounds',
    key: `card:${cardKey}`,
    bounds: boundsForBody(atLeast(box, LEAST_SPAN)),
  };
}

/**
 * A hazard's frame. Pressed on the map or on its lake's list, the skater is already at the zoom they
 * chose: the mark moves to the middle of what shows, and nothing else changes. From anywhere else
 * (a link, a notification) the whole lake is framed with the mark on it.
 */
export function hazardCardFit(
  cardKey: string,
  hazard: BBox | null | undefined,
  body: BBox | null | undefined,
  fromMap: boolean,
): MapFit | undefined {
  if (!hazard) return cardFit(cardKey, body);
  if (fromMap || !body) {
    return {
      kind: 'point',
      key: `card:${cardKey}`,
      lng: (hazard.minLng + hazard.maxLng) / 2,
      lat: (hazard.minLat + hazard.maxLat) / 2,
    };
  }
  return cardFit(cardKey, body);
}
