import {
  type AccidentInput,
  accidentSheet,
  openPostSheet,
  type ReportSheetState,
  type PostSheet,
} from '@skating/core';
import { describe, expect, it } from 'vitest';
import {
  accidentDay,
  accidentInstant,
  allFolded,
  movedWithEnd,
  patchAccident,
  seriousReport,
  startOnAccident,
  togglePick,
} from './accidentModel';

const ZONE = 'America/New_York';
const HOUR = 3_600_000;
/** 2 PM on an invented Saturday, in New York. */
const END = Date.UTC(2027, 0, 16, 19);
const NOW = END + 4 * HOUR;

describe('the answers', () => {
  it('gives, changes and takes back one at a time', () => {
    const told: AccidentInput = { who: ['me'], outcome: 'okay' };
    expect(patchAccident(told, { outcome: 'hurt' })).toEqual({ who: ['me'], outcome: 'hurt' });
    const back = patchAccident(told, { outcome: undefined });
    expect(back).toEqual({ who: ['me'] });
    expect(back).not.toHaveProperty('outcome');
  });

  it('puts a pick on a list and takes it off, an empty list being no answer', () => {
    expect(togglePick(undefined, 'a')).toEqual(['a']);
    expect(togglePick(['a'], 'b')).toEqual(['a', 'b']);
    expect(togglePick(['a', 'b'], 'a')).toEqual(['b']);
    expect(togglePick(['a'], 'a')).toBeUndefined();
  });
});

describe('which day a clock means', () => {
  it('is the last one before they got off, give or take an hour', () => {
    expect(accidentInstant(13 * 60, END, NOW, ZONE)).toBe(END - HOUR);
    // 2:30 PM is half an hour after the end they gave: still that afternoon.
    expect(accidentInstant(14 * 60 + 30, END, NOW, ZONE)).toBe(END + HOUR / 2);
    // 4 PM can only have been the day before.
    expect(accidentInstant(16 * 60, END, NOW, ZONE)).toBe(END + 2 * HOUR - 24 * HOUR);
  });

  it('is the last one before now when there’s no end time', () => {
    expect(accidentInstant(17 * 60, undefined, NOW, ZONE)).toBe(NOW - HOUR);
    expect(accidentInstant(19 * 60, undefined, NOW, ZONE)).toBe(NOW + HOUR - 24 * HOUR);
  });

  it('goes with the end time when that moves to another day, and stays when it still fits', () => {
    expect(movedWithEnd(undefined, END, ZONE)).toBeNull();
    expect(movedWithEnd(END - HOUR, undefined, ZONE)).toBeNull();
    expect(movedWithEnd(END - HOUR, END, ZONE)).toBeNull();
    expect(movedWithEnd(END - HOUR, END - 72 * HOUR, ZONE)).toBe(END - 73 * HOUR);
  });

  it('is said beside the clock', () => {
    expect(accidentDay(END, ZONE)).toBe('Sat, Jan 16');
  });
});

describe('starting on the section', () => {
  it('turns a sheet with no lake into core’s accident sheet, and back', () => {
    const plain = openPostSheet('page', {}, NOW, () => 'id').reports[0]?.sheet as ReportSheetState;
    const on = startOnAccident(plain, true);
    expect(on.scalars.accident).toEqual({ who: [] });
    expect(allFolded(on)).toBe(true);
    const off = startOnAccident(on, false);
    expect(off.scalars.accident).toBeUndefined();
    // Not a page of closed rows: it opens where any report does.
    expect(off.collapsed.howWasIt).toBe(false);
    expect(allFolded(off)).toBe(false);
  });

  it('leaves the rest alone when the section comes off a sheet with other answers open', () => {
    const on = accidentSheet(NOW, 'wb1');
    const open = { ...on, collapsed: { ...on.collapsed, snow: false } };
    expect(startOnAccident(open, false).collapsed).toEqual(open.collapsed);
  });
});

describe('who to ask about waiting', () => {
  const post = (outcome?: AccidentInput['outcome']): PostSheet => {
    const opened = openPostSheet('body', { waterBodyId: 'wb1' }, NOW, () => 'id');
    const sheet = accidentSheet(NOW, 'wb1');
    return {
      ...opened,
      reports: opened.reports.map((r) => ({
        ...r,
        sheet: {
          ...sheet,
          scalars: { ...sheet.scalars, accident: { who: ['me'], ...(outcome ? { outcome } : {}) } },
        },
      })),
    };
  };
  it('is only the hardest answer', () => {
    expect(seriousReport(post('serious'))?.sheet.waterBodyId).toBe('wb1');
    expect(seriousReport(post('hurt'))).toBeUndefined();
    expect(seriousReport(post())).toBeUndefined();
  });
});
