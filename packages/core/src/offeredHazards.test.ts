import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { LatLng } from './geometry';
import {
  inShownOrder,
  keepOrder,
  NOTHING_OFFERED,
  nearestHazards,
  OFFERED_HAZARDS_MAX,
  type OfferedFacts,
  type OfferedOrder,
  offeredHazards,
  offeredOrderWords,
  theRestWords,
  withTheRest,
} from './offeredHazards';

const at = (id: string, lat: number) => ({
  id,
  bbox: { minLat: lat, maxLat: lat, minLng: -72, maxLng: -72 },
});
/** Twelve down a lake, from south to north. */
const LAKE = Array.from({ length: 12 }, (_, i) => at(`h${i}`, 44 + i / 100));
const SOUTH: LatLng = { lat: 44, lng: -72 };
const NORTH: LatLng = { lat: 44.11, lng: -72 };

const facts = (over: Partial<OfferedFacts> = {}): OfferedFacts => ({
  open: true,
  up: LAKE.map((h) => h.id),
  hazards: LAKE,
  passed: [],
  answered: [],
  near: SOUTH,
  ...over,
});

describe('nearestHazards', () => {
  it('is a handful, the nearest first, and the lake’s own order with nowhere to go by', () => {
    expect(nearestHazards(LAKE, NORTH)[0]).toBe('h11');
    expect(nearestHazards(LAKE, NORTH)).toHaveLength(OFFERED_HAZARDS_MAX);
    expect(nearestHazards([...LAKE].reverse(), undefined)[0]).toBe('h11');
  });
});

