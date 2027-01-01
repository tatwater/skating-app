import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildFeedCardView, type FeedCardData } from './feed';
import { groupShareCalls } from './groupShare';
import { type PeerCard, peerSuggestions } from './peerSuggestions';
import { minimumSetGaps, type ReportInput, validateReportInput } from './report';
import {
  emptySheet,
  type ReportSheetState,
  type SheetAction,
  sectionFilled,
  sectionSummary,
  sheetAudience,
  sheetAudienceChoices,
  sheetAudienceMovedByThinIce,
  sheetAudienceReason,
  sheetReducer,
  sheetTakenOffByVantage,
  toReportInput,
} from './reportSheet';
import { SUITABILITY_LABELS } from './reportView';
import { audienceChoices, audienceFor, offIceAudienceReason, shownAudience } from './thinIce';
import {
  OBSERVED_FROM,
  type ObservedFrom,
  SKATE_QUALITIES,
  SUITABILITIES,
  type Suitability,
} from './types';

/**
 * Who a report may be for when nobody was on the ice: *Don't go*, or nothing said. The other three each
 * say somebody could be out there, and from shore nobody was.
 */

const NOW = Date.UTC(2027, 0, 16, 17);
const THIN = { readings: [{ method: 'measured' as const, valueCm: 2.54 }] };
const offIce = fc.constantFrom<ObservedFrom>('shore', 'secondhand');
const audience = fc.option(fc.constantFrom(...SUITABILITIES), { nil: undefined });
const cm = fc.double({ min: 0.5, max: 60, noNaN: true });
const reading = fc.oneof(
  cm.map((valueCm) => ({ method: 'measured' as const, valueCm })),
  cm.map((minCm) => ({ method: 'estimated' as const, minCm })),
  fc.integer({ min: 1, max: 9 }).map((pokeCount) => ({ method: 'poke' as const, pokeCount })),
  fc.boolean().map((supportable) => ({ method: 'estimated' as const, supportable })),
);
const readings = fc.array(reading, { maxLength: 5 });
const start = fc.option(fc.constant(NOW - 3_600_000), { nil: undefined });
const who = fc.option(
  fc
    .subarray(['me', 'friend', 'stranger'] as const, { minLength: 1 })
    .map((w) => ({ who: [...w] })),
  { nil: undefined },
);

const dontGoOrNothing = (said: Suitability | undefined) => said === undefined || said === 'dont_go';

const report = (over: Partial<ReportInput> = {}): ReportInput => ({
  waterBodyId: 'b',
  skateEndTime: NOW,
  iceTypes: ['black_ice'],
  surfaceTags: [],
  ...over,
});
const kept = (input: ReportInput) => {
  const said = validateReportInput(input, { now: NOW });
  if (!said.ok) throw new Error(JSON.stringify(said.errors));
  return said.normalized;
};
const card = (over: Partial<FeedCardData>): FeedCardData => ({
  reportId: 'r',
  waterBodyId: 'b',
  bodyName: 'Mascoma Lake',
  skateEndTime: NOW,
  iceTypes: [],
  surfaceTags: [],
  photoThumbUrls: [],
  author: { displayName: 'Ann', username: 'ann', trustClass: null },
  blocked: false,
  isFavorite: false,
  ...over,
});
const play = (...actions: SheetAction[]): ReportSheetState =>
  actions.reduce(sheetReducer, emptySheet(NOW, 'b'));
const pick = (value: Suitability): SheetAction => ({
  type: 'select',
  field: 'suitability',
  key: value,
  value,
});
const saw = (value: ObservedFrom): SheetAction => ({
  type: 'select',
  field: 'observedFrom',
  key: value,
  value,
});
const thinReading: SheetAction = {
  type: 'select',
  field: 'thickness',
  key: 'r1',
  value: { method: 'measured', valueCm: 2.54 },
};

