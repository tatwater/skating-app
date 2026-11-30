/**
 * **No run kind is homeless** (B01-8d, D351; the founder's fork 1 ruling): core's `RUN_LISTING`
 * names one of the Machinery pages for exactly the kinds `IMPORT_RUN_KINDS` holds — a kind added
 * without a page fails here — and the schema's `listedIn` holds exactly those pages.
 */

import {
  AERIAL_STAGE_KINDS,
  CORPUS_RUN_KINDS,
  chipOfKind,
  listingOf,
  pageOfKind,
  RUN_CHIPS,
  RUN_LISTING,
  type RunListing,
} from '@skating/core';
import { describe, expect, expectTypeOf, test } from 'vitest';
import type { Doc, Id } from './_generated/dataModel';
import { listedInOf, listingOfRun } from './importRuns';
import { IMPORT_RUN_KINDS } from './lib/enums';

describe('RUN_LISTING', () => {
  test('names a page for every run kind, and for nothing else', () => {
    expect(Object.keys(RUN_LISTING).sort()).toEqual([...IMPORT_RUN_KINDS].sort());
  });

  test('every kind lists on a Machinery page: nothing is left to the old imports page', () => {
    for (const kind of IMPORT_RUN_KINDS) {
      expect(['corpus', 'enrichment', 'aerial']).toContain(pageOfKind(kind));
    }
  });

  test('the summer aerial’s entry lists exactly its three stage kinds (B05-3)', () => {
    const aerial = IMPORT_RUN_KINDS.filter((k) => pageOfKind(k) === 'aerial');
    expect([...aerial].sort()).toEqual([...AERIAL_STAGE_KINDS].sort());
  });

  test('Corpus is the campaign’s kinds, the standing rollover and the TIGER areas (fork 1 (a))', () => {
    const corpus = Object.keys(RUN_LISTING).filter((k) => RUN_LISTING[k] === 'corpus');
    expect(corpus.sort()).toEqual([...CORPUS_RUN_KINDS, 'standing_rollover', 'admin_areas'].sort());
  });

  test('the archive and derived chips sit on Enrichment kinds, the aerial stages none', () => {
    for (const kind of Object.keys(RUN_CHIPS)) {
      expect(IMPORT_RUN_KINDS).toContain(kind);
      expect(pageOfKind(kind)).toBe('enrichment');
    }
    expect(chipOfKind('raw_archive')).toBe('archive');
    expect(chipOfKind('r2_mirror')).toBe('archive');
    expect(chipOfKind('body_summary_backfill')).toBe('derived');
    for (const kind of AERIAL_STAGE_KINDS) expect(chipOfKind(kind)).toBeNull();
    expect(chipOfKind('elevation')).toBeNull();
  });

  test('a stored listing is exactly the table’s, and a campaign’s pass lists on no page', () => {
    for (const kind of IMPORT_RUN_KINDS) {
      expect(listedInOf(kind, undefined)).toBe(listingOf(kind, false));
      expect(listedInOf(kind, 'p' as Id<'importRuns'>)).toBeUndefined();
    }
  });

  test('a run’s page: stored first, a pass its campaign’s, an old row its kind’s', () => {
    for (const kind of IMPORT_RUN_KINDS) {
      expect(listingOfRun({ kind })).toBe(pageOfKind(kind));
      expect(listingOfRun({ kind, parentRunId: 'p' as Id<'importRuns'> })).toBe('corpus');
      expect(listingOfRun({ kind, listedIn: 'enrichment' })).toBe('enrichment');
      expect(listingOfRun({ kind, listedIn: 'corpus' })).toBe('corpus');
      expect(listingOfRun({ kind, listedIn: 'aerial' })).toBe('aerial');
    }
  });

  test('the schema’s listedIn is exactly the pages', () => {
    expectTypeOf<NonNullable<Doc<'importRuns'>['listedIn']>>().toEqualTypeOf<RunListing>();
  });
});
