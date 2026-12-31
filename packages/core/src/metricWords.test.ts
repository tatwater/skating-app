import { describe, expect, it } from 'vitest';
import { describeApproach } from './access';
import { coldChain, describeColdChain, thresholdLabel } from './coldChain';
import { describeRevisionValue } from './contentRevision';
import { formatContourCredit } from './contourLayer';
import { buildFeedCardView, buildPostCardView, type FeedCardData } from './feed';
import { buildForecastPlan } from './forecastPlan';
import { lakeCaption } from './lakeCaption';
import { describeLakeDepth } from './lakeDepth';
import { type ForecastHour, formatForecastStrip } from './lakeForecast';
import { buildLakeCaption } from './lakeProfile';
import {
  conditionsWords,
  describeSnow,
  formatConditions,
  formatThicknessReading,
} from './reportView';
import { describeSubAreaHeader } from './subAreaPlace';
import { buildBayRankings, buildSubAreaSpread } from './subAreaSpread';
import { thicknessReadingLine } from './thinIce';
import { weatherCells, weatherRunSummary } from './weatherBand';
import { describeWeatherFilter } from './weatherDiscovery';
import { buildPastWeatherPanel, type PanelDay } from './weatherPanel';
import { formatWeatherSinceStrip } from './weatherStrip';
import { timelineReadoutParts } from './weatherTimeline';
import { describeWeatherHour, summarizeWeatherWindow, type WindowHour } from './weatherWindow';
import { windExposureSummary } from './windRoseChart';

/**
 * Every sentence a skater reads that has a number with a unit in it, as somebody who picked metric reads
 * it (D558). The US words are each module's own test's; what this adds is that none of them is left in.
 */
const US_UNITS = /″|°F|\bmph\b|\bft\b|\bmi\b|\bmiles?\b|\binch(?:es)?\b|\d in\b|\bacres?\b/;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const D0 = Date.UTC(2026, 0, 10);

const said = (text: string | null | undefined, want: string) => {
  expect(text).toBe(want);
  expect(text).not.toMatch(US_UNITS);
};

describe('a report, in metric', () => {
  it('says its thickness, snow and weather', () => {
    const asTyped = { unit: 'in', low: '3 1/4' } as const;
    const reading = { method: 'measured', valueCm: 8.255, asTyped } as const;
    said(formatThicknessReading(reading, 'metric'), '8 cm (measured)');
    said(thicknessReadingLine(reading, undefined, 'metric'), '8 cm (measured)');
    said(describeSnow({ coverage: 'everywhere', depthCm: 7.6 }, 'metric'), 'Everywhere · 8 cm');
    // A foot of it, which somebody in inches called about 12″.
    said(describeSnow({ depthCm: 30.5 }, 'metric'), '30 cm');
    const conditions = {
      airTempC: -5.4,
      windSpeedKph: 14.6,
      windDir: 'NW',
      source: 'user',
    } as const;
    expect(formatConditions(conditions, 'metric').map((r) => r.value)).toEqual([
      '-5°C',
      '15 km/h NW',
    ]);
    expect(conditionsWords(conditions, 'metric')).toEqual(['-5°C', 'wind 15 km/h NW']);
  });

  it('marks a card’s thin ice', () => {
    const card = {
      reportId: 'r1',
      waterBodyId: 'w1',
      bodyName: 'Lake Morey',
      skateEndTime: D0,
      iceTypes: [],
      surfaceTags: [],
      photoThumbUrls: [],
      author: { id: 'u1', displayName: 'A' },
      blocked: false,
      thinIce: {
        underTwo: true,
        throughout: true,
        found: '1.5″',
        figure: { method: 'measured', valueCm: 4 },
      },
    } as unknown as FeedCardData;
    said(buildFeedCardView(card, D0, 'metric').thinIceLabel, 'Thin ice: 4 cm');
    const post = {
      postId: 'p1',
      reports: [card],
      latestSkateEndTime: D0,
      omittedCount: 0,
      author: card.author,
      blocked: false,
      isFavorite: false,
    };
    said(buildPostCardView(post, D0, 'metric').reports[0]?.thinIceLabel, 'Thin ice: 4 cm');
  });

  it('shows staff each reading of a correction in the unit it was typed in', () => {
    const block = (valueCm: number) => ({
      readings: [{ method: 'measured', valueCm }],
    });
    expect(describeRevisionValue('iceThickness', block(8))).toBe('8 cm (measured)');
    expect(describeRevisionValue('iceThickness', block(8.4))).toBe('8.4 cm (measured)');
    expect(describeRevisionValue('iceThickness', block(7.62))).toBe('3″ (measured)');
  });
});

