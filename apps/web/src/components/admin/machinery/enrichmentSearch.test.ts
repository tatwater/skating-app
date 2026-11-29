import { describe, expect, it } from 'vitest';

import { validateEnrichmentSearch } from './enrichmentSearch';

const RUN = 'k00000000000000000000000000000001';

describe('Machinery › Enrichment’s search', () => {
  it('keeps a run id, trimmed, and drops everything else', () => {
    expect(validateEnrichmentSearch({ run: ` ${RUN} `, campaign: 'a07a', lane: 'x' })).toEqual({
      run: RUN,
    });
    expect(validateEnrichmentSearch({})).toEqual({});
  });

  it.each([
    ['not a string', 7],
    ['empty', ''],
    ['not an id', 'k0000/../x'],
  ])('drops a run that is %s', (_why, raw) => {
    expect(validateEnrichmentSearch({ run: raw })).toEqual({});
  });
});
