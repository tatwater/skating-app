import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildFeedCardView, type FeedCardData } from './feed';
import { groupShareCalls } from './groupShare';
import { offIceQualityReason, qualityChoices, shownQuality } from './howItWas';
import { type PeerCard, peerSuggestions } from './peerSuggestions';
import { type ReportInput, validateReportInput } from './report';
import {
  confirmList,
  emptySheet,
  hasExtracted,
  type SheetAction,
  sectionFilled,
  sectionSummary,
  sheetFromReport,
  sheetQuality,
  sheetQualityChoices,
  sheetQualityReason,
  sheetReducer,
  sheetTakenOffByVantage,
  toReportInput,
} from './reportSheet';
import { SKATE_QUALITY_LABELS } from './reportView';
import { reportsAgree, reportsContradict } from './reputation';
import { type ObservedFrom, SKATE_QUALITIES, type SkateQuality, type Suitability } from './types';

/** How it was, when nobody was on it: *Poor*, or nothing said. The other three each say it was skated. */

const NOW = Date.UTC(2027, 0, 16, 17);
const offIce = fc.constantFrom<ObservedFrom>('shore', 'secondhand');
const onIce = fc.constantFrom<ObservedFrom | undefined>('on_ice', undefined);
const quality = fc.constantFrom(...SKATE_QUALITIES);

const card = (over: Partial<FeedCardData>): FeedCardData => ({
  reportId: 'r',
  waterBodyId: 'b',
  bodyName: 'Goose Pond',
  skateEndTime: NOW,
  iceTypes: [],
  surfaceTags: [],
  photoThumbUrls: [],
  author: { displayName: 'Ann', username: 'ann', trustClass: null },
  blocked: false,
  isFavorite: false,
  ...over,
});
const kept = (over: Partial<ReportInput>) => {
  const said = validateReportInput(
    { waterBodyId: 'b', skateEndTime: NOW, iceTypes: ['black_ice'], surfaceTags: [], ...over },
    { now: NOW },
  );
  if (!said.ok) throw new Error(JSON.stringify(said.errors));
  return said.normalized.skateQuality;
};
const play = (...actions: SheetAction[]) => actions.reduce(sheetReducer, emptySheet(NOW, 'b'));
const was = (value: SkateQuality): SheetAction => ({
  type: 'select',
  field: 'quality',
  key: value,
  value,
});
const saw = (value: ObservedFrom): SheetAction => ({
  type: 'select',
  field: 'observedFrom',
  key: value,
  value,
});
const suits = (value: Suitability): SheetAction => ({
  type: 'select',
  field: 'suitability',
  key: value,
  value,
});

describe('how it was, from somebody who wasn’t on it', () => {
  it('is Poor or nothing, as it’s offered, kept and shown everywhere', () => {
    expect(qualityChoices('shore')).toEqual(['poor']);
    fc.assert(
      fc.property(offIce, quality, (observedFrom, skateQuality) => {
        const stays = skateQuality === 'poor' ? 'poor' : undefined;
        expect(qualityChoices(observedFrom)).toEqual(['poor']);
        expect(shownQuality({ skateQuality, observedFrom })).toBe(stays);
        expect(kept({ observedFrom, skateQuality })).toBe(stays);
        const said = stays ? SKATE_QUALITY_LABELS.poor : null;
        expect(buildFeedCardView(card({ observedFrom, skateQuality }), NOW).qualityLabel).toBe(
          said,
        );
        expect(groupShareCalls({ observedFrom, skateQuality })).toEqual(
          said ? { rating: said } : {},
        );
        const peer: PeerCard = card({ observedFrom, skateQuality });
        expect(peerSuggestions([peer], { now: NOW }).quality.map((v) => v.key)).toEqual(
          stays ? ['poor'] : [],
        );
      }),
    );
  });

  it('is never what backs or argues with somebody who was out there, unless it warns', () => {
    fc.assert(
      fc.property(offIce, quality, quality, (observedFrom, looked, skated) => {
        const look = { observedFrom, skateQuality: looked };
        const skate = { observedFrom: 'on_ice' as const, skateQuality: skated };
        if (looked === 'poor') return;
        expect(reportsAgree(look, skate)).toBe(false);
        expect(reportsContradict(look, skate)).toBe(false);
        expect(reportsContradict(skate, look)).toBe(false);
      }),
    );
    expect(
      reportsContradict(
        { observedFrom: 'shore', skateQuality: 'poor' },
        { observedFrom: 'on_ice', skateQuality: 'great' },
      ),
    ).toBe(true);
  });
});

it('from the ice, or from somebody who doesn’t say, is all four', () => {
  fc.assert(
    fc.property(onIce, quality, (observedFrom, skateQuality) => {
      expect(qualityChoices(observedFrom)).toEqual(SKATE_QUALITIES);
      expect(shownQuality({ skateQuality, observedFrom })).toBe(skateQuality);
      expect(kept({ observedFrom, skateQuality })).toBe(skateQuality);
      expect(offIceQualityReason(skateQuality, observedFrom)).toBeNull();
    }),
  );
  expect(shownQuality({})).toBeUndefined();
});

