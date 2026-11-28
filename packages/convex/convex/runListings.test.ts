/**
 * **No run kind is homeless** (B01-8d, D351; the founder's fork 1 ruling): core's `RUN_LISTING`
 * names one of the two Machinery pages for exactly the kinds `IMPORT_RUN_KINDS` holds — a kind added
 * without a page fails here — and the schema's `listedIn` holds exactly those pages.
 */

import {
  CORPUS_RUN_KINDS,
  chipOfKind,
  listingOf,
  pageOfKind,
  RUN_CHIPS,
  RUN_LISTING,
  type RunListing,
} from '@skating/core';
import { describe, expect, expectTypeOf, test } from 'vitest';
import type { Doc } from './_generated/dataModel';
import { listedInOf } from './importRuns';
import { IMPORT_RUN_KINDS } from './lib/enums';

describe('RUN_LISTING', () => {
  test('names a page for every run kind, and for nothing else', () => {
    expect(Object.keys(RUN_LISTING).sort()).toEqual([...IMPORT_RUN_KINDS].sort());
  });

  test('every kind lists on Corpus or Enrichment: nothing is left to the old imports page', () => {
    for (const kind of IMPORT_RUN_KINDS) {
      expect(['corpus', 'enrichment']).toContain(pageOfKind(kind));
    }
  });

  test('Corpus is the campaign’s kinds, the standing rollover and the TIGER areas (fork 1 (a))', () => {
    const corpus = Object.keys(RUN_LISTING).filter((k) => RUN_LISTING[k] === 'corpus');
    expect(corpus.sort()).toEqual([...CORPUS_RUN_KINDS, 'standing_rollover', 'admin_areas'].sort());
  });

  test('the archive and derived chips sit on Enrichment kinds, the aerial stages derived', () => {
    for (const kind of Object.keys(RUN_CHIPS)) {
      expect(IMPORT_RUN_KINDS).toContain(kind);
      expect(pageOfKind(kind)).toBe('enrichment');
    }
    expect(chipOfKind('raw_archive')).toBe('archive');
    expect(chipOfKind('r2_mirror')).toBe('archive');
    expect(chipOfKind('body_summary_backfill')).toBe('derived');
    for (const kind of ['aerial_select', 'aerial_tiles', 'aerial_assemble']) {
      expect(chipOfKind(kind)).toBe('derived');
    }
    expect(chipOfKind('elevation')).toBeNull();
  });

  test('a stored listing is never other than the table says', () => {
    // `listedInOf` still lists Corpus's campaign kinds only; S8 points it at `listingOf` and this
    // tightens to equality. Until then a row it lists is listed where the table says.
    for (const kind of IMPORT_RUN_KINDS) {
      const stored = listedInOf(kind, undefined);
      if (stored !== undefined) expect(stored).toBe(listingOf(kind, false));
    }
  });

  test('the schema’s listedIn is exactly the pages', () => {
    expectTypeOf<NonNullable<Doc<'importRuns'>['listedIn']>>().toEqualTypeOf<RunListing>();
  });
});
