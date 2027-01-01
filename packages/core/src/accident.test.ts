import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import * as accidentModule from './accident';
import {
  ACCIDENT_COMMENT_NOTE,
  ACCIDENT_EXIT_LABELS,
  ACCIDENT_EXIT_WORDS,
  ACCIDENT_EXITS,
  ACCIDENT_NEWS_MS,
  ACCIDENT_NOTE_MAX_CHARS,
  ACCIDENT_OUTCOME_LABELS,
  ACCIDENT_OUTCOMES,
  ACCIDENT_QUESTIONS,
  ACCIDENT_REASON_LABELS,
  ACCIDENT_REASON_WORDS,
  ACCIDENT_REASONS,
  ACCIDENT_RESCUE_MAX_CHARS,
  ACCIDENT_WAIT,
  type Accident,
  type AccidentInput,
  accidentDaypart,
  accidentForReaders,
  accidentHereLine,
  accidentInputOf,
  accidentIsNews,
  accidentLead,
  accidentPinLine,
  accidentPinType,
  accidentRevisionLine,
  accidentRows,
  accidentShareBlock,
  accidentStoryRows,
  accidentStrip,
  accidentStripUntil,
  accidentToStore,
  accidentWhen,
  accidentWithoutOutcome,
  endIsAccidentTime,
  isGraveOutcome,
  isSameAccident,
  rescueAddedLine,
  SAME_ACCIDENT_MS,
  validateAccident,
} from './accident';
import { diffContentBlocks } from './contentRevision';
import { buildFeedCardView, type FeedCardData } from './feed';
import { groupShareSubject } from './groupShare';
import { pointRadiusShape } from './hazardGeometry';
import { isUnconfirmed } from './hazardLifecycle';
import { evaluateDirectionalAlert } from './hazardProjection';
import { evaluateOnIceAlert, type ProximityHazard } from './hazardProximity';
import {
  describeNotification,
  NOTIFICATION_PREF_DEFAULTS,
  notificationPushes,
} from './notifications';
import { minimumSetGaps, minimumSetMessage, type ReportInput, validateReportInput } from './report';
import {
  emptySheet,
  sheetAudience,
  sheetAudienceChoices,
  sheetAudienceReason,
  sheetAudienceSet,
  sheetFromReport,
  sheetGaps,
  sheetReducer,
  toReportInput,
} from './reportSheet';
import { audienceChoices, audienceFor } from './thinIce';
import { SUITABILITIES } from './types';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ZONE = 'America/New_York';
/** Saturday January 9, 2027, 12:00 in New York. */
const NOON = Date.UTC(2027, 0, 9, 17);
const END = NOON + 3 * HOUR;

const FULL: AccidentInput = {
  who: ['companion'],
  at: NOON,
  outcome: 'hurt',
  whyWeak: ['snow_cover', 'current'],
  whyNote: 'Fresh snow over an inlet.',
  gotOut: ['self', 'group'],
  gotOutNote: 'Picks, then a throw rope.',
  rescue: 'The town fire department.',
};

function check(input: unknown, end = END) {
  const errors: { field: string; message: string }[] = [];
  const kept = validateAccident(input as AccidentInput, end, errors);
  return { kept, fields: errors.map((e) => e.field), errors };
}

const report = (more: Partial<ReportInput> = {}): ReportInput => ({
  waterBodyId: 'lake',
  skateEndTime: END,
  iceTypes: [],
  surfaceTags: [],
  ...more,
});

const validated = (input: ReportInput) => validateReportInput(input, { now: END });

