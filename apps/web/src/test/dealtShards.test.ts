import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { dealt } from './dealtShards';

const keys = {
  project: (f: { project: string }) => f.project,
  path: (f: { path: string }) => f.path,
};
const suite = fc.uniqueArray(
  fc.record({ project: fc.constantFrom('unit', 'unit-node', 'storybook'), path: fc.string() }),
  { selector: (f) => `${f.project} ${f.path}`, maxLength: 60 },
);

describe('a suite dealt into shards', () => {
  it('runs every file once, whatever order each shard found them in (property)', () => {
    fc.assert(
      fc.property(
        suite.chain((files) =>
          fc.integer({ min: 1, max: 8 }).chain((count) =>
            fc.record({
              files: fc.constant(files),
              found: fc.tuple(
                ...Array.from({ length: count }, () =>
                  fc.shuffledSubarray(files, { minLength: files.length }),
                ),
              ),
            }),
          ),
        ),
        ({ files, found }) => {
          const shards = found.map((seen, i) =>
            dealt(seen, { index: i + 1, count: found.length }, keys),
          );
          const ran = shards.flat();
          expect(ran).toHaveLength(files.length);
          expect(new Set(ran)).toEqual(new Set(files));
        },
      ),
    );
  });

  it('shares each project out to within one file, the last starting where the first ended', () => {
    const files = [
      ...Array.from({ length: 7 }, (_, i) => ({ project: 'unit', path: `a${i}` })),
      ...Array.from({ length: 5 }, (_, i) => ({ project: 'unit-node', path: `b${i}` })),
    ];
    const shards = [1, 2, 3].map((index) => dealt(files, { index, count: 3 }, keys));
    expect(shards.map((s) => s.length)).toEqual([4, 4, 4]);
    expect(shards.map((s) => s.filter((f) => f.project === 'unit').length)).toEqual([3, 2, 2]);
  });
});
