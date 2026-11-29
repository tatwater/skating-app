import { describe, expect, it } from 'vitest';

import { REVIEW_REASONS } from './confidence';
import { refitFacetOf } from './corpusRefits';
import {
  CORPUS_LANE_MAX_PAGE,
  CORPUS_NOT_RECORDED,
  CORPUS_PAGE_SIZE,
  CORPUS_PASS_LANE_TABS,
  CORPUS_PLACE_NAME_TABS,
  CORPUS_REASON_LANE,
  CORPUS_TASK_DECISIONS,
  CORPUS_TASK_FACETS,
  CORPUS_TASK_KINDS,
  CORPUS_TASK_LANES,
  CORPUS_TASK_LEFT_REASONS,
  CORPUS_TASK_ROW_LANES,
  corpusPageSizeOf,
  FEATURE_REF_PREFIX,
  featureRef,
  HAZARD_REF_PREFIX,
  hazardRef,
  isPassLane,
  isPassTaskKind,
  isTaskRowLane,
  PASS_KIND_LANE,
  PASS_LANES,
  PASS_TASK_KINDS,
  PATTERN_REF_PREFIX,
  patternRef,
} from './corpusTasks';
import { CORPUS_NAME_STATUSES } from './landmarks';

describe('the Corpus tasks vocabulary (B01-7a, B01-7b, B01-7c, B01-7d)', () => {
  it('builds nine lanes, the pass’s three last, and leaves Contested as water out rather than reserving it (D307)', () => {
    expect([...CORPUS_TASK_LANES]).toEqual([
      'duplicates',
      'nameConflicts',
      'classConflicts',
      'orphanBays',
      'chordRefits',
      'placeNames',
      'recurrence',
      'promotion',
      'knownFeatures',
    ]);
    expect(CORPUS_TASK_LANES as readonly string[]).not.toContain('contested');
  });

  it('lets a task row carry every lane but Place names and Known features, which read their own tables (GR23, GR44)', () => {
    expect([...CORPUS_TASK_ROW_LANES]).toEqual(
      CORPUS_TASK_LANES.filter((l) => l !== 'placeNames' && l !== 'knownFeatures'),
    );
    expect(isTaskRowLane('placeNames')).toBe(false);
    expect(isTaskRowLane('knownFeatures')).toBe(false);
    for (const lane of CORPUS_TASK_ROW_LANES) expect(isTaskRowLane(lane)).toBe(true);
    // Its tabs are its rows' own statuses, not facets.
    expect(CORPUS_TASK_FACETS.placeNames).toEqual([]);
    expect([...CORPUS_PLACE_NAME_TABS]).toEqual([...CORPUS_NAME_STATUSES]);
  });

  it('files a re-fit as a task of its own kind, held back or applied unseen (GR17)', () => {
    expect(CORPUS_TASK_KINDS as readonly string[]).toContain('refit');
    expect([...CORPUS_TASK_FACETS.chordRefits]).toEqual(['heldBack', 'appliedUnseen']);
    expect(refitFacetOf('kept')).toBe('heldBack');
    expect(refitFacetOf('refitted')).toBe('appliedUnseen');
    expect(refitFacetOf('stale')).toBe('appliedUnseen');
    expect(CORPUS_TASK_DECISIONS as readonly string[]).toEqual(
      expect.arrayContaining(['refit_taken', 'kept_as_drawn', 'reclip_kept', 'redrawn', 'placed']),
    );
  });

  it('maps each filed reason to one lane, every reason lane holds one, and files no dissent yet', () => {
    const lanes = Object.values(CORPUS_REASON_LANE);
    // B01-7c's two lanes hold no intake reason: a re-fit is a bay's question, a place name its own
    // row's; nor do B01-7d's three, a season's pass's.
    expect([...new Set(lanes)].sort()).toEqual(
      CORPUS_TASK_LANES.filter(
        (l) => l !== 'chordRefits' && l !== 'placeNames' && !isPassLane(l),
      ).sort(),
    );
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
    expect([...CORPUS_TASK_KINDS]).toEqual(['reason', 'pair', 'refit', 'pattern', 'candidate']);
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

  it('adds the Pre-Season Pass: two task kinds, three lanes, its decisions and left reasons (B01-7d)', () => {
    expect([...PASS_TASK_KINDS]).toEqual(['pattern', 'candidate']);
    expect(CORPUS_TASK_KINDS.filter(isPassTaskKind)).toEqual([...PASS_TASK_KINDS]);
    expect([...PASS_LANES]).toEqual(['recurrence', 'promotion', 'knownFeatures']);
    expect(CORPUS_TASK_LANES.filter(isPassLane)).toEqual([...PASS_LANES]);
    // Each kind files in one lane; Known features holds no task (GR44).
    expect(PASS_KIND_LANE).toEqual({ pattern: 'recurrence', candidate: 'promotion' });
    for (const lane of Object.values(PASS_KIND_LANE)) expect(isTaskRowLane(lane)).toBe(true);
    expect(CORPUS_TASK_DECISIONS as readonly string[]).toEqual(
      expect.arrayContaining(['promoted', 'suppressed', 'left_hidden']),
    );
    expect(CORPUS_TASK_LEFT_REASONS as readonly string[]).toEqual(
      expect.arrayContaining(['gone', 'ended']),
    );
  });

  it('gives the pass lanes their first tab as a facet or none, and every other tab outside the facets', () => {
    // Every open Recurrence task is seen in two or more winters (fork 9).
    expect([...CORPUS_TASK_FACETS.recurrence]).toEqual(['twoOrMore']);
    expect(CORPUS_TASK_FACETS.promotion).toEqual([]);
    expect(CORPUS_TASK_FACETS.knownFeatures).toEqual([]);
    expect(CORPUS_PASS_LANE_TABS).toEqual({
      recurrence: ['oneWinter', 'suppressed', 'promoted', 'stale'],
      promotion: ['promoted', 'leftHidden'],
      knownFeatures: ['demoted'],
    });
    for (const lane of PASS_LANES) {
      for (const tab of CORPUS_PASS_LANE_TABS[lane]) {
        expect(CORPUS_TASK_FACETS[lane] as readonly string[]).not.toContain(tab);
        expect(tab).not.toBe('decided');
      }
    }
  });

  it('names a pattern, a pin and a feature by their refs', () => {
    expect(patternRef('p1')).toBe(`${PATTERN_REF_PREFIX}p1`);
    expect(hazardRef('h1')).toBe(`${HAZARD_REF_PREFIX}h1`);
    expect(featureRef('f1')).toBe(`${FEATURE_REF_PREFIX}f1`);
    expect([PATTERN_REF_PREFIX, HAZARD_REF_PREFIX, FEATURE_REF_PREFIX]).toEqual([
      'pattern:',
      'hazard:',
      'feature:',
    ]);
  });
});

describe('a lane’s page size (B01-7d)', () => {
  it('is the frame’s 50, but Recurrence’s heavy pattern rows cap their page at 50 too, never more', () => {
    for (const lane of CORPUS_TASK_LANES) {
      expect(corpusPageSizeOf(lane)).toBeLessThanOrEqual(CORPUS_PAGE_SIZE);
      expect(corpusPageSizeOf(lane)).toBeLessThanOrEqual(CORPUS_LANE_MAX_PAGE[lane] ?? Infinity);
    }
    expect(CORPUS_LANE_MAX_PAGE.recurrence).toBe(50);
  });
});