describe('what an accident section may hold', () => {
  it('needs only who went in', () => {
    expect(check({ who: ['me'] }).kept).toEqual({ who: ['me'] });
    expect(check({ who: [] })).toMatchObject({ kept: undefined, fields: ['accident.who'] });
    expect(check({}).fields).toEqual(['accident.who']);
    expect(check({ who: ['Pat'] }).fields).toEqual(['accident.who']);
  });

  it('keeps everything said, each pick once and in the list’s own order', () => {
    expect(check(FULL).kept).toEqual(FULL);
    expect(
      check({
        who: ['companion', 'me', 'me'],
        whyWeak: ['not_sure', 'thin_spot', 'thin_spot'],
        gotOut: ['crew', 'self'],
      }).kept,
    ).toEqual({
      who: ['me', 'companion'],
      whyWeak: ['thin_spot', 'not_sure'],
      gotOut: ['self', 'crew'],
    });
  });

  it('drops blanks, and trims words', () => {
    expect(
      check({
        who: ['me'],
        whyWeak: [],
        gotOut: [],
        whyNote: '  ',
        gotOutNote: ' a rope ',
        rescue: '',
      }).kept,
    ).toEqual({ who: ['me'], gotOutNote: 'a rope' });
  });

  it('refuses answers it doesn’t know, and words past their limit', () => {
    const { kept, fields, errors } = check({
      who: ['me'],
      at: Number.NaN,
      outcome: 'fine',
      whyWeak: ['luck'],
      gotOut: 'self',
      whyNote: 'x'.repeat(ACCIDENT_NOTE_MAX_CHARS + 1),
      gotOutNote: 'x'.repeat(ACCIDENT_NOTE_MAX_CHARS),
      rescue: 'x'.repeat(ACCIDENT_RESCUE_MAX_CHARS + 1),
    });
    expect(kept).toBeUndefined();
    expect(fields).toEqual([
      'accident.at',
      'accident.outcome',
      'accident.whyWeak',
      'accident.gotOut',
      'accident.whyNote',
      'accident.rescue',
    ]);
    expect(errors[4]?.message).toBe('is 1,001 characters; shorten it to 1,000 or fewer');
  });

  it('takes a time in the day before they got off the ice, with an hour’s slack after', () => {
    expect(check({ who: ['me'], at: END - DAY }).fields).toEqual([]);
    expect(check({ who: ['me'], at: END + HOUR }).fields).toEqual([]);
    expect(check({ who: ['me'], at: END - DAY - 1 }).fields).toEqual(['accident.at']);
    expect(check({ who: ['me'], at: END + HOUR + 1 }).fields).toEqual(['accident.at']);
    // With no end time to hold it to, the missing end time is the error, not this.
    expect(check({ who: ['me'], at: END }, Number.NaN).fields).toEqual([]);
  });
});

