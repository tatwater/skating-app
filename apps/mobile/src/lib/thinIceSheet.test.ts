import {
  ACCIDENT_QUESTIONS,
  emptySheet,
  heldStays,
  inchesToCm,
  isValidThicknessReading,
  type ReportSheetState,
  type SheetAction,
  type Suitability,
  selectedValues,
  sheetReducer,
  spotSaysFirst,
  type ThicknessFigure,
  type ThicknessReadingInput,
  toReportInput,
} from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { dismissNudge, isNudgeDismissed, subscribeNudges } from './dismissedNudges';
import {
  addNotedFigure,
  audienceHeld,
  audienceMoved,
  audienceOptions,
  audienceReason,
  bandActions,
  draftGuess,
  draftInMode,
  draftUnread,
  forgetUnread,
  keepUnread,
  type NoteNudgeKind,
  noteNudges,
  openDraft,
  pickedBand,
  type ReadingDraft,
  type ReadingMode,
  readingFromDraft as readDraft,
  readingDraftOf,
  readingModeOf,
  readingToKeep,
  saysMore,
  saysSomething,
  tapCompany,
  tapGear,
  tapHeld,
  tapReach,
} from './thinIceSheet';

const NOW = Date.UTC(2027, 0, 5, 18);
const cm = inchesToCm;
const play = (sheet: ReportSheetState, ...actions: (SheetAction | null)[]) =>
  actions.reduce((s, a) => (a ? sheetReducer(s, a) : s), sheet);
/** The number and the rest of it; what was typed to say it is held to its own test. */
const readingFromDraft = (...draft: Parameters<typeof readDraft>) => {
  const { asTyped: _, ...reading } = readDraft(...draft);
  return reading;
};
const blank = () => emptySheet(NOW, 'wb1');
const pick = (value: Suitability): SheetAction => ({
  type: 'select',
  field: 'suitability',
  key: value,
  value,
});
const saw = (value: 'on_ice' | 'shore'): SheetAction => ({
  type: 'select',
  field: 'observedFrom',
  key: value,
  value,
});
const under2: SheetAction = { type: 'selectThicknessBand', band: 'under_2' };
const option = (sheet: ReportSheetState, value: Suitability) => {
  const found = audienceOptions(sheet).find((o) => o.value === value);
  if (!found) throw new Error(value);
  return found;
};
const lit = (sheet: ReportSheetState) =>
  audienceOptions(sheet)
    .filter((o) => o.tier === 'solid' || o.tier === 'extracted')
    .map((o) => o.value);

describe('who it is for', () => {
  it('is the author’s own pick over 2″', () => {
    let sheet = blank();
    expect(audienceHeld(sheet)).toBe(false);
    expect(lit(sheet)).toEqual([]);
    sheet = play(sheet, option(sheet, 'beginner_friendly').action);
    expect(lit(sheet)).toEqual(['beginner_friendly']);
    sheet = play(sheet, option(sheet, 'beginner_friendly').action);
    expect(lit(sheet)).toEqual([]);
  });

  it('is held under 2″, with the other two in sight and not pickable', () => {
    const sheet = play(blank(), pick('beginner_friendly'), under2);
    expect(audienceHeld(sheet)).toBe(true);
    expect(lit(sheet)).toEqual(['experienced_only']);
    expect(audienceMoved(sheet)).toBe(true);
    expect(audienceMoved(play(blank(), under2))).toBe(false);
    expect(audienceMoved(play(blank(), pick('dont_go'), under2))).toBe(false);
    for (const value of ['beginner_friendly', 'not_for_beginners'] as const) {
      expect(option(sheet, value)).toEqual({
        value,
        tier: undefined,
        assumed: false,
        available: false,
        action: null,
      });
    }
  });

  it('lights what will be posted, whatever was tapped', () => {
    let sheet = play(blank(), saw('on_ice'), under2);
    const posted = () => toReportInput(sheet).suitability;
    expect(lit(sheet)).toEqual([posted()]);
    // Set for them, so it isn't drawn as though they had picked it.
    expect(option(sheet, 'experienced_only').assumed).toBe(true);
    sheet = play(sheet, option(sheet, 'dont_go').action);
    expect(posted()).toBe('dont_go');
    expect(option(sheet, 'dont_go').assumed).toBe(false);
    expect(lit(sheet)).toEqual(['dont_go']);
    // Taking *Don't go* back falls to *Experienced only*, never to nothing.
    sheet = play(sheet, option(sheet, 'dont_go').action);
    expect(posted()).toBe('experienced_only');
    expect(lit(sheet)).toEqual(['experienced_only']);
    sheet = play(sheet, option(sheet, 'experienced_only').action);
    expect(option(sheet, 'experienced_only').action).toBeNull();
  });

  it('offers somebody who looked from shore Don’t go alone', () => {
    let sheet = play(blank(), pick('beginner_friendly'), under2, saw('shore'));
    expect(audienceOptions(sheet).map((o) => o.value)).toEqual(['dont_go']);
    expect(lit(sheet)).toEqual([]);
    expect(audienceMoved(sheet)).toBe(false);
    expect(audienceReason(sheet, 'us')).toContain('we’ve taken off Beginner-friendly');
    expect(toReportInput(sheet).suitability).toBeUndefined();
    sheet = play(sheet, option(sheet, 'dont_go').action);
    expect(toReportInput(sheet).suitability).toBe('dont_go');
    sheet = play(sheet, option(sheet, 'dont_go').action);
    expect(toReportInput(sheet).suitability).toBeUndefined();
  });

  it('gives the author’s choice back when the reading was a slip', () => {
    const sheet = play(blank(), pick('not_for_beginners'), under2, {
      type: 'selectThicknessBand',
      band: '4_6',
    });
    expect(lit(sheet)).toEqual(['not_for_beginners']);
  });
});

