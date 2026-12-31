/**
 * **An index read in the harness returns what the index holds** (`vitest.config.ts`,
 * `quickIndexReads`): the harness passes over most rows without `convex-test`'s full check. It never
 * does for a field inside another, so each row here holds its values twice, and an index on the inner
 * pair is asked the same question as one on the outer.
 */

import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { expect, test } from 'vitest';

const pair = { a: v.optional(v.any()), b: v.optional(v.any()) };
const schema = defineSchema({
  things: defineTable({ n: v.number(), ...pair, inner: v.object(pair) })
    .index('by_a_b', ['a', 'b'])
    .index('by_inner', ['inner.a', 'inner.b']),
});
const modules = import.meta.glob('./**/*.*s');

/** Values of every kind an index sorts, and ones that are nearly each other. */
const value = fc.constantFrom<unknown>(
  ...[undefined, null, true, false, [], ['a'], {}, { a: 1 }],
  ...[0, -0, 1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 0n, 1n],
  ...['', '0', '1', 'a', 'é', 'e\u0301', 'true'],
);
/** A few values a case, so rows share them and a read has something to find. */
const cases = fc
  .uniqueArray(value, { minLength: 2, maxLength: 4, comparator: 'SameValue' })
  .chain((few) => {
    const one = fc.constantFrom(...few);
    const op = fc.constantFrom('eq', 'gt', 'gte', 'lt', 'lte');
    return fc.record({
      all: fc.array(fc.record({ a: one, b: one }), { minLength: 5, maxLength: 25 }),
      a: one,
      more: fc.option(fc.tuple(op, one), { nil: null }),
      desc: fc.boolean(),
    });
  });

test('whatever the bound and whatever the rows hold (property)', async () => {
  let found = 0;
  await fc.assert(
    fc.asyncProperty(cases, async ({ all, a, more, desc }) => {
      const t = convexTest(schema, modules);
      const half = Math.floor(all.length / 2);
      const things = all.map((r, n) => ({ n, ...r, inner: r }));
      // Some committed, and some written by the transaction that reads them.
      await t.run(async (ctx) => {
        for (const thing of things.slice(0, half)) await ctx.db.insert('things', thing);
      });
      const [quick, full] = await t.run(async (ctx) => {
        for (const thing of things.slice(half)) await ctx.db.insert('things', thing);
        const order = desc ? 'desc' : 'asc';
        const outer = ctx.db.query('things').withIndex('by_a_b', (q) => {
          const first = q.eq('a', a);
          return more === null ? first : first[more[0] as 'eq']('b', more[1]);
        });
        const inner = ctx.db.query('things').withIndex('by_inner', (q) => {
          const first = q.eq('inner.a', a);
          return more === null ? first : first[more[0] as 'eq']('inner.b', more[1]);
        });
        return [await outer.order(order).collect(), await inner.order(order).collect()];
      });
      expect(quick.map((r) => r.n)).toEqual(full.map((r) => r.n));
      found += quick.length;
    }),
    { numRuns: 300 },
  );
  // Not all of them empty, which would hold of anything.
  expect(found).toBeGreaterThan(500);
});
