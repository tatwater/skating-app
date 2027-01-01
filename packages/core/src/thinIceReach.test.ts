import { describe, expect, it } from 'vitest';
import { groupShareFacts } from './groupShare';
import { validateReportInput } from './report';
import {
  emptySheet,
  type SheetAction,
  sheetReachChoices,
  sheetReducer,
  toReportInput,
} from './reportSheet';
import { THIN_ICE_REACHES } from './thinIce';
import { reachChoices, shownThinIceContext } from './thinIceReach';
import type { ObservedFrom } from './types';

const NOW = Date.UTC(2027, 0, 16, 17);
const THIN = { method: 'estimated', valueCm: 2.54 } as const;

describe('how far somebody went, if they weren’t on it', () => {
  it('offers every answer on the ice, and with nobody having said how they saw it', () => {
    expect(reachChoices('on_ice')).toEqual(THIN_ICE_REACHES);
    expect(reachChoices(undefined)).toEqual(THIN_ICE_REACHES);
  });

  it('offers only what a look could say to somebody who wasn’t', () => {
    expect(reachChoices('shore')).toEqual(['from_shore', 'near_shore']);
    expect(reachChoices('secondhand')).toEqual(['from_shore', 'near_shore']);
  });

  it('takes off an answer that says they were, and keeps the rest', () => {
    const context = { reach: 'skated_it', company: 'alone', gear: ['ice_claws'] } as const;
    const said = { ...context, gear: [...context.gear] };
    expect(shownThinIceContext(said, 'on_ice')).toBe(said);
    expect(shownThinIceContext(said, 'shore')).toEqual({ company: 'alone', gear: ['ice_claws'] });
    expect(shownThinIceContext({ reach: 'stepped_on' }, 'secondhand')).toBeUndefined();
    for (const reach of ['from_shore', 'near_shore'] as const)
      expect(shownThinIceContext({ reach }, 'shore')).toEqual({ reach });
    expect(shownThinIceContext({ company: 'alone' }, 'shore')).toEqual({ company: 'alone' });
    expect(shownThinIceContext(undefined, 'shore')).toBeUndefined();
  });

  it('goes and comes back on the sheet with how they say they saw it', () => {
    const saw = (value: ObservedFrom): SheetAction => ({
      type: 'select',
      field: 'observedFrom',
      key: value,
      value,
    });
    const thinIceContext = { reach: 'stepped_on', company: 'alone' } as const;
    const out = [
      { type: 'select', field: 'thickness', key: 't', value: THIN } as const,
      { type: 'setScalar', key: 'thinIceContext', value: thinIceContext } as const,
      saw('on_ice'),
    ].reduce<ReturnType<typeof emptySheet>>(sheetReducer, emptySheet(NOW, 'b'));
    expect(toReportInput(out).thinIceContext).toEqual(thinIceContext);
    const look = sheetReducer(out, saw('shore'));
    expect(sheetReachChoices(look)).toEqual(['from_shore', 'near_shore']);
    expect(toReportInput(look).thinIceContext).toEqual({ company: 'alone' });
    const again = sheetReducer(look, saw('on_ice'));
    expect(sheetReachChoices(again)).toEqual(THIN_ICE_REACHES);
    expect(toReportInput(again).thinIceContext).toEqual(thinIceContext);
  });

  it('is left off what an older phone posts, and not refused', () => {
    const said = validateReportInput(
      {
        waterBodyId: 'b',
        skateEndTime: NOW,
        observedFrom: 'shore',
        iceTypes: [],
        surfaceTags: [],
        iceThickness: { readings: [THIN] },
        thinIceContext: { reach: 'skated_it', company: 'alone' },
      },
      { now: NOW },
    );
    expect(said.ok && said.normalized.thinIceContext).toEqual({ company: 'alone' });
  });

  it('isn’t in the group email for a report kept before', () => {
    const approach = (observedFrom: ObservedFrom) =>
      groupShareFacts({
        observedFrom,
        iceThickness: { readings: [THIN] },
        thinIceContext: { reach: 'skated_it', company: 'alone' },
      }).find((f) => f.label === 'Approach')?.value;
    expect(approach('on_ice')).toBe('Skated it · on their own');
    expect(approach('shore')).toBe('On their own');
  });
});
