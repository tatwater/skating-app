import type { DepthSource } from '@skating/core';

import { DEPTH_SOURCES, ladderCountName, ladderOfCounts } from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { LadderTally, ladderOf } from './ladderTally';

const counted = (tally: LadderTally) => {
  const counts = new Map<string, number>();
  tally.record({ count: (name, value) => counts.set(name, value) });
  return counts;
};

describe('ladderOf', () => {
  it('reads the sources it knows with a finite count, and nothing else', () => {
    expect(
      ladderOf({
        updated: 3,
        ladder: { cslap: 2, globathy: -1, nope: 4, osm_tag: Number.NaN, lagos_us: '1' },
      }),
    ).toEqual({ cslap: 2, globathy: -1 });
    expect(ladderOf({ ladder: {} })).toEqual({});
  });

  it('is null for an answer that carries no ladder (a deployment from before it)', () => {
    for (const answer of [
      undefined,
      null,
      3,
      'x',
      { updated: 1 },
      { ladder: null },
      { ladder: [1] },
      { ladder: 2 },
    ]) {
      expect(ladderOf(answer)).toBeNull();
    }
  });
});

describe('LadderTally', () => {
  it('sums the moves over batches and writes every source, zeros included', () => {
    const tally = new LadderTally();
    tally.add({ ladder: { cslap: 2, globathy: -2 } });
    tally.add({ ladder: { cslap: 1, hydrolakes_modeled: -1 } });
    tally.add({ ladder: {} });
    const counts = counted(tally);
    expect(counts.size).toBe(DEPTH_SOURCES.length);
    expect(counts.get(ladderCountName('cslap'))).toBe(3);
    expect(counts.get(ladderCountName('globathy'))).toBe(-2);
    expect(counts.get(ladderCountName('hydrolakes_modeled'))).toBe(-1);
    expect(counts.get(ladderCountName('operator'))).toBe(0);
    expect(tally.recorded).toBe(true);
  });

  it('records all nine at 0 when every batch moved nothing, so the page reads 0, not "not recorded"', () => {
    const tally = new LadderTally();
    tally.add({ ladder: {} });
    tally.add({ ladder: {} });
    const counts = counted(tally);
    expect(tally.recorded).toBe(true);
    expect(counts.size).toBe(DEPTH_SOURCES.length);
    expect([...counts.values()].every((n) => n === 0)).toBe(true);
    expect(ladderOfCounts(tally.counts())).toEqual(
      Object.fromEntries(DEPTH_SOURCES.map((s) => [s, 0])),
    );
  });

  it('records nothing against an old deployment, so the page reads "not recorded"', () => {
    const tally = new LadderTally();
    tally.add({ updated: 4 });
    tally.add({ updated: 1 });
    expect(tally.recorded).toBe(false);
    expect(tally.counts()).toEqual([]);
    expect(counted(tally).size).toBe(0);
    expect(ladderOfCounts(tally.counts())).toBeNull();
  });

  it('records nothing with no batch applied, and nothing for a run that straddled a deploy', () => {
    expect(new LadderTally().counts()).toEqual([]);
    const straddled = new LadderTally();
    straddled.add({ ladder: { cslap: 1 } });
    straddled.add({ updated: 1 });
    expect(straddled.recorded).toBe(false);
    expect(straddled.counts()).toEqual([]);
  });

  it('round-trips through core: the counts read back as the summed moves', () => {
    const source = fc.constantFrom(...DEPTH_SOURCES);
    const batch = fc.dictionary(source, fc.integer({ min: -50, max: 50 }));
    fc.assert(
      fc.property(fc.array(batch, { minLength: 1, maxLength: 30 }), (batches) => {
        const tally = new LadderTally();
        const expected = new Map<DepthSource, number>();
        for (const b of batches) {
          tally.add({ updated: 0, ladder: b });
          for (const [s, n] of Object.entries(b) as [DepthSource, number][]) {
            expected.set(s, (expected.get(s) ?? 0) + n);
          }
        }
        const read = ladderOfCounts(tally.counts());
        expect(read).not.toBeNull();
        for (const s of DEPTH_SOURCES) expect(read?.[s]).toBe(expected.get(s) ?? 0);
      }),
    );
  });
});
