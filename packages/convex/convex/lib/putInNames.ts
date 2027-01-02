/**
 * **What a launch or a lot is called, wherever the server says it** (D756): core's rule (`launchNames`), read
 * for one lake at a time. The map's marks, *Getting there*, the report's form, its page, its card and the
 * group email all ask here, so they all say the one name.
 *
 * A launch's name turns on the others on its lake, so naming one reads them all: the lake's launches, and for
 * those nobody has named, its landmarks, the bays they're in and its towns. Each lake once a query, one lake
 * after another, and never past {@link LAUNCH_NAMES_READ} rows in all.
 */

import {
  BAY_NAMES_MAX_SQM,
  haversineMeters,
  type LatLng,
  type LaunchToName,
  launchNames,
  launchPlaces,
  nearLaunch,
  ONE_LOT,
  type PinToName,
  type PlacesToNameBy,
  parkingNames,
  pointInPolygon,
  resolvePutInName,
  spotNames,
} from '@skating/core';
import type { MultiPolygon, Polygon } from 'geojson';
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { MAX_PUT_IN_ROWS_SCANNED } from './accessLimits';
import { liveLandmarksForBody } from './liveLandmarks';
import { HIDE_SUPPRESS_METERS } from './putInSuppression';

/**
 * The most rows one query reads to name launches. A page of cards can be of many lakes, and one lake can have
 * 1,500 landmarks: past this, the rest are called by their own names or their side of the lake.
 */
export const LAUNCH_NAMES_READ = 3_000;

/** The most of a lake's towns whose boundaries are read. Lake Champlain is in forty. */
const TOWNS_READ = 64;

/** A lake's launches by what each is called, and the one each stands with (core `launchPlaces`). */
export interface LakeLaunches {
  names: ReadonlyMap<string, string>;
  places: ReadonlyMap<string, string>;
}

/** What one query has read so far to name launches. */
export interface LaunchNamesRead {
  lakes: Map<Id<'waterBodies'>, LakeNames>;
  rows: number;
  /** Lakes are read one after another, so each knows what the last one left. */
  turn: Promise<unknown>;
}

export const launchNamesRead = (): LaunchNamesRead => ({
  lakes: new Map(),
  rows: 0,
  turn: Promise.resolve(),
});

/** What the naming rule asks of a stored launch. */
export const launchToName = (
  row: Pick<Doc<'putIns'>, '_id' | 'coord' | 'name' | 'source' | 'parkingAreaId'>,
): LaunchToName => ({
  id: row._id,
  coord: row.coord,
  name: row.name,
  official: row.source === 'official',
  hasLot: row.parkingAreaId !== undefined,
});

/** Each town's own name and boundary. Plattsburgh the city and the town are both "Plattsburgh launch". */
const townsToNameBy = (
  facts: Doc<'bodyGeoFacts'> | null,
): { name: string; id: Id<'adminAreas'> }[] => (facts?.townEntries ?? []).slice(0, TOWNS_READ);

/** One lake's launches, and what it has to name them by, each read when it's first wanted. */
export class LakeNames {
  private launchesRead: Promise<LakeLaunches> | undefined;
  private landmarksRead: Promise<Doc<'bodyLandmarks'>[]> | undefined;
  private townsRead: Promise<{ name: string; id: Id<'adminAreas'> }[]> | undefined;
  private areasRead: Promise<Doc<'adminAreas'>[]> | undefined;
  private readonly bays = new Map<Id<'waterBodySubAreas'>, Promise<string | undefined>>();

  constructor(
    private readonly ctx: QueryCtx,
    private readonly waterBodyId: Id<'waterBodies'>,
    private readonly interiorPoint: LatLng | undefined,
    private readonly read: { rows: number } = { rows: 0 },
  ) {}

  /** `held` is the lake's stored launches, hidden ones with them, where the caller has read them already. */
  launches(held?: readonly Doc<'putIns'>[]): Promise<LakeLaunches> {
    this.launchesRead ??= this.nameLaunches(held);
    return this.launchesRead;
  }

  private async nameLaunches(held?: readonly Doc<'putIns'>[]): Promise<LakeLaunches> {
    const rows = held ?? (await this.storedLaunches());
    const hidden = rows.filter((r) => r.status === 'hidden');
    const shown = rows.filter(
      (r) =>
        r.status === 'visible' &&
        !hidden.some((h) => haversineMeters(r.coord, h.coord) <= HIDE_SUPPRESS_METERS),
    );
    const places = launchPlaces(shown.map(launchToName));
    const stand = shown.filter((r) => places.get(r._id) === r._id);
    const own = new Set(stand.map((r) => r.name?.trim().toLowerCase() || undefined));
    if (own.size === stand.length && !own.has(undefined)) {
      const names = new Map<string, string>();
      for (const r of shown) {
        const name = stand.find((s) => s._id === places.get(r._id))?.name?.trim();
        if (name !== undefined) names.set(r._id, name);
      }
      return { names, places };
    }
    const lots = new Map<string, string | undefined>();
    if (stand.length > 1)
      for (const r of stand) {
        if (r.parkingAreaId === undefined || lots.has(r.parkingAreaId)) continue;
        const lot = await this.ctx.db.get(r.parkingAreaId);
        lots.set(r.parkingAreaId, lot?.status === 'visible' ? lot.name : undefined);
      }
    this.read.rows += lots.size;
    const launches: LaunchToName[] = [];
    for (const r of shown) {
      const launch = { ...launchToName(r), lot: lots.get(r.parkingAreaId ?? '') };
      const standsAlone = places.get(r._id) === r._id && !r.name?.trim();
      launches.push(standsAlone ? await this.placed(launch, r.subAreaId) : launch);
    }
    return { names: launchNames(launches, await this.placesToNameBy()), places };
  }

