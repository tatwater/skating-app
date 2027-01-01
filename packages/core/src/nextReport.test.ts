import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { sheetStartedWith, startedWith, withoutStart } from './nextReport';
import { addEarlierVisit, addLake, openPostSheet, type SheetReport } from './postSheet';
import { emptySheet, type ReportSheetState, sectionSummary, sheetReducer } from './reportSheet';
import { ICE_TYPES, OBSERVED_FROM, SKATE_QUALITIES, SUITABILITIES, SURFACE_TAGS } from './types';

const NOW = Date.UTC(2027, 0, 16, 18);
const DAY = 86_400_000;
const ZONE = 'America/New_York';
const ids = () => {
  let n = 0;
  return () => `id-${++n}`;
};

/** A Report with anything at all said on it. */
const anySheet: fc.Arbitrary<ReportSheetState> = fc
  .record(
    {
      observedFrom: fc.constantFrom(...OBSERVED_FROM),
      endTime: fc.integer({ min: NOW - 7 * DAY, max: NOW }),
      endDay: fc.integer({ min: NOW - 7 * DAY, max: NOW }),
      quality: fc.constantFrom(...SKATE_QUALITIES),
      suitability: fc.constantFrom(...SUITABILITIES),
      thicknessCm: fc.double({ min: 0.5, max: 60, noNaN: true }),
      iceType: fc.constantFrom(...ICE_TYPES),
      surface: fc.constantFrom(...SURFACE_TAGS),
      notes: fc.string(),
      start: fc.integer({ min: NOW - 8 * DAY, max: NOW }),
      putInId: fc.string(),
      parkingAreaId: fc.string(),
      hazardIds: fc.array(fc.string()),
      photoIds: fc.array(fc.string()),
      passed: fc.constantFrom('still_there', 'fully_healed', 'didnt_look' as const),
      didntCheck: fc.constant(true),
      guessed: fc.boolean(),
    },
    { requiredKeys: [] },
  )
  .map((said) => {
    let sheet = emptySheet(NOW - DAY, 'last', { showPutIn: false });
    const pick = (field: string, value: unknown, extra = {}) => {
      if (value === undefined) return;
      sheet = sheetReducer(sheet, {
        type: 'select',
        field,
        key: String(JSON.stringify(value)),
        value,
        ...extra,
      } as never);
    };
    pick('observedFrom', said.observedFrom);
    pick('quality', said.quality);
    pick('suitability', said.suitability);
    pick('iceTypes', said.iceType && { type: said.iceType });
    pick('surfaceTags', said.surface && { type: said.surface });
    pick('thickness', said.thicknessCm && { valueCm: said.thicknessCm, method: 'measured' });
    if (said.endDay !== undefined)
      sheet = sheetReducer(sheet, { type: 'pickEndDay', ms: said.endDay });
    pick(
      'endTime',
      said.endTime && { ms: said.endTime, precision: 'minute' },
      said.guessed ? { defaulted: true } : {},
    );
    const { notes, start, putInId, parkingAreaId, hazardIds, photoIds, passed } = said;
    const scalars = { notes, skateStartTime: start, putInId, parkingAreaId, hazardIds, photoIds };
    for (const [key, value] of Object.entries(scalars))
      if (value !== undefined)
        sheet = sheetReducer(sheet, { type: 'setScalar', key, value } as never);
    if (passed)
      sheet = sheetReducer(sheet, { type: 'answerPassed', hazardId: 'h', verdict: passed });
    return said.didntCheck ? { ...sheet, didntCheck: true as const } : sheet;
  });

const localDay = (ms: number) =>
  new Intl.DateTimeFormat('en-US', { timeZone: ZONE, dateStyle: 'short' }).format(ms);
const localTime = (ms: number) =>
  new Intl.DateTimeFormat('en-US', { timeZone: ZONE, timeStyle: 'short' }).format(ms);

describe('what a new Report starts with', () => {
  it('is an empty one but for how the last was seen and its day, whatever the last one says', () => {
    fc.assert(
      fc.property(anySheet, (last) => {
        const open = openPostSheet('body', { waterBodyId: 'last', bodyName: 'Last' }, NOW, ids());
        const post = {
          ...open,
          title: 'A day',
          reports: [{ ...(open.reports[0] as SheetReport), sheet: last }],
        };
        const nexts = [
          addLake(post, { waterBodyId: 'next', bodyName: 'Next' }, NOW, ids(), ZONE),
          addEarlierVisit(post, post.reports[0]?.id ?? '', NOW, ids(), ZONE),
        ];
        for (const [i, next] of nexts.entries()) {
          const { sheet, startedWith: _start, ...rest } = next.reports[1] as SheetReport;
          const empty = emptySheet(NOW, i === 0 ? 'next' : 'last', { showPutIn: false });
          const { endDayMs, ...told } = sheet;
          // Everything but the two is as a sheet nobody has touched.
          expect({
            ...told,
            fields: { ...told.fields, observedFrom: empty.fields.observedFrom },
          }).toEqual(empty);
          expect(rest).toMatchObject({ photos: [], keptPhotoIds: [], bundleCandidateIds: [] });
          expect(rest.activityId).toBeUndefined();
          // And those two are the last one's own, the day without its time.
          expect(sheet.fields.observedFrom.chips.map((c) => c.value)).toEqual(
            last.fields.observedFrom.chips.map((c) => c.value),
          );
          const [end] = last.fields.endTime.chips;
          const day = end !== undefined && end.defaulted !== true ? end.value.ms : last.endDayMs;
          expect(endDayMs === undefined).toBe(day === undefined);
          if (endDayMs !== undefined && day !== undefined) {
            expect(localDay(endDayMs)).toBe(localDay(day));
            expect(localTime(endDayMs)).toBe('12:00 PM');
          }
        }
      }),
    );
  });

  it('goes once the Report is a skate’s own, and stays where the author has answered', () => {
    fc.assert(
      fc.property(anySheet, (last) => {
        const start = startedWith(last, ZONE);
        const empty = { sheet: emptySheet(NOW, 'next') };
        if (start === undefined) return;
        const begun = { sheet: sheetStartedWith(empty.sheet, start), startedWith: start };
        expect(withoutStart(begun)).toEqual(empty);
        const said = sheetReducer(begun.sheet, {
          type: 'select',
          field: 'observedFrom',
          key: 'secondhand',
          value: 'secondhand',
        });
        const other = sheetReducer(said, { type: 'pickEndDay', ms: NOW - 9 * DAY });
        expect(withoutStart({ sheet: other, startedWith: start }).sheet).toEqual(other);
      }),
    );
  });

  it('takes nothing from a word read out of their writing that they have yet to confirm', () => {
    const sheet = emptySheet(NOW, 'last');
    const read = {
      ...sheet,
      fields: {
        ...sheet.fields,
        observedFrom: {
          ...sheet.fields.observedFrom,
          chips: [{ key: 'shore', value: 'shore' as const, tier: 'extracted' as const }],
        },
      },
    };
    expect(startedWith(read, ZONE)).toBeUndefined();
    expect(startedWith(undefined, ZONE)).toBeUndefined();
  });

  it('carries no day where there is no zone to tell it in', () => {
    const dated = sheetReducer(emptySheet(NOW, 'last'), { type: 'pickEndDay', ms: NOW });
    expect(startedWith(dated)).toBeUndefined();
  });

  it('says its day on the folded section, before there is a time', () => {
    const dated = sheetReducer(emptySheet(NOW, 'last'), { type: 'pickEndDay', ms: NOW });
    expect(sectionSummary(dated, 'endTime', ZONE)).toBe('Sat, Jan 16');
  });
});
