import { BODY_FEATURE_TYPES } from '@skating/core';
import { describe, expect, it } from 'vitest';

import { STORY_ZONE } from '../CorpusInspectorStory';
import {
  CRYSTAL,
  MASCOMA,
  MASCOMA_REFUSED,
  rowOf,
  STALE_PATTERN,
  SUPPRESSED,
  UNDATED,
} from './recurrenceFixtures';
import {
  defaultType,
  firstReportedWords,
  isOpenTask,
  offered,
  patternBodyPath,
  pinRows,
  receiptOf,
  recurrenceRowView,
  refusalsSaid,
  STRIP_DAYS,
  STRIP_FIRST_DAY,
  shapeKind,
  shapeLine,
  statsOf,
  stripPlace,
  winterCells,
} from './recurrenceModel';

describe('the winter strip (board 4.8)', () => {
  it('places a day of the season across November to March, clamped at both ends', () => {
    expect(stripPlace(STRIP_FIRST_DAY)).toBe(0);
    expect(stripPlace(STRIP_FIRST_DAY + STRIP_DAYS)).toBe(1);
    expect(stripPlace(STRIP_FIRST_DAY + STRIP_DAYS / 2)).toBeCloseTo(0.5);
    expect(stripPlace(10)).toBe(0);
    expect(stripPlace(400)).toBe(1);
  });

  it('draws each winter oldest first: seen with its ticks in order, or no pins', () => {
    const cells = winterCells({ winters: [...MASCOMA.winters].reverse() });
    expect(cells.map((c) => c.label)).toEqual(['2022–23', '2023–24', '2024–25', '2025–26']);
    expect(cells[2]).toMatchObject({
      seen: false,
      ticks: null,
      aria: '2024–25: no pins of it reported',
    });
    expect(cells[0]?.ticks).toHaveLength(3);
    const t = cells[0]?.ticks ?? [];
    expect([...t].sort((a, b) => a - b)).toEqual(t);
    expect(cells[0]?.aria).toBe('2022–23: 3 pins reported');
  });

  it('draws a winter seen before its pins’ dates were kept as seen, with no ticks (GR41)', () => {
    const cells = winterCells(UNDATED);
    expect(cells[0]).toMatchObject({ seen: true, ticks: null });
    expect(cells[0]?.aria).toBe('2022–23: reported, dates not recorded');
  });
});

describe('a row', () => {
  it('draws the lake and its place, the type, pins and people, and Seen', () => {
    const r = recurrenceRowView(rowOf(MASCOMA));
    expect(r).toMatchObject({
      lake: 'Mascoma Lake',
      place: 'Black Point',
      kind: 'Pressure ridge',
      pinsPeople: '7 pins · 4 people',
      seen: '3 / 4',
      seenLabel: 'Reported in 3 of the last 4 winters',
      alsoCandidate: false,
      status: null,
    });
    expect(r.when).toMatch(/^[A-Z]/);
  });

  it('says one person and one pin in the singular', () => {
    expect(recurrenceRowView({ ...rowOf(MASCOMA), pins: 1, people: 1 }).pinsPeople).toBe(
      '1 pin · 1 person',
    );
  });

  it('says what was decided of a read-only tab’s row', () => {
    expect(recurrenceRowView(rowOf(SUPPRESSED)).status).toBe('Suppressed');
    expect(recurrenceRowView(rowOf(STALE_PATTERN)).status).toMatch(/^Stale/);
  });

  it('capitalizes the window of first reports, or none for an empty one', () => {
    expect(firstReportedWords({ firstReported: { p25: 213, p75: 225 } })).toMatch(/^[A-Z]/);
    expect(firstReportedWords({ firstReported: { p25: Number.NaN, p75: 1 } })).toBeNull();
  });
});