describe('a report that wasn’t made on the ice', () => {
  it('is kept and shown with Don’t go or nothing, whatever was picked, measured or told', () => {
    fc.assert(
      fc.property(
        offIce,
        audience,
        readings,
        start,
        who,
        (from, chosen, found, began, accident) => {
          const out = { observedFrom: from, skateStartTime: began, accident };
          expect(audienceChoices({ readings: found }, out)).toEqual(['dont_go']);
          const said = audienceFor(chosen, { readings: found }, out);
          // Their own *Don't go* is never lost, and never given to somebody who didn't say it.
          expect(said).toBe(chosen === 'dont_go' ? 'dont_go' : undefined);
          expect(shownAudience({ suitability: said, observedFrom: from })).toBe(said);
        },
      ),
    );
  });

  it('comes out of the server’s own check that way', () => {
    fc.assert(
      fc.property(offIce, audience, readings, (observedFrom, suitability, found) => {
        const said = kept(
          report({ observedFrom, suitability, iceThickness: { readings: found } }),
        ).suitability;
        expect(dontGoOrNothing(said)).toBe(true);
        expect(said === 'dont_go').toBe(suitability === 'dont_go');
      }),
    );
  });

  it('is shown that way from before the rule, on a card, in the group’s email and in a suggestion', () => {
    fc.assert(
      fc.property(offIce, fc.constantFrom(...SUITABILITIES), (observedFrom, suitability) => {
        const stays = suitability === 'dont_go';
        const view = buildFeedCardView(card({ observedFrom, suitability }), NOW);
        expect(view.suitabilityLabel).toBe(stays ? SUITABILITY_LABELS.dont_go : null);
        expect(view.isDontGo).toBe(stays);
        expect(groupShareCalls({ observedFrom, suitability })).toEqual(
          stays ? { who: SUITABILITY_LABELS.dont_go } : {},
        );
        const peer: PeerCard = card({ observedFrom, suitability });
        expect(peerSuggestions([peer], { now: NOW }).suitability.map((v) => v.key)).toEqual(
          stays ? ['dont_go'] : [],
        );
      }),
    );
  });

  it('isn’t asked how it was, and everything else is asked as before', () => {
    fc.assert(
      fc.property(offIce, fc.boolean(), fc.boolean(), (observedFrom, seen, when) => {
        const r = {
          waterBodyId: 'b',
          skateEndTime: when ? NOW : Number.NaN,
          iceTypes: seen ? ['black_ice' as const] : [],
        };
        const asked = minimumSetGaps({ ...r, observedFrom }, 0);
        expect(asked).toEqual(
          minimumSetGaps({ ...r, observedFrom: 'on_ice' }, 0).filter((g) => g !== 'howWasIt'),
        );
      }),
    );
    expect(minimumSetGaps({ ...report(), observedFrom: 'on_ice' }, 0)).toEqual(['howWasIt']);
    expect(minimumSetGaps(report(), 0)).toEqual(['howWasIt']);
  });

  it('nothing holds back a report that it was thin all over, whoever says so and however it was seen', () => {
    const thin = { readings: [{ method: 'measured' as const, valueCm: 3 }] };
    for (const observedFrom of [undefined, 'on_ice', 'shore', 'secondhand'] as const)
      expect(minimumSetGaps({ ...report(), observedFrom, iceThickness: thin }, 0)).toEqual([]);
    // Thin in one place and thick in another says nothing of the whole.
    const both = { readings: [...thin.readings, { method: 'measured' as const, valueCm: 15 }] };
    expect(minimumSetGaps({ ...report(), iceThickness: both }, 0)).toEqual(['howWasIt']);
  });
});

describe('a report from the ice, or that doesn’t say', () => {
  it('is shown with what it has', () => {
    for (const suitability of SUITABILITIES)
      for (const observedFrom of ['on_ice', undefined] as const)
        expect(shownAudience({ suitability, observedFrom })).toBe(suitability);
  });

  it('has Experienced only added on thin ice only by somebody who says they were out there', () => {
    const added = (out: Parameters<typeof audienceFor>[2]) => audienceFor(undefined, THIN, out);
    expect(added({ observedFrom: 'on_ice' })).toBe('experienced_only');
    expect(added({ skateStartTime: NOW })).toBe('experienced_only');
    expect(added({ accident: { who: ['me'] } })).toBe('experienced_only');
    expect(added({ accident: { who: ['friend'] } })).toBeUndefined();
    expect(added({})).toBeUndefined();
    // One they picked is still held, said or not.
    expect(audienceFor('beginner_friendly', THIN)).toBe('experienced_only');
  });

  it('never shows an audience a report off the ice wouldn’t, unless the author picked one or was out there', () => {
    fc.assert(
      fc.property(
        fc.option(fc.constantFrom(...OBSERVED_FROM), { nil: undefined }),
        readings,
        start,
        who,
        (observedFrom, found, skateStartTime, accident) => {
          const said = audienceFor(
            undefined,
            { readings: found },
            {
              observedFrom,
              skateStartTime,
              accident,
            },
          );
          if (said === undefined) return;
          expect(said).toBe('experienced_only');
          expect(
            observedFrom === 'on_ice' ||
              (observedFrom === undefined &&
                (skateStartTime !== undefined || accident?.who.includes('me') === true)),
          ).toBe(true);
        },
      ),
    );
  });
});

