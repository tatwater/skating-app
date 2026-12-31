/**
 * **Where someone went through** (D503), as the report sheet holds it. The spot is an ordinary pin
 * that remembers a person went in there, so all this keeps is the point, the key its pin is filed
 * under, and the pin once it's on the map.
 *
 * It rides on the sheet's own Report, so a reload brings it back with the words, and every road to
 * the map goes through one keyed `hazards.create`: *Put it on the map now*, *Post* and *Save
 * changes* all file the same key, and the server answers a second one with the pin it has. A spot is
 * never drawn twice, whatever failed in between.
 */

import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  accidentPinType,
  HAZARD_DEFAULT_RADIUS_M,
  type HazardShape,
  type LatLng,
  limitRefusalIn,
  type PostSheet,
  pointRadiusShape,
  reportEndMs,
  type SheetReport,
} from '@skating/core';
import type { ConvexReactClient } from 'convex/react';
import { ConvexError } from 'convex/values';

export interface AccidentSpot {
  coord: LatLng;
  /** The pin's `idempotencyKey`, minted with the spot. */
  key: string;
  /** The pin, once it's on the map. */
  hazardId?: string;
}

/** The core Report with the web sheet's own spot beside it; the store keeps fields it doesn't know. */
type WithSpot = SheetReport & { accidentSpot?: AccidentSpot };

/** Pins filed in this tab before the sheet could be told (it takes no change while a Post is out). */
const filed = new Map<string, string>();

export function spotOf(report: SheetReport): AccidentSpot | undefined {
  const spot = (report as WithSpot).accidentSpot;
  if (spot === undefined || spot.hazardId !== undefined) return spot;
  const hazardId = filed.get(spot.key);
  return hazardId === undefined ? spot : { ...spot, hazardId };
}

export function withSpot(report: SheetReport, spot: AccidentSpot | undefined): SheetReport {
  const { accidentSpot: _was, ...rest } = report as WithSpot;
  return spot === undefined ? rest : ({ ...rest, accidentSpot: spot } as WithSpot);
}

/** Tap the spot: a new one, or the same one moved. One that's on the map is moved there (`MoveSpotSheet`). */
export function placeSpot(report: SheetReport, coord: LatLng, mint: () => string): SheetReport {
  const spot = spotOf(report);
  if (spot?.hazardId !== undefined) return report;
  return withSpot(report, { coord, key: spot?.key ?? mint() });
}

/** A spot that's on the map was moved there (`hazardReshape`): this is where it is now. */
export function withMovedSpot(report: SheetReport, coord: LatLng): SheetReport {
  const spot = spotOf(report);
  return spot === undefined ? report : withSpot(report, { ...spot, coord });
}

/** The section is gone: a spot nobody has seen goes with it, and one on the map stays known. */
export function dropUnsentSpot(report: SheetReport): SheetReport {
  const spot = spotOf(report);
  return spot === undefined || spot.hazardId !== undefined ? report : withSpot(report, undefined);
}

/**
 * The keys of spots not known to be on the map. The server is asked about them (`hazards.filedUnder`): one
 * may be there, sent before a reload or with its answer lost.
 */
export function unfiledKeys(post: Pick<PostSheet, 'reports'>): string[] {
  return post.reports.flatMap((r) => {
    const spot = spotOf(r);
    return spot !== undefined && spot.hazardId === undefined ? [spot.key] : [];
  });
}

/** What the server says is on the map already: known here from now on, as a send's own answer is. */
export function noteFiled(pins: readonly { idempotencyKey: string; hazardId: string }[]): void {
  for (const { idempotencyKey, hazardId } of pins) filed.set(idempotencyKey, hazardId);
}

/** Write onto the sheet the pins filed while it could take no change. The same sheet when none were. */
export function withFiledSpots(post: PostSheet): PostSheet {
  let changed = false;
  const reports = post.reports.map((r) => {
    const spot = spotOf(r);
    if (spot?.hazardId === undefined || (r as WithSpot).accidentSpot?.hazardId !== undefined)
      return r;
    changed = true;
    return withSpot(r, spot);
  });
  return changed ? { ...post, reports } : post;
}

/** The spot as a storable shape: a circle of its type's usual size, as the hazard form starts one. */
export function spotShape(report: SheetReport, coord: LatLng): HazardShape {
  const type = accidentPinType(report.sheet.scalars.accident);
  return pointRadiusShape(coord, HAZARD_DEFAULT_RADIUS_M[type]);
}

/** When someone went in: when they said, else when they got off, else now. */
export function spotTime(report: SheetReport, now: number): number {
  return report.sheet.scalars.accident?.at ?? reportEndMs(report) ?? now;
}

/** Put one Report's spot on the map and answer its pin. Throws what the server refused it with. */
export async function fileSpot(
  convex: Pick<ConvexReactClient, 'mutation'>,
  report: SheetReport,
  now: number,
): Promise<string> {
  const spot = spotOf(report);
  if (spot === undefined) throw new Error('No spot to put on the map');
  if (spot.hazardId !== undefined) return spot.hazardId;
  const shape = spotShape(report, spot.coord);
  // Seen when they went in, as the phone sends it: a report edited weeks on isn't a pin found today,
  // and the server drops a mark much older than its pin.
  const at = spotTime(report, now);
  const hazardId = String(
    await convex.mutation(api.hazards.create, {
      waterBodyId: report.sheet.waterBodyId as Id<'waterBodies'>,
      idempotencyKey: spot.key,
      type: accidentPinType(report.sheet.scalars.accident),
      geometryKind: shape.geometryKind,
      geometry: shape.geometry,
      ...(shape.radiusMeters !== undefined ? { radiusMeters: shape.radiusMeters } : {}),
      capturedAt: at,
      wentThroughAt: at,
    }),
  );
  filed.set(spot.key, hazardId);
  return hazardId;
}

/**
 * The same, on the way out with the report. A spot the server says no to never holds the story back:
 * it answers `null` and the sheet says so. A dropped connection or a failure inside the server
 * throws, since the report that follows would meet it too and both are tried again together.
 */
export async function fileSpotWithReport(
  convex: Pick<ConvexReactClient, 'mutation'>,
  report: SheetReport,
  now: number,
): Promise<string | null> {
  try {
    return await fileSpot(convex, report, now);
  } catch (error) {
    if (limitRefusalIn(error) !== null) return null;
    if (error instanceof ConvexError) return null;
    throw error;
  }
}

/** Does this Report have a spot to go out with it? Only while someone went through is still on it. */
export function hasSpotToSend(report: SheetReport): boolean {
  return report.sheet.scalars.accident !== undefined && spotOf(report) !== undefined;
}
