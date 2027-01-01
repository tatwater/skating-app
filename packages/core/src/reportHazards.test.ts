import { describe, expect, it } from 'vitest';

import {
  alsoMarkedLabel,
  cardHazardLabels,
  HAZARD_TYPES_WORST_FIRST,
  markedTooLine,
  otherHazardsLine,
  seenThatDay,
  THIN_ICE_MARKED,
  thinIceLabel,
  thinIceWarningLead,
  unreadHazardsLine,
} from './reportHazards';
import { thinIceOf } from './thinIce';
import { HAZARD_TYPES } from './types';

const NEW_YORK = 'America/New_York';
const at = (iso: string) => Date.parse(iso);

describe('seenThatDay', () => {
  const skate = { skateEndTime: at('2026-12-29T20:00:00-05:00') };

  it('is the lake’s own day, whatever day it is elsewhere', () => {
    expect(seenThatDay(at('2026-12-29T00:05:00-05:00'), skate, NEW_YORK)).toBe(true);
    // Already the 30th in UTC.
    expect(seenThatDay(at('2026-12-29T23:50:00-05:00'), skate, NEW_YORK)).toBe(true);
    expect(seenThatDay(at('2026-12-28T23:50:00-05:00'), skate, NEW_YORK)).toBe(false);
    expect(seenThatDay(at('2026-12-30T00:10:00-05:00'), skate, NEW_YORK)).toBe(false);
    // The same instants, on a lake three hours west.
    expect(seenThatDay(at('2026-12-30T00:10:00-05:00'), skate, 'America/Los_Angeles')).toBe(true);
  });

  it('is both days of a skate past midnight, and holds with its ends the wrong way around', () => {
    const late = {
      skateStartTime: at('2026-12-31T22:00:00-05:00'),
      skateEndTime: at('2027-01-01T01:00:00-05:00'),
    };
    expect(seenThatDay(at('2026-12-31T12:00:00-05:00'), late, NEW_YORK)).toBe(true);
    expect(seenThatDay(at('2027-01-01T12:00:00-05:00'), late, NEW_YORK)).toBe(true);
    expect(seenThatDay(at('2027-01-02T00:10:00-05:00'), late, NEW_YORK)).toBe(false);
    const swapped = { ...skate, skateStartTime: skate.skateEndTime + 3_600_000 };
    expect(seenThatDay(skate.skateEndTime, swapped, NEW_YORK)).toBe(true);
  });
});

describe('whose mark it is', () => {
  it('names the author, or you, or only the day when there’s no name to give', () => {
    const after = { first: false };
    expect(alsoMarkedLabel({ name: 'Noreen' }, after)).toBe('Also marked by Noreen');
    expect(alsoMarkedLabel({ own: true }, after)).toBe('Also marked by you');
    expect(alsoMarkedLabel({ name: null }, after)).toBe('Also marked that day');
    // With nothing above it, "also" would follow nothing.
    const first = { first: true };
    expect(alsoMarkedLabel({ name: 'Noreen' }, first)).toBe('Marked by Noreen');
    expect(alsoMarkedLabel({ own: true }, first)).toBe('Marked by you');
    expect(alsoMarkedLabel({ name: null }, first)).toBe('Marked that day');
  });

  it('says who else marked the same one', () => {
    expect(markedTooLine({ names: [], others: 0 })).toBeNull();
    expect(markedTooLine({ names: ['Pat'], others: 0 })).toBe('Pat marked it too');
    expect(markedTooLine({ you: true, names: ['Pat'], others: 0 })).toBe(
      'You and Pat marked it too',
    );
    expect(markedTooLine({ names: ['Pat', 'Jo'], others: 2 })).toBe(
      'Pat, Jo and 2 others marked it too',
    );
    expect(markedTooLine({ names: ['Pat'], others: 1 })).toBe('Pat and someone else marked it too');
    expect(markedTooLine({ names: [], others: 1 })).toBe('Someone else marked it too');
    expect(markedTooLine({ names: [], others: 3 })).toBe('3 other people marked it too');
  });
});

