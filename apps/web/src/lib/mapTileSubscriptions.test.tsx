/**
 * The map's tile subscriptions against a fake `useQueries` that behaves as Convex's does: a request
 * record handed in again by identity changes nothing; a new record is diffed by key — a key added is
 * a new subscription (one read of that tile), a key gone is released. What these pin is how many
 * reads a pan costs, and that the map never blinks while a new tile is on its way.
 */

import type { MapRow, MapTileKey } from '@skating/core';
import { type BBox, mapTileId, mapTileKeys } from '@skating/core';
import { renderHook } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Answer = { rows: MapRow[]; truncated: boolean };

const server = {
  answers: new Map<string, Answer | Error>(),
  live: new Set<string>(),
  reads: 0,
  released: 0,
  lastRecord: null as unknown,
  records: 0,
};

vi.mock('convex/react', () => ({
  useQueries: (record: Record<string, { query: unknown; args: { tile: unknown } }>) => {
    if (record !== server.lastRecord) {
      server.records++;
      server.lastRecord = record;
      const next = new Set(Object.keys(record));
      for (const key of next) if (!server.live.has(key)) server.reads++;
      for (const key of server.live) if (!next.has(key)) server.released++;
      server.live = next;
      for (const req of Object.values(record)) {
        expect(getFunctionName(req.query as never)).toBe('mapTiles:mapTile');
      }
    }
    return Object.fromEntries(Object.keys(record).map((key) => [key, server.answers.get(key)]));
  },
}));

const { useMapTiles, nextHeld, noteRefused, noteTruncated } = await import(
  './mapTileSubscriptions'
);

function row(id: string, at: { lat: number; lng: number }, stamp = 's1'): MapRow {
  return {
    id,
    name: id,
    type: 'lakePond',
    standing: 'active',
    anchor: at,
    centroid: at,
    bbox: {
      minLat: at.lat - 0.01,
      minLng: at.lng - 0.01,
      maxLat: at.lat + 0.01,
      maxLng: at.lng + 0.01,
    },
    stamp,
    coarseVertices: 10,
    fullVertices: 40,
  };
}

// Burlington at z10: two tiles side by side (level 8 tiles are ~1.4° a side).
const BURLINGTON: BBox = { minLng: -73.4, minLat: 44.3, maxLng: -72.9, maxLat: 44.7 };
const NUDGED: BBox = { minLng: -73.3, minLat: 44.35, maxLng: -72.8, maxLat: 44.65 };
const EAST: BBox = { minLng: -72.0, minLat: 44.3, maxLng: -71.5, maxLat: 44.7 };

const ids = (viewport: BBox, zoom: number) => mapTileKeys(viewport, zoom).map(mapTileId);

/** Answer every tile of a view: one body at each tile's middle-ish, named by its tile. */
function answerAll(viewport: BBox, zoom: number, extra: Record<string, MapRow[]> = {}) {
  for (const key of mapTileKeys(viewport, zoom)) {
    const id = mapTileId(key);
    server.answers.set(id, {
      rows: [row(`body@${id}`, { lat: 44.5, lng: -73 }), ...(extra[id] ?? [])],
      truncated: false,
    });
  }
}

beforeEach(() => {
  server.answers.clear();
  server.live = new Set();
  server.reads = 0;
  server.released = 0;
  server.lastRecord = null;
  server.records = 0;
});
afterEach(() => vi.restoreAllMocks());

type Props = { viewport: BBox; zoom: number; enabled: boolean; favorites?: MapRow[] };
const mount = (initial: Props) =>
  renderHook(
    (p: Props) => useMapTiles({ viewport: p.viewport, zoom: p.zoom }, p.enabled, p.favorites),
    { initialProps: initial },
  );