describe('who it is for after someone went through', () => {
  const accident: SheetAction = { type: 'setScalar', key: 'accident', value: { who: ['me'] } };

  it('is anyone but beginners, and says why', () => {
    const sheet = play(blank(), accident);
    expect(audienceReason(blank(), 'us')).toBeNull();
    expect(audienceReason(sheet, 'us')).toBe(ACCIDENT_QUESTIONS.audience);
    expect(option(sheet, 'beginner_friendly')).toMatchObject({ available: false, action: null });
    for (const value of ['not_for_beginners', 'experienced_only', 'dont_go'] as const) {
      const picked = play(sheet, option(sheet, value).action);
      expect(lit(picked)).toEqual([value]);
      expect(lit(play(picked, option(picked, value).action))).toEqual([]);
    }
  });

  it('is nobody’s until they pick, and keeps a beginner pick as Not for beginners', () => {
    expect(lit(play(blank(), accident))).toEqual([]);
    const moved = play(blank(), pick('beginner_friendly'), accident);
    expect(lit(moved)).toEqual(['not_for_beginners']);
    expect(option(moved, 'not_for_beginners').assumed).toBe(true);
    // Said beside the row alone: no reading moved it.
    expect(audienceMoved(moved)).toBe(false);
    const back = play(moved, { type: 'setScalar', key: 'accident', value: undefined });
    expect(lit(back)).toEqual(['beginner_friendly']);
  });

  it('gives thin ice’s reason when that holds it tighter', () => {
    const sheet = play(blank(), accident, under2);
    expect(audienceReason(sheet, 'us')).toMatch(
      /^The thinnest you found was under 2″, so we’ve set/,
    );
    expect(option(sheet, 'not_for_beginners').available).toBe(false);
  });
});