describe('the thin ice warning', () => {
  const thin = thinIceOf({ readings: [{ method: 'measured', valueCm: 3.81 }] });

  it('says a mark is a mark, and never gives it a figure', () => {
    for (const by of [{ name: 'Noreen' }, { own: true as const }, { name: null }])
      expect(thinIceWarningLead({ markedBy: by })).not.toMatch(/\d/);
    expect(thinIceWarningLead({ markedBy: { name: 'Noreen' } })).toBe('Thin ice marked by Noreen.');
    expect(thinIceWarningLead({ markedBy: { own: true } })).toBe('Thin ice marked by you.');
    expect(thinIceWarningLead({ markedBy: { name: null } })).toBe('Thin ice marked that day.');
    if (thin) expect(thinIceWarningLead(thin)).toContain('1.5″');
  });

  it('on a row, says the reading when there is one, and nothing with neither', () => {
    expect(thinIceLabel({ thinIce: thin, thinIceMarked: true })).toBe('Thin ice: 1.5″');
    expect(thinIceLabel({ thinIce: null, thinIceMarked: true })).toBe(THIN_ICE_MARKED);
    expect(thinIceLabel({})).toBeNull();
  });
});

describe('otherHazardsLine', () => {
  const line = (
    onLake: string[],
    listed: string[],
    over: { atLeast?: boolean; lakeName?: string } = { lakeName: 'Lake Morey' },
  ) => otherHazardsLine({ onLake, listed, ...over });

  it('counts the ones the report doesn’t list itself', () => {
    expect(line(['a', 'b', 'c', 'd', 'e'], ['a'])).toBe('4 more known hazards on Lake Morey');
    expect(line(['a', 'b'], ['a'])).toBe('1 more known hazard on Lake Morey');
    // One the report lists and the lake no longer does takes nothing off the count.
    expect(line(['a', 'b'], ['z'])).toBe('2 more known hazards on Lake Morey');
    expect(line(['a', 'b'], [])).toBe('2 known hazards on Lake Morey');
  });

  it('says it may be more than it read, and “this lake” where nobody has named it', () => {
    expect(line(['a'], [], { atLeast: true })).toBe('1+ known hazards on this lake');
  });

  it('isn’t silent where all it read is listed already, or nothing could be read, and there is more', () => {
    const more = { atLeast: true, lakeName: 'Lake Morey' };
    expect(line(['a'], ['a'], more)).toBe('More known hazards on Lake Morey');
    expect(line([], [], more)).toBe('Known hazards on Lake Morey');
  });

  it('says nothing with none: not that there are none (D3)', () => {
    expect(line([], [])).toBeNull();
    expect(line(['a'], ['a'])).toBeNull();
  });
});

describe('unreadHazardsLine', () => {
  it('says there may be some, never how many or that there are none', () => {
    expect(unreadHazardsLine(0, 'Lake Morey')).toBe('There may be known hazards on Lake Morey');
    expect(unreadHazardsLine(2)).toBe('There may be more known hazards on this lake');
  });
});

describe('cardHazardLabels', () => {
  it('names the worst first, whatever order they were marked in', () => {
    expect(cardHazardLabels(['pressure_ridge', 'open_water'])).toEqual([
      'Open water / lead',
      'Pressure ridge',
    ]);
  });

  it('counts the rest once there are more than it has room for', () => {
    expect(
      cardHazardLabels(['drilled_hole', 'wet_crack', 'gas_hole', 'open_water', 'wet_crack']),
    ).toEqual(['Open water / lead', 'Gas hole', '3 more hazards']);
    // Saying there's one more would take as much room as its name.
    expect(cardHazardLabels(['drilled_hole', 'gas_hole', 'open_water'])).toEqual([
      'Open water / lead',
      'Gas hole',
      'Drilled hole',
    ]);
  });

  it('says a kind once, leaves thin ice to its own mark, and says nothing of none', () => {
    expect(cardHazardLabels(['wet_crack', 'thin_ice', 'wet_crack'])).toEqual([
      'Wet / working crack',
    ]);
    expect(cardHazardLabels(['thin_ice'])).toEqual([]);
    expect(cardHazardLabels([])).toEqual([]);
    expect(cardHazardLabels()).toEqual([]);
  });

  it('counts a kind newer than the app that reads it', () => {
    const newer = 'made_up' as unknown as Parameters<typeof cardHazardLabels>[0];
    expect(cardHazardLabels([newer] as never)).toEqual(['1 more hazard']);
    expect(cardHazardLabels([newer, newer] as never)).toEqual(['2 more hazards']);
  });

  it('says there may be more where not all of them could be read', () => {
    expect(cardHazardLabels([], true)).toEqual(['May have hazards']);
    expect(cardHazardLabels(['open_water'], true)).toEqual([
      'Open water / lead',
      'May have more hazards',
    ]);
  });

  it('has a place for every kind there is, so none can go unsaid', () => {
    expect([...HAZARD_TYPES_WORST_FIRST].sort()).toEqual([...HAZARD_TYPES].sort());
  });
});
