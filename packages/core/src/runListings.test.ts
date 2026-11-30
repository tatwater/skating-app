import { describe, expect, it } from 'vitest';
import { AERIAL_STAGE_KINDS } from './aerialBuild';
import { CORPUS_RUN_KINDS } from './corpusRunPlan';
import { chipOfKind, listingOf, pageOfKind, RUN_CHIPS, RUN_LISTING } from './runListings';

describe('runListings', () => {
  it('names only the Machinery pages runs list on', () => {
    for (const page of Object.values(RUN_LISTING)) {
      expect(['corpus', 'enrichment', 'aerial']).toContain(page);
    }
  });

  it('lists exactly the summer aerial’s stage kinds on their own entry (B05-3), with no chip', () => {
    const aerial = Object.keys(RUN_LISTING).filter((k) => RUN_LISTING[k] === 'aerial');
    expect(aerial.sort()).toEqual([...AERIAL_STAGE_KINDS].sort());
    for (const kind of AERIAL_STAGE_KINDS) expect(chipOfKind(kind)).toBeNull();
  });

  it('keeps every campaign kind on Corpus', () => {
    for (const kind of CORPUS_RUN_KINDS) expect(pageOfKind(kind)).toBe('corpus');
  });

  it('reads own keys only', () => {
    expect(pageOfKind('not_a_kind')).toBeNull();
    expect(pageOfKind('toString')).toBeNull();
    expect(chipOfKind('toString')).toBeNull();
    expect(chipOfKind('canonical_water')).toBeNull();
  });

  it("lists a campaign's own pass nowhere, and everything else on its kind's page", () => {
    expect(listingOf('canonical_water', true)).toBeNull();
    expect(listingOf('canonical_water', false)).toBe('corpus');
    expect(listingOf('standing_rollover', false)).toBe('corpus');
    expect(listingOf('admin_areas', false)).toBe('corpus');
    expect(listingOf('elevation', false)).toBe('enrichment');
    expect(listingOf('aerial_tiles', false)).toBe('aerial');
    expect(listingOf('elevation', true)).toBeNull();
    expect(listingOf('not_a_kind', false)).toBeNull();
  });

  it('chips only Enrichment kinds', () => {
    for (const [kind, chip] of Object.entries(RUN_CHIPS)) {
      expect(pageOfKind(kind)).toBe('enrichment');
      expect(chipOfKind(kind)).toBe(chip);
    }
  });
});
