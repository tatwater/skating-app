import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  decodeSitting,
  encodeSitting,
  personPath,
  type RecordSitting,
  validatePersonSearch,
} from './recordFollow';
import { KIND_ORDER } from './recordWords';

/** Back to the sheet (8.10): the sitting a followed link leaves in the person's address, and back. */

describe('the sitting in the address', () => {
  it('names the tab, the filter and the item', () => {
    const s: RecordSitting = {
      tab: 'deleted',
      kind: 'comment',
      selected: { targetType: 'comment', targetId: 'c1' },
    };
    expect(encodeSitting(s)).toBe('deleted.comment.comment.c1');
    expect(decodeSitting('deleted.comment.comment.c1')).toEqual(s);
    expect(encodeSitting({ tab: 'standing', kind: null, selected: null })).toBe(
      'standing.all.none',
    );
    expect(decodeSitting('standing.all.none')).toEqual({
      tab: 'standing',
      kind: null,
      selected: null,
    });
  });

  it('reads back every sitting it writes', () => {
    const kind = fc.constantFrom(...KIND_ORDER);
    fc.assert(
      fc.property(
        fc.record({
          tab: fc.constantFrom('standing' as const, 'deleted' as const, 'reversed' as const),
          kind: fc.option(kind, { nil: null }),
          selected: fc.option(
            fc.record({ targetType: kind, targetId: fc.stringMatching(/^[A-Za-z0-9_]{1,64}$/) }),
            { nil: null },
          ),
        }),
        (s) => {
          expect(decodeSitting(encodeSitting(s))).toEqual(s);
        },
      ),
    );
  });

  it('anything malformed is no sitting — never a throw', () => {
    for (const bad of [
      undefined,
      42,
      '',
      'standing',
      'standing.all',
      'elsewhere.all.none',
      'standing.cats.none',
      'standing.all.none.extra',
      'standing.all.report',
      'standing.all.cats.r1',
      'standing.all.report.r-1',
      'standing.all.report.r1.x',
      `standing.all.report.${'a'.repeat(65)}`,
      `standing.all.report.${'a'.repeat(200)}`,
    ]) {
      expect(decodeSitting(bad), String(bad)).toBeNull();
    }
  });
});

describe('the person route’s search', () => {
  it('keeps a well-formed sitting and drops anything else', () => {
    expect(validatePersonSearch({ record: 'standing.all.none', lane: 'x' })).toEqual({
      record: 'standing.all.none',
    });
    expect(validatePersonSearch({ record: 'standing.all.report.<script>' })).toEqual({});
    expect(validatePersonSearch({})).toEqual({});
  });

  it('the person’s own path carries the list’s place and the sitting', () => {
    expect(personPath('u1', {})).toBe('/admin/people/u1');
    expect(
      personPath('u 1', { lane: 'suspended', q: 'ana r', record: 'standing.all.report.r1' }),
    ).toBe('/admin/people/u%201?lane=suspended&q=ana+r&record=standing.all.report.r1');
  });
});
