import {
  type AccidentInput,
  emptySheet,
  openPostSheet,
  type PostSheet,
  type ReportSheetState,
  sheetReducer,
  updateReport,
  validateReportInput,
} from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  accidentAtFor,
  accidentNeedsEnd,
  addAccident,
  markAccidentPublished,
  openAccident,
  rebasedAccidentAt,
  reportToWaitOn,
  setAccidentAt,
  tapAccidentList,
  tapAccidentOutcome,
  writeAccidentText,
} from './accidentSheet';

const HOUR = 3_600_000;
const NOW = new Date(2027, 0, 9, 20, 0).getTime();
const at = (day: number, hour: number, minute = 0) => new Date(2027, 0, day, hour, minute);
const blank: AccidentInput = { who: [] };

let minted = 0;
const mint = () => `id-${++minted}`;
const post = (): PostSheet =>
  openPostSheet('body', { waterBodyId: 'pond', bodyName: 'Example Pond' }, NOW, mint);
const sheetOf = (p: PostSheet): ReportSheetState => {
  const [report] = p.reports;
  if (report === undefined) throw new Error('no report');
  return report.sheet;
};
const say = (p: PostSheet, accident: AccidentInput) =>
  updateReport(p, p.reports[0]?.id ?? '', (r) => ({
    ...r,
    sheet: sheetReducer(r.sheet, { type: 'setScalar', key: 'accident', value: accident }),
  }));

describe('the answers', () => {
  it('take any number of who, why and how, and give each back', () => {
    const both = tapAccidentList(tapAccidentList(blank, 'who', 'me'), 'who', 'companion');
    expect(both.who).toEqual(['me', 'companion']);
    expect(tapAccidentList(both, 'who', 'me').who).toEqual(['companion']);
    expect(tapAccidentList(blank, 'whyWeak', 'snow_cover').whyWeak).toEqual(['snow_cover']);
    expect(tapAccidentList(blank, 'gotOut', 'group').gotOut).toEqual(['group']);
  });

  it('take how everyone is once, and take it back', () => {
    const hurt = tapAccidentOutcome(blank, 'hurt');
    expect(hurt.outcome).toBe('hurt');
    expect(tapAccidentOutcome(hurt, 'okay').outcome).toBe('okay');
    expect(tapAccidentOutcome(hurt, 'hurt')).toEqual(blank);
  });

  it('keep what was written, and nothing once it is cleared', () => {
    const wrote = writeAccidentText(blank, 'whyNote', 'It looked just like the rest. ');
    expect(wrote.whyNote).toBe('It looked just like the rest. ');
    expect(writeAccidentText(wrote, 'whyNote', '')).toEqual(blank);
  });

  it('take Not sure back off the time', () => {
    expect(setAccidentAt(setAccidentAt(blank, NOW), undefined)).toEqual(blank);
  });
});

