/**
 * **Places to get on that the lake has no launch for** (D745): what a report offers beside the launches.
 *
 * The lake's map marks a spot where skaters' reports say they got on, and a report's own list left it out:
 * the map showed four put-ins and the question named two of them. And a lot right at the shore is where
 * people get on whether or not anyone has mapped a launch there. Neither is a launch, so neither has an id a
 * report could carry: choosing one places the spot, as a press on the shore would.
 */

import type { MultiPolygon, Polygon } from 'geojson';
import { distanceToShorelineMeters, haversineMeters, type LatLng } from './geometry';
import { ONE_LOT } from './launchNames';
import { putInOnShore } from './pinPlacement';
import { DEFAULT_PUTIN_MERGE_METERS } from './putIn';

/**
 * How near the water a lot is to be at the shore. A lot is stored by its middle, so one whose edge is the
 * bank measures tens of meters off. Well inside what counts as no walk at all (`DRIVE_UP_MAX_M`).
 */
export const LOT_AT_SHORE_M = 100;

export interface UnlistedPutIn {
  /** Only to tell them apart on the sheet. It names no row, so it's never a `putInId`. */
  id: string;
  coord: LatLng;
  name: string;
}

const UNLISTED = 'unlisted:';

/** Is this one of these, and not a launch the lake has? */
export const isUnlistedPutIn = (id: string): boolean => id.startsWith(UNLISTED);

/** It was placed from one of these, and the server keeps a spot on the shore where it is. */
const SAME_SPOT_M = 2;

/** "Parking lot" and "North side parking" after another word. A bay or a town keeps its capital. */
const midSentence = (called: string): string =>
  called.replace(/^(?:Parking|(?:North|South)(?:east|west)?|East|West)(?= lot\b| side )/, (word) =>
    word.toLowerCase(),
  );

/** The shore by a lot. One told from another by a place says "by" already. */
const beside = (called: string, named: boolean): string =>
  called.includes(', by ') ? called : `By ${named ? called : `the ${midSentence(called)}`}`;

/** The one standing where a report's spot is, so it reads as chosen. */
export function unlistedAt<P extends { coord: LatLng }>(
  spots: readonly P[],
  point: LatLng | undefined,
): P | undefined {
  return point === undefined
    ? undefined
    : spots.find((spot) => haversineMeters(spot.coord, point) <= SAME_SPOT_M);
}

export function unlistedPutIns({
  markers,
  putIns,
  parking,
  outline,
  own,
}: {
  /** What the map marks (`putIns.listForBody`). Only its spots from reports are read. */
  markers: readonly {
    cluster?: true | undefined;
    coord: LatLng;
    called?: string | undefined;
    reportCount?: number | undefined;
  }[];
  /** The launches the lake has. */
  putIns: readonly { coord: LatLng; parkingAreaId?: string | undefined }[];
  /** `shoreOffered: false` is the server's word that a launch there is off the list for a reason. */
  parking: readonly {
    id: string;
    coord: LatLng;
    name?: string | undefined;
    /** What it's called beside the others (`parkingNames`). */
    called?: string | undefined;
    shoreOffered?: false | undefined;
  }[];
  outline: Polygon | MultiPolygon | null;
  /**
   * Where a report that's being edited said they got on when it was opened (`placedAt`). A spot marked from that report alone is their own, and
   * to them it's no launch with a name: it's the spot they placed.
   */
  own?: LatLng | undefined;
}): UnlistedPutIn[] {
  const near = (coord: LatLng, others: readonly { coord: LatLng }[]) =>
    others.some((other) => haversineMeters(coord, other.coord) <= DEFAULT_PUTIN_MERGE_METERS);
  const theirs = (coord: LatLng) => own !== undefined && haversineMeters(coord, own) <= SAME_SPOT_M;
  const fromReports = markers.flatMap(({ cluster, coord, called, reportCount }) =>
    cluster !== true || (reportCount === 1 && theirs(coord))
      ? []
      : // As the map calls it.
        [{ id: `${UNLISTED}${coord.lat},${coord.lng}`, coord, name: called ?? 'Put-in' }],
  );
  if (outline === null) return fromReports;
  const served = new Set(putIns.map((p) => p.parkingAreaId));
  const spots = [...fromReports];
  // Two lots side by side are one place to get on, called by the one with a name.
  const named = parking.filter((lot) => lot.name?.trim());
  const unnamed = parking.filter((lot) => !lot.name?.trim());
  for (const lot of [...named, ...unnamed]) {
    if (lot.shoreOffered === false || served.has(lot.id)) continue;
    if (distanceToShorelineMeters(lot.coord, outline) > LOT_AT_SHORE_M) continue;
    const coord = putInOnShore(lot.coord, outline);
    if (coord === null || near(coord, putIns) || near(coord, spots)) continue;
    const called = lot.called ?? lot.name?.trim() ?? ONE_LOT;
    spots.push({
      id: `${UNLISTED}${lot.id}`,
      coord,
      name: beside(called, Boolean(lot.name?.trim())),
    });
  }
  return spots;
}