describe('what is stored and who reads it', () => {
  it('dates the rescue words, and keeps the date while they stay the same', () => {
    const first = accidentToStore(FULL, undefined, 1_000);
    expect(first.rescue).toEqual({ text: FULL.rescue, updatedAt: 1_000 });
    expect(accidentToStore({ ...FULL, whyNote: 'Reworded.' }, first, 2_000).rescue?.updatedAt).toBe(
      1_000,
    );
    expect(accidentToStore({ ...FULL, rescue: 'Two towns.' }, first, 3_000).rescue).toEqual({
      text: 'Two towns.',
      updatedAt: 3_000,
    });
    expect(accidentToStore({ who: ['me'] }, first, 4_000)).toEqual({ who: ['me'] });
  });

  it('round-trips to the sheet', () => {
    expect(accidentInputOf(accidentToStore(FULL, undefined, 1))).toEqual(FULL);
    expect(accidentInputOf({ who: ['me'] })).toEqual({ who: ['me'] });
  });

  it('never lets a reader see how anyone is', () => {
    const stored = accidentToStore({ ...FULL, outcome: 'serious' }, undefined, 1);
    expect(accidentForReaders(stored)).not.toHaveProperty('outcome');
    expect(JSON.stringify(accidentForReaders(stored))).not.toContain('serious');
  });

  it('… until a moderator shows it, and never in what an email is given', () => {
    const stored = accidentToStore({ ...FULL, outcome: 'hurt' }, undefined, 1);
    const shown = { ...stored, outcomeShown: true as const };
    expect(accidentForReaders(shown)).toEqual(shown);
    expect(accidentStoryRows(shown)).toEqual([
      { label: 'How everyone is', value: 'Someone was hurt' },
      ...accidentRows(stored),
    ]);
    expect(accidentStoryRows(stored)).toEqual(accidentRows(stored));
    expect(accidentWithoutOutcome(shown)).toEqual(accidentWithoutOutcome(stored));
    expect(JSON.stringify(accidentWithoutOutcome(shown))).not.toMatch(/outcome|hurt/);
    // As a reader reads it, not as the author would say it.
    const okay = { who: ['me' as const], outcome: 'okay' as const, outcomeShown: true as const };
    expect(accidentStoryRows(okay)[0]?.value).toBe('Everyone’s okay');
    // Nothing answered, whatever the mark says: no blank row.
    expect(accidentStoryRows({ who: ['me'], outcomeShown: true })).toEqual([]);
    expect(accidentRevisionLine(okay).match(/How everyone is/g)).toHaveLength(1);
  });

  it('keeps an answer shown only while it’s the one the moderator saw', () => {
    const before = {
      ...accidentToStore({ ...FULL, outcome: 'okay' }, undefined, 1),
      outcomeShown: true as const,
    };
    const edited = accidentToStore({ ...FULL, outcome: 'okay', whyNote: 'Reworded.' }, before, 2);
    expect(edited.outcomeShown).toBe(true);
    for (const outcome of ['hurt', 'serious', 'died'] as const) {
      const changed = accidentToStore({ ...FULL, outcome }, before, 2);
      expect(changed).not.toHaveProperty('outcomeShown');
      // Changing it back doesn’t show it again.
      expect(accidentToStore({ ...FULL, outcome: 'okay' }, changed, 3)).not.toHaveProperty(
        'outcomeShown',
      );
    }
    const { outcome: _gone, ...unsaid } = FULL;
    expect(accidentToStore(unsaid, before, 2)).not.toHaveProperty('outcomeShown');
    // The sheet never holds it, so an edit can’t send it.
    expect(accidentInputOf(before)).not.toHaveProperty('outcomeShown');
  });
});

describe('the pin', () => {
  it('is Thin ice, or rotten ice when that is the reason given', () => {
    expect(accidentPinType(undefined)).toBe('thin_ice');
    expect(accidentPinType({ whyWeak: ['current', 'near_shore'] })).toBe('thin_ice');
    expect(accidentPinType({ whyWeak: ['rotten'] })).toBe('thawed_rotten');
  });

  it('warns in full at once, both near it and heading for it, where an ordinary new pin asks', () => {
    const coord = { lat: 44, lng: -72 };
    const pin = (more: Partial<ProximityHazard> = {}): ProximityHazard => ({
      id: 'pin',
      type: 'thin_ice',
      shape: pointRadiusShape({ lat: 44.001, lng: -72 }, 10),
      confirmCount: 0,
      ...more,
    });
    // Heading for it from far enough out that it is ahead rather than here.
    const fix = { coord: { lat: 43.998, lng: -72 }, headingDeg: 0, speedMps: 10 };
    const kinds = (h: ProximityHazard) => [
      evaluateOnIceAlert(coord, [h], new Set())[0]?.kind,
      evaluateDirectionalAlert(fix, [h], new Set())[0]?.kind,
    ];
    expect(kinds(pin())).toEqual(['confirm_request', 'confirm_request']);
    expect(kinds(pin({ wentThroughAt: NOON }))).toEqual(['warning', 'warning']);
    expect(isUnconfirmed({ confirmCount: 0 })).toBe(true);
    expect(isUnconfirmed({ confirmCount: 5 })).toBe(false);
  });
});

