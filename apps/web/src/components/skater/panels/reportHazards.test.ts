import { describe, expect, it } from 'vitest';

import { accidentSpotOf, type ReportHazard, reportPageHazards } from './reportHazards';

const NOW = Date.UTC(2027, 0, 16, 17);
const DAY = 24 * 3_600_000;
const COORD = { lat: 43.65, lng: -72.32 };

const hazard = (over: Partial<ReportHazard> = {}): ReportHazard =>
  ({
    id: 'h1',
    type: 'thin_ice',
    firstReportedAt: NOW - DAY,
    createdAt: NOW - DAY,
    retired: false,
    expired: false,
    mayTakeBack: false,
    ...over,
  }) as ReportHazard;

describe('accidentSpotOf', () => {
  it('is the hazard the report marked, in the lake’s own words where there are any', () => {
    const spot = hazard({
      id: 'h2' as never,
      wentThrough: { placeLine: 'North Cove', coord: COORD },
    });
    expect(accidentSpotOf([hazard(), spot], NOW)).toEqual({
      story: { hazardId: 'h2', place: 'North Cove' },
      coord: COORD,
      drawn: true,
    });
    expect(accidentSpotOf([hazard({ wentThrough: { coord: COORD } })], NOW)?.story).toEqual({
      hazardId: 'h1',
    });
  });

  it('is nothing with no mark, or before the list is read', () => {
    expect(accidentSpotOf([hazard()], NOW)).toBeNull();
    expect(accidentSpotOf(undefined, NOW)).toBeNull();
  });

  it('isn’t one to pick out on the map once the map doesn’t draw it', () => {
    const wentThrough = { coord: COORD };
    const gone = [{ retired: true }, { expired: true }, { firstReportedAt: NOW - 365 * DAY }];
    for (const over of gone)
      expect(accidentSpotOf([hazard({ wentThrough, ...over })], NOW)?.drawn).toBe(false);
  });
});

describe('reportPageHazards', () => {
  const lead = { ...hazard({ id: 'h9' as never, type: 'open_water' }), verdict: 'still_there' };
  const words = (answered: object[], own = false) =>
    reportPageHazards([hazard()], answered as never, NOW, { own }).map((line) => [
      line.id,
      line.said,
    ]);

  it('says what the report said of hazards that were already up, after its own', () => {
    expect(words([lead])).toEqual([
      ['h1', undefined],
      ['h9', 'They said it was still there'],
    ]);
    expect(words([lead], true)[1]).toEqual(['h9', 'You said it was still there']);
  });

  it('says one it filed and answered about once, as the one it filed', () => {
    expect(words([{ ...lead, id: 'h1' }])).toEqual([['h1', undefined]]);
  });
});