describe('subscriptions across pans', () => {
  it('subscribes one tile per key, and a pan inside them reads nothing', () => {
    expect(ids(BURLINGTON, 10)).toHaveLength(2);
    expect(ids(NUDGED, 10)).toEqual(ids(BURLINGTON, 10));
    answerAll(BURLINGTON, 10);
    const view = mount({ viewport: BURLINGTON, zoom: 10, enabled: true });
    expect(server.reads).toBe(2);
    const rows = view.result.current.rows;
    view.rerender({ viewport: NUDGED, zoom: 10.4, enabled: true });
    view.rerender({ viewport: BURLINGTON, zoom: 10.9, enabled: true });
    // The same request record each time: no new subscription, no released one.
    expect(server.records).toBe(1);
    expect(server.reads).toBe(2);
    expect(server.released).toBe(0);
    expect(view.result.current.rows).toBe(rows);
  });

  it("keeps a subscribed tile's last answer when it reads undefined for a moment", () => {
    answerAll(BURLINGTON, 10);
    const view = mount({ viewport: BURLINGTON, zoom: 10, enabled: true });
    const rows = view.result.current.rows;
    // Convex re-keying a watch hands back `undefined` until the cached answer is re-read.
    server.answers.clear();
    view.rerender({ viewport: BURLINGTON, zoom: 10, enabled: true });
    expect(view.result.current.rows).toBe(rows);
  });

  it('a pan into a new tile reads only that tile and releases the one left behind', () => {
    // Every body here is long enough to reach both views, so what is drawn is the tiles' doing.
    const wide = (id: string) => ({
      ...row(id, { lat: 44.5, lng: -73 }),
      bbox: { minLat: 44.4, minLng: -73.5, maxLat: 44.6, maxLng: -71.4 },
    });
    for (const id of ids(BURLINGTON, 10)) {
      server.answers.set(id, { rows: [wide(`body@${id}`)], truncated: false });
    }
    const view = mount({ viewport: BURLINGTON, zoom: 10, enabled: true });
    const before = ids(BURLINGTON, 10);
    const after = ids(EAST, 10);
    const shared = after.filter((id) => before.includes(id));
    expect(shared).toHaveLength(1);
    view.rerender({ viewport: EAST, zoom: 10, enabled: true });
    expect(server.reads).toBe(3);
    expect(server.released).toBe(1);
    // The new tile hasn't answered: the departed tile's bodies stay, so nothing blinks…
    const departed = before.find((id) => !after.includes(id)) as string;
    const arrived = after.find((id) => !before.includes(id)) as string;
    const drawn = () => view.result.current.rows?.map((r) => r.id).sort();
    expect(drawn()).toEqual(before.map((id) => `body@${id}`).sort());
    // …and leave once it does.
    server.answers.set(arrived, { rows: [wide(`body@${arrived}`)], truncated: false });
    view.rerender({ viewport: EAST, zoom: 10, enabled: true });
    expect(drawn()).toEqual(after.map((id) => `body@${id}`).sort());
    expect(drawn()).not.toContain(`body@${departed}`);
  });

  it('a zoom to a new level keeps the old bodies until every new tile answers', () => {
    answerAll(BURLINGTON, 10);
    const view = mount({ viewport: BURLINGTON, zoom: 10, enabled: true });
    view.rerender({ viewport: BURLINGTON, zoom: 11, enabled: true });
    expect(view.result.current.lod).toBe('full');
    const fresh = ids(BURLINGTON, 11);
    expect(server.reads).toBe(2 + fresh.length);
    expect(view.result.current.rows).toHaveLength(2);
    // Departed tiles' bodies have no tile now: their outlines aren't fetched at the new level.
    expect(view.result.current.outlineRows).toEqual([]);
    expect(view.result.current.tileOf(`body@${ids(BURLINGTON, 10)[0]}`)).toBeUndefined();
    // One of several answers: still covering with the old.
    const [first, ...rest] = fresh;
    server.answers.set(first as string, {
      rows: [row('z11a', { lat: 44.5, lng: -73 })],
      truncated: false,
    });
    view.rerender({ viewport: BURLINGTON, zoom: 11, enabled: true });
    expect(view.result.current.rows?.map((r) => r.id)).toContain('z11a');
    expect(view.result.current.rows?.length).toBe(rest.length > 0 ? 3 : 1);
    answerAll(BURLINGTON, 11);
    view.rerender({ viewport: BURLINGTON, zoom: 11, enabled: true });
    expect(view.result.current.rows?.every((r) => r.id.startsWith('body@11/'))).toBe(true);
  });

  it('holds nothing while hidden, and resubscribes when shown', () => {
    answerAll(BURLINGTON, 10);
    const view = mount({ viewport: BURLINGTON, zoom: 10, enabled: true });
    view.rerender({ viewport: BURLINGTON, zoom: 10, enabled: false });
    expect(server.live.size).toBe(0);
    expect(view.result.current.rows).toBeUndefined();
    expect(view.result.current.tiles).toEqual([]);
    view.rerender({ viewport: BURLINGTON, zoom: 10, enabled: true });
    expect(server.reads).toBe(4);
    expect(view.result.current.rows).toHaveLength(2);
  });

  it('reads no tile below the widest zoom, and draws the favorites in view there', () => {
    const fav = row('fav', { lat: 44.5, lng: -73.1 });
    const far = row('far', { lat: 40, lng: -100 });
    const view = mount({ viewport: BURLINGTON, zoom: 5, enabled: true, favorites: [fav, far] });
    expect(server.reads).toBe(0);
    expect(view.result.current.rows).toEqual([fav]);
    expect(view.result.current.lod).toBe('coarse');
    const loading = mount({ viewport: BURLINGTON, zoom: 5, enabled: true });
    expect(loading.result.current.rows).toBeUndefined();
  });

  it('a refused tile still covers the view, so the old level is let go', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    answerAll(BURLINGTON, 10);
    const view = mount({ viewport: BURLINGTON, zoom: 10, enabled: true });
    expect(view.result.current.rows).toHaveLength(2);
    // Zoom in: every new tile is refused (an Error stays one until its reads change).
    for (const id of ids(BURLINGTON, 11)) server.answers.set(id, new Error('too many reads'));
    view.rerender({ viewport: BURLINGTON, zoom: 11, enabled: true });
    expect(view.result.current.rows).toEqual([]);
    warn.mockRestore();
  });

  it('a tile refused after it answered keeps its last answer', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    answerAll(BURLINGTON, 10);
    const view = mount({ viewport: BURLINGTON, zoom: 10, enabled: true });
    const [a] = ids(BURLINGTON, 10) as [string];
    server.answers.set(a, new Error('refused'));
    view.rerender({ viewport: BURLINGTON, zoom: 10, enabled: true });
    expect(view.result.current.rows?.map((r) => r.id)).toContain(`body@${a}`);
    warn.mockRestore();
  });

  it('logs a refused tile once, in development only', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    noteRefused('9/1/1', new Error('x'), false);
    expect(warn).not.toHaveBeenCalled();
    noteRefused('9/1/1', new Error('x'), true);
    noteRefused('9/1/1', new Error('x'), true);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('is undefined until a tile answers, and draws nothing for a refused one', () => {
    const view = mount({ viewport: BURLINGTON, zoom: 10, enabled: true });
    expect(view.result.current.rows).toBeUndefined();
    const [a, b] = ids(BURLINGTON, 10) as [string, string];
    server.answers.set(a, new Error('boom'));
    server.answers.set(b, { rows: [row('b1', { lat: 44.5, lng: -73 })], truncated: false });
    view.rerender({ viewport: BURLINGTON, zoom: 10, enabled: true });
    expect(view.result.current.rows?.map((r) => r.id)).toEqual(['b1']);
  });
});