describe('one alert an accident', () => {
  const same = (a: object, b: object) =>
    isSameAccident({ skateEndTime: END, ...a }, { skateEndTime: END, ...b }, ZONE);

  it('tells two apart by their times', () => {
    expect(same({ at: NOON }, { at: NOON + HOUR })).toBe(true);
    expect(same({ at: NOON }, { at: NOON + SAME_ACCIDENT_MS - 1 })).toBe(true);
    expect(same({ at: NOON }, { at: NOON + SAME_ACCIDENT_MS })).toBe(false);
  });

  it('takes the same day for one when either isn’t sure of the time', () => {
    expect(same({}, {})).toBe(true);
    expect(same({ at: NOON - 4 * HOUR }, {})).toBe(true);
    expect(same({}, { skateEndTime: END + DAY })).toBe(false);
    // Eleven hours apart, and two different days at the lake.
    expect(same({ skateEndTime: NOON + 9 * HOUR }, { skateEndTime: NOON + 20 * HOUR })).toBe(false);
  });

  it('takes two bays for two, and an unnamed bay for either', () => {
    expect(same({ at: NOON, subAreaId: 'a' }, { at: NOON, subAreaId: 'b' })).toBe(false);
    expect(same({ at: NOON, subAreaId: 'a' }, { at: NOON })).toBe(true);
    expect(same({ at: NOON, subAreaId: 'a' }, { at: NOON, subAreaId: 'a' })).toBe(true);
  });

  it('reads the same whichever came first', () => {
    const moment = fc.record(
      {
        at: fc.integer({ min: NOON - 3 * DAY, max: NOON + 3 * DAY }),
        skateEndTime: fc.integer({ min: NOON - 3 * DAY, max: NOON + 3 * DAY }),
        subAreaId: fc.constantFrom('a', 'b'),
      },
      { requiredKeys: ['skateEndTime'] },
    );
    fc.assert(
      fc.property(
        moment,
        moment,
        (a, b) => isSameAccident(a, b, ZONE) === isSameAccident(b, a, ZONE),
      ),
    );
  });
});

describe('the strip above Latest', () => {
  it('lasts 72 hours from the ice, or a day from posting when that is later', () => {
    expect(accidentStripUntil(END, END + HOUR)).toBe(END + 72 * HOUR);
    expect(accidentStripUntil(END, END + 60 * HOUR)).toBe(END + 84 * HOUR);
    expect(accidentStripUntil(END, END + ACCIDENT_NEWS_MS)).toBe(END + ACCIDENT_NEWS_MS + DAY);
    expect(accidentStripUntil(END, END + ACCIDENT_NEWS_MS + 1)).toBeNull();
    expect(accidentIsNews(END, END + ACCIDENT_NEWS_MS + 1)).toBe(false);
  });

  it('always gives a recent one at least a day, and never more than eight from the ice', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 14 * DAY }), (late) => {
        const until = accidentStripUntil(END, END + late);
        if (late > ACCIDENT_NEWS_MS) return until === null;
        return until !== null && until >= END + late + DAY && until <= END + ACCIDENT_NEWS_MS + DAY;
      }),
    );
  });

  it('shows the newest first, one a lake, two lakes', () => {
    const row = (waterBodyId: string, happenedAt: number) => ({ waterBodyId, happenedAt });
    expect(accidentStrip([row('a', 1), row('b', 5), row('a', 4), row('c', 2)])).toEqual([
      row('b', 5),
      row('a', 4),
    ]);
    expect(accidentStrip([])).toEqual([]);
  });
});

