import { useNetInfo } from '@react-native-community/netinfo';
import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  type FeedCardData,
  type HazardType,
  type LatLng,
  launchesToOffer,
  launchOffTheList,
  type PassableHazard,
  type SectorFrame,
  type SheetLandmark,
  type SheetReport,
  type SilhouetteData,
  type SunTimes,
  sectorFrame,
  silhouetteRings,
  sunTimes,
  unlistedPutIns,
  type WhereBay,
} from '@skating/core';
import { useQuery } from 'convex/react';
import type { MultiPolygon, Polygon } from 'geojson';
import { useEffect, useMemo, useState } from 'react';
import { cacheBodyTimeZone, cachedBodyPolygon, cachedBodyTimeZone } from '../../lib/bodyCache';
import { loadCachedReportsForBody } from '../../lib/reportCache';
import { useSignedInArgs } from '../../lib/signedInArgs';

/** A known launch or lot, as the picker and the map want it. */
export interface SheetAccessPoint {
  id: string;
  coord: LatLng;
  name: string;
  kind: 'putIn' | 'parking';
}

/** A live hazard on the body, as the tick-through and the passed-hazards pass want it. */
export interface SheetHazard extends PassableHazard {
  createdByUserId?: string;
  label: string;
}

export interface SheetBody {
  waterBodyId: string;
  name: string;
  polygon: Polygon | MultiPolygon | null;
  /** The outline for the mini-map, with the wedge apex — `null` until the polygon is known. */
  silhouette: SilhouetteData | null;
  frame: SectorFrame | null;
  /** Nobody can say yet how long the lake is, and it's still likely to come. */
  outlinePending?: true;
  bays: WhereBay[];
  /**
   * The body's named landmarks (D202) — the picker's chips, and what a tap near one is named. Live
   * like the bays: offline, the picker offers none and a tap stays a bare point.
   */
  landmarks: SheetLandmark[];
  putIns: SheetAccessPoint[];
  /**
   * Where else people get on: what the lake's map marks from skaters' reports, and a lot at the shore
   * (`unlistedPutIns`). Apart from the launches because none is one: an id here never goes on a report.
   */
  spots: SheetAccessPoint[];
  /** How many more launches the lake has than `putIns` does (`accessForBody`). */
  leftOut: number;
  parking: SheetAccessPoint[];
  hazards: SheetHazard[];
  /** Its hazards haven't been read, as with no signal: an empty list of them is no list. */
  hazardsUnread?: true;
  /** The body's recent cards — the peer lines' input (§4.4). The offline cache when the query is not back. */
  recentCards: FeedCardData[];
  /** Civil sunrise/sunset at the body for `atMs`, for the end-time row's daylight gate (D192). */
  sunAt: (atMs: number) => SunTimes | null;
  /** The device's zone — the body's own for any lake a skater is standing on. */
  timeZone: string;
  /**
   * The lake's own IANA zone, from `waterBodies.timeZone` else the phone's cache of it, or `null` while
   * neither knows it: what a photo's zone-less capture time is read in to place it (D478), never
   * the phone's own zone.
   */
  lakeTimeZone: string | null;
}

/** How long a lake's outline is waited for before the sheet goes on without it, ms: a phone that says it has
 * signal on the ice often has none that gets through. */
const OUTLINE_WAIT_MS = 5_000;

