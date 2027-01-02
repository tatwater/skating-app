/**
 * What a run would do with each camera, worked out without writing anything.
 *
 * **Create what's missing, and leave every row that exists alone.** A pin, a direction, an owner's
 * "no", a hidden camera and a name staff corrected all live on existing rows, so a run that never
 * touches one can't undo any of them, and running it twice does nothing the second time. Where this
 * file later disagrees with a row, the console is where it's changed.
 */

import { cameraSourceKey } from '@skating/core';
import { type CameraRow, rowOf, staffRowOf } from './row';
import type { Camera, CameraList, LatLng } from './types';

/** A corpus row, as the ETL's merge writes it. */
export interface CandidateBody {
  _id: string;
  name?: string;
  states?: string[];
  bbox?: { minLat: number; minLng: number; maxLat: number; maxLng: number };
}

/** A camera's lake, or why it has none yet. */
export type FoundLake = { id: string } | { why: string };

/** How a camera already in the deployment, or deleted from it, is recognized. */
export interface KnownCamera {
  key?: string;
  sourceKey?: string;
}

export interface Known {
  here: readonly KnownCamera[];
  /** Deleted by staff, so never brought back. */
  gone: readonly KnownCamera[];
}

export interface LoadPlan {
  create: { standing: Camera['standing'] | 'staff only'; row: CameraRow }[];
  /** In the deployment already, so never written. */
  there: string[];
  gone: string[];
  /** Can't go in yet, and why. */
  held: { key: string; why: string }[];
}

function contains(box: CandidateBody['bbox'], at: LatLng): boolean {
  return (
    box !== undefined &&
    at.lat >= box.minLat &&
    at.lat <= box.maxLat &&
    at.lng >= box.minLng &&
    at.lng <= box.maxLng
  );
}

/**
 * The camera's water body: the exact name, in the state, whose extent holds the point we have on its
 * water. Anything but exactly one is a reason, never a guess: the corpus has two Hardwick Lakes two
 * kilometers apart.
 */
export function findWaterBody(
  { name, state, near }: NonNullable<Camera['waterBody']>,
  bodies: readonly CandidateBody[],
): FoundLake {
  const label = `${name} (${state})`;
  const named = bodies.filter((b) => b.name === name && b.states?.includes(state) === true);
  if (named.length === 0) return { why: `no row named ${label}` };
  const here = named.filter((b) => contains(b.bbox, near));
  const [only] = here;
  if (only === undefined) return { why: `no ${label} where the list says it is` };
  if (here.length > 1) return { why: `${here.length} rows named ${label} at the same place` };
  return { id: only._id };
}

export function planLoad(
  list: CameraList,
  lakeOf: (lake: NonNullable<Camera['waterBody']>) => FoundLake,
  known: Known,
): LoadPlan {
  const plan: LoadPlan = { create: [], there: [], gone: [], held: [] };
  const recognizer = (rows: readonly KnownCamera[]) => {
    const keys = new Set(rows.flatMap((r) => r.key ?? []));
    const sources = new Set(rows.flatMap((r) => r.sourceKey ?? []));
    return (row: CameraRow) => {
      const { key, source } = row;
      const sourceKey = cameraSourceKey(source, 'pictureWas' in row ? row.pictureWas : undefined);
      return keys.has(key) || (sourceKey !== null && sources.has(sourceKey));
    };
  };
  const isHere = recognizer(known.here);
  const isGone = recognizer(known.gone);
  /** Whether the deployment knows this camera already, which settles it. */
  const settled = (row: CameraRow) => {
    if (isHere(row)) plan.there.push(row.key);
    else if (isGone(row)) plan.gone.push(row.key);
    else return false;
    return true;
  };

  for (const camera of list.cameras) {
    const { key, standing, waterBody } = camera;
    // Its lake isn't needed to recognize it, so one whose lake is gone is still left alone.
    if (settled(rowOf(camera, ''))) continue;
    const lake: FoundLake =
      waterBody === null
        ? { why: camera.missingWaterBody ?? 'no water body named' }
        : lakeOf(waterBody);
    if ('id' in lake) plan.create.push({ standing, row: rowOf(camera, lake.id) });
    else plan.held.push({ key, why: lake.why });
  }
  for (const camera of list.notGoingIn) {
    const row = staffRowOf(camera);
    if (settled(row)) continue;
    if (camera.covers > 1) {
      plan.held.push({
        key: camera.key,
        why: `stands for ${camera.covers} cameras the list doesn't name one by one`,
      });
    } else plan.create.push({ standing: 'staff only', row });
  }
  return plan;
}

/** The plan in a few lines, each held camera named: those are somebody's to-do. */
export function describePlan({ create, there, gone, held }: LoadPlan): string[] {
  const count = (standing: LoadPlan['create'][number]['standing']) =>
    create.filter((c) => c.standing === standing).length;
  return [
    `${create.length} to add: ${count('show')} to show, ${count('link')} links, ${count('off')} off, ${count('staff only')} for staff only`,
    `${there.length} already there, left alone`,
    `${gone.length} deleted by staff, not brought back${gone.length > 0 ? `: ${gone.join(', ')}` : ''}`,
    `${held.length} held`,
    ...held.map(({ key, why }) => `  ${key}: ${why}`),
  ];
}