describe('a reading being typed', () => {
  const empty: ReadingDraft = {
    units: 'us',
    mode: 'single',
    method: 'measured',
    value: '',
    min: '',
    max: '',
    pokes: '',
  };

  it('is a number, a range, or a count with a guess', () => {
    expect(readingFromDraft({ ...empty, value: '1.5' })).toEqual({
      method: 'measured',
      valueCm: cm(1.5),
    });
    expect(readingFromDraft({ ...empty, mode: 'range', min: '1', max: '2' })).toEqual({
      method: 'measured',
      minCm: cm(1),
      maxCm: cm(2),
    });
    // One end is enough: *at most* alone counts from zero, which is how the server takes it.
    const atMost = readingFromDraft({ ...empty, mode: 'range', max: '1.5' });
    expect(atMost).toEqual({ method: 'measured', minCm: 0, maxCm: cm(1.5) });
    const atLeast = readingFromDraft({ ...empty, mode: 'range', min: '4' });
    expect(atLeast).toEqual({ method: 'measured', minCm: cm(4) });
    for (const reading of [atMost, atLeast]) expect(isValidThicknessReading(reading)).toBe(true);
    expect(readingFromDraft({ ...empty, mode: 'poke', pokes: '2', value: '3' })).toEqual({
      method: 'poke',
      pokeCount: 2,
      valueCm: cm(3),
    });
    expect(readingFromDraft({ ...empty, method: 'poke', value: '3' }).method).toBe('estimated');
    // Somebody else's stays theirs, with a figure or without.
    expect(readingFromDraft({ ...empty, method: 'told', value: '3' }).method).toBe('told');
    expect(readingFromDraft({ ...empty, method: 'told', mode: 'spot', held: false })).toEqual({
      method: 'told',
      supportable: false,
    });
  });

  it('may be only held or didn’t hold, in any mode, and is one the server takes', () => {
    for (const mode of ['single', 'range', 'poke', 'spot'] as const) {
      const reading = readingFromDraft({ ...empty, mode, held: false });
      expect(reading).toEqual({ method: 'estimated', supportable: false });
      expect(isValidThicknessReading(reading)).toBe(true);
    }
    // A number left in the field behind *No number* is not in the report.
    expect(readingFromDraft({ ...empty, mode: 'spot', value: '4', held: true })).toEqual({
      method: 'estimated',
      supportable: true,
    });
  });

  it('gives held and didn’t hold back on a second tap, unless it is all the reading says', () => {
    expect(tapHeld(undefined, true, false)).toBe(true);
    expect(tapHeld(true, true, false)).toBeUndefined();
    expect(tapHeld(true, false, false)).toBe(false);
    expect(tapHeld(false, false, true)).toBe(false);
    expect(tapHeld(false, true, true)).toBe(true);
  });

  it('keeps the place and the note it doesn’t edit', () => {
    const kept = {
      where: { sector: 'N' as const },
      coord: { lat: 44, lng: -72 },
      note: 'by the dock',
    };
    expect(readingFromDraft({ ...empty, value: '3' }, kept)).toMatchObject(kept);
  });

  it('says nothing until there is a figure, a count or a word', () => {
    expect(saysSomething(readingFromDraft(empty))).toBe(false);
    expect(saysSomething(readingFromDraft({ ...empty, value: 'x' }))).toBe(false);
    expect(saysSomething(readingFromDraft({ ...empty, value: '0' }))).toBe(true);
    expect(saysSomething(readingFromDraft({ ...empty, mode: 'poke', pokes: '1' }))).toBe(true);
    expect(saysSomething(readingFromDraft({ ...empty, held: true }))).toBe(true);
  });

  it('reads a fraction, a range and a floor in the one box', () => {
    expect(readingFromDraft({ ...empty, value: '3 1/2' })).toEqual({
      method: 'measured',
      valueCm: cm(3.5),
    });
    expect(readingFromDraft({ ...empty, value: '9 cm' }).valueCm).toBe(9);
    const range = readingFromDraft({ ...empty, value: '3-4' });
    expect(range).toEqual({ method: 'measured', minCm: cm(3), maxCm: cm(4) });
    expect(readingFromDraft({ ...empty, value: '4+' })).toEqual({
      method: 'measured',
      minCm: cm(4),
    });
    // A guess beside a count may be one too, and each end of a range may be a fraction.
    const poke = readingFromDraft({ ...empty, mode: 'poke', pokes: '2', value: '3-4' });
    expect(poke).toEqual({ method: 'poke', pokeCount: 2, minCm: cm(3), maxCm: cm(4) });
    for (const reading of [range, poke]) expect(isValidThicknessReading(reading)).toBe(true);
    expect(readingFromDraft({ ...empty, mode: 'range', min: '3 1/2', max: '4' })).toEqual({
      method: 'measured',
      minCm: cm(3.5),
      maxCm: cm(4),
    });
  });

  it('holds the post for text that is no thickness, held or not', () => {
    const drafts: ReadingDraft[] = [
      { ...empty, value: '11/2' },
      { ...empty, method: 'estimated', value: '4-3', held: true },
      { ...empty, mode: 'poke', pokes: '2', value: 'two' },
      // One of the two boxes is one end, never a range of its own.
      { ...empty, mode: 'range', min: '3-4', max: '5' },
      { ...empty, mode: 'range', min: '3', max: 'x' },
      { ...empty, mode: 'range', min: '5', max: '3' },
      // Three inches to five centimeters, in a box that asks for centimeters.
      { ...empty, mode: 'range', min: '3 in', max: '5', units: 'metric' },
    ];
    for (const draft of drafts) {
      expect(draftUnread(draft)).toBe(true);
      expect(isValidThicknessReading(readingFromDraft(draft))).toBe(false);
    }
    // Text left in a box that isn't on screen holds nothing.
    expect(draftUnread({ ...empty, mode: 'spot', value: 'x' })).toBe(false);
    expect(draftUnread({ ...empty, mode: 'range', value: 'x' })).toBe(false);
    expect(draftUnread({ ...empty, value: 'x', mode: 'single' })).toBe(true);
    expect(draftUnread({ ...empty, min: 'x', value: '3' })).toBe(false);
    expect(draftUnread(empty)).toBe(false);
  });

  it('keeps what was typed, in the unit the box asked for', () => {
    expect(readDraft({ ...empty, value: '3 1/4' }).asTyped).toEqual({ unit: 'in', low: '3 1/4' });
    const metric = { ...empty, units: 'metric' as const };
    expect(readDraft({ ...metric, value: '8' })).toEqual({
      method: 'measured',
      valueCm: 8,
      asTyped: { unit: 'cm', low: '8' },
    });
    const range = readDraft({ ...metric, mode: 'range', min: '8', max: '10' });
    expect(range).toMatchObject({ minCm: 8, maxCm: 10 });
    expect(range.asTyped).toEqual({ unit: 'cm', low: '8', high: '10' });
    // It opens in the boxes as it was typed, and names the unit when the box now asks for the other.
    expect(readingDraftOf(range, 'metric')).toMatchObject({ units: 'metric', min: '8', max: '10' });
    expect(readingDraftOf(readDraft({ ...empty, value: '3 1/4' }), 'metric').value).toBe(
      '3 1/4 in',
    );
  });

  it('opens again the way it was left', () => {
    const readings: [ThicknessReadingInput, string][] = [
      [{ method: 'measured', valueCm: cm(1.5), supportable: true }, 'single'],
      // A quarter inch is not rounded off: 1¼″ opened and saved again is still 1¼″.
      [{ method: 'measured', valueCm: cm(1.25) }, 'single'],
      [{ method: 'estimated', minCm: cm(4) }, 'range'],
      [{ method: 'poke', pokeCount: 2 }, 'poke'],
      [{ method: 'estimated', supportable: false }, 'spot'],
      [{ method: 'measured' }, 'single'],
    ];
    for (const [reading, mode] of readings) {
      expect(readingModeOf(reading)).toBe(mode);
      expect(readingFromDraft(readingDraftOf(reading, 'us'))).toEqual(reading);
    }
    expect(readingDraftOf({ method: 'measured' }, 'us', 'spot').mode).toBe('spot');
  });

  it('shows the range guessed beside a poke count, and drops it once it is cleared', () => {
    const reading = { method: 'poke', pokeCount: 5, minCm: cm(3), maxCm: cm(4) } as const;
    const draft = readingDraftOf(reading, 'us');
    expect(draft.value).toBe('3–4');
    expect(readingFromDraft(draft)).toEqual(reading);
    expect(readingFromDraft({ ...draft, value: '' })).toEqual({ method: 'poke', pokeCount: 5 });
  });

  it('takes a range along to the two boxes and back', () => {
    const typed = { ...readingDraftOf({ method: 'measured' }, 'us'), value: '3-4' };
    const range = draftInMode(typed, 'range');
    expect(range).toMatchObject({ mode: 'range', min: '3', max: '4' });
    expect(readingFromDraft(range)).toEqual(readingFromDraft(typed));
    expect(draftInMode(range, 'single').value).toBe('3–4');
    // One number is neither end of a range, and is still there to go back to.
    const number = { ...typed, value: '4' };
    const opened = draftInMode(number, 'range');
    expect(opened).toMatchObject({ min: '', max: '' });
    expect(readingFromDraft(draftInMode(opened, 'single'))).toEqual(readingFromDraft(number));
    // A spot has no box to take anything from.
    expect(draftInMode(draftInMode(range, 'spot'), 'range')).toMatchObject({ min: '3', max: '4' });
  });

  it('keeps a measured number measured through Pokes and back, and a guess a guess', () => {
    const typed = { ...empty, value: '4' };
    const poked = draftInMode(typed, 'poke');
    expect(readingFromDraft(poked)).toEqual({ method: 'poke', valueCm: cm(4) });
    expect(readingFromDraft(draftInMode(poked, 'single')).method).toBe('measured');
    const guessed = { ...poked, ...draftGuess('5') };
    expect(readingFromDraft(guessed).method).toBe('poke');
    expect(readingFromDraft(draftInMode(guessed, 'single'))).toEqual({
      method: 'estimated',
      valueCm: cm(5),
    });
  });

  it('keeps text it can’t read while its editor is away, and lets go once it’s read or removed', () => {
    const reading: ThicknessReadingInput = { method: 'measured' };
    const typed = { ...readingDraftOf(reading, 'us'), value: '4-3' };
    keepUnread('r1:reading:1', typed);
    expect(openDraft('r1:reading:1', reading, 'us')).toEqual(typed);
    // Another report's reading of the same key is another reading.
    expect(openDraft('r2:reading:1', reading, 'us').value).toBe('');
    keepUnread('r1:reading:1', { ...typed, value: '3' });
    expect(openDraft('r1:reading:1', reading, 'us').value).toBe('');
    keepUnread('r1:reading:1', typed);
    forgetUnread('r1:reading:1');
    expect(openDraft('r1:reading:1', reading, 'us').value).toBe('');
  });
});