/** Whether `on` has been true of this lake for less than that. */
function useStillWaiting(on: boolean, waterBodyId: string | undefined): boolean {
  const [over, setOver] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another lake is another wait.
  useEffect(() => {
    setOver(false);
    if (!on) return;
    const timer = setTimeout(() => setOver(true), OUTLINE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [on, waterBodyId]);
  return on && !over;
}

/**
 * Everything one Report sheet needs of its body, from the queries the drawer already makes, with
 * the offline cache underneath: the outline (`waterBodies.get`, else the body cache the drawer
 * fills on every view), the bays, the launches and lots, the live hazards, the recent cards. A
 * body-less sheet (a capture the cache could not name) gets `null`.
 *
 * On an edit the spot its author placed is marked on the lake's map by now, and to them it's no launch with a
 * name (`placedAt`).
 */
export function useSheetBody(report: SheetReport | undefined): SheetBody | null {
  const { waterBodyId, scalars } = report?.sheet ?? {};
  const putInId = scalars?.putInId;
  const own = report?.placedAt;
  const skip = waterBodyId === undefined;
  const bodyResult = useQuery(
    api.waterBodies.get,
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
  const hazardRows = useQuery(
    api.hazards.listForBody,
    skip ? 'skip' : { waterBodyId: waterBodyId as Id<'waterBodies'> },
  );
  const recent = useQuery(
    api.reports.recentCardsForBodies,
    useSignedInArgs(skip ? 'skip' : { waterBodyIds: [waterBodyId as Id<'waterBodies'>] }),
  );
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  // The lake's own zone (D478), from its own query: only the sheet subscribes, never a lake page.
  const liveZone =
    useQuery(
      api.waterBodies.timeZone,
      skip ? 'skip' : { waterBodyId: waterBodyId as Id<'waterBodies'> },
    ) ?? null;
  // Remembered for a sheet opened later with no signal.
  useEffect(() => {
    if (waterBodyId !== undefined && liveZone !== null) cacheBodyTimeZone(waterBodyId, liveZone);
  }, [waterBodyId, liveZone]);

  const offline = useNetInfo().isConnected === false;
  const waiting = useStillWaiting(
    !skip && bodyResult === undefined && !offline && cachedBodyPolygon(waterBodyId) === null,
    waterBodyId,
  );

  // By itself, since it measures every lot against the whole outline: on a big lake the hazards, the cards and
  // the clock arriving mustn't each ask for it again.
  const spots = useMemo(() => {
    if (waterBodyId === undefined || access === undefined || markers === undefined) return [];
    const body = bodyResult?.available ? bodyResult.body : null;
    return unlistedPutIns({
      markers,
      putIns: access.putIns,
      parking: access.parking,
      outline:
        (body?.polygon as unknown as Polygon | MultiPolygon | undefined) ??
        cachedBodyPolygon(waterBodyId),
      own,
    }).map((spot) => ({ ...spot, kind: 'putIn' as const }));
  }, [waterBodyId, bodyResult, access, markers, own]);

  return useMemo(() => {
    if (waterBodyId === undefined) return null;
    const body = bodyResult?.available ? bodyResult.body : null;
    const polygon =
      (body?.polygon as unknown as Polygon | MultiPolygon | undefined) ??
      cachedBodyPolygon(waterBodyId);
    const interior = (body?.interiorPoint ?? undefined) as LatLng | undefined;
    const frame = polygon ? sectorFrame(polygon, interior) : null;
    const silhouette: SilhouetteData | null =
      polygon && frame
        ? {
            ...silhouetteRings(polygon),
            origin: frame.origin,
          }
        : null;
    const anchor = frame?.origin ?? (body?.centroid as LatLng | undefined);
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
      }));
    return {
      waterBodyId,
      name: body?.name ?? '',
      polygon: polygon ?? null,
      silhouette,
      frame,
      ...(waiting && !polygon ? { outlinePending: true as const } : {}),
      bays: (bays ?? [])
        .filter((b) => !b.removed)
        .map((b) => ({
          id: b._id,
          name: b.name,
          aliases: b.aliases,
          polygon: b.polygon as unknown as Polygon | MultiPolygon,
        })),
      landmarks: landmarkRows ?? [],
      putIns: [
        ...launchesToOffer(access?.putIns ?? [], putInId),
        ...(offList ? [{ id: offList.id, coord: offList.coord, name: offList.called }] : []),
      ].map((p) => ({
        id: p.id,
        coord: p.coord,
        name: p.name ?? 'Launch',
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
      ...(hazardRows === undefined ? { hazardsUnread: true as const } : {}),
      recentCards: recent ?? loadCachedReportsForBody(waterBodyId),
      sunAt: (atMs) => (anchor ? sunTimes(atMs, anchor.lat, anchor.lng, timeZone) : null),
      timeZone,
      lakeTimeZone: liveZone ?? cachedBodyTimeZone(waterBodyId),
    };
  }, [
    waiting,
    waterBodyId,
    bodyResult,
    bays,
    landmarkRows,
    access,
    markers,
    putInId,
    spots,
    hazardRows,
    recent,
    timeZone,
    liveZone,
  ]);
}
