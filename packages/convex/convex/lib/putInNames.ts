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
import { loadParkingForBody, type ParkingMarker } from './lakeLots';
import { liveLandmarksForBody } from './liveLandmarks';
import { isSuppressed } from './putInSuppression';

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

/**
 * What a town's or a bay's outline counts for against {@link LAUNCH_NAMES_READ}: a town's is 3 KB mostly and
 * 80 KB at most, and a page of cards on lakes in forty towns each mustn't read them all as if they were names.
 */
const OUTLINE_ROWS = 10;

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

/** One query's, for a caller that has no place to keep it: each of a post's reports asks about its own lake. */
const readByQuery = new WeakMap<QueryCtx, LaunchNamesRead>();
function readOf(ctx: QueryCtx): LaunchNamesRead {
  const read = readByQuery.get(ctx) ?? launchNamesRead();
  readByQuery.set(ctx, read);
  return read;
}

/** What the naming rule asks of a stored launch. */
export const launchToName = (
  row: Pick<Doc<'putIns'>, '_id' | 'coord' | 'name' | 'source' | 'parkingAreaId'>,
): LaunchToName => ({
  id: row._id,
  coord: row.coord,
  name: row.name,
  official: row.source === 'official',
  derived: row.source === 'derived',
  hasLot: row.parkingAreaId !== undefined,
});

/**
 * Whose lot and walk a launch goes by: its own, else those of one of the docks it stands for. Never where staff
 * said how it's reached, which a dock's shorter walk would contradict. The list and the map's dashed line both
 * ask, so they can't describe two walks.
 */
export function walkedFrom(
  row: Doc<'putIns'>,
  rows: readonly Doc<'putIns'>[],
  places: LakeLaunches['places'],
): Doc<'putIns'> {
  if (row.parkingAreaId !== undefined || row.approachKindOverride !== undefined) return row;
  if (places.get(row._id) !== row._id) return row;
  return (
    rows.find((r) => r.status === 'visible' && r.parkingAreaId && places.get(r._id) === row._id) ??
    row
  );
}

/** Each town's own name and boundary. Plattsburgh the city and the town are both "Plattsburgh launch". */
const townsToNameBy = (
  facts: Doc<'bodyGeoFacts'> | null,
): { name: string; id: Id<'adminAreas'> }[] => (facts?.townEntries ?? []).slice(0, TOWNS_READ);

type LotToName = Pick<ParkingMarker, 'id' | 'coord' | 'name'>;