describe('a spot with its place given (D748)', () => {
  const where = { sector: 'N' as const };
  const spot: ReadingDraft = readingDraftOf({ method: 'estimated' }, 'us', 'spot');

  it('is kept with nothing else said, and Post asks for the rest', () => {
    const kept = readingToKeep(spot, { method: 'measured', where }, true);
    expect(kept).toEqual({ method: 'estimated', where });
    expect(isValidThicknessReading(kept as ThicknessReadingInput)).toBe(false);
    expect(readingToKeep(spot, { method: 'measured' }, true)).toBeNull();
    // One that's on the sheet already is never taken off it by an emptied box.
    expect(readingToKeep(spot, { method: 'measured' }, false)).toEqual({ method: 'estimated' });
  });

  it('has nothing left once its place is taken back, unless it says something or has text to put right', () => {
    const id = 'r1:reading:9';
    expect(saysMore(id, { method: 'measured', where })).toBe(false);
    expect(saysMore(id, { method: 'estimated', supportable: false, where })).toBe(true);
    keepUnread(id, { ...readingDraftOf({ method: 'measured' }, 'us'), value: '3 or so' });
    expect(saysMore(id, { method: 'measured', where })).toBe(true);
    forgetUnread(id);
  });

  it('never goes without a word, whatever is pressed', () => {
    const presses = fc.oneof(
      fc.record({ mode: fc.constantFrom('single', 'range', 'poke', 'spot') }),
      fc.record({ held: fc.constantFrom(true, false) }),
      fc.record({ value: fc.constantFrom('', '3', '3 or so', '2-3') }),
      fc.record({ min: fc.constantFrom('', '4', '9') }),
      fc.record({ max: fc.constantFrom('', '6', 'x') }),
      fc.record({ pokes: fc.constantFrom('', '2') }),
      fc.record({ method: fc.constantFrom('measured', 'estimated', 'told') }),
    );
    fc.assert(
      fc.property(
        fc.constantFrom('on_ice' as const, 'secondhand' as const),
        fc.array(presses, { maxLength: 12 }),
        (from, all) => {
          let draft = spot;
          let reading: ThicknessReadingInput = { ...(spotSaysFirst(from) ?? spot), where };
          for (const press of all) {
            if ('mode' in press) draft = draftInMode(draft, press.mode as ReadingMode);
            else if ('held' in press) {
              const stays = draft.mode === 'spot' && heldStays(from, { method: draft.method });
              draft = { ...draft, held: tapHeld(draft.held, press.held, stays) };
            } else draft = { ...draft, ...press } as ReadingDraft;
            const kept = readingToKeep(draft, reading, true);
            expect(kept?.where).toEqual(where);
            reading = kept as ThicknessReadingInput;
            // Sent as it stands, or refused at *Post* by name: never left out.
            if (!saysSomething(reading)) expect(isValidThicknessReading(reading)).toBe(false);
          }
        },
      ),
    );
  });
});