describe('the weather, in metric', () => {
  const hour = (i: number, over: Partial<WindowHour> = {}): WindowHour => ({
    localHour: i,
    startMs: D0 + i * HOUR,
    temperatureC: -7,
    windSpeedKph: 13,
    windDirectionDeg: 315,
    ...over,
  });

  it('says one hour and a run of them', () => {
    said(describeWeatherHour(hour(9), 'metric'), '-7 °C · wind NW 13 km/h');
    const run = [hour(9), hour(10, { temperatureC: -3, windSpeedKph: 19, snowfallCm: 2 })];
    said(
      summarizeWeatherWindow(run, 'UTC', 'metric')?.sentence,
      '9 AM–11 AM: -7 to -3 °C, wind up to 19 km/h from the NW, 2 cm of snow',
    );
    said(
      summarizeWeatherWindow([hour(9, { rainMm: 3, windSpeedKph: 0 })], 'UTC', 'metric')?.sentence,
      '9 AM: -7 °C, calm, 3 mm of rain',
    );
    const cells = weatherCells(run, 'UTC', null, 'metric');
    expect(cells[1]).toMatchObject({ temperature: -3, wind: 19, amount: '2 cm' });
    expect(weatherCells([hour(9, { rainMm: 3 })], 'UTC', null, 'metric')[0]?.amount).toBe('3 mm');
    expect(weatherRunSummary(cells, 'metric')).toMatchObject({
      temperature: '-7→-3 °C',
      wind: 'wind NW 13→19 km/h',
    });
  });

  it('says what an hour of the archive did', () => {
    const parts = timelineReadoutParts(
      {
        localHour: 14,
        temperatureC: 2.2,
        rainMm: 4,
        precipitationMm: 4,
        windSpeedKph: 21,
        windDirectionDeg: 0,
        snowDepthM: 0.12,
      } as never,
      Array.from({ length: 16 }, () => 4000),
      'metric',
    );
    expect(parts).toEqual([
      '2 PM',
      '2°C',
      'Rain 4 mm',
      '21 km/h N',
      '4 km across the lake',
      '12 cm on the ground',
    ]);
  });

  it('says what it has done since', () => {
    said(
      formatWeatherSinceStrip(
        {
          peakTempC: 5,
          minTempC: -6,
          nightsBelowFreezing: 2,
          hoursOfSun: 6,
          rainMm: 12,
          snowfallCm: 3,
          totalPrecipMm: 40,
          maxWindGustKph: 48,
          maxWindKph: 30,
        } as never,
        'metric',
      ),
      'peak 5°C · low -6°C · 2 nights below freezing · 6h sun · 12 mm rain · 3 cm snow · gusts to 48 km/h',
    );
  });

  it('says the week, the chain and the filter', () => {
    const days = Array.from({ length: 5 }, (_, i) => ({
      dayMs: D0 + i * DAY,
      localDate: `2026-01-${10 + i}`,
      hours: 24,
      minTempC: -12,
      maxTempC: -4,
      nightMinTempC: -12,
      snowfallCm: i === 1 ? 6 : 0,
      freezingHoursMeanWindKph: 5,
      hoursBelowFreezing: 24,
      hoursAboveFreezing: 0,
    })) as PanelDay[];
    const { headline } = buildPastWeatherPanel(days, {
      todayLocalDayMs: D0 + 30 * DAY,
      units: 'metric',
    });
    expect(headline[0]).toBe('5+ nights below -7°C, 6 cm of snow since the first');
    expect(headline).toContain('Calm while freezing — averaged 5 km/h');
    expect(headline).toContain('6 cm of snow, last on Jan 11');
    expect(headline.join(' ')).not.toMatch(US_UNITS);

    const chain = coldChain([{ dayMs: D0, nightMinTempC: -20, snowfallCm: 0 }], 0);
    said(describeColdChain(chain, 'metric'), '1+ nights below -18°C, no snow since the first');
    said(thresholdLabel(32, 'metric'), '0°C');
    said(
      describeWeatherFilter(
        { weather: { thresholdF: 20, minNights: 3, noSnowSince: false } },
        null,
        'metric',
      ),
      'Showing lakes with 3+ nights below -7°C',
    );
  });

  it('says what is coming', () => {
    const hours: ForecastHour[] = Array.from({ length: 24 }, (_, i) => ({
      startMs: D0 + i * HOUR,
      temperatureC: -5,
      precipitationMm: i < 4 ? 1 : 0,
      rainMm: 0,
      snowfallCm: i < 4 ? 1 : 0,
      windSpeedKph: i > 10 ? 40 : 5,
      windGustKph: i > 10 ? 60 : 8,
    }));
    const plan = buildForecastPlan(hours, D0, { units: 'metric' });
    expect(plan.days[0]?.lines.join(' ')).toMatch(/Snow .* · 4 cm.*Wind .* · gusts 60 km\/h/);
    expect(plan.days[0]?.lines.join(' ')).not.toMatch(US_UNITS);
    const strip = (lo: number, hi: number) =>
      formatForecastStrip({ hours, minTemperatureC: lo, maxTemperatureC: hi } as never, 'metric');
    said(strip(-7, -2), 'Next 24 hours: -7 to -2°C.');
    said(strip(1, 1), 'Next 24 hours: Around 1°C.');
  });

  it('compares the bays', () => {
    const bay = (subAreaId: string, low: number, snow: number) => ({
      subAreaId,
      name: subAreaId,
      days: Array.from({ length: 5 }, (_, i) => ({
        dayMs: D0 + i * DAY,
        nightMinTempC: low,
        snowfallCm: i === 0 ? snow : 0,
      })),
    });
    const lines = (...bays: ReturnType<typeof bay>[]) =>
      buildSubAreaSpread(bays, 'metric')?.lines.map((l) => l.text);
    expect(lines(bay('North', -18, 0), bay('South', -11, 10))).toEqual([
      'Lows -18°C to -11°C — coldest at North, mildest at South',
      'Snow in the last 5 days: none at North, 10 cm at South',
    ]);
    expect(lines(bay('North', -12, 3), bay('South', -11, 4))?.join(' ')).toContain(
      '(3 cm to 4 cm)',
    );
    expect(
      buildBayRankings(
        [
          { subAreaId: 'a', name: 'a', chainNights: null, snowCm: 0 },
          { subAreaId: 'b', name: 'b', chainNights: null, snowCm: 3 },
        ],
        'metric',
      ).leastSnow?.bays.map((b) => b.value),
    ).toEqual(['none', '3 cm']);
  });

  it('says how the wind reaches the lake', () => {
    const rose = Array.from({ length: 16 }, (_, k) => (k === 14 ? 0.4 : 0.04));
    const summary = windExposureSummary({
      rose,
      meanWindMps: rose.map((_, k) => (k === 14 ? 8 : 3)),
      fetchProfileM: rose.map(() => 4000),
      mostExposedSector: 14,
      minFetchClauseM: 1000,
      spokenDirection: () => 'the northwest',
      units: 'metric',
    });
    expect(summary?.sentences.join(' ')).toContain('averaging 29 km/h');
    expect(summary?.sentences.join(' ')).toContain('4 kilometers of lake');
    expect(summary?.sentences.join(' ')).not.toMatch(US_UNITS);
  });
});

