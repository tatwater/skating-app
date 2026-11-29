import type { RunListing } from '@skating/core';
import type { ImportRunKind } from './types';

import { RUN_LISTING } from '@skating/core';
import { describe, expect, it } from 'vitest';
import {
  aerialBuildPath,
  CONSOLE_PAGE_PATHS,
  consolePagePath,
  consoleRunPath,
  corpusCampaignPath,
  MACHINERY_PATH,
} from './consoleUrl';

describe('the console link of a run', () => {
  it("sends every kind to the page core's listing table names, and nowhere else", () => {
    const kinds = Object.keys(RUN_LISTING) as ImportRunKind[];
    // A floor, so an empty table can't pass by checking nothing.
    expect(kinds.length).toBeGreaterThan(25);
    for (const kind of kinds) {
      const page = RUN_LISTING[kind] as RunListing;
      expect(consolePagePath(kind)).toBe(`/admin/machinery/${page}`);
      expect(consoleRunPath(kind, 'r1')).toBe(`/admin/machinery/${page}?run=r1`);
    }
  });

  it('lists the corpus passes on Corpus and the loaders after them on Enrichment', () => {
    expect(consolePagePath('canonical_water')).toBe(CONSOLE_PAGE_PATHS.corpus);
    expect(consolePagePath('admin_areas')).toBe(CONSOLE_PAGE_PATHS.corpus);
    for (const kind of ['lake_depth', 'osm_depths', 'raw_archive', 'access_put_ins'] as const) {
      expect(consolePagePath(kind)).toBe(CONSOLE_PAGE_PATHS.enrichment);
    }
    // The summer aerial's stages list on their own entry (B05-3).
    for (const kind of ['aerial_select', 'aerial_tiles', 'aerial_assemble'] as const) {
      expect(consolePagePath(kind)).toBe('/admin/machinery/aerial');
    }
  });

  it("lands a kind core doesn't name on Machinery, never on a wrong page", () => {
    expect(consolePagePath('not_a_kind' as ImportRunKind)).toBe(MACHINERY_PATH);
    expect(consolePagePath('toString' as ImportRunKind)).toBe(MACHINERY_PATH);
  });

  it('escapes the ids it puts in a query', () => {
    expect(consoleRunPath('elevation', 'a b&c')).toBe('/admin/machinery/enrichment?run=a%20b%26c');
    expect(corpusCampaignPath('a07a-20261012')).toBe(
      '/admin/machinery/corpus?campaign=a07a-20261012',
    );
    expect(corpusCampaignPath('x&y')).toBe('/admin/machinery/corpus?campaign=x%26y');
  });

  it('opens a summer aerial build on its own entry, by the campaign id run-aerial.sh prints', () => {
    expect(aerialBuildPath('naip-20261201')).toBe('/admin/machinery/aerial?build=naip-20261201');
    expect(aerialBuildPath('naip-pilot-20261127')).toBe(
      '/admin/machinery/aerial?build=naip-pilot-20261127',
    );
    expect(aerialBuildPath('a b')).toBe('/admin/machinery/aerial?build=a%20b');
  });
});
