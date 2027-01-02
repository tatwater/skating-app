import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  approachesToFeatureCollection,
  type BBox,
  hasWeatherFilter,
  isRegionOffscreen,
  landmarkLabelFeatures,
  type MapRow,
  mapFilters,
  resolvePutInName,
  SUB_AREA_MIN_RENDER_ZOOM,
  trackLayerClock,
  trackMarks,
  tracksCreditLine,
  viewerDriveTime,
  waterOutsideBay,
  weatherDimmedBodyIds,
  withUsableRadius,
} from '@skating/core';
import { useQuery } from 'convex/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFeedFilters } from '@/lib/feedFiltersStore';
import { bodyFeaturesToFeatureCollection, hazardsToFeatureCollection } from '@/lib/hazardMap';
import { useMapTiles } from '@/lib/mapTileSubscriptions';
import { useOutlines } from '@/lib/outlineCache';
import { useUnits } from '@/lib/units';
import { mapRowsToFeatureCollection } from '@/lib/waterMap';
import { useSignedInArgs } from '../../../lib/signedInArgs';
import { agedCams, camsClock } from '../cams/useLakeCams';
import { hasPutInCard } from '../lake/access/putInAsked';
import { type PlacedCam, placedCams } from './camMarks';
import type { PutInMarkModel } from './MapMarksLayer';
import {
  bayFeatures,
  bountyCountsByBody,
  buildLakeLabels,
  hazardMarksFrom,
  labelAnchor,
  labelCountIds,
  mergeHazards,
  reportCountsByBody,
  withBayAngles,
  withWalkLabels,
} from './mapDerive';
import { EMPTY_FEATURES } from './mapLayers';
import { askedBay, type MapSpec } from './mapSpec';

/**
 * Every read the map makes, and what it derives from them. **Every read is skipped while the pane
 * is hidden**, so a page with no map (Settings, a profile) holds no map subscriptions; and the
 * viewport reads are skipped once the region is off screen, where they can't find anything (D49, A01).
 *
 * The lakes come from the map's tiles (`useMapTiles`: one shared subscription per tile, B01-3x,
 * D381) and the viewer's favorites (`waterBodyFavorites.mapRowsForUser`, pinned at every zoom); their
 * outlines from the device's cache (`useOutlines`: fetched once per `(id, stamp, lod)`, D382).
 *
 * The per-lake reads (put-ins, places, hazards, features, tracks) follow the spec's focus — never
 * the viewport — which is what keeps them off the read path that's been fixed for cost twice.
 */

export interface ViewportQuery {
  viewport: BBox;
  zoom: number;
}

const NO_IDS: ReadonlySet<string> = new Set();
const NO_ROWS: readonly MapRow[] = [];

/** The last defined value, so a re-keyed subscription doesn't blink the map between pans. */
function useRetained<T>(value: T | undefined, reset: boolean): T | undefined {
  const [held, setHeld] = useState<T | undefined>(value);
  useEffect(() => {
    if (reset) setHeld(undefined);
    else if (value !== undefined) setHeld(value);
  }, [value, reset]);
  return reset ? undefined : (value ?? held);
}

