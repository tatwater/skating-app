import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { canonicalJson, sameJson } from './sameJson';

describe('sameJson: stored JSON compared at every depth, key order aside', () => {
  test('a difference below the top level is a difference (a replacer array would hide it)', () => {
    const a = { notKept: { type: 'Polygon', coordinates: [[[0, 0]]] }, outcome: 'kept' };
    const b = { outcome: 'kept', notKept: { type: 'Polygon', coordinates: [[[0, 1]]] } };
    expect(JSON.stringify(a, Object.keys(a).sort())).toBe(JSON.stringify(b, Object.keys(b).sort()));
    expect(sameJson(a, b)).toBe(false);
  });

  test('key order and undefined fields aside; arrays keep their order', () => {
    expect(sameJson({ a: 1, b: { c: 2, d: 3 } }, { b: { d: 3, c: 2 }, a: 1, e: undefined })).toBe(
      true,
    );
    expect(sameJson([1, 2], [2, 1])).toBe(false);
    expect(sameJson(undefined, null)).toBe(true);
    expect(canonicalJson(undefined)).toBe('null');
  });

  test('a value is the same as itself with its keys reordered, and the rule is the canonical form’s', () => {
    const shuffled = (v: unknown): unknown =>
      Array.isArray(v)
        ? v.map(shuffled)
        : v !== null && typeof v === 'object'
          ? Object.fromEntries(
              Object.entries(v)
                .reverse()
                .map(([k, x]) => [k, shuffled(x)]),
            )
          : v;
    const json = fc.jsonValue();
    fc.assert(
      fc.property(json, json, (a, b) => {
        expect(sameJson(a, shuffled(a))).toBe(true);
        expect(sameJson(a, b)).toBe(canonicalJson(a) === canonicalJson(b));
      }),
    );
  });
});