describe('the quick band', () => {
  it('takes held and didn’t hold, and keeps it when only the thickness changes', () => {
    let sheet = play(blank(), ...bandActions(blank(), 'under_2'));
    expect(pickedBand(sheet)?.held).toBeUndefined();
    sheet = play(sheet, { type: 'setHeld', key: pickedBand(sheet)?.key ?? '', held: true });
    sheet = play(sheet, ...bandActions(sheet, '2_3'));
    expect(pickedBand(sheet)).toMatchObject({ band: '2_3', held: true });
    expect(selectedValues(sheet, 'thickness')).toEqual([
      { method: 'estimated', minCm: cm(2), maxCm: cm(3), supportable: true },
    ]);
  });

  it('said to be from everywhere they tested stays so put right, and not once it’s tapped again (D765)', () => {
    const sent = (sheet: ReportSheetState) => toReportInput(sheet).iceThickness?.scope;
    const tap = (sheet: ReportSheetState, band: Parameters<typeof bandActions>[1]) =>
      play(sheet, ...bandActions(sheet, band));
    const said = play(tap(blank(), 'under_2'), {
      type: 'sayThicknessScope',
      scope: 'everywhere_tested',
    });
    const right = tap(said, '2_3');
    expect(sent(right)).toBe('everywhere_tested');
    expect(sent(tap(tap(right, '2_3'), '3_4'))).toBeUndefined();
    expect(
      sent(play(tap(right, '2_3'), addNotedFigure({ valueCm: cm(3) } as ThicknessFigure))),
    ).toBeUndefined();
  });

  it('goes with its word when tapped again', () => {
    const sheet = play(blank(), under2);
    expect(pickedBand(play(sheet, ...bandActions(sheet, 'under_2')))).toBeNull();
  });
});

