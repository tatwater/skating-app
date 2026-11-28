import { describe, expect, it } from 'vitest';

import { REVIEW_REASONS } from './confidence';
import {
  CORPUS_NOT_RECORDED,
  CORPUS_REASON_LANE,
  CORPUS_TASK_DECISIONS,
  CORPUS_TASK_FACETS,
  CORPUS_TASK_KINDS,
  CORPUS_TASK_LANES,
} from './corpusTasks';

describe('the Corpus tasks vocabulary (B01-7a, B01-7b)', () => {
  it('builds four lanes in the sidebar’s order, and leaves Contested as water out rather than reserving it (D307)', () => {
    expect([...CORPUS_TASK_LANES]).toEqual([
      'duplicates',
      'nameConflicts',
      'classConflicts',
      'orphanBays',
    ]);
    expect(CORPUS_TASK_LANES as readonly string[]).not.toContain('contested');
  });

  it('maps each filed reason to one lane, every lane holds one, and files no dissent yet', () => {
    const lanes = Object.values(CORPUS_REASON_LANE);
    expect([...new Set(lanes)].sort()).toEqual([...CORPUS_TASK_LANES].sort());
    for (const reason of Object.keys(CORPUS_REASON_LANE)) {
      expect(REVIEW_REASONS as readonly string[]).toContain(reason);
    }
    expect(Object.keys(CORPUS_REASON_LANE)).not.toContain('class-dissent');
    // Duplicates holds both duplicate reasons; every other lane holds one.
    expect(
      Object.keys(CORPUS_REASON_LANE)
        .filter((r) => CORPUS_REASON_LANE[r as keyof typeof CORPUS_REASON_LANE] === 'duplicates')
        .sort(),
    ).toEqual(['duplicate-candidate', 'same-source-duplicate']);
  });

  it('adds the pair kind and the 7b decisions', () => {
    expect([...CORPUS_TASK_KINDS]).toEqual(['reason', 'pair']);
    expect(CORPUS_TASK_DECISIONS as readonly string[]).toEqual(
      expect.arrayContaining(['merged', 'dismissed', 'made_bay', 'made_landmark', 'folded']),
    );
    expect(CORPUS_TASK_DECISIONS as readonly string[]).not.toContain('dormant');
  });

  it('gives every lane its facets, `notRecorded` only where facts can be missing', () => {
    expect(Object.keys(CORPUS_TASK_FACETS).sort()).toEqual([...CORPUS_TASK_LANES].sort());
    // Names have been stored since A07a; class claims only since B01-3d.
    expect(CORPUS_TASK_FACETS.nameConflicts as readonly string[]).not.toContain(
      CORPUS_NOT_RECORDED,
    );
    expect(CORPUS_TASK_FACETS.classConflicts.at(-1)).toBe(CORPUS_NOT_RECORDED);
    // A bay is `notRecorded` until its holders are measured; a pair's facts come with its flag.
    expect(CORPUS_TASK_FACETS.orphanBays.at(-1)).toBe(CORPUS_NOT_RECORDED);
    expect(CORPUS_TASK_FACETS.duplicates as readonly string[]).not.toContain(CORPUS_NOT_RECORDED);
    for (const facets of Object.values(CORPUS_TASK_FACETS)) {
      expect(facets as readonly string[]).not.toContain('all');
    }
  });
});
