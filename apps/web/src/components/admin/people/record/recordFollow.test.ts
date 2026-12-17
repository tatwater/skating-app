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

  it('keeps History’s filter beside it: a person’s group, a whole range, a staffer', () => {
    expect(
      validatePersonSearch({
        record: 'standing.all.none',
        hwhat: 'discipline',
        hwhen: 'range',
        hfrom: '2026-12-01',
        hto: '2026-11-01',
        hwho: 'k17abc',
      }),
    ).toEqual({
      record: 'standing.all.none',
      hwhat: 'discipline',
      hwhen: 'range',
      // A range typed backwards is put in order, as History keeps it.
      hfrom: '2026-11-01',
      hto: '2026-12-01',
      hwho: 'k17abc',
    });
    // A body's group, a range missing a day and a malformed staffer are dropped.
    expect(
      validatePersonSearch({ hwhat: 'names', hwhen: 'range', hfrom: '2026-12-01', hwho: 'a b' }),
    ).toEqual({});
    expect(validatePersonSearch({ hwhen: 'last30' })).toEqual({ hwhen: 'last30' });
  });

  it('the person’s own path carries the list’s place and the sitting', () => {
    expect(personPath('u1', {})).toBe('/admin/people/u1');
    expect(
      personPath('u 1', { lane: 'suspended', q: 'ana r', record: 'standing.all.report.r1' }),
    ).toBe('/admin/people/u%201?lane=suspended&q=ana+r&record=standing.all.report.r1');
  });

  it('and History’s filter after them', () => {
    expect(
      personPath('u1', { record: 'standing.all.none', hwhat: 'role', hwhen: 'season', hwho: 'k1' }),
    ).toBe('/admin/people/u1?record=standing.all.none&hwhat=role&hwhen=season&hwho=k1');
  });
});