describe('the words', () => {
  it('says when, as loosely as the author did', () => {
    const now = NOON + DAY;
    const at = (ms: number) => ({ at: ms, skateEndTime: END });
    expect(accidentWhen(at(NOON), ZONE, now)).toBe('around noon on Saturday');
    expect(accidentWhen(at(NOON + 2 * HOUR + 16 * 60_000), ZONE, now)).toBe(
      'around 2:15 PM on Saturday',
    );
    expect(accidentWhen(at(NOON - 3 * HOUR), ZONE, now)).toBe('around 9 AM on Saturday');
    expect(accidentWhen(at(NOON - 12 * HOUR), ZONE, now)).toBe('around midnight on Saturday');
    expect(accidentWhen({ skateEndTime: END }, ZONE, now)).toBe('on Saturday');
    // A week on, a weekday alone could be either Saturday.
    expect(accidentWhen({ skateEndTime: END }, ZONE, now + 7 * DAY)).toBe('on Sat, Jan 9');
    expect(accidentHereLine(at(NOON), ZONE, now)).toBe(
      'Someone went through the ice here around noon on Saturday.',
    );
    expect(accidentPinLine(NOON, ZONE, NOON + 30 * DAY)).toBe(
      'Someone went through the ice here on Sat, Jan 9.',
    );
    // The next winter, on the lake's page and the pin alike.
    expect(accidentPinLine(NOON, ZONE, NOON + 360 * DAY)).toBe(
      'Someone went through the ice here on Sat, Jan 9, 2027.',
    );
    expect(accidentWhen({ skateEndTime: NOON }, ZONE, NOON + 360 * DAY)).toBe(
      'on Sat, Jan 9, 2027',
    );
  });

  it('gives the alert a part of the day', () => {
    const part = (hour: number) =>
      accidentDaypart({ at: NOON + (hour - 12) * HOUR, skateEndTime: END }, ZONE, NOON + DAY);
    expect([3, 9, 13, 18, 22].map(part)).toEqual([
      'Saturday morning',
      'Saturday morning',
      'Saturday afternoon',
      'Saturday evening',
      'Saturday night',
    ]);
    expect(accidentDaypart({ skateEndTime: END }, ZONE, NOON + DAY)).toBe('Saturday');
  });

  it('names the author and never the companion', () => {
    expect(accidentLead(['me'], 'Pat')).toBe('Pat went through the ice.');
    expect(accidentLead(['companion'], 'Pat')).toBe('Someone in Pat’s group went through the ice.');
    expect(accidentLead(['me', 'companion'], 'Pat')).toBe(
      'Pat and someone in their group went through the ice.',
    );
  });

  it('shows what was said, and no blank for what wasn’t', () => {
    const stored = accidentToStore(FULL, undefined, NOON);
    expect(accidentRows(stored)).toEqual([
      {
        label: 'Why it was weak there',
        value: 'Snow was hiding it, a current or a spring',
        note: 'Fresh snow over an inlet.',
      },
      {
        label: 'Getting out',
        value: 'On their own and with help from their group',
        note: 'Picks, then a throw rope.',
      },
      { label: 'Who helped', note: 'The town fire department.' },
    ]);
    expect(accidentRows({ who: ['me'] })).toEqual([]);
    // What they had with them comes before how they got out, and only where the report's page asks for it.
    const withGear = accidentStoryRows(stored, ['ice_claws', 'throw_rope']);
    expect(withGear.map((r) => r.label)).toEqual([
      'Why it was weak there',
      'What they had with them',
      'Getting out',
      'Who helped',
    ]);
    expect(withGear[1]).toEqual({
      label: 'What they had with them',
      value: 'Ice claws, throw rope',
    });
    // None picked isn't "nothing with them", so nothing is said.
    expect(accidentStoryRows(stored, [])).toEqual(accidentRows(stored));
    const out = (gotOut: AccidentInput['gotOut']) =>
      accidentRows({ who: ['me'], ...(gotOut ? { gotOut } : {}) })[0]?.value;
    expect(out(['self'])).toBe('On their own');
    expect(out(['group', 'bystander', 'crew'])).toBe(
      'With help from their group, someone nearby and a rescue crew',
    );
    expect(rescueAddedLine(NOON + 2 * DAY, ZONE, NOON + 3 * DAY)).toBe(
      'Rescue details added Jan 11',
    );
    expect(rescueAddedLine(NOON + 2 * DAY, ZONE, NOON + 360 * DAY)).toBe(
      'Rescue details added Jan 11, 2027',
    );
  });

  it('writes the email’s block with who of them it was, and never how they are', () => {
    const block = accidentShareBlock(
      accidentToStore({ ...FULL, outcome: 'serious' }, undefined, NOON),
      { skateEndTime: END, timeZone: ZONE, now: NOON + DAY, firstName: 'Pat' },
    );
    expect(block.title).toBe('What happened');
    expect(block.lead).toBe('Someone in Pat’s group went through the ice around noon on Saturday.');
    expect(block.rows).toHaveLength(3);
    expect(block.foot).toBe('Pat may add more later. The report on Gli is the latest version.');
    expect(JSON.stringify(block)).not.toMatch(/hurt|died|serious/);
    expect(
      accidentShareBlock(
        { who: ['me'] },
        { skateEndTime: END, timeZone: ZONE, now: NOON + DAY, firstName: 'Pat' },
      ).lead,
    ).toBe('Pat went through the ice on Saturday.');
  });

  it('knows when the only time given is the accident’s', () => {
    const at = (skateEndTime: number, over = {}) =>
      endIsAccidentTime({ accident: { at: NOON }, skateEndTime, ...over });
    expect(at(NOON)).toBe(true);
    expect(at(END)).toBe(false);
    expect(at(NOON, { skateStartTime: NOON - HOUR })).toBe(false);
    expect(at(NOON, { accident: {} })).toBe(false);
    expect(endIsAccidentTime({ skateEndTime: NOON })).toBe(false);
  });

  it('asks the author to think about waiting for the two gravest answers alone', () => {
    expect(ACCIDENT_OUTCOMES.filter(isGraveOutcome)).toEqual(['serious', 'died']);
    expect(isGraveOutcome(undefined)).toBe(false);
  });

  it('has a word for every answer', () => {
    for (const r of ACCIDENT_REASONS)
      expect(ACCIDENT_REASON_LABELS[r] && ACCIDENT_REASON_WORDS[r]).toBeTruthy();
    for (const e of ACCIDENT_EXITS)
      expect(ACCIDENT_EXIT_LABELS[e] && ACCIDENT_EXIT_WORDS[e]).toBeTruthy();
    for (const o of ACCIDENT_OUTCOMES) expect(ACCIDENT_OUTCOME_LABELS[o]).toBeTruthy();
  });

  it('never calls ice safe, says where to skate, counts, or predicts (D3)', () => {
    const words = JSON.stringify([
      Object.values(accidentModule).filter((v) => typeof v !== 'function'),
      ACCIDENT_QUESTIONS,
      ACCIDENT_WAIT,
      ACCIDENT_COMMENT_NOTE,
    ]);
    expect(words).not.toMatch(
      /\b(un)?safe(ly|ty)?\b|skat(e)?able|good to go|all[- ]clear|\bclear\b|predict|forecast|\blikely\b|\bprobabl|no one (has )?(gone|went)|nobody|\bfirst accident|\baccidents?\b.*\bthis (season|year)/i,
    );
  });

  it('asks someone to wait after a death, and leaves the choice with them', () => {
    expect(ACCIDENT_WAIT.reminders).toHaveLength(3);
    expect(ACCIDENT_WAIT.post).toBe('Post it now');
    expect(ACCIDENT_WAIT.save).toBe('Save it for later');
  });
});