  private async storedLaunches(): Promise<Doc<'putIns'>[]> {
    const rows = await this.ctx.db
      .query('putIns')
      .withIndex('by_water_body', (q) => q.eq('waterBodyId', this.waterBodyId))
      .take(MAX_PUT_IN_ROWS_SCANNED);
    this.read.rows += rows.length;
    return rows;
  }

  landmarks(): Promise<Doc<'bodyLandmarks'>[]> {
    this.landmarksRead ??= liveLandmarksForBody(this.ctx, this.waterBodyId).then((rows) => {
      this.read.rows += rows.length;
      return rows;
    });
    return this.landmarksRead;
  }

  private async placesToNameBy(): Promise<PlacesToNameBy> {
    return {
      landmarks: await this.landmarks(),
      interiorPoint: this.interiorPoint,
      towns: (await this.towns()).map(({ name }) => name),
    };
  }

  /** One with no name of its own, with the bay it's in, or its town where no place nearer names it. */
  private async placed<P extends PinToName>(
    pin: P,
    bayId: Id<'waterBodySubAreas'> | undefined,
  ): Promise<P> {
    const bay = pin.bay ?? (bayId === undefined ? undefined : await this.bayName(bayId));
    if (bay !== undefined) return { ...pin, bay };
    if (nearLaunch(pin.coord, await this.landmarks()) !== null) return pin;
    const town = await this.townAt(pin.coord);
    return town === undefined ? pin : { ...pin, town };
  }

  private bayName(id: Id<'waterBodySubAreas'>): Promise<string | undefined> {
    const held = this.bays.get(id);
    if (held !== undefined) return held;
    const name = this.ctx.db.get(id).then((bay) => {
      this.read.rows += 1;
      return bay === null || bay.removedAt !== undefined || bay.surfaceAreaSqM > BAY_NAMES_MAX_SQM
        ? undefined
        : bay.name;
    });
    this.bays.set(id, name);
    return name;
  }

  /** The towns the lake is in, by name. */
  private towns(): Promise<{ name: string; id: Id<'adminAreas'> }[]> {
    this.townsRead ??= this.ctx.db
      .query('bodyGeoFacts')
      .withIndex('by_body', (q) => q.eq('waterBodyId', this.waterBodyId))
      .first()
      .then((facts) => {
        this.read.rows += 1;
        return townsToNameBy(facts);
      });
    return this.townsRead;
  }

  /** The town a spot is in, on a lake in more than one: on a pond all in Wolfeboro it says nothing. */
  private async townAt(coord: LatLng): Promise<string | undefined> {
    const towns = await this.towns();
    if (new Set(towns.map(({ name }) => name)).size < 2) return undefined;
    this.areasRead ??= Promise.all(towns.map(({ id }) => this.ctx.db.get(id))).then((areas) => {
      this.read.rows += areas.length;
      return areas.filter((area) => area !== null);
    });
    return (await this.areasRead).find(
      ({ bbox, polygon }) =>
        coord.lat >= bbox.minLat &&
        coord.lat <= bbox.maxLat &&
        coord.lng >= bbox.minLng &&
        coord.lng <= bbox.maxLng &&
        pointInPolygon(coord, polygon as unknown as Polygon | MultiPolygon),
    )?.name;
  }

  /** The spots reports say people got on at, which take none of the launches' names. */
  async spots(spots: readonly PinToName[]): Promise<Map<string, string>> {
    if (spots.length === 0) return new Map();
    const { names } = await this.launches();
    const placed: PinToName[] = [];
    for (const spot of spots) placed.push(await this.placed(spot, undefined));
    return spotNames(placed, [...new Set(names.values())], await this.placesToNameBy());
  }

  /** The lots, each in the bay of a launch it serves (`bayId`), by what it's called. */
  async parking(
    lots: readonly (PinToName & { bayId?: Id<'waterBodySubAreas'> | undefined })[],
  ): Promise<Map<string, string>> {
    const named = lots.map(({ name }) => name?.trim().toLowerCase() || undefined);
    const unnamed = named.filter((name) => name === undefined).length;
    if (unnamed < 2 && new Set(named).size === named.length)
      return new Map(lots.map(({ id, name }) => [id, name?.trim() || ONE_LOT]));
    const placed: PinToName[] = [];
    for (const { bayId, ...lot } of lots)
      placed.push(lot.name?.trim() || unnamed < 2 ? lot : await this.placed(lot, bayId));
    return parkingNames(placed, await this.placesToNameBy());
  }
}

/** What one launch is called. `read` is shared by every call of one query. */
export async function launchNameOf(
  ctx: QueryCtx,
  putIn: Pick<Doc<'putIns'>, '_id' | 'name' | 'coord' | 'waterBodyId'>,
  interiorPoint: { lat: number; lng: number } | undefined,
  read: LaunchNamesRead = launchNamesRead(),
): Promise<string | undefined> {
  const turn = read.turn.then(async () => {
    let lake = read.lakes.get(putIn.waterBodyId);
    if (lake === undefined) {
      if (read.rows >= LAUNCH_NAMES_READ)
        return resolvePutInName(putIn.name, putIn.coord, interiorPoint);
      lake = new LakeNames(ctx, putIn.waterBodyId, interiorPoint, read);
      read.lakes.set(putIn.waterBodyId, lake);
    }
    // One a moderator has hidden is none of the lake's launches any more, and is called by its own place.
    return (
      (await lake.launches()).names.get(putIn._id) ??
      resolvePutInName(
        putIn.name,
        putIn.coord,
        interiorPoint,
        putIn.name?.trim() ? [] : await lake.landmarks(),
      )
    );
  });
  read.turn = turn.catch(() => undefined);
  return turn;
}