describe('offeredHazards', () => {
  it('goes by where they are until it’s looked at, and by nothing they say after', () => {
    const folded = offeredHazards(NOTHING_OFFERED, facts({ open: false }));
    expect(folded.rows[0]).toBe('h0');
    // Nobody has seen it, so it can still be the ones by the launch they've since chosen.
    const opened = offeredHazards(folded.list, facts({ near: NORTH }));
    expect(opened.rows).toEqual(['h11', 'h10', 'h9', 'h8', 'h7', 'h6', 'h5', 'h4']);
    // Another launch, or none: not a row in, out or past another.
    for (const near of [SOUTH, undefined])
      expect(offeredHazards(opened.list, facts({ near })).rows).toEqual(opened.rows);
    // Folded and opened again, the ones by the launch have come in after the rest.
    const again = offeredHazards(
      offeredHazards(opened.list, facts({ near: SOUTH, open: false })).list,
      facts({ near: SOUTH }),
    );
    expect(again.rows).toEqual([...opened.rows, 'h0', 'h1', 'h2', 'h3']);
  });

  it('with a bay to go by, starts with that bay’s own; one found after moves no row that’s been seen', () => {
    const bay = (south: number, north: number) => ({
      lat: (south + north) / 2,
      lng: -72,
      bay: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [-72.01, south],
            [-71.99, south],
            [-71.99, north],
            [-72.01, north],
            [-72.01, south],
          ],
        ],
      },
    });
    // Eight of the twelve are as near its middle as h9 is to h5, and only its own are in it.
    const long = offeredHazards(NOTHING_OFFERED, facts({ near: bay(44.045, 44.115) }));
    expect(new Set(long.rows.slice(0, 7))).toEqual(
      new Set(['h5', 'h6', 'h7', 'h8', 'h9', 'h10', 'h11']),
    );
    expect(long.rows[7]).toBe('h4');
    const other = offeredHazards(long.list, facts({ near: bay(43.99, 44.025) }));
    expect(other.rows).toEqual(long.rows);
  });

  it('waits for the lake: what it’s settled from is where they were when there was a list to see', () => {
    const none = offeredHazards(NOTHING_OFFERED, facts({ hazards: [], up: [], near: undefined }));
    expect(none).toEqual({ rows: [], more: 0, list: { shown: [] } });
    expect(offeredHazards(none.list, facts({ near: NORTH })).rows[0]).toBe('h11');
  });

  it('has no rows until everything over them and in them is known, and has the same ones when it is', () => {
    const waiting = offeredHazards(NOTHING_OFFERED, facts({ ready: false, answered: ['h9'] }));
    expect(waiting).toEqual({ rows: [], more: 0, list: { shown: [] } });
    const { rows, list } = offeredHazards(waiting.list, facts({ near: NORTH }));
    expect(rows[0]).toBe('h11');
    // The panel gone and back, asking again: nothing it had is forgotten.
    const back = offeredHazards(list, facts({ ready: false, near: SOUTH }));
    expect(back.list).toBe(list);
    expect(offeredHazards(back.list, facts({ near: SOUTH })).rows).toEqual(rows);
  });

  it('says how many more the lake has, and brings the rest in after, by the order it was settled in', () => {
    const opened = offeredHazards(NOTHING_OFFERED, facts({ from: { is: 'middle' } }));
    expect(opened.more).toBe(4);
    // One launch since, then another: the rest are still nearest the middle first, as the line says.
    const all = offeredHazards(withTheRest(opened.list), facts({ near: NORTH }));
    expect(all.rows).toEqual([...opened.rows, 'h8', 'h9', 'h10', 'h11']);
    expect(all.more).toBe(0);
    // So choosing a launch later has nothing left to bring in, folded and opened again or not.
    const folded = offeredHazards(all.list, facts({ near: NORTH, open: false }));
    expect(offeredHazards(folded.list, facts({ near: NORTH })).rows).toEqual(all.rows);
    // One that goes up later comes in last.
    const grown = facts({ hazards: [at('new', 44), ...LAKE], up: ['new', ...facts().up] });
    expect(offeredHazards(folded.list, grown).rows).toEqual([...all.rows, 'new']);
    // With a track, it's the ones they didn't go past.
    const tracked = offeredHazards(NOTHING_OFFERED, facts({ passed: ['h5', 'h4'] }));
    expect(tracked.more).toBe(10);
    expect(offeredHazards(withTheRest(tracked.list), facts({ passed: ['h5', 'h4'] })).rows).toEqual(
      ['h5', 'h4', 'h0', 'h1', 'h2', 'h3', 'h6', 'h7', 'h8', 'h9', 'h10', 'h11'],
    );
    expect([1, 4].map(theRestWords)).toEqual(['Show the other one', 'Show the other 4']);
  });

  it('says what it’s in order of, and never of a launch chosen since', () => {
    const from = { is: 'launch', name: 'Fox Landing' } as const;
    const { list } = offeredHazards(NOTHING_OFFERED, facts({ from }));
    expect(list.order).toEqual({ near: SOUTH, from });
    const later = offeredHazards(list, facts({ near: NORTH, from: { is: 'launch', name: 'Elm' } }));
    expect(later.list.order).toEqual(list.order);
    const say = (order: OfferedOrder['from'], now: LatLng = SOUTH) =>
      offeredOrderWords({ near: SOUTH, from: order }, now);
    expect(say(from, NORTH)).toBe('Starts with the ones nearest Fox Landing');
    expect(say({ is: 'middle' }, NORTH)).toBe(
      'Starts with the ones nearest the middle of the lake',
    );
    expect(say({ is: 'launch' })).toBe('Starts with the ones nearest your launch');
    expect(say({ is: 'launch' }, NORTH)).toBe(
      'Starts with the ones nearest the launch you had before',
    );
    expect(say({ is: 'spot' })).toBe('Starts with the ones nearest the spot you marked');
    expect(say({ is: 'bay', name: 'Alton Bay' }, NORTH)).toBe(
      'Starts with the ones nearest Alton Bay',
    );
    expect(say({ is: 'spot' }, NORTH)).toBe('Starts with the ones nearest the spot you had before');
  });

  it('has nothing to say of the order where there’s none: one row, a track, or nowhere to go by', () => {
    const from = { is: 'middle' } as const;
    for (const none of [
      { hazards: LAKE.slice(0, 1) },
      { passed: ['h3', 'h2'] },
      { near: undefined },
      { from: undefined },
    ]) {
      const { list } = offeredHazards(NOTHING_OFFERED, facts({ from, ...none }));
      expect(list.order).toBeUndefined();
      // And it has nothing later either: a line that came in would push the rows down.
      expect(offeredHazards(list, facts({ from })).list.order).toBeUndefined();
    }
  });

  it('a new one, a passed one and an answered one come in last, and one that’s off the map leaves', () => {
    const { rows, list } = offeredHazards(NOTHING_OFFERED, facts());
    const closer = at('new', 44);
    const grown = offeredHazards(
      list,
      facts({ hazards: [closer, ...LAKE], up: ['new', ...facts().up] }),
    );
    expect(grown.rows).toEqual([...rows, 'new']);
    expect(offeredHazards(list, facts({ passed: ['h10', 'h2'] })).rows).toEqual([...rows, 'h10']);
    expect(offeredHazards(list, facts({ answered: ['h9'] })).rows).toEqual([...rows, 'h9']);
    const gone = offeredHazards(list, facts({ up: facts().up.filter((id) => id !== 'h3') }));
    expect(gone.rows).toEqual(rows.filter((id) => id !== 'h3'));
    // Back on the map, it's where it was.
    expect(offeredHazards(gone.list, facts()).rows).toEqual(rows);
  });

  it('a row answered for stays when the answer is taken back, their own hazard’s too', () => {
    const own = [...facts().up, 'mine'];
    const { list, rows } = offeredHazards(NOTHING_OFFERED, facts({ up: own, answered: ['mine'] }));
    expect(rows.at(-1)).toBe('mine');
    expect(offeredHazards(list, facts({ up: own })).rows).toEqual(rows);
  });

  it('whatever is chosen, answered or posted, no row that has been seen ever passes another', () => {
    const ids = fc.uniqueArray(fc.constantFrom(...LAKE.map((h) => h.id)), { maxLength: 12 });
    const change = fc.record({
      open: fc.boolean(),
      ready: fc.boolean(),
      all: fc.boolean(),
      from: fc.constantFrom({ is: 'middle' } as const, { is: 'spot' } as const, undefined),
      up: ids,
      passed: ids,
      answered: ids,
      near: fc.option(
        fc.record({ lat: fc.double({ min: 43, max: 45, noNaN: true }), lng: fc.constant(-72) }),
        {
          nil: undefined,
        },
      ),
    });
    fc.assert(
      fc.property(fc.array(change, { maxLength: 15 }), (changes) => {
        let list = NOTHING_OFFERED;
        const seen: string[] = [];
        let said: { order: OfferedOrder | undefined } | undefined;
        for (const { all, ...each } of changes) {
          if (all) list = withTheRest(list);
          const now = offeredHazards(list, {
            ...each,
            hazards: LAKE.filter((h) => each.up.includes(h.id)),
          });
          list = now.list;
          expect(new Set(now.rows).size).toBe(now.rows.length);
          // The ones seen before are first, in the order they were first seen in.
          expect(now.rows.filter((id) => seen.includes(id))).toEqual(
            seen.filter((id) => now.rows.includes(id)),
          );
          expect(now.rows.slice(0, seen.filter((id) => now.rows.includes(id)).length)).toEqual(
            seen.filter((id) => now.rows.includes(id)),
          );
          // The line over them is there from the first and never another one.
          if (each.open && now.rows.length > 0) said ??= { order: list.order };
          if (said !== undefined) expect(list.order).toEqual(said.order);
          // Asked for, they are all there; and what isn't is counted.
          if (each.ready)
            expect(now.rows.length + now.more).toBeGreaterThanOrEqual(new Set(each.up).size);
          if (each.ready && list.all) expect(now.more).toBe(0);
          if (each.open) for (const id of now.rows) if (!seen.includes(id)) seen.push(id);
        }
      }),
    );
  });

  it('on screen, where they got on changes nothing at all', () => {
    const near = fc.option(
      fc.record({
        lat: fc.double({ min: 43, max: 45, noNaN: true }),
        lng: fc.double({ min: -73, max: -71, noNaN: true }),
      }),
      { nil: undefined },
    );
    fc.assert(
      fc.property(near, fc.array(near, { minLength: 1, maxLength: 8 }), (first, then) => {
        const opened = offeredHazards(NOTHING_OFFERED, facts({ near: first }));
        let { list } = opened;
        for (const each of then) {
          const now = offeredHazards(list, facts({ near: each }));
          expect(now.rows).toEqual(opened.rows);
          list = now.list;
        }
      }),
    );
  });
});

describe('inShownOrder', () => {
  const row = (id: string, at = 0) => ({ id, at });
  const idOf = (r: { id: string }) => r.id;

  it('keeps each where it was, as it is now, drops what’s gone and adds what’s new at the end', () => {
    expect(inShownOrder([row('new'), row('b', 2), row('a', 1)], ['a', 'gone', 'b'], idOf)).toEqual([
      row('a', 1),
      row('b', 2),
      row('new'),
    ]);
  });

  it('is the order it’s given when nothing has been shown', () => {
    expect(inShownOrder([row('b'), row('a')], [], idOf).map(idOf)).toEqual(['b', 'a']);
  });
});

describe('keepOrder', () => {
  it('has what was shown first and as it was, and each once', () => {
    expect(keepOrder(['b', 'a'], ['a', 'c', 'b', 'd', 'c'])).toEqual(['b', 'a', 'c', 'd']);
  });
});