describe('rows and favorites', () => {
  it('merges the favorites in view, one row a body, and names each tiled body its tile', () => {
    const a = mapTileKeys(BURLINGTON, 10)[0] as MapTileKey;
    const both = row('both', { lat: 44.5, lng: -73.2 });
    answerAll(BURLINGTON, 10, { [mapTileId(a)]: [both] });
    const favOnly = row('favOnly', { lat: 44.4, lng: -73.0 });
    const favFar = row('favFar', { lat: 47, lng: -70 });
    const view = mount({
      viewport: BURLINGTON,
      zoom: 10,
      enabled: true,
      favorites: [{ ...both, stamp: 's1' }, favOnly, favFar],
    });
    const got = view.result.current.rows?.map((r) => r.id).sort();
    expect(got).toEqual(
      [...ids(BURLINGTON, 10).map((id) => `body@${id}`), 'both', 'favOnly'].sort(),
    );
    expect(view.result.current.tileOf('both')).toEqual(a);
    expect(view.result.current.tileOf('favOnly')).toBeUndefined();
    expect(view.result.current.outlineRows?.map((r) => r.id)).toContain('favOnly');
  });
});

describe('the viewport', () => {
  it('draws only the tile rows whose box meets the view, but fetches outlines for the whole tile', () => {
    const [first] = ids(BURLINGTON, 10) as [string];
    // A tile reaches past the screen: this body is in the tile's answer but far outside the view.
    answerAll(BURLINGTON, 10, { [first]: [row('beyond', { lat: 40, lng: -73 })] });
    const view = mount({ viewport: BURLINGTON, zoom: 10, enabled: true });
    expect(view.result.current.rows?.map((r) => r.id)).not.toContain('beyond');
    expect(view.result.current.rows).toHaveLength(2);
    expect(view.result.current.outlineRows?.map((r) => r.id)).toContain('beyond');
  });
});

describe('truncation', () => {
  it('logs a truncated tile once, in development only', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    noteTruncated('t/1/1', 600, false);
    expect(warn).not.toHaveBeenCalled();
    noteTruncated('t/1/1', 600, true);
    noteTruncated('t/1/1', 600, true);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('notes a truncated answer from the hook', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const id of ids(BURLINGTON, 10)) server.answers.set(id, { rows: [], truncated: true });
    mount({ viewport: BURLINGTON, zoom: 10, enabled: true });
    expect(
      warn.mock.calls.some(([m]) => String(m).includes(ids(BURLINGTON, 10)[0] as string)),
    ).toBe(true);
  });
});

describe('nextHeld', () => {
  const a: Answer = { rows: [], truncated: false };
  const b: Answer = { rows: [], truncated: false };
  it('keeps a held tile’s last answer while its subscription re-keys', () => {
    expect(nextHeld(new Map([['x', a]]), ['x'], [undefined]).get('x')).toBe(a);
    // Its last answer covers it, so a departed tile isn't kept on its account.
    expect([
      ...nextHeld(
        new Map([
          ['x', a],
          ['old', b],
        ]),
        ['x'],
        [undefined],
      ).keys(),
    ]).toEqual(['x']);
  });
  it('drops a departed tile once the view is covered, keeps it until then', () => {
    expect([...nextHeld(new Map([['old', a]]), ['new'], [b]).keys()]).toEqual(['new']);
    expect([...nextHeld(new Map([['old', a]]), ['new'], [undefined]).keys()]).toEqual(['old']);
  });
});