describe('the optional questions', () => {
  it('take one answer each, any gear, and give each back', () => {
    let context = tapReach(undefined, 'near_shore');
    context = tapCompany(context, 'with_others');
    context = tapGear(context, 'throw_rope');
    context = tapGear(context, 'ice_claws');
    expect(context).toEqual({
      reach: 'near_shore',
      company: 'with_others',
      gear: ['throw_rope', 'ice_claws'],
    });
    context = tapReach(context, 'skated_it');
    expect(context?.reach).toBe('skated_it');
    context = tapGear(tapGear(context, 'ice_claws'), 'throw_rope');
    expect(context).toEqual({ reach: 'skated_it', company: 'with_others' });
    expect(tapCompany(tapReach(context, 'skated_it'), 'with_others')).toBeUndefined();
  });
});

describe('the nudges by the notes', () => {
  const none = (_kind: NoteNudgeKind) => false;
  const kinds = (text: string, figureFor: ReportSheetState | null = blank(), dismissed = none) =>
    noteNudges({ text, figureFor, dismissed }).map((n) => n.kind);

  it('offers a thin figure as a reading, and is quiet once there is one', () => {
    const [nudge] = noteNudges({
      text: 'about 1.5" by the dock',
      figureFor: blank(),
      dismissed: none,
    });
    expect(nudge).toMatchObject({
      kind: 'figure',
      figure: { valueCm: cm(1.5), asTyped: { unit: 'in', low: '1.5' } },
    });
    const added = play(blank(), addNotedFigure({ valueCm: cm(1.5) }));
    expect(selectedValues(added, 'thickness')).toEqual([{ method: 'estimated', valueCm: cm(1.5) }]);
    expect(audienceHeld(added)).toBe(true);
    expect(kinds('about 1.5" by the dock', added)).toEqual([]);
  });

  it('doesn’t guess which lake a figure is about', () => {
    expect(kinds('1.5" on one, 5" on the other', null)).toEqual([]);
  });

  it('mentions a promise, in writing over one lake or several', () => {
    expect(kinds('Good to go!')).toEqual(['promise']);
    expect(kinds('Good to go!', null)).toEqual(['promise']);
    expect(kinds('Black ice, sang the whole way')).toEqual([]);
  });

  it('stays gone for that report once waved off, and only that kind', () => {
    const heard = vi.fn();
    const stop = subscribeNudges(heard);
    dismissNudge('r1', 'figure');
    stop();
    dismissNudge('r2', 'promise');
    expect(heard).toHaveBeenCalledTimes(1);
    const text = '1.5" and good to go';
    expect(kinds(text, blank(), (k) => isNudgeDismissed('r1', k))).toEqual(['promise']);
    expect(kinds(text, blank(), (k) => isNudgeDismissed('r3', k))).toEqual(['figure', 'promise']);
  });
});
