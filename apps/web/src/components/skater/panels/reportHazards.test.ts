import { describe, expect, it } from 'vitest';

import {
  accidentSpotOf,
  type ReportHazard,
  type ReportTold,
  reportPageHazards,
  tellsOfHazards,
} from './reportHazards';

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
    const fromLandmark = { name: 'Fox Point', meters: 400, way: 'south' as const };
    const off = hazard({ wentThrough: { fromLandmark, coord: COORD } });
    expect(accidentSpotOf([off], NOW, 'metric')?.story.place).toBe(
      'About 400 m south of Fox Point',
    );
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

describe('tellsOfHazards', () => {
  type Report = ReportTold['report'];
  const tells = (report: Report, around = {}) =>
    tellsOfHazards({ report, listed: [], thinIceMarked: false, ...around });
  const thin = { valueCm: 2.54, method: 'measured' as const };

  it.each<[string, Report]>([
    ['open water on the whole lake', { sightings: [{ type: 'open', where: { extent: 'whole' } }] }],
    ['skim ice, in words', { sightings: [{ type: 'skim', where: { words: 'by the dam' } }] }],
    ['open water, as an old report has it', { sighting: 'open' }],
    ['overflow', { surfaceTags: ['overflow'] }],
    ['an accident', { accident: {} }],
    ['thin ice with no spot', { iceThickness: { readings: [thin] } }],
  ])('is so of a report with %s', (_, report) => {
    expect(tells(report)).toBe(true);
  });

  it('is so of one that lists a hazard, or whose author marked thin ice there that day', () => {
    expect(tells({}, { listed: [hazard({ retired: true })] })).toBe(true);
    expect(tells({}, { thinIceMarked: true })).toBe(true);
  });

  it('isn’t of one with none, nor of thin ice that has its plate on the map', () => {
    expect(tells({ sightings: ['frozen', 'snow_covered'], surfaceTags: ['glass'] })).toBe(false);
    const readings = [
      { ...thin, coord: COORD },
      { valueCm: 12, method: 'measured' as const },
    ];
    expect(tells({ iceThickness: { readings } })).toBe(false);
  });
});

describe('reportPageHazards', () => {
  const lead = { ...hazard({ id: 'h9' as never, type: 'open_water' }), verdict: 'still_there' };
  const words = (answered: object[], own = false) =>
    reportPageHazards([hazard()], answered as never, undefined, NOW, { own }).map((line) => [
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

  it('says whose sighting one it only answered about is, and nothing of who on its own', () => {
    const details = (seenBy: object) =>
      reportPageHazards([hazard()], [{ ...lead, seenBy }] as never, undefined, NOW, {
        own: false,
      }).map((line) => line.detail);
    expect(details({ name: 'Noreen' })).toEqual([
      'Reported yesterday',
      'Reported yesterday by Noreen',
    ]);
    expect(details({ own: true })[1]).toBe('Reported yesterday by you');
    expect(details({ name: null })[1]).toBe('First seen yesterday by another skater');
  });

  it('says when they answered about one again, and nothing of what the report had said', () => {
    const later = { ...lead, againAt: NOW - DAY };
    expect(words([later])[1]).toEqual(['h9', 'They answered about this one again yesterday']);
    expect(words([later], true)[1]?.[1]).toMatch(
      /^You answered about this one again yesterday, and/,
    );
  });

  it('says one it filed and answered about once, as the one it filed', () => {
    expect(words([{ ...lead, id: 'h1' }])).toEqual([['h1', undefined]]);
  });

  it('says one was moved, by whom and when, as its own page does', () => {
    const movedAt = NOW - 2 * 3_600_000;
    const said = (over: object, own: boolean, answered: object[] = []) =>
      reportPageHazards([hazard(over)], answered as never, undefined, NOW, { own }).map(
        (line) => line.moved,
      );
    expect(said({ movedAt }, false)).toEqual(['Moved by the person who reported it, 2 hours ago']);
    expect(said({ movedAt, mayTakeBack: true }, true)).toEqual(['Moved by you, 2 hours ago']);
    expect(said({ redrawnAt: movedAt }, false)).toEqual([
      'Redrawn by the person who reported it, 2 hours ago',
    ]);
    const wentThrough = { coord: COORD };
    expect(said({ movedAt, wentThrough }, true)).toEqual(['Spot moved by you, 2 hours ago']);
    // One of somebody else's they'd answered about isn't the report's author's, whoever is reading.
    expect(said({}, true, [{ ...lead, movedAt }])).toEqual([
      undefined,
      'Moved by the person who reported it, 2 hours ago',
    ]);
  });
});
