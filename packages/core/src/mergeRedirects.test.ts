/**
 * `followMergeRedirects` (B01-7b, D331): on a survivor's own line, a matched tombstone stands for its
 * survivor, so a line carrying a folded row's id resolves to the body it was folded into — once. A line
 * naming only tombstones (the loser's own) is left as it was.
 */

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CATALOG_ID_FIELDS,
  type CatalogIdField,
  followMergeRedirects,
  type IdMatch,
  resolveUpsert,
} from './bodyIdentity';

const m = (field: CatalogIdField, keys: string[]): IdMatch<string> => ({
  field,
  value: `${field}-v`,
  keys,
});

describe('followMergeRedirects', () => {
  it('Divol Pond: the survivor by OSM and NHD, its tombstone by 3DHP — one row, a patch', () => {
    const raw = [m('osmId', ['S']), m('nhdId', ['S']), m('threeDhpId', ['T'])];
    expect(resolveUpsert({ osmId: 'a', nhdId: 'b', threeDhpId: 'c' }, raw).action).toBe('merge');
    const { matches, redirected } = followMergeRedirects(raw, new Map([['T', 'S']]));
    expect(resolveUpsert({ osmId: 'a', nhdId: 'b', threeDhpId: 'c' }, matches)).toEqual({
      action: 'patch',
      key: 'S',
      matchedBy: ['osmId', 'nhdId', 'threeDhpId'],
    });
    expect(redirected).toEqual([
      { field: 'threeDhpId', value: 'threeDhpId-v', from: 'T', to: 'S' },
    ]);
  });

  it('a survivor and its tombstone on one id are one row, and nothing moves', () => {
    const { matches, redirected } = followMergeRedirects(
      [m('threeDhpId', ['S', 'T'])],
      new Map([['T', 'S']]),
    );
    expect(matches[0]?.keys).toEqual(['S']);
    expect(redirected).toEqual([]);
  });

  it('a dead-end chain (null) leaves the tombstone as itself', () => {
    const raw = [m('osmId', ['T']), m('nhdId', ['L'])];
    const { matches, redirected } = followMergeRedirects(raw, new Map([['T', null]]));
    expect(matches).toEqual(raw);
    expect(redirected).toEqual([]);
    expect(resolveUpsert({ osmId: 'a', nhdId: 'b' }, matches).action).toBe('merge');
  });

  it('a line naming only a tombstone (the loser’s own line) stays on it', () => {
    const raw = [m('osmId', ['T']), m('nhdId', ['T'])];
    const { matches, redirected } = followMergeRedirects(raw, new Map([['T', 'S']]));
    expect(matches).toEqual(raw);
    expect(redirected).toEqual([]);
    expect(resolveUpsert({ osmId: 'a', nhdId: 'b' }, matches)).toMatchObject({
      action: 'patch',
      key: 'T',
    });
  });

  it('a tombstone whose survivor the line does not name stays itself beside another live row', () => {
    const raw = [m('osmId', ['T']), m('nhdId', ['X'])];
    expect(followMergeRedirects(raw, new Map([['T', 'S']])).matches).toEqual(raw);
  });

  it('two live rows stay two rows', () => {
    const raw = [m('osmId', ['A']), m('nhdId', ['B'])];
    expect(followMergeRedirects(raw, new Map()).matches).toEqual(raw);
  });
});

describe('followMergeRedirects, for any corpus (fast-check)', () => {
  const live = ['A', 'B', 'C'];
  const tombs = ['T1', 'T2', 'T3', 'T4'];
  /** Each tombstone ends at a live row, or dead-ends. */
  const survivorArb = fc
    .tuple(...tombs.map(() => fc.option(fc.constantFrom(...live), { nil: null })))
    .map((to) => new Map<string, string | null>(tombs.map((t, i) => [t, to[i] ?? null])));
  const matchesArb = fc
    .subarray([...CATALOG_ID_FIELDS], { minLength: 1 })
    .chain((fields) =>
      fc.tuple(
        ...fields.map((field) =>
          fc
            .uniqueArray(fc.constantFrom(...live, ...tombs), { maxLength: 3 })
            .map((keys) => m(field, keys)),
        ),
      ),
    );
  const directOf = (raw: IdMatch<string>[]) =>
    new Set(raw.flatMap((x) => x.keys.filter((k) => live.includes(k))));
  /** Where one named row should land: its survivor when the line names that survivor, else itself. */
  const landing = (key: string, survivorOf: Map<string, string | null>, direct: Set<string>) => {
    const to = survivorOf.get(key) ?? null;
    return to !== null && direct.has(to) ? to : key;
  };

  it('every named row lands on its survivor exactly when the line names that survivor', () => {
    fc.assert(
      fc.property(matchesArb, survivorArb, (raw, survivorOf) => {
        const direct = directOf(raw);
        const out = followMergeRedirects(raw, survivorOf).matches;
        raw.forEach((match, i) => {
          const want = [...new Set(match.keys.map((k) => landing(k, survivorOf, direct)))];
          expect(out[i]?.keys).toEqual(want);
        });
      }),
    );
  });

  it('a line naming no live row is left exactly as it was', () => {
    fc.assert(
      fc.property(matchesArb, survivorArb, (raw, survivorOf) => {
        const onlyTombs = raw.map((x) => ({ ...x, keys: x.keys.filter((k) => tombs.includes(k)) }));
        const { matches, redirected } = followMergeRedirects(onlyTombs, survivorOf);
        expect(matches).toEqual(onlyTombs);
        expect(redirected).toEqual([]);
      }),
    );
  });

  it('when every named row lands on one live body, the verdict is a patch of it', () => {
    fc.assert(
      fc.property(matchesArb, survivorArb, (raw, survivorOf) => {
        const direct = directOf(raw);
        const ends = new Set(raw.flatMap((x) => x.keys.map((k) => landing(k, survivorOf, direct))));
        const [only] = [...ends];
        if (ends.size !== 1 || only === undefined || !live.includes(only)) return;
        if (!raw.every((x) => x.keys.length > 0)) return;
        const ids = Object.fromEntries(raw.map((x) => [x.field, x.value]));
        const verdict = resolveUpsert(ids, followMergeRedirects(raw, survivorOf).matches);
        expect(verdict).toMatchObject({ action: 'patch', key: only });
      }),
    );
  });

  it('only an id no named live row holds itself moves, and only from a tombstone to its survivor', () => {
    fc.assert(
      fc.property(matchesArb, survivorArb, (raw, survivorOf) => {
        const direct = directOf(raw);
        for (const r of followMergeRedirects(raw, survivorOf).redirected) {
          expect(survivorOf.get(r.from)).toBe(r.to);
          expect(direct.has(r.to)).toBe(true);
          const match = raw.find((x) => x.field === r.field);
          expect(match?.keys).toContain(r.from);
          expect(match?.keys).not.toContain(r.to);
        }
      }),
    );
  });

  it('with no tombstones it changes nothing', () => {
    fc.assert(
      fc.property(matchesArb, (raw) => {
        const liveOnly = raw.map((x) => ({ ...x, keys: x.keys.filter((k) => live.includes(k)) }));
        expect(followMergeRedirects(liveOnly, new Map()).matches).toEqual(liveOnly);
      }),
    );
  });
});
