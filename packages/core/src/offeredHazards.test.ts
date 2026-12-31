import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { LatLng } from './geometry';
import {
  keepOrder,
  NOTHING_OFFERED,
  nearestHazards,
  OFFERED_HAZARDS_MAX,
  type OfferedFacts,
  offeredHazards,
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

  it('waits for the lake: what it’s settled from is where they were when there was a list to see', () => {
    const none = offeredHazards(NOTHING_OFFERED, facts({ hazards: [], up: [], near: undefined }));
    expect(none).toEqual({ rows: [], list: { shown: [] } });
    expect(offeredHazards(none.list, facts({ near: NORTH })).rows[0]).toBe('h11');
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
        for (const each of changes) {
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

describe('keepOrder', () => {
  it('has what was shown first and as it was, and each once', () => {
    expect(keepOrder(['b', 'a'], ['a', 'c', 'b', 'd', 'c'])).toEqual(['b', 'a', 'c', 'd']);
  });
});