describe('on a report', () => {
  it('is taken, tidied, and refused with the report’s own errors', () => {
    const ok = validated(report({ accident: { who: ['me'], whyNote: ' ' } }));
    expect(ok).toMatchObject({ ok: true, normalized: { accident: { who: ['me'] } } });
    const removed = validated(report({ accident: null }));
    expect(removed.ok && 'accident' in removed.normalized).toBe(false);
    expect(validated(report({ accident: { who: [] } }))).toMatchObject({
      ok: false,
      errors: [{ field: 'accident.who' }],
    });
  });

  it('counts as how it was and what was seen, and needs who', () => {
    expect(minimumSetGaps(report(), 0)).toEqual(['howWasIt', 'observation']);
    expect(minimumSetGaps(report({ accident: { who: ['me'] } }), 0)).toEqual([]);
    expect(minimumSetGaps(report({ accident: null }), 0)).toEqual(['howWasIt', 'observation']);
    const gaps = minimumSetGaps(report({ waterBodyId: '', accident: { who: [] } }), 0);
    expect(gaps).toEqual(['body', 'accidentWho']);
    expect(minimumSetMessage(gaps)).toContain('who went through the ice');
  });

  it('can’t go out as Beginner friendly, and thin ice still holds it tighter', () => {
    const wentIn = { accident: { who: ['friend'] } };
    expect(audienceChoices(undefined, wentIn)).toEqual([
      'dont_go',
      'experienced_only',
      'not_for_beginners',
    ]);
    expect(audienceChoices(undefined)).toEqual(SUITABILITIES);
    expect(audienceFor('beginner_friendly', undefined, wentIn)).toBe('not_for_beginners');
    expect(audienceFor('beginner_friendly', undefined)).toBe('beginner_friendly');
    expect(audienceFor('dont_go', undefined, wentIn)).toBe('dont_go');
    expect(audienceFor(undefined, undefined, wentIn)).toBeUndefined();
    const thin = { readings: [{ method: 'measured' as const, valueCm: 2.54 }] };
    expect(audienceFor('beginner_friendly', thin, wentIn)).toBe('experienced_only');
    expect(
      validated(report({ suitability: 'beginner_friendly', accident: { who: ['me'] } })),
    ).toMatchObject({ normalized: { suitability: 'not_for_beginners' } });
  });

  it('shows a moderator what an edit changed, dated and in the sheet’s words', () => {
    const before: Accident = { who: ['me'] };
    const after = accidentToStore({ ...FULL, who: ['me', 'companion'] }, before, NOON);
    const [change] = diffContentBlocks({ accident: before }, { accident: after });
    expect(change).toMatchObject({ label: 'Went through the ice', claim: true, before: 'Who: Me' });
    expect(change?.after).toBe(accidentRevisionLine(after));
    expect(change?.after).toContain('Who: Me and Someone in my group');
    expect(change?.after).toContain('How everyone is: Someone was hurt');
    expect(change?.after).toContain('Who helped: The town fire department.');
  });
});

