/** What the loader asks of a deployment, and the one thing it writes. */

import type { ConvexCaller } from '@skating/run-log';
import type { FoundLake, Known, KnownCamera } from './plan';
import type { CameraRow } from './row';
import type { Camera } from './types';

/** `lakeCamsLoad.LOAD_BATCH`. */
export const BATCH = 50;

/** What `addMissing` did with one camera. */
export interface Loaded {
  key: string;
  did: 'added' | 'there' | 'gone' | 'refused';
  why?: string;
}

function pages<Page extends { cursor: string; isDone: boolean }>(
  call: ConvexCaller,
  fn: string,
): Page[] {
  const read: Page[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = call<Page>(fn, cursor === undefined ? {} : { cursor });
    read.push(page);
    if (page.isDone) return read;
    cursor = page.cursor;
  }
}

/** Every camera the deployment holds, and every one staff deleted from it. */
export function readKnown(call: ConvexCaller): Known {
  type Page<K extends string> = Record<K, KnownCamera[]> & { cursor: string; isDone: boolean };
  return {
    here: pages<Page<'cameras'>>(call, 'lakeCamsLoad:listCameras').flatMap((p) => p.cameras),
    gone: pages<Page<'gone'>>(call, 'lakeCamsLoad:listGone').flatMap((p) => p.gone),
  };
}

/**
 * Finds a lake by the point we have on its water, one small read a lake rather than the whole corpus.
 * **The name has to match too:** a pond inside the lake, or a row somebody renamed, is a reason to
 * hold the camera and never a near enough.
 */
export function lakeFinder(
  call: ConvexCaller,
): (lake: NonNullable<Camera['waterBody']>) => FoundLake {
  const asked = new Map<string, FoundLake>();
  return ({ name, state, near }) => {
    const at = `${name}|${near.lat},${near.lng}`;
    const before = asked.get(at);
    if (before !== undefined) return before;
    const body = call<{ waterBodyId: string; name: string } | null>(
      'waterBodies:resolveBodyForCoord',
      { coord: near, bufferMeters: 0 },
    );
    const found: FoundLake =
      body == null
        ? { why: `no lake where the list says ${name} (${state}) is` }
        : body.name === name
          ? { id: body.waterBodyId }
          : { why: `the lake there is ${body.name || 'unnamed'}, not ${name} (${state})` };
    asked.set(at, found);
    return found;
  };
}

/** Adds the rows, a batch at a time. The server decides again what's missing, so a rerun is safe. */
export function addRows(call: ConvexCaller, rows: readonly CameraRow[]): Loaded[] {
  const done: Loaded[] = [];
  for (let i = 0; i < rows.length; i += BATCH) {
    done.push(...call<Loaded[]>('lakeCamsLoad:addMissing', { cameras: rows.slice(i, i + BATCH) }));
  }
  return done;
}

/** What the write came to, each refusal named. */
export function describeLoaded(done: readonly Loaded[]): string[] {
  const count = (did: Loaded['did']) => done.filter((d) => d.did === did).length;
  return [
    `${count('added')} added, ${count('there')} already there, ${count('gone')} deleted by staff, ${count('refused')} refused`,
    ...done
      .filter((d) => d.did === 'refused')
      .map(({ key, why }) => `  ${key}: ${why ?? 'no reason given'}`),
  ];
}
