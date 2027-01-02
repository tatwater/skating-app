// @vitest-environment node
import {
  emptySheet,
  type ReportSheetState,
  type SheetReport,
  sheetReducer,
  sheetSightingKey,
  type Where,
} from '@skating/core';
import { describe, expect, it } from 'vitest';
import { marksThinIce } from './useEmailWarns';

describe('marksThinIce (D718)', () => {
  const report = (sheet: ReportSheetState) => ({ sheet }) as SheetReport;
  const saw = (type: 'skim' | 'open') =>
    sheetReducer(
      sheetReducer(emptySheet(0), {
        type: 'select',
        field: 'sightings',
        key: type,
        value: { type },
      }),
      { type: 'setWhere', field: 'sightings', key: type, where: { sector: 'N' } },
    );

  it('is skim ice with a place, and no other sighting', () => {
    expect(marksThinIce(report(emptySheet(0)))).toBe(false);
    expect(marksThinIce(report(saw('open')))).toBe(false);
    expect(marksThinIce(report(saw('skim')))).toBe(true);
  });

  it('is not a landmark picked by its name, which goes nowhere on the map, unless a part of the lake is said with it', () => {
    const at = (where: Where) =>
      marksThinIce(
        report(
          sheetReducer(saw('skim'), { type: 'setWhere', field: 'sightings', key: 'skim', where }),
        ),
      );
    const point = { coord: { lat: 43.6, lng: -72.2 }, radiusMeters: 30, landmarkId: 'l1' };
    expect(at({ point })).toBe(true);
    expect(at({ point: { ...point, byName: true } })).toBe(false);
    expect(at({ point: { ...point, byName: true }, sector: 'N' })).toBe(true);
  });

  it('is not one they said is already on the map: nothing of theirs goes up', () => {
    const sighting = sheetSightingKey({ type: 'skim', where: { sector: 'N' } }) as string;
    const same = sheetReducer(saw('skim'), { type: 'answerSame', sighting, hazardId: 'h1' });
    expect(marksThinIce(report(same))).toBe(false);
    const own = sheetReducer(saw('skim'), { type: 'answerSame', sighting, hazardId: null });
    expect(marksThinIce(report(own))).toBe(true);
  });
});