describe('on the sheet', () => {
  it('asks only what it must once the section is on', () => {
    const sheet = sheetReducer(emptySheet(NOON, 'lake'), {
      type: 'setScalar',
      key: 'accident',
      value: { who: [] },
    } as never);
    expect(sheetGaps(sheet)).toEqual(['endTime', 'accidentWho']);
    const said = sheetReducer(sheet, {
      type: 'setScalar',
      key: 'accident',
      value: { who: ['me'], at: NOON },
    } as never);
    // One time asked: when they went in stands for when they got off, until they say.
    expect(sheetGaps(said)).toEqual([]);
    expect(toReportInput(said)).toMatchObject({ skateEndTime: NOON, accident: { who: ['me'] } });
    expect(sheetAudienceChoices(said)).not.toContain('beginner_friendly');
  });

  it('gives back a Beginner friendly when the section is removed', () => {
    const stored = sheetFromReport(
      {
        waterBodyId: 'lake',
        skateEndTime: END,
        suitability: 'beginner_friendly',
        accident: { who: ['me'] },
      },
      NOON,
    );
    expect(sheetAudience(stored)).toBe('not_for_beginners');
    // Lit without their asking, so it's said.
    expect(sheetAudienceSet(stored)).toBe(true);
    expect(sheetAudienceReason(stored)).toBe(
      'After someone went through, this can’t go out as Beginner-friendly. We’ve set it to Not for beginners.',
    );
    const removed = sheetReducer(stored, {
      type: 'setScalar',
      key: 'accident',
      value: undefined,
    } as never);
    expect(sheetAudience(removed)).toBe('beginner_friendly');
    expect(sheetAudienceSet(removed)).toBe(false);
    expect(sheetAudienceReason(removed)).toBeNull();
    // Taken out is said out loud; never having had one says nothing.
    expect(toReportInput(removed)).toHaveProperty('accident', null);
    expect(toReportInput(emptySheet(NOON, 'lake'))).not.toHaveProperty('accident');
  });
});

