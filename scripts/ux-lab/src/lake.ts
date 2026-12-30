/** A lake's outline from dev, by the same public reads the app's search and lake page make. Nothing is written. */

import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';
import type { Outline } from './gpx';

export interface Lake {
  id: string;
  name: string;
  states: string[];
  outline: Outline;
}

const DEV = /^https:\/\/agile-bee-397\./;

export async function findLake(want: {
  name?: string | undefined;
  id?: string | undefined;
  state?: string | undefined;
}): Promise<Lake> {
  const url = process.env.VITE_CONVEX_URL ?? '';
  if (!DEV.test(url)) throw new Error('The Convex address is not dev’s. The lab only reads dev.');
  const convex = new ConvexHttpClient(url);
  let id = want.id;
  if (id === undefined) {
    const hits = (await convex.query(
      anyApi.waterBodies?.searchByName as never,
      {
        query: want.name ?? '',
        limit: 20,
        bodiesOnly: true,
      } as never,
    )) as { waterBodyId: string; name: string; states?: string[] }[];
    const same = hits.filter(
      (h) =>
        h.name.toLowerCase() === (want.name ?? '').toLowerCase() &&
        (want.state === undefined || h.states?.includes(want.state)),
    );
    if (same.length !== 1) {
      const list = (same.length > 0 ? same : hits)
        .slice(0, 10)
        .map((h) => `${h.name} (${(h.states ?? []).join(', ')}) --lake-id ${h.waterBodyId}`);
      throw new Error(
        `${same.length === 0 ? 'No lake goes by exactly that name' : 'Several lakes do'}: ${list.join('; ') || 'nothing close'}`,
      );
    }
    id = same[0]?.waterBodyId;
  }
  const found = (await convex.query(
    anyApi.waterBodies?.get as never,
    {
      waterBodyId: id,
    } as never,
  )) as {
    available: boolean;
    body?: { _id: string; name: string; states?: string[]; polygon: Outline };
  } | null;
  if (!found?.available || !found.body) throw new Error('That lake isn’t on dev’s map.');
  const { _id, name, states, polygon } = found.body;
  return { id: _id, name, states: states ?? [], outline: polygon };
}
