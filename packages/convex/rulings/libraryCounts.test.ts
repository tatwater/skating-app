import { tallyCounts } from '@skating/core';
import { describe, expect, test } from 'vitest';
import { footprintOf } from '../convex/lib/bodyLibrary';
import { countAddressOf, removedCountDeltas } from './libraryCounts';

type Rows = Parameters<typeof footprintOf>[0];

const row = (scope: string, over: Record<string, unknown> = {}) =>
  ({
    waterBodyId: 'b',
    scope,
    lane: 'catalog',
    standing: 'listed',
    name: 'Pond',
    nameKey: 'pond',
    aliases: [],
    searchText: 'pond',
    bodyClass: 'lake',
    classKey: 'lake',
    states: ['VT'],
    outline: 'polygon',
    hasPutIns: false,
    reports: 0,
    everReported: false,
    completeHave: 0,
    completeOf: 6,
    curated: false,
    asks: 0,
    intake: false,
    awaitingEnrichment: false,
    missing: [],
    ...over,
  }) as unknown as Rows[number];

describe('the library counts without some bodies', () => {
  test('taking a body away undoes exactly what its rows added', () => {
    const one: Rows = [row('*'), row('VT')];
    const two: Rows = [row('*', { bodyClass: 'reservoir' }), row('NH')];
    const both = tallyCounts([footprintOf(one), footprintOf(two)].flatMap((f) => (f ? [f] : [])));
    const onlyTwo = tallyCounts([footprintOf(two)].flatMap((f) => (f ? [f] : [])));
    const deltas = removedCountDeltas([one]);
    for (const [address, n] of both) {
      expect(n + (deltas.get(address) ?? 0) || undefined, address).toBe(onlyTwo.get(address));
    }
    for (const address of deltas.keys()) expect(both.has(address), address).toBe(true);
    expect(removedCountDeltas([[row('VT')]]).size).toBe(0);
  });

  test('a count row’s address is the library’s own', () => {
    const [address] = tallyCounts([
      footprintOf([row('*')]) as NonNullable<ReturnType<typeof footprintOf>>,
    ]).keys();
    const [lane, scope, key] = (address as string).split('\u0001');
    expect(countAddressOf({ lane: lane ?? '', scope: scope ?? '', key: key ?? '' })).toBe(address);
  });
});