describe('about when, from a clock alone', () => {
  it('is the last time it was that o’clock by the end, or an hour past it', () => {
    const end = at(9, 14).getTime();
    expect(accidentAtFor(at(1, 13), end, NOW)).toBe(at(9, 13).getTime());
    expect(accidentAtFor(at(1, 15), end, NOW)).toBe(at(9, 15).getTime());
    expect(accidentAtFor(at(1, 16), end, NOW)).toBe(at(8, 16).getTime());
    // Off the ice after midnight, in before it.
    expect(accidentAtFor(at(1, 23), at(9, 0, 30).getTime(), NOW)).toBe(at(8, 23).getTime());
  });

  it('goes from now with no end time', () => {
    expect(accidentAtFor(at(1, 19), undefined, NOW)).toBe(at(9, 19).getTime());
    expect(accidentAtFor(at(1, 21), undefined, NOW)).toBe(at(8, 21).getTime());
  });

  it('is never later than now, keeps the o’clock, and is one the server takes', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 23 }),
        fc.integer({ min: 0, max: 59 }),
        fc.option(fc.integer({ min: 0, max: 6 * 24 * 60 }), { nil: undefined }),
        (hour, minute, endedAgo) => {
          const end = endedAgo === undefined ? undefined : NOW - endedAgo * 60_000;
          const got = accidentAtFor(at(3, hour, minute), end, NOW);
          expect(got).toBeLessThanOrEqual(NOW);
          const clock = new Date(got);
          expect([clock.getHours(), clock.getMinutes()]).toEqual([hour, minute]);
          const checked = validateReportInput(
            {
              waterBodyId: 'pond',
              skateEndTime: end ?? got,
              iceTypes: [],
              surfaceTags: [],
              accident: { who: ['me'], at: got },
            },
            { now: NOW },
          );
          expect(checked.ok ? [] : checked.errors).toEqual([]);
        },
      ),
    );
  });

  it('follows the end time to another day, and otherwise stays put', () => {
    const noon = at(9, 12).getTime();
    expect(rebasedAccidentAt(noon, at(9, 14).getTime(), NOW)).toBeNull();
    expect(rebasedAccidentAt(noon, at(7, 14).getTime(), NOW)).toBe(at(7, 12).getTime());
    expect(rebasedAccidentAt(undefined, NOW, NOW)).toBeNull();
    expect(rebasedAccidentAt(noon, undefined, NOW)).toBeNull();
  });
});

describe('adding it', () => {
  const nowPicked = sheetReducer(emptySheet(NOW, 'pond'), {
    type: 'select',
    field: 'endTime',
    key: 'pinned',
    value: { ms: NOW, precision: 'minute' },
    defaulted: true,
  });

  it('drops a now nobody gave as the end, and keeps one they did', () => {
    expect(nowPicked.fields.endTime.chips).toHaveLength(1);
    const added = addAccident(nowPicked);
    expect(added.scalars.accident).toEqual({ who: [] });
    expect(added.fields.endTime.chips).toEqual([]);
    const chose = sheetReducer(nowPicked, {
      type: 'select',
      field: 'endTime',
      key: 'chosen',
      value: { ms: NOW - HOUR, precision: 'half_hour' },
    });
    expect(addAccident(chose).fields.endTime).toEqual(chose.fields.endTime);
  });

  it('asks when they came off only while there is no time at all', () => {
    const sheet = addAccident(emptySheet(NOW, 'pond'));
    expect(accidentNeedsEnd(emptySheet(NOW))).toBe(false);
    expect(accidentNeedsEnd(sheet)).toBe(true);
    expect(
      accidentNeedsEnd({ ...sheet, scalars: { ...sheet.scalars, accident: { who: [], at: NOW } } }),
    ).toBe(false);
  });
});

describe('its own door', () => {
  it('opens on the section with the rest folded, keeps the lake, and isn’t an edit yet', () => {
    const opened = openAccident(post());
    expect(sheetOf(opened).scalars.accident).toEqual({ who: [] });
    expect(sheetOf(opened).waterBodyId).toBe('pond');
    expect(Object.values(sheetOf(opened).collapsed).every(Boolean)).toBe(true);
    expect(opened.dirty).toBe(false);
  });

  it('keeps what was already said', () => {
    const told = say(post(), { who: ['me'] });
    expect(sheetOf(openAccident(told)).scalars.accident).toEqual({ who: ['me'] });
  });
});

describe('waiting', () => {
  it('is asked only when someone was badly hurt or died', () => {
    expect(reportToWaitOn(post())).toBeNull();
    expect(reportToWaitOn(say(post(), { who: ['me'], outcome: 'hurt' }))).toBeNull();
    const serious = say(post(), { who: ['companion'], outcome: 'serious' });
    expect(reportToWaitOn(serious)).toBe(serious.reports[0]?.id);
  });

  it('isn’t asked of a report that is out already, and is of a section new on an edit', () => {
    const serious = say(post(), { who: ['companion'], outcome: 'serious' });
    expect(reportToWaitOn(markAccidentPublished(serious))).toBeNull();
    const added = say(markAccidentPublished(post()), { who: ['me'], outcome: 'serious' });
    expect(reportToWaitOn(added)).toBe(added.reports[0]?.id);
  });
});