/** One lake's launches, and what it has to name them by, each read when it's first wanted. */
export class LakeNames {
  private launchesRead: Promise<LakeLaunches> | undefined;
  private rowsRead: Promise<readonly Doc<'putIns'>[]> | undefined;
  private hiddenRead: Promise<readonly Doc<'putIns'>[]> | undefined;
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
    if (held !== undefined) this.rowsRead ??= Promise.resolve(held);
    this.launchesRead ??= this.nameLaunches();
    return this.launchesRead;
  }

  private async nameLaunches(): Promise<LakeLaunches> {
    const shown = await this.shown();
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

  private stored(): Promise<readonly Doc<'putIns'>[]> {
    this.rowsRead ??= this.ctx.db
      .query('putIns')
      .withIndex('by_water_body', (q) => q.eq('waterBodyId', this.waterBodyId))
      .take(MAX_PUT_IN_ROWS_SCANNED)
      .then((rows) => {
        this.read.rows += rows.length;
        return rows;
      });
    return this.rowsRead;
  }

  /** Is this where a moderator has hidden what's there? That's a row of its own, and leaves the launch's as it was. */
  async hides(coord: LatLng): Promise<boolean> {
    this.hiddenRead ??= this.ctx.db
      .query('putIns')
      .withIndex('by_water_body_status', (q) =>
        q.eq('waterBodyId', this.waterBodyId).eq('status', 'hidden'),
      )
      .take(MAX_PUT_IN_ROWS_SCANNED)
      .then((rows) => {
        this.read.rows += rows.length;
        return rows;
      });
    return isSuppressed(coord, await this.hiddenRead);
  }

  /** The launches a reader is shown, which are all that any name here is made from. */
  private async shown(): Promise<Doc<'putIns'>[]> {
    const shown: Doc<'putIns'>[] = [];
    for (const row of await this.stored())
      if (row.status === 'visible' && !(await this.hides(row.coord))) shown.push(row);
    return shown;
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
      this.read.rows += OUTLINE_ROWS;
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
      this.read.rows += areas.length * OUTLINE_ROWS;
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
    const { names, places } = await this.launches();
    const placed: PinToName[] = [];
    for (const spot of spots) placed.push(await this.placed(spot, undefined));
    const launches = (await this.stored()).flatMap(({ _id, coord }) => {
      const name = places.get(_id) === _id ? names.get(_id) : undefined;
      return name === undefined ? [] : [{ name, coord }];
    });
    return spotNames(placed, launches, await this.placesToNameBy());
  }

  /**
   * Every lot of the lake by what it's called: those that serve it, and those its launches are walked to from.
   * A lot is in the bay of a launch it serves. `known` are the ones the caller has read.
   */
  async lotNames(known?: readonly LotToName[]): Promise<Map<string, string>> {
    const launches = await this.shown();
    const first = known ?? (await loadParkingForBody(this.ctx, this.waterBodyId));
    const byId = new Map<string, LotToName>(first.map((lot) => [lot.id, lot]));
    for (const { parkingAreaId } of launches) {
      if (parkingAreaId === undefined || byId.has(parkingAreaId)) continue;
      const lot = await this.ctx.db.get(parkingAreaId);
      if (lot?.status === 'visible')
        byId.set(lot._id, { id: lot._id, coord: lot.coord, name: lot.name });
    }
    const lots = [...byId.values()];
    this.read.rows += lots.length;
    const unnamed = lots.filter(({ name }) => !name?.trim()).length;
    const names = new Set(lots.map(({ name }) => (name?.trim() || ONE_LOT).toLowerCase()));
    if (unnamed < 2 && names.size === lots.length)
      return new Map(lots.map(({ id, name }) => [id, name?.trim() || ONE_LOT]));
    const placed: PinToName[] = [];
    for (const { id, coord, name } of lots) {
      const lot = { id, coord, name };
      const serves = launches.find((r) => r.parkingAreaId === id && r.subAreaId !== undefined);
      placed.push(name?.trim() ? lot : await this.placed(lot, serves?.subAreaId));
    }
    return parkingNames(placed, await this.placesToNameBy());
  }
}

/** The lake's names, read once for everything one query asks of it. */
export async function namesOfLake(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
  read: LaunchNamesRead,
): Promise<LakeNames> {
  const held = read.lakes.get(waterBodyId);
  if (held !== undefined) return held;
  const body = await ctx.db.get(waterBodyId);
  const lake = new LakeNames(ctx, waterBodyId, body?.interiorPoint ?? body?.centroid, read);
  read.lakes.set(waterBodyId, lake);
  return lake;
}

/**
 * What one launch is called, or `undefined` where a moderator has hidden it. `read` is shared by every call of
 * one query.
 */
export async function launchNameOf(
  ctx: QueryCtx,
  putIn: Pick<Doc<'putIns'>, '_id' | 'name' | 'coord' | 'waterBodyId'>,
  interiorPoint: { lat: number; lng: number } | undefined,
  read: LaunchNamesRead = readOf(ctx),
): Promise<string | undefined> {
  const turn = read.turn.then(async () => {
    // A lake imported before interior points has a point on it that does for which side is which.
    const middle = interiorPoint ?? (await ctx.db.get(putIn.waterBodyId))?.centroid;
    const held = read.lakes.get(putIn.waterBodyId);
    const full = held === undefined && read.rows >= LAUNCH_NAMES_READ;
    const lake = held ?? new LakeNames(ctx, putIn.waterBodyId, middle, read);
    if (await lake.hides(putIn.coord)) return undefined;
    if (full) return resolvePutInName(putIn.name, putIn.coord, middle);
    read.lakes.set(putIn.waterBodyId, lake);
    // One past the most of a lake's launches that are read is called by its own place.
    return (
      (await lake.launches()).names.get(putIn._id) ??
      resolvePutInName(
        putIn.name,
        putIn.coord,
        middle,
        putIn.name?.trim() ? [] : await lake.landmarks(),
      )
    );
  });
  read.turn = turn.catch(() => undefined);
  return turn;
}