describe('the item', () => {
  it('offers only what can allows, and says each refusal once', () => {
    expect(offered(MASCOMA, 'promotePattern')).toBe(true);
    expect(offered(MASCOMA, 'unsuppressPattern')).toBe(false);
    expect(offered(MASCOMA_REFUSED, 'promotePattern')).toBe(false);
    expect(refusalsSaid(MASCOMA_REFUSED)).toHaveLength(1);
    expect(refusalsSaid(MASCOMA)).toEqual([]);
  });

  it('is an open task only while undecided, unlocked and a task', () => {
    expect(isOpenTask(MASCOMA, false)).toBe(true);
    expect(isOpenTask(MASCOMA, true)).toBe(false);
    expect(isOpenTask(SUPPRESSED, false)).toBe(false);
  });

  it('names the winters with no pin, and every winter when none is missing', () => {
    expect(statsOf(MASCOMA).seen).toEqual({ value: '3 / 4', sub: 'No pins in 2024–25' });
    const all = { ...MASCOMA, winters: MASCOMA.winters.map((w) => ({ ...w, seen: true })) };
    expect(statsOf(all).seen.sub).toBe('A pin in every winter of the window');
    expect(statsOf(MASCOMA).pins).toEqual({ value: '7', sub: 'From 4 people' });
  });

  it('lists the pins in the console’s zone, the representative marked, a gone author said', () => {
    const rows = pinRows(MASCOMA, STORY_ZONE);
    expect(rows[0]).toMatchObject({
      winter: '2025–26',
      reported: '12 Feb',
      by: 'Pat Lacasse',
      confirms: '1',
    });
    expect(rows.filter((r) => r.representative)).toHaveLength(1);
    const gone = { ...MASCOMA, members: [{ ...MASCOMA.members[0], by: null }] } as typeof MASCOMA;
    expect(pinRows(gone)[0]?.by).toBe('Someone no longer here');
    expect(pinRows(gone)[0]?.bySrc).toBeUndefined();
    const [first] = MASCOMA.members;
    const pictured = {
      ...MASCOMA,
      members: [{ ...first, by: { ...first?.by, profileImageUrl: 'https://img.test/pat' } }],
    } as typeof MASCOMA;
    expect(pinRows(pictured)[0]?.bySrc).toBe('https://img.test/pat');
  });

  it('words the shape it keeps from what it carries', () => {
    expect(shapeLine(MASCOMA)).toBe('Kate Donovan’s line, 20 m buffer');
    expect(shapeLine(CRYSTAL)).toBe('Kate Donovan’s point, 8 m radius');
    expect(shapeLine(UNDATED)).toBeNull();
    const rep = MASCOMA.representative;
    if (rep === null) throw new Error('fixture');
    expect(shapeKind({ ...rep, bufferMeters: null })).toBe('outline');
    expect(
      shapeLine({ ...MASCOMA, representative: { ...rep, by: null, bufferMeters: null } }),
    ).toBe('Outline');
  });

  it('opens Becomes on the suggested type, else the first', () => {
    expect(defaultType(MASCOMA, BODY_FEATURE_TYPES)).toBe('recurring_pressure_ridge');
    expect(defaultType(UNDATED, BODY_FEATURE_TYPES)).toBe(BODY_FEATURE_TYPES[0]);
  });

  it('raises each decision’s receipt in the present tense', () => {
    expect(
      receiptOf(MASCOMA, { verb: 'promotePattern', type: 'gas_hole', note: '', reason: 'r' }).title,
    ).toBe('Mascoma Lake’s pattern becomes a known feature: Gas hole');
    expect(receiptOf(MASCOMA, { verb: 'suppressPattern', reason: 'r' }).title).toMatch(
      /suppressed/,
    );
    expect(receiptOf(MASCOMA, { verb: 'unsuppressPattern', reason: 'r' }).title).toMatch(
      /waits again/,
    );
    expect(receiptOf(MASCOMA, { verb: 'recompute' }).title).toMatch(/read again/);
  });

  it('opens the lake’s Hazards tab', () => {
    expect(patternBodyPath('wb 1')).toBe('/admin/body/wb%201?tab=hazards');
  });
});
