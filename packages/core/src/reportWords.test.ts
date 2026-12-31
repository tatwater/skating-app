import { describe, expect, it } from 'vitest';
import { ACCESS_CONDITION_REASONS } from './accessAlert';
import {
  emptySheet,
  type ReportSheetState,
  type SheetFieldKey,
  type SheetSection,
  sectionSummary,
  sheetReducer,
} from './reportSheet';
import { describeSnow, humanizeEnum } from './reportView';
import {
  ICE_TYPES,
  OBSERVED_FROM,
  SKATE_QUALITIES,
  SNOW_COVERAGES,
  SNOW_DRIFTS,
  SNOW_IMPEDIMENTS,
  SUITABILITIES,
  SURFACE_TAGS,
  WHERE_EXTENTS,
} from './types';

/**
 * Every answer a report stores is a key, and what a reader sees is words. `humanizeEnum` only swaps the
 * underscores, which printed "didnt matter" on a posted report. So a vocabulary is either read here word
 * for word, or it goes through its own table and never comes out as the key would.
 */
describe('the vocabularies shown as their keys are written read right that way', () => {
  it.each([
    [
      'ice',
      ICE_TYPES,
      'Black ice, Snow ice, White ice, Gray ice, Shell ice, Sandwich ice, Crust ice, Pack ice, Plate ice, Candled ice',
    ],
    [
      'surface',
      SURFACE_TAGS,
      'Glass, Smooth, Rough, Bumpy, Orange peel, Rubble, Cracked surface, Snow covered, Drifted, Slushy, Wet, Overflow, Frozen chop, Windswept',
    ],
    ['how much of it', WHERE_EXTENTS, 'Whole, Mostly, Large areas, Patches'],
  ] as const)('%s', (_, keys, words) => {
    expect(keys.map(humanizeEnum).join(', ')).toBe(words);
  });
});

/** A key as it's written, or with its underscores swapped: neither is what somebody would write. */
const asStored = (key: string) =>
  [key, key.replace(/_/g, ' ')].filter((w) => /_|dont|didnt/.test(w));

describe('the rest say their own words', () => {
  it.each(SNOW_IMPEDIMENTS)('a report’s snow: %s', (impediment) => {
    const line = describeSnow({ coverage: 'patches', impediment }) ?? '';
    for (const key of asStored(impediment)) expect(line).not.toContain(key);
  });

  it('a report’s snow reads as its chips do, and its eyed depth as a guess', () => {
    expect(
      describeSnow({ coverage: 'lanes', impediment: 'didnt_matter', drifts: 'avoidable' }),
    ).toBe("Lanes through it · didn't matter · drifts avoidable");
    expect(describeSnow({ coverage: 'everywhere', depthCm: 30.5 })).toBe('Everywhere · ~12″');
    expect(describeSnow({ coverage: 'everywhere', depthCm: 30.5 }, 'metric')).toBe(
      'Everywhere · ~30 cm',
    );
  });

  const SECTIONS: [SheetSection, SheetFieldKey, readonly string[]][] = [
    ['howWasIt', 'quality', SKATE_QUALITIES],
    ['howWasIt', 'suitability', SUITABILITIES],
    ['observedFrom', 'observedFrom', OBSERVED_FROM],
    ['snow', 'snowCoverage', SNOW_COVERAGES],
    ['snow', 'snowImpediment', SNOW_IMPEDIMENTS],
    ['snow', 'snowDrifts', SNOW_DRIFTS],
    ['access', 'accessConditions', ACCESS_CONDITION_REASONS],
  ];
  it.each(
    SECTIONS.flatMap(([section, field, keys]) => keys.map((key) => [section, field, key] as const)),
  )('the sheet’s %s, closed over %s %s', (section, field, key) => {
    const sheet: ReportSheetState = sheetReducer(emptySheet(0, 'lake'), {
      type: 'select',
      field,
      key,
      value: key,
    });
    const line = sectionSummary(sheet, section, 'UTC');
    for (const stored of asStored(key)) expect(line).not.toContain(stored);
  });

  it('says who it’s for, and how it was seen, as the chips do', () => {
    const select = (field: SheetFieldKey, key: string) =>
      sheetReducer(emptySheet(0, 'lake'), { type: 'select', field, key, value: key });
    expect(sectionSummary(select('suitability', 'dont_go'), 'howWasIt', 'UTC')).toBe("Don't go");
    expect(sectionSummary(select('observedFrom', 'on_ice'), 'observedFrom', 'UTC')).toBe(
      'On the ice',
    );
    expect(sectionSummary(select('accessConditions', 'mud_at_launch'), 'access', 'UTC')).toBe(
      'Mud at the launch',
    );
  });
});