export function useSkaterMapData({
  query,
  spec,
  now,
}: {
  query: ViewportQuery | null;
  spec: MapSpec;
  now: number;
}) {
  const visible = spec.visible;
  const focusId = (spec.focus?.bodyId ?? null) as Id<'waterBodies'> | null;
  const offscreen = query ? isRegionOffscreen(query.viewport) : false;
  const viewportArgs = visible && query && !offscreen ? query : 'skip';

  const selfFlagged = useQuery(api.contentFlags.myAccessFlags, visible ? {} : 'skip');
  // The favorites as map rows: the star, the weather-dim exemption, and pinned at every zoom (D49).
  const favorites = useQuery(api.waterBodyFavorites.mapRowsForUser, visible ? {} : 'skip');
  const favoriteKey = favorites?.map((f) => f.id).join(',') ?? '';
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on content, not identity.
  const favoriteIds = useMemo(
    () => new Set<string>((favorites ?? []).map((f) => f.id)),
    [favoriteKey],
  );

  const tiles = useMapTiles(query, viewportArgs !== 'skip', favorites);
  const { rows, lod } = tiles;
  const outlineOf = useOutlines(tiles.outlineRows, lod, tiles.tileOf);
  // The rows as the weather dim reads a body: its anchor is the weather sample's point.
  const dimmable = useMemo(
    () => rows?.map((row) => ({ _id: row.id, interiorPoint: row.anchor, centroid: row.centroid })),
    [rows],
  );

  // The weather discovery dim (A06h / D166): the same saved filters the feed uses.
  const { value: feedFilters } = useFeedFilters();
  const discoveryKey = JSON.stringify(mapFilters(feedFilters));
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on content.
  const discovery = useMemo(() => mapFilters(feedFilters), [discoveryKey]);
  const weatherOn = visible && hasWeatherFilter(discovery);
  const matchedCells = useQuery(
    api.weatherDiscovery.matchedCells,
    weatherOn ? { filters: discovery } : 'skip',
  );
  const viewer = useQuery(api.profiles.current, weatherOn ? {} : 'skip');
  const weatherDimmed = useMemo(() => {
    if (!weatherOn || !dimmable) return NO_IDS;
    // The server's one rule (`viewerDriveTime`): the travel base while it's in force, else home,
    // and polygons only for the origin they were drawn from — so the map dims what the feed shows.
    const { bands, origin } = viewerDriveTime(viewer, Date.now());
    return weatherDimmedBodyIds(dimmable, withUsableRadius(discovery, origin), matchedCells, {
      bands,
      home: origin,
      favorites: favoriteIds,
    });
  }, [weatherOn, dimmable, discovery, matchedCells, viewer, favoriteIds]);

  const selfFlaggedKey = (selfFlagged ?? []).join(',');
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on content.
  const selfFlaggedIds = useMemo(() => new Set<string>(selfFlagged ?? []), [selfFlaggedKey]);
  const dimmedIds = useMemo(
    () => new Set<string>([...weatherDimmed, ...selfFlaggedIds]),
    [weatherDimmed, selfFlaggedIds],
  );

  const water = useMemo(
    () =>
      rows
        ? mapRowsToFeatureCollection(rows, outlineOf, lod, selfFlaggedIds, weatherDimmed)
        : EMPTY_FEATURES,
    [rows, outlineOf, lod, selfFlaggedIds, weatherDimmed],
  );

  // Bays: their own grid query, and not subscribed at all below the zoom they draw at.
  const subAreaArgs =
    visible && query && !offscreen && query.zoom >= SUB_AREA_MIN_RENDER_ZOOM ? query : 'skip';
  const subAreasNow = useQuery(api.subAreas.listInViewport, subAreaArgs);
  const subAreas = useRetained(subAreasNow, subAreaArgs === 'skip');

  // The focused lake.
  const focusArgs = visible && focusId ? { waterBodyId: focusId } : 'skip';
  const focusAnswer = useQuery(api.waterBodies.get, focusArgs);
  // An old link's lake is read by the id it was merged from, then named by its survivor's: the same
  // lake, already in hand, so its depth and its frame don't wait on a second read of it.
  const lastAnswer = useRef(focusAnswer);
  if (focusAnswer !== undefined) lastAnswer.current = focusAnswer;
  const last = lastAnswer.current;
  const focusRead =
    focusAnswer === undefined && last?.available && last.body._id === focusId ? last : focusAnswer;
  // A merged body reads as its survivor; a removed one reads as unavailable, and frames nothing.
  const focusBody = focusRead?.available ? focusRead.body : undefined;
  const focusBodyId = focusBody?._id;
  // The id is the link's own and may be mistyped, which only `get` answers with `null`: the rest wait
  // for the lake, or the server refuses the call and the page crashes. Until then the viewport's
  // hazards stand in for the lake's own (`mergeHazards`), so none is missing for the wait (D3).
  const foundArgs = focusRead ? focusArgs : 'skip';
  const putIns = useQuery(api.putIns.listForBody, foundArgs);
  const landmarks = useQuery(api.landmarks.listForBody, foundArgs);
  const hazards = useQuery(api.hazards.listForBody, foundArgs);
  const bodyFeatures = useQuery(api.bodyFeatures.listForBody, foundArgs);
  // Aged by this map's own clock, so a camera whose picture has gone stale goes hollow on an open page.
  const camList = useQuery(api.lakeCams.listForBody, foundArgs);
  const aged = useMemo(
    () => (focusId && camList ? agedCams(camList.cams, camsClock(camList, now)) : undefined),
    [focusId, camList, now],
  );
  const placedKey = JSON.stringify(placedCams(aged ?? []));
  // Keyed on what's drawn: a new picture every few minutes moves no mark.
  const cams = useMemo<PlacedCam[]>(() => JSON.parse(placedKey), [placedKey]);
  // The bay a view is about, from its lake's own list: the viewport's leaves out what's too small to
  // draw at this zoom, and the open bay is drawn and named at every zoom. `null` once it's known there
  // is none by that id; `undefined` until then.
  const bayId = askedBay(spec);
  const lakeBays = useQuery(api.subAreas.listForBody, bayId === null ? 'skip' : foundArgs);
  const bayOnLake = useCallback(
    (id: string | undefined) =>
      id === undefined
        ? null
        : lakeBays && (lakeBays.find((b) => b._id === id && !b.removed) ?? null),
    [lakeBays],
  );
  const openBay = bayOnLake(spec.focus?.subAreaId);
  const chosenBay = openBay ?? null;
  // What Getting there has a card for, asked as that tab asks it, so a put-in never offers to open one that
  // isn't there.
  const access = useQuery(
    api.accessPoints.accessForBody,
    foundArgs === 'skip' || openBay === undefined
      ? 'skip'
      : { ...foundArgs, ...(openBay !== null ? { subAreaId: openBay._id } : {}) },
  );
  const subAreaFeatures = useMemo(
    () => withBayAngles(bayFeatures(subAreas ?? [], chosenBay, focusBodyId ?? '')),
    [subAreas, chosenBay, focusBodyId],
  );
  const tracks = useQuery(
    api.gpsActivities.listTracksForBody,
    spec.layers.tracks ? foundArgs : 'skip',
  );

  // Every lake in view draws its hazards, not just the open one (D3): the viewport read, bounded by
  // its scan cap and keyed on the same settled viewport as the lakes.
  const viewportHazardsNow = useQuery(
    api.hazards.listInViewport,
    viewportArgs === 'skip' ? 'skip' : { viewport: viewportArgs.viewport },
  );
  const viewportHazards = useRetained(viewportHazardsNow, viewportArgs === 'skip');
  const hazardRows = useMemo(() => {
    const focusIds = new Set<string>([focusId, focusBodyId].filter((id) => id != null));
    return mergeHazards(focusId ? hazards : undefined, viewportHazards?.hazards, focusIds);
  }, [focusId, focusBodyId, hazards, viewportHazards]);
  const hazardFeatures = useMemo(
    () => (hazardRows.length > 0 ? hazardsToFeatureCollection(hazardRows) : EMPTY_FEATURES),
    [hazardRows],
  );
  const hazardMarks = useMemo(
    () => hazardMarksFrom(hazardFeatures, hazardRows),
    [hazardFeatures, hazardRows],
  );
  const units = useUnits();
  const approachFeatures = useMemo(
    () => withWalkLabels(approachesToFeatureCollection(putIns ?? []), units),
    [putIns, units],
  );
  // The name every other surface shows for a launch: OSM's if OSM had one, else core's deterministic
  // compass label ("North launch"). Most of the corpus is unnamed — Mascoma has five launches and two
  // names — and passing the stored name straight through left those marks with nothing to say, so
  // hovering them did nothing at all while their named neighbors answered. `resolvePutInName` exists
  // so no surface renders a blank where a label was available; the map was the one that didn't ask.
  const putInInterior = focusBody ? labelAnchor(focusBody) : undefined;
  const interiorKey = putInInterior ? `${putInInterior.lat},${putInInterior.lng}` : '';
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the point's value, not its identity.
  const putInMarks = useMemo<PutInMarkModel[]>(
    () =>
      (focusId ? (putIns ?? []) : []).map((p, i) => {
        const name = resolvePutInName(p.name, p.coord, putInInterior, landmarks ?? []);
        return {
          id: `${i}:${p.coord.lat},${p.coord.lng}`,
          lng: p.coord.lng,
          lat: p.coord.lat,
          ...(name ? { name } : {}),
          opens: hasPutInCard(access, p),
          ...(p.cluster === true ? { fromReports: true } : {}),
        };
      }),
    [focusId, putIns, interiorKey, landmarks, access],
  );
  const landmarkFeatures = useMemo(
    () => (focusId && landmarks ? landmarkLabelFeatures(landmarks, putIns ?? []) : EMPTY_FEATURES),
    [focusId, landmarks, putIns],
  );
  const bodyFeatureFeatures = useMemo(
    () => (focusId ? bodyFeaturesToFeatureCollection(bodyFeatures ?? []) : EMPTY_FEATURES),
    [focusId, bodyFeatures],
  );
  // The community tracks as hexagons on a lattice (D488), each skate weighted by its age at this
  // map's own clock, so a skate fades and leaves on time even while the server's answer stands
  // still. Held to the hour: the labels' minute tick would rebuild every mark for a change no one
  // could see. Kept wholly to the open lake's water: its own outline (a merged lake's survivor's),
  // else the one the map draws for it; with neither yet, no marks, never marks over the shore.
  const trackClock = trackLayerClock(now);
  const focusPolygon = focusBody?.polygon;
  const focusWater = useMemo(() => {
    const feature = focusId ? water.features.find((f) => f.properties?._id === focusId) : undefined;
    for (const geometry of [focusPolygon, feature?.geometry]) {
      if (geometry?.type === 'Polygon' || geometry?.type === 'MultiPolygon') {
        return geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon;
      }
    }
    return null;
  }, [focusId, water, focusPolygon]);
  // The rest of the open bay's lake, which recedes. Cut from the lake's own outline, once a bay.
  const bayScrim = useMemo<GeoJSON.FeatureCollection>(() => {
    const bay = chosenBay?.polygon;
    const rest =
      focusWater && (bay?.type === 'Polygon' || bay?.type === 'MultiPolygon')
        ? waterOutsideBay(focusWater, bay)
        : null;
    return rest
      ? {
          type: 'FeatureCollection',
          features: [{ type: 'Feature', geometry: rest, properties: {} }],
        }
      : EMPTY_FEATURES;
  }, [chosenBay, focusWater]);
  const trackFeatures = useMemo<GeoJSON.FeatureCollection>(
    () => trackMarks(focusId ? (tracks?.tracks ?? []) : [], trackClock, { water: focusWater }),
    [focusId, tracks, trackClock, focusWater],
  );
  // The Tracks layer's own credit line (B09 §6.4), only while it is on and a maker's skate is among
  // its marks: *Some tracks recorded on Garmin devices*. The read says which makers, never which marks.
  const trackCredit =
    focusId && spec.layers.tracks && trackFeatures.features.length > 0
      ? tracksCreditLine(tracks?.makers ?? [])
      : null;

  // Labels: open bounties across the viewport (a small, bounded set), and the report counts for the
  // labeled bodies only — the cap is what bounds that read.
  const bountiesNow = useQuery(
    api.bounties.listOpen,
    useSignedInArgs(
      visible && query && !offscreen && spec.layers.labels ? { viewport: query.viewport } : 'skip',
    ),
  );
  const bounties = useRetained(bountiesNow, viewportArgs === 'skip');
  const bountyCounts = useMemo(() => bountyCountsByBody(bounties), [bounties]);
  const labelsOn = spec.layers.labels;
  const showFavorites = spec.layers.favorites;
  const labelBodies = rows ?? NO_ROWS;
  const labelInputs = useMemo(
    () => ({ favoriteIds, bountyCounts, dimmedIds, focusId, showFavorites }),
    [favoriteIds, bountyCounts, dimmedIds, focusId, showFavorites],
  );
  const countKey = labelsOn ? labelCountIds(labelBodies, labelInputs).join(',') : '';
  const countArgs = useMemo(
    () =>
      visible && countKey !== ''
        ? { waterBodyIds: countKey.split(',') as Id<'waterBodies'>[] }
        : ('skip' as const),
    [visible, countKey],
  );
  // The slim, viewer-free count (D13): every viewer panning over the same lakes shares one answer.
  const counts = useQuery(api.reports.recentCountsForBodies, countArgs);
  // Held with the ids it answered, so a re-keyed read keeps the counts it has without lending them
  // to bodies it never asked about.
  const answered = useRetained(
    useMemo(
      () => (counts === undefined ? undefined : { key: countKey, counts }),
      [counts, countKey],
    ),
    countArgs === 'skip',
  );
  const reportCounts = useMemo(
    () => (answered ? reportCountsByBody(answered.counts, answered.key.split(',')) : undefined),
    [answered],
  );

  const timeZone = viewer?.timezone ?? undefined;
  const labels = useMemo(
    () =>
      labelsOn ? buildLakeLabels(labelBodies, { ...labelInputs, reportCounts, now, timeZone }) : [],
    [labelsOn, labelBodies, labelInputs, reportCounts, now, timeZone],
  );

  return {
    rows,
    outlineOf,
    lod,
    offscreen,
    water,
    subAreaFeatures,
    bayScrim,
    focusBody,
    bayOnLake,
    hazardFeatures,
    hazardMarks,
    landmarks,
    /** The open lake's cameras that have a place on the map, and how many it has in all. */
    cams,
    camCount: aged?.length ?? 0,
    approachFeatures,
    putInMarks,
    landmarkFeatures,
    bodyFeatureFeatures,
    trackFeatures,
    trackCredit,
    labels,
  };
}
