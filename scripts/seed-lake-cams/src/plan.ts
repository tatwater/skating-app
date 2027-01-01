/**
 * What a run would do with each camera, worked out without writing anything.
 *
 * **Create what's missing, and leave every row that exists alone.** A pin, a direction, an owner's
 * "no", a hidden camera and a name staff corrected all live on existing rows, so a run that never
 * touches one can't undo any of them, and running it twice does nothing the second time. Where this
 * file later disagrees with a row, the console is where it's changed.
 */

import { sourceIdentity } from './identity';
import type { Camera, CameraList, CameraSource, LatLng } from './types';

/** A corpus row, as `waterBodies:listNamedForSeeding` sends it. */
export interface CandidateBody {
  _id: string;
  name?: string;
  states?: string[];
  bbox?: { minLat: number; minLng: number; maxLat: number; maxLng: number };
}

/** A camera already in the deployment: whoever added it, and whatever state it is in. */
export interface ExistingCamera {
  /** Our key, on a row a run created. */
  key?: string;
  /** Its source, in this list's terms, so a row staff made by hand is recognized too. */
  source?: CameraSource;
}

export interface LoadPlan {
  create: { camera: Camera; waterBodyId: string }[];
  /** In the deployment already, so never written. */
  leave: Camera[];
  /** Can't go in yet, and why. */
  held: { camera: Camera; why: string }[];
  staffOnly: { create: string[]; leave: string[]; held: { key: string; why: string }[] };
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
  camera: Camera,
  bodies: readonly CandidateBody[],
): { id: string } | { why: string } {
  const wanted = camera.waterBody;
  if (wanted === null) return { why: camera.missingWaterBody ?? 'no water body named' };
  const label = `${wanted.name} (${wanted.state})`;
  const named = bodies.filter(
    (b) => b.name === wanted.name && b.states?.includes(wanted.state) === true,
  );
  if (named.length === 0) return { why: camera.missingWaterBody ?? `no row named ${label}` };
  const here = named.filter((b) => contains(b.bbox, wanted.near));
  const [only] = here;
  if (only === undefined) return { why: `no ${label} where the list says it is` };
  if (here.length > 1) return { why: `${here.length} rows named ${label} at the same place` };
  return { id: only._id };
}

export function planLoad(
  list: CameraList,
  bodies: readonly CandidateBody[],
  existing: readonly ExistingCamera[],
): LoadPlan {
  const keys = new Set(existing.flatMap((row) => (row.key === undefined ? [] : [row.key])));
  const sources = new Set(
    existing.flatMap((row) => {
      const identity = row.source === undefined ? null : sourceIdentity(row.source);
      return identity === null ? [] : [identity];
    }),
  );
  const plan: LoadPlan = {
    create: [],
    leave: [],
    held: [],
    staffOnly: { create: [], leave: [], held: [] },
  };
  for (const camera of list.cameras) {
    const identity = sourceIdentity(camera.source);
    if (keys.has(camera.key) || (identity !== null && sources.has(identity))) {
      plan.leave.push(camera);
      continue;
    }
    const found = findWaterBody(camera, bodies);
    if ('id' in found) plan.create.push({ camera, waterBodyId: found.id });
    else plan.held.push({ camera, why: found.why });
  }
  for (const row of list.notGoingIn) {
    if (keys.has(row.key)) plan.staffOnly.leave.push(row.key);
    else if (row.covers > 1)
      plan.staffOnly.held.push({
        key: row.key,
        why: `stands for ${row.covers} cameras the list doesn't name one by one`,
      });
    else plan.staffOnly.create.push(row.key);
  }
  return plan;
}

/** The plan in a few lines, each held camera named: those are somebody's to-do. */
export function describePlan(plan: LoadPlan): string[] {
  const count = (standing: Camera['standing']) =>
    plan.create.filter((c) => c.camera.standing === standing).length;
  return [
    `${plan.create.length} to add: ${count('show')} to show, ${count('link')} links, ${count('off')} off`,
    `${plan.leave.length} already there, left alone`,
    `${plan.held.length} held`,
    ...plan.held.map(({ camera, why }) => `  ${camera.key}: ${why}`),
    `staff only: ${plan.staffOnly.create.length} to add, ${plan.staffOnly.leave.length} already there, ${plan.staffOnly.held.length} held`,
    ...plan.staffOnly.held.map(({ key, why }) => `  ${key}: ${why}`),
  ];
}