describe('the sheet', () => {
  it('says each answer that came off, in one sentence', () => {
    const thin = play(
      was('great'),
      { type: 'setScalar', key: 'thinIceContext', value: { reach: 'skated_it' } },
      suits('not_for_beginners'),
    );
    const from = (sheet: typeof thin) => sheetTakenOffByVantage(sheetReducer(sheet, saw('shore')));
    // How far they went is asked only of thin ice.
    expect(from(thin)).not.toContain('How far');
    const reading: SheetAction = {
      type: 'select',
      field: 'thickness',
      key: 't',
      value: { method: 'estimated', valueCm: 2.54 },
    };
    expect(from(sheetReducer(thin, reading))).toBe(
      'How was it? no longer says Great, Who is it for? no longer says Not for beginners, and How far did you go? no longer says Skated it, since you weren’t out on the ice.',
    );
    expect(
      from(
        play(reading, { type: 'setScalar', key: 'thinIceContext', value: { reach: 'stepped_on' } }),
      ),
    ).toBe('How far did you go? no longer says Stepped on it, since you weren’t out on the ice.');
  });

  it('asks for no confirming of a word that won’t be posted', () => {
    const read = play(was('great'));
    const chips = read.fields.quality.chips.map((c) => ({ ...c, tier: 'extracted' as const }));
    const sheet = {
      ...read,
      fields: { ...read.fields, quality: { ...read.fields.quality, chips } },
    };
    expect(hasExtracted(sheet)).toBe(true);
    const look = sheetReducer(sheet, saw('shore'));
    expect(confirmList(look)).toEqual([]);
    expect(hasExtracted(look)).toBe(false);
  });

  it('takes off one picked before they said they looked from shore, says so, and gives it back', () => {
    const before = play(was('great'));
    expect(sheetQualityReason(before)).toBeNull();
    expect(sheetTakenOffByVantage(before)).toBeNull();
    const after = sheetReducer(before, saw('shore'));
    expect(sheetQuality(after)).toBeUndefined();
    expect(sheetQualityChoices(after)).toEqual(['poor']);
    expect(toReportInput(after)).not.toHaveProperty('skateQuality');
    expect(sectionFilled(after, 'howWasIt')).toBe(false);
    expect(sectionSummary(after, 'howWasIt', 'UTC')).toBe('');
    expect(sheetQualityReason(after)).toBe(
      'We’ve taken off Great, since you weren’t out on the ice. You can pick Poor, or leave it blank.',
    );
    expect(sheetTakenOffByVantage(after)).toBe(
      'How was it? no longer says Great, since you weren’t out on the ice.',
    );
    const back = sheetReducer(after, saw('on_ice'));
    expect(sheetQuality(back)).toBe('great');
    expect(toReportInput(back).skateQuality).toBe('great');
    expect(sheetTakenOffByVantage(back)).toBeNull();
  });

  it('says both where both came off, and neither where nothing did', () => {
    expect(
      sheetTakenOffByVantage(play(was('good'), suits('experienced_only'), saw('secondhand'))),
    ).toBe(
      'How was it? no longer says Good, and Who is it for? no longer says Experienced only, since you weren’t out on the ice.',
    );
    const warns = play(was('poor'), suits('dont_go'), saw('shore'));
    expect(sheetTakenOffByVantage(warns)).toBeNull();
    expect(sectionSummary(warns, 'howWasIt', 'UTC')).toBe("Poor · Don't go");
    expect(sheetQualityReason(warns)).toBe(
      'How well it skated is for somebody who was out on it. You can pick Poor, or leave it blank.',
    );
  });

  it('asks nobody to confirm an answer read out of their writing that won’t post', () => {
    const quoted = play({
      type: 'applyExtraction',
      seq: 1,
      floors: { quality: 0.5 },
      fields: {
        quality: [
          {
            key: 'great',
            value: 'great',
            confidence: 1,
            evidence: { start: 0, end: 5, text: 'great' },
          },
        ],
      },
    });
    expect(confirmList(quoted).map((i) => i.field)).toEqual(['quality']);
    expect(confirmList(sheetReducer(quoted, saw('shore')))).toEqual([]);
  });

  it('opened on a report from before the rule, says what an edit will leave off', () => {
    const sheet = sheetFromReport(
      {
        waterBodyId: 'b',
        skateEndTime: NOW,
        observedFrom: 'shore',
        skateQuality: 'great',
      } as Parameters<typeof sheetFromReport>[0],
      NOW,
    );
    expect(sheetTakenOffByVantage(sheet)).toContain('no longer says Great');
    expect(toReportInput(sheet)).not.toHaveProperty('skateQuality');
  });
});
