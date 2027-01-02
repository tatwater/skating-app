import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  type BBox,
  type FeedCardData,
  type HazardType,
  hazardsToFeatureCollection,
  type LakePlace,
  type LatLng,
  lakePlace,
  launchesToOffer,
  launchOffTheList,
  orderAccessPutIns,
  type PassableHazard,
  type SectorFrame,
  type SheetLandmark,
  type SilhouetteData,
  type SunTimes,
  sectorFrame,
  silhouetteRings,
  sunTimes,
  unlistedPutIns,
  type WhereBay,
} from '@skating/core';
import { useQuery } from 'convex/react';
import type { FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import { useEffect, useMemo, useRef } from 'react';
import { recordBodyOutline } from '@/lib/bodyOutlines';
import { recordLakeZone } from '@/lib/lakeZones';
import type { MappableSubArea } from '@/lib/waterMap';
import { useSignedInArgs } from '../../../lib/signedInArgs';
import type { HazardStory } from '../panels/panelTime';
import { type PlaceNames, placeNames } from './instrumentFeatures';
import { isLake, type LakeRead, useLakeReads } from './useLakeReads';

/** A known launch or lot, as the picker and the map want it. */
export interface SheetAccessPoint {
  id: string;
  coord: LatLng;
  name: string;
  kind: 'putIn' | 'parking';
}

/** A live hazard on the body, as the tick-through wants it. */
export interface SheetHazard extends PassableHazard {
  createdByUserId?: string;
  label: string;
  /** When it was seen and by how many, and what was last said of it: its own page's words for each. */
  seen?: HazardStory;
  healingState?: 'none' | 'healing_unsafe' | 'disputed';
  provisional?: boolean;
  /** The bay it's in, by name. */
  subAreaName?: string;
}

export interface SheetBody {
  waterBodyId: string;
  /** Its launches, bays, landmarks or hazards are still on their way: an empty list of one says nothing yet. */
  loading?: true;
  /** Its hazards haven't been read, whether or not they will be: an empty list of them is no list. */
  hazardsUnread?: true;
  /** Its outline is, so nothing that hangs on its shape can be said (core `WhereLake`). */
  outlinePending?: true;
  name: string;
  /** The bay they found it by (`SheetReport.bayId`), on the sheet of a report that has one. */
  bayId?: string;
  /** Where it is (`lakePlace`), to tell it from another of its name; absent until known. */
  place?: LakePlace;
  polygon: Polygon | MultiPolygon | null;
  /** The outline for the map, with the wedge apex — `null` until the polygon is known. */
  silhouette: SilhouetteData | null;
  frame: SectorFrame | null;
  bays: (WhereBay & { bbox?: BBox })[];
  /** The body's named landmarks (D202) — the picker's chips, and what a tap near one is named. */
  landmarks: SheetLandmark[];
  /** Its places' names as the map writes them, the bays' too. */
  places?: PlaceNames;
  putIns: SheetAccessPoint[];
  /**
   * Where else people get on: what the lake's map marks from skaters' reports, and a lot at the shore
   * (`unlistedPutIns`). Apart from the launches because none is one: an id here never goes on a report.
   */
  spots?: SheetAccessPoint[];
  /** How many more launches the lake has than `putIns` does (`accessForBody`). */
  leftOut?: number;
  parking: SheetAccessPoint[];
  hazards: SheetHazard[];
  /** What those hazards cover, as the lake's page draws it. */
  hazardShapes?: FeatureCollection;
  /** The body's recent cards — the peer lines' input (§4.4). */
  recentCards: FeedCardData[];
  /** Civil sunrise/sunset at the body for `atMs`, for the end-time row's daylight gate (D192). */
  sunAt: (atMs: number) => SunTimes | null;
  /** The viewer's zone. A desk is not the lake, but it is the zone the author reads times in. */
  timeZone: string;
}

/** What a launch is called on its chip, on the one lake in a thousand with nothing to name it by. */
export const UNNAMED_LAUNCH = 'Launch';

const NO_LAKE: string[] = [];

/** The value it was, for as long as what it says is the same: a query answers with new objects. */
function useSame<T>(value: T): T {
  const held = useRef(value);
  if (held.current !== value && JSON.stringify(held.current) !== JSON.stringify(value))
    held.current = value;
  return held.current;
}

/**
 * Everything one Report panel needs of its body: the outline, the bays, the landmarks, the launches
 * and lots, the live hazards, the recent cards. The web twin of mobile's `useSheetBody` — same shape, from the
 * same queries, minus the offline caches a browser has no equivalent of. A body-less sheet (a Post
 * whose lake has not been picked yet) gets `null`; an id that is no lake's, a lake with nothing on it.
 *
 * `without` is a hazard being drawn again, which is no mark on the lake while it is. `said` is what the
 * report says of where they got on, which settles what it's offered: the launch on it, and the spot on one
 * that's being edited (`unlistedPutIns`).
 */
export function useSheetBody(
  waterBodyId: string | undefined,
  without?: string,
  said: { putInId?: string | undefined; own?: LatLng | undefined } = {},
): SheetBody | null {
  const reads = useLakeReads(waterBodyId === undefined ? NO_LAKE : [waterBodyId]);
  const bodyResult: LakeRead = waterBodyId === undefined ? undefined : reads[waterBodyId];
  const skip = !isLake(bodyResult);
  // The lake's own zone (D478), from its own query: only the sheet subscribes, never a lake page.
  const lakeZone = useQuery(
    api.waterBodies.timeZone,
    skip ? 'skip' : { waterBodyId: waterBodyId as Id<'waterBodies'> },
  );
  // Its towns and counties, the same way.
  const where = useQuery(
    api.waterBodies.placeOf,
    skip ? 'skip' : { waterBodyId: waterBodyId as Id<'waterBodies'> },
  );
  const bays = useQuery(
    api.subAreas.listForBody,
    skip ? 'skip' : { waterBodyId: waterBodyId as Id<'waterBodies'> },
  );
  const access = useQuery(
    api.accessPoints.accessForBody,
    skip ? 'skip' : { waterBodyId: waterBodyId as Id<'waterBodies'> },
  );
  const markers = useQuery(
    api.putIns.listForBody,
    skip ? 'skip' : { waterBodyId: waterBodyId as Id<'waterBodies'> },
  );
  const landmarkRows = useQuery(
    api.landmarks.listForBody,
    skip ? 'skip' : { waterBodyId: waterBodyId as Id<'waterBodies'> },
  );
  const everyHazard = useQuery(
    api.hazards.listForBody,
    skip ? 'skip' : { waterBodyId: waterBodyId as Id<'waterBodies'> },
  );
  const hazardRows = useMemo(
    () => (without === undefined ? everyHazard : everyHazard?.filter((h) => h._id !== without)),
    [everyHazard, without],
  );
  const recent = useQuery(
    api.reports.recentCardsForBodies,
    useSignedInArgs(skip ? 'skip' : { waterBodyIds: [waterBodyId as Id<'waterBodies'>] }),
  );
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const loading =
    bodyResult === undefined ||
    (!skip && [bays, access, markers, landmarkRows, hazardRows].some((read) => read === undefined));

  const outlinePending = bodyResult === undefined;

  const places = useMemo(
    () =>
      placeNames(
        (bays ?? [])
          .filter((b) => !b.removed)
          .map((b) => ({
            _id: b._id,
            waterBodyId: waterBodyId ?? '',
            name: b.name,
            polygon: b.polygon as unknown as MappableSubArea['polygon'],
            centroid: b.centroid,
          })),
        landmarkRows ?? [],
        access?.putIns ?? [],
      ),
    [waterBodyId, bays, landmarkRows, access],
  );
  const hazardShapes = useMemo(
    () => hazardsToFeatureCollection((hazardRows ?? []).filter((h) => h.status === 'active')),
    [hazardRows],
  );
  const body =
    bodyResult && !(bodyResult instanceof Error) && bodyResult.available ? bodyResult.body : null;
  // The lake's shape by itself, so a report landing or a hazard going up isn't a new lake to frame:
  // the map would jump back from wherever it had been moved to.
  const shape = useSame(
    useMemo(
      () => ({
        polygon: (body?.polygon as unknown as Polygon | MultiPolygon | undefined) ?? null,
        interior: (body?.interiorPoint ?? undefined) as LatLng | undefined,
      }),
      [body],
    ),
  );
  const { frame, silhouette } = useMemo(() => {
    const { polygon, interior } = shape;
    const frame = polygon ? sectorFrame(polygon, interior) : null;
    const silhouette: SilhouetteData | null =
      polygon && frame ? { ...silhouetteRings(polygon), origin: frame.origin } : null;
    return { frame, silhouette };
  }, [shape]);
  const { polygon } = shape;
  const own = useSame(said.own);
  const { putInId } = said;
  const spots = useMemo(
    () =>
      access === undefined || markers === undefined
        ? []
        : unlistedPutIns({
            markers,
            putIns: access.putIns,
            parking: access.parking,
            outline: polygon,
            own,
          }).map((spot) => ({ ...spot, kind: 'putIn' as const })),
    [access, markers, polygon, own],
  );
  const result = useMemo<SheetBody | null>(() => {
    if (waterBodyId === undefined) return null;
    const anchor = frame?.origin ?? (body?.centroid as LatLng | undefined);
    const lots = new Set((access?.parking ?? []).map((lot) => lot.id as string));
    const offList = access && launchOffTheList(markers, access.putIns, putInId);
    const hazards: SheetHazard[] = (hazardRows ?? [])
      .filter((h) => h.status === 'active')
      .map((h) => ({
        id: h._id,
        type: h.type as HazardType,
        shape: {
          geometryKind: h.geometryKind,
          geometry: h.geometry as PassableHazard['shape']['geometry'],
          ...(h.radiusMeters !== undefined ? { radiusMeters: h.radiusMeters } : {}),
          ...(h.bufferMeters !== undefined ? { bufferMeters: h.bufferMeters } : {}),
        },
        ...(h.clippedFootprint !== undefined
          ? { clippedFootprint: h.clippedFootprint as PassableHazard['clippedFootprint'] }
          : {}),
        bbox: h.bbox,
        ...(h.createdByUserId !== undefined ? { createdByUserId: h.createdByUserId } : {}),
        label: h.type.replace(/_/g, ' '),
        seen: h,
        ...(h.healingState !== undefined ? { healingState: h.healingState } : {}),
        provisional: h.provisional,
        ...(h.subAreaName !== undefined ? { subAreaName: h.subAreaName } : {}),
      }));
    return {
      waterBodyId,
      ...(loading ? { loading } : {}),
      ...(hazardRows === undefined ? { hazardsUnread: true as const } : {}),
      ...(outlinePending ? { outlinePending } : {}),
      name: body?.name ?? '',
      ...(body !== null && where !== undefined
        ? { place: lakePlace(where.towns, body.states ?? [], where.counties) }
        : {}),
      polygon,
      silhouette,
      frame,
      bays: (bays ?? [])
        .filter((b) => !b.removed)
        .map((b) => ({
          id: b._id,
          name: b.name,
          aliases: b.aliases,
          bbox: b.bbox,
          polygon: b.polygon as unknown as Polygon | MultiPolygon,
        })),
      landmarks: landmarkRows ?? [],
      places,
      // As the lake's page lists them, whatever is said of a launch today: they've been, and got on.
      putIns: [
        ...orderAccessPutIns(launchesToOffer(access?.putIns ?? [], putInId), undefined, lots),
        ...(offList ? [{ id: offList.id, coord: offList.coord, name: offList.called }] : []),
      ].map((p) => ({
        id: p.id,
        coord: p.coord,
        name: p.name ?? UNNAMED_LAUNCH,
        kind: 'putIn' as const,
      })),
      spots,
      leftOut: Math.max(0, (access?.leftOut ?? 0) - (offList ? 1 : 0)),
      parking: (access?.parking ?? []).map((lot) => ({
        id: lot.id,
        coord: lot.coord,
        name: lot.called,
        kind: 'parking' as const,
      })),
      hazards,
      hazardShapes,
      recentCards: recent ?? [],
      sunAt: (atMs) => (anchor ? sunTimes(atMs, anchor.lat, anchor.lng, timeZone) : null),
      timeZone,
    };
  }, [
    waterBodyId,
    loading,
    outlinePending,
    body,
    polygon,
    frame,
    silhouette,
    where,
    bays,
    landmarkRows,
    access,
    markers,
    putInId,
    spots,
    hazardRows,
    recent,
    timeZone,
    places,
    hazardShapes,
  ]);
  // The outline, for the photo pool's location rules (A10-7): recorded the moment it lands.
  useEffect(() => {
    if (waterBodyId !== undefined && polygon !== null) recordBodyOutline(waterBodyId, polygon);
  }, [waterBodyId, polygon]);
  // The lake's own zone, for a photo's zone-less capture time (D478): recorded when it lands.
  useEffect(() => {
    if (waterBodyId !== undefined && lakeZone) recordLakeZone(waterBodyId, lakeZone);
  }, [waterBodyId, lakeZone]);
  return result;
}
