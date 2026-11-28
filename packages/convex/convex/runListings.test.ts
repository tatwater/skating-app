/**
 * **No run kind is homeless** (B01-8d, the founder's fork 1 ruling): core's `RUN_LISTING` names a
 * page for exactly the kinds `IMPORT_RUN_KINDS` holds, and its Corpus kinds are exactly the ones
 * `importRuns.listedInOf` lists there, so the table and the stored `listedIn` can't disagree.
 */

import { CORPUS_RUN_KINDS, pageOfKind, RUN_LISTING } from '@skating/core';
import { describe, expect, test } from 'vitest';
import { listedInOf } from './importRuns';
import { IMPORT_RUN_KINDS } from './lib/enums';

describe('RUN_LISTING', () => {
  test('names a page for every run kind, and for nothing else', () => {
    expect(Object.keys(RUN_LISTING).sort()).toEqual([...IMPORT_RUN_KINDS].sort());
  });

  test('its Corpus kinds are the ones listed on Corpus', () => {
    const corpus = Object.keys(RUN_LISTING).filter((k) => RUN_LISTING[k] === 'corpus');
    expect(corpus.sort()).toEqual([...CORPUS_RUN_KINDS].sort());
    for (const kind of IMPORT_RUN_KINDS) {
      expect(listedInOf(kind, undefined)).toBe(
        pageOfKind(kind) === 'corpus' ? 'corpus' : undefined,
      );
    }
  });

  test('a kind it does not name has no page, own keys only', () => {
    expect(pageOfKind('not_a_kind')).toBeNull();
    expect(pageOfKind('toString')).toBeNull();
    expect(pageOfKind('canonical_water')).toBe('corpus');
    expect(pageOfKind('elevation')).toBe('imports');
  });
});