describe('the sheet', () => {
  it('takes off an audience picked before they said they looked from shore, says so, and gives it back', () => {
    const before = play(pick('experienced_only'));
    expect(sectionSummary(before, 'howWasIt', 'UTC')).toBe('Experienced only');
    expect(sheetTakenOffByVantage(before)).toBeNull();
    const after = sheetReducer(before, saw('shore'));
    expect(sheetAudience(after)).toBeUndefined();
    expect(sheetAudienceChoices(after)).toEqual(['dont_go']);
    expect(toReportInput(after).suitability).toBeUndefined();
    expect(sectionFilled(after, 'howWasIt')).toBe(false);
    expect(sectionSummary(after, 'howWasIt', 'UTC')).toBe('');
    expect(sheetAudienceReason(after)).toBe(
      'You looked from shore, so we’ve taken off Experienced only. You can pick Don’t go, or leave it blank.',
    );
    expect(sheetTakenOffByVantage(after)).toBe(
      'Who is it for? no longer says Experienced only, since you weren’t out on the ice.',
    );
    expect(sheetAudience(sheetReducer(after, saw('on_ice')))).toBe('experienced_only');
  });

  it('keeps Don’t go, and says what there is to pick where nothing was taken off', () => {
    const own = play(pick('dont_go'), saw('secondhand'));
    expect(sheetAudience(own)).toBe('dont_go');
    expect(sheetTakenOffByVantage(own)).toBeNull();
    expect(sheetAudienceReason(own)).toBe(
      'Somebody told you about this one, so Don’t go is the only one to pick here. You can leave it blank.',
    );
    expect(offIceAudienceReason('experienced_only', 'on_ice')).toBeNull();
    expect(offIceAudienceReason('dont_go', undefined)).toBeNull();
  });

  it('keeps the thin-ice warning and adds no audience to what was seen from shore', () => {
    const shore = play(thinReading, saw('shore'));
    expect(sheetAudience(shore)).toBeUndefined();
    expect(sheetAudienceReason(shore)).not.toContain('Experienced only');
    const ice = play(thinReading, saw('on_ice'));
    expect(sheetAudience(ice)).toBe('experienced_only');
    // Nobody said: nothing is added, and the two that are open are named.
    const unsaid = play(thinReading);
    expect(sheetAudience(unsaid)).toBeUndefined();
    expect(sheetAudienceReason(unsaid)).toBe(
      'The thinnest you found was under 2″, so the two to pick from are Experienced only and Don’t go.',
    );
  });

  it('says the reading moved a pick only when it did', () => {
    expect(sheetAudienceMovedByThinIce(play(pick('beginner_friendly'), thinReading))).toBe(true);
    expect(sheetAudienceMovedByThinIce(play(pick('experienced_only'), thinReading))).toBe(false);
    expect(sheetAudienceMovedByThinIce(play(thinReading, saw('on_ice')))).toBe(false);
    expect(
      sheetAudienceMovedByThinIce(play(pick('beginner_friendly'), thinReading, saw('shore'))),
    ).toBe(false);
  });

  it('never posts from shore what the server would take off', () => {
    fc.assert(
      fc.property(
        offIce,
        fc.constantFrom(...SUITABILITIES),
        fc.option(fc.constantFrom(...SKATE_QUALITIES), { nil: undefined }),
        fc.boolean(),
        (from, chosen, quality, thin) => {
          const s = play(
            pick(chosen),
            ...(quality === undefined
              ? []
              : [
                  { type: 'select', field: 'quality', key: quality, value: quality } as SheetAction,
                ]),
            ...(thin ? [thinReading] : []),
            saw(from),
          );
          const sent = toReportInput(s);
          expect(sent.skateQuality).toBe(quality === 'poor' ? 'poor' : undefined);
          expect(sent.suitability).toBe(chosen === 'dont_go' ? 'dont_go' : undefined);
          const said = kept({ ...sent, skateEndTime: NOW });
          expect(said.suitability).toBe(sent.suitability);
          expect(said.skateQuality).toBe(sent.skateQuality);
        },
      ),
    );
  });
});