describe('where else it is told', () => {
  it('starts the email’s subject, and stays within its length', () => {
    expect(groupShareSubject([{ name: 'Example Pond' }], 'Saturday', true)).toBe(
      'Accident report: Example Pond · Saturday',
    );
    expect(groupShareSubject([{ name: 'Example Pond' }], 'Saturday')).toBe(
      'Example Pond · Saturday',
    );
    expect(groupShareSubject([{ name: 'x'.repeat(300) }], '', true).length).toBeLessThanOrEqual(
      200,
    );
  });

  it('marks the card', () => {
    const card = (more: Partial<FeedCardData>) =>
      buildFeedCardView(
        {
          bodyName: 'Example Pond',
          place: {},
          iceTypes: [],
          surfaceTags: [],
          photoThumbUrls: [],
          author: { displayName: 'Pat' },
          skateEndTime: END,
          ...more,
        } as unknown as FeedCardData,
        END,
      ).accidentLabel;
    expect(card({ wentThrough: true })).toBe('Went through the ice');
    expect(card({})).toBeNull();
  });

  const alert = (more: object = {}) =>
    describeNotification(
      {
        id: 'n',
        createdAt: NOON + DAY,
        type: 'accident_report',
        target: { id: 'r', available: true },
        body: { id: 'lake', name: 'Example Pond' },
        when: { at: NOON + 2 * HOUR, skateEndTime: END },
        timeZone: ZONE,
        ...more,
      },
      // The lake's zone wins over the reader's.
      { timeZone: 'America/Los_Angeles' },
    );

  it('sends an alert that says where and when, and opens the report', () => {
    expect(alert()).toEqual({
      title: 'Someone went through the ice on Example Pond',
      detail: 'Saturday afternoon. Read what happened.',
      target: { kind: 'report', id: 'r' },
    });
    expect(alert({ subAreaName: 'North Bay' }).title).toBe(
      'Someone went through the ice in North Bay (Example Pond)',
    );
    expect(alert({ body: null, target: { id: 'r', available: false } })).toEqual({
      title: 'Someone went through the ice on a lake',
      detail: 'Saturday afternoon.',
      target: null,
    });
    expect(NOTIFICATION_PREF_DEFAULTS.accidentReport).toBe(true);
    expect(notificationPushes('accident_report')).toBe(true);
  });

  it('leads the evening digest', () => {
    const lake = (name: string, more: object = {}) => ({
      body: { id: name, name },
      target: { id: name, available: true },
      count: 1,
      ...more,
    });
    const digest = (bodies: object[]) =>
      describeNotification({
        id: 'n',
        createdAt: NOON,
        type: 'nearby_report_digest',
        bodies,
        totalCount: bodies.length,
      } as never).detail;
    const thin = { thinIce: { underTwo: true, throughout: true, found: '1.5″' } };
    expect(digest([lake('A'), lake('B', thin), lake('C', { wentThrough: true })])).toBe(
      'C (someone went through) · B (thin ice) · A',
    );
    expect(digest([lake('C', { wentThrough: true, ...thin })])).toBe(
      'Went through the ice. Read what happened.',
    );
  });
});