describe('the lake, in metric', () => {
  const lake = {
    surfaceAreaSqM: 2_200_000,
    shorelineM: 12_600,
    maxDepthM: 13.1,
    maxDepthSource: 'agency_survey',
  } as const;

  it('says its size, its shore and its depth', () => {
    said(
      buildLakeCaption(lake as never, undefined, 'metric'),
      '220 hectares, about 13 kilometers of shoreline. Its estimated maximum depth is 13 m.',
    );
    said(
      lakeCaption({ surfaceAreaSqM: 8000, shorelineM: 400 }, 'metric'),
      'under a hectare, under a kilometer of shoreline.',
    );
    said(lakeCaption({ shorelineM: 1200 }, 'metric'), 'about 1 kilometer of shoreline.');
    said(lakeCaption({ surfaceAreaSqM: 10_200 }, 'metric'), '1 hectare.');
    expect(describeLakeDepth(lake as never, 'metric')?.text).toBe('max ~13 m');
  });

  it('says a bay’s header and how far the walk is', () => {
    const header = describeSubAreaHeader(
      {
        name: 'West Bay',
        surfaceAreaSqM: 100_000,
        maxDepthM: 6.1,
        maxDepthSource: 'agency_survey' as never,
        depthUnderstatesMax: true,
      },
      { name: 'Lake Morey', elevationM: 127 },
      'metric',
    );
    said(header.area, '10 hectares');
    said(header.depth?.text, 'max at least 6.1 m');
    said(header.elevation, 'Elevation 127 m — the lake’s');
    said(
      describeApproach(
        { approachMeters: 1100, approachAscentM: 30, approachKind: 'hike_in' } as never,
        'metric',
      ),
      'Park here, then about 1.1 km on foot, 30 m of climb.',
    );
    // In the steps the map's own label takes.
    said(
      describeApproach({ approachMeters: 483, approachKind: 'short_walk' } as never, 'metric'),
      'Park here, then about 480 m on foot.',
    );
  });

  it('says how far apart the contours were drawn', () => {
    const credit = { agencies: ['VT ANR'], lane: 'surveyed', intervalFt: 5, notices: [] } as const;
    said(formatContourCredit(credit as never, 'metric'), '1.5 m contours, surveyed by VT ANR.');
    expect(formatContourCredit(credit as never)).toBe('5 ft contours, surveyed by VT ANR.');
  });
});
