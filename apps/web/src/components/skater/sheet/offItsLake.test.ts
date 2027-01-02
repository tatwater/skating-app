import {
  type DraftPhoto,
  openPostSheet,
  openReport,
  type PostSheet,
  type SheetAction,
  type SheetReport,
  sheetReducer,
  sheetSightingKey,
} from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { withSpot } from '@/lib/accidentSpot';
import { withGuess } from './endGuess';
import {
  answersGiven,
  lakeChangeWords,
  placesThatGo,
  reportRemovalWords,
  withoutLake,
} from './offItsLake';

const NOW = Date.UTC(2027, 0, 10, 18);
const HOUR = 3_600_000;
let n = 0;
const report = (...actions: SheetAction[]): SheetReport => {
  const r = openReport({ waterBodyId: 'b1', bodyName: 'Mascoma Lake' }, NOW, () => `id-${n++}`);
  return { ...r, sheet: actions.reduce(sheetReducer, r.sheet) };
};
const reading = (key: string, sector?: 'N' | 'S'): SheetAction => ({
  type: 'select',
  field: 'thickness',
  key,
  value: { method: 'drilled', valueCm: 10, ...(sector ? { where: { sector } } : {}) },
});
const photo = (placeOnMap: boolean): DraftPhoto => ({
  id: `p-${placeOnMap}`,
  fullUri: 'f',
  thumbUri: 't',
  placeOnMap,
});

describe('a Report off its lake (`withoutLake`)', () => {
  it('keeps when, how long, how it was, the ice, the words and the weather they gave', () => {
    const conditions = { airTempC: -4, source: 'user' as const };
    const r = report(
      {
        type: 'select',
        field: 'endTime',
        key: 'chosen',
        value: { ms: NOW - HOUR, precision: 'minute' },
      },
      { type: 'setScalar', key: 'skateStartTime', value: NOW - 3 * HOUR },
      { type: 'setScalar', key: 'conditions', value: conditions },
      { type: 'setScalar', key: 'notes', value: 'Cold and quiet' },
      { type: 'select', field: 'quality', key: 'good', value: 'good' },
      { type: 'select', field: 'iceTypes', key: 'black_ice', value: { type: 'black_ice' } },
      reading('r1'),
      { type: 'setScalar', key: 'thicknessScope', value: 'everywhere_tested' },
    );
    const { waterBodyId: _id, ...said } = r.sheet;
    expect(withoutLake(r, 'new').sheet).toEqual(said);
  });

  it('leaves behind the line about a spot there, in its box or held out of it, and counts it', () => {
    const r = report(
      { type: 'setScalar', key: 'showPutIn', value: false },
      { type: 'setScalar', key: 'point', value: { lat: 43.6, lng: -72.1 } },
      { type: 'setScalar', key: 'accessNote', value: 'By the bend.' },
      { type: 'setScalar', key: 'parkingAreaId', value: 'lot' },
    );
    expect(r.sheet.spotLine?.words).toBe('By the bend.');
    expect(lakeChangeWords(post(r), r)).toContain('what you said about getting on');
    expect(JSON.stringify(withoutLake(r, 'new').sheet)).not.toMatch(/bend|lineFor|placeLine/);
  });

  it('leaves behind what the whole of the last lake took the place of', () => {
    const open = (key: string, sector: 'N' | 'S'): SheetAction => ({
      type: 'select',
      field: 'sightings',
      key,
      value: { type: 'open', where: { sector } },
    });
    const off = withoutLake(
      report(open('open', 'N'), open('open#2', 'S'), {
        type: 'setWhere',
        field: 'sightings',
        key: 'open',
        where: { extent: 'whole' },
      }),
      'new',
    ).sheet;
    expect(off.fields.sightings.chips).toEqual([
      { key: 'open', value: { type: 'open' }, tier: 'solid' },
    ]);
  });

  it('a reading that loses its spot isn’t then said to be from everywhere', () => {
    const scope: SheetAction = {
      type: 'setScalar',
      key: 'thicknessScope',
      value: 'everywhere_tested',
    };
    const off = withoutLake(report(reading('r1', 'N'), scope), 'new').sheet;
    expect(off.scalars.thicknessScope).toBeUndefined();
    expect(off.touchedScalars).toEqual({});
    expect(off.fields.thickness.chips.map((c) => c.value)).toEqual([
      { method: 'drilled', valueCm: 10 },
    ]);
  });
});

/** Every kind of thing there is to say, how it's said back, and whether it's about a place. */
type Given = { said: string; about: 'day' | 'place'; on: (r: SheetReport) => SheetReport };
const by =
  (...actions: SheetAction[]) =>
  (r: SheetReport): SheetReport => ({ ...r, sheet: actions.reduce(sheetReducer, r.sheet) });
const GIVEN: readonly Given[] = [
  {
    said: 'how it was',
    about: 'day',
    // The one a look from shore keeps: the others come off with it, and then aren't named.
    on: by({ type: 'select', field: 'quality', key: 'poor', value: 'poor' }),
  },
  {
    said: 'how you saw it',
    about: 'day',
    on: by({ type: 'select', field: 'observedFrom', key: 'shore', value: 'shore' }),
  },
  {
    said: 'what you saw',
    about: 'day',
    on: by({
      type: 'select',
      field: 'sightings',
      key: 'open_water',
      value: { type: 'open_water' },
    }),
  },
  { said: 'when you were out', about: 'day', on: by({ type: 'pickEndDay', ms: NOW }) },
  {
    said: 'the ice',
    about: 'day',
    on: by({ type: 'select', field: 'iceTypes', key: 'black_ice', value: { type: 'black_ice' } }),
  },
  { said: 'the snow', about: 'day', on: by({ type: 'setScalar', key: 'snowDepthCm', value: 3 }) },
  { said: 'how thick it was', about: 'day', on: by(reading('r1')) },
  {
    said: 'the weather you put right',
    about: 'day',
    on: by({ type: 'setScalar', key: 'conditions', value: { airTempC: -4, source: 'user' } }),
  },
  {
    said: 'what you said about someone going through',
    about: 'day',
    on: by({ type: 'setScalar', key: 'accident', value: {} } as SheetAction),
  },
  {
    said: 'what you wrote about it',
    about: 'day',
    on: by({ type: 'setScalar', key: 'notes', value: 'Quiet' }),
  },
  {
    said: 'where you got on',
    about: 'place',
    on: by({ type: 'setScalar', key: 'putInId', value: 'launch' }),
  },
  {
    said: 'where you parked',
    about: 'place',
    on: by({ type: 'setScalar', key: 'parkingAreaId', value: 'lot' }),
  },
  {
    said: 'what you said about getting on',
    about: 'place',
    on: by({ type: 'setScalar', key: 'accessNote', value: 'Icy' }),
  },
  {
    said: 'your answers about its hazards',
    about: 'place',
    on: by({ type: 'answerPassed', hazardId: 'h', verdict: 'still_there' }),
  },
];
const post = (r: SheetReport, over: Partial<PostSheet> = {}): PostSheet => ({
  ...openPostSheet('page', {}, NOW, () => `id-${n++}`),
  reports: [r],
  ...over,
});

describe('what the lake’s question names', () => {
  it('doesn’t name a time the sheet guessed', () => {
    const guessed = withGuess(report(), NOW);
    expect(answersGiven(guessed)).toEqual([]);
    expect(lakeChangeWords(post(guessed), guessed)).toBe(
      'There’s nothing on this report yet, so nothing goes.',
    );
    expect(reportRemovalWords(post(guessed), guessed)).toBe(
      'You haven’t added anything for this lake yet. The rest of your post stays.',
    );
  });

  it('says they didn’t skate it only of somebody on the ice', () => {
    const saw: SheetAction = {
      type: 'select',
      field: 'sightings',
      key: 'open',
      value: { type: 'open' },
    };
    const from = (key: string): SheetAction => ({
      type: 'select',
      field: 'observedFrom',
      key,
      value: key,
    });
    expect(answersGiven(report(from('on_ice'), saw))).toEqual([
      'how you saw it',
      'what you saw but didn’t skate',
    ]);
    expect(answersGiven(report(from('shore'), saw))).toEqual(['how you saw it', 'what you saw']);
  });

  it('tells what was said by how the lake before was seen, when that’s what it started with', () => {
    const r: SheetReport = {
      ...report(
        { type: 'select', field: 'observedFrom', key: 'shore', value: 'shore' },
        { type: 'pickEndDay', ms: NOW },
      ),
      startedWith: { observedFrom: 'shore' },
    };
    const untouched = {
      ...r,
      sheet: {
        ...r.sheet,
        fields: {
          ...r.sheet.fields,
          observedFrom: { ...r.sheet.fields.observedFrom, touched: false },
        },
      },
    };
    expect(answersGiven(untouched)).toEqual(['when you looked']);
  });

  it.each([
    ['on_ice', 'when you were out'],
    ['shore', 'when you looked'],
    ['secondhand', 'when it was seen'],
  ])('says of %s, %s', (key, said) => {
    const r = report({ type: 'select', field: 'observedFrom', key, value: key } as SheetAction, {
      type: 'pickEndDay',
      ms: NOW,
    });
    expect(answersGiven(r)).toEqual(['how you saw it', said]);
    expect(reportRemovalWords(post(r), r)).toContain(said);
    expect(lakeChangeWords(post(r), r)).toContain(said);
  });

  it('doesn’t name how it was where a look from shore took it off', () => {
    const great: SheetAction = { type: 'select', field: 'quality', key: 'great', value: 'great' };
    const from = (value: 'on_ice' | 'shore'): SheetAction => ({
      type: 'select',
      field: 'observedFrom',
      key: value,
      value,
    });
    expect(answersGiven(report(great, from('on_ice')))).toContain('how it was');
    expect(answersGiven(report(great, from('shore')))).toEqual(['how you saw it']);
  });

  it('names each thing given, on its own side, and nothing else, whatever was given', () => {
    fc.assert(
      fc.property(
        fc.oneof(fc.subarray([...GIVEN]), fc.subarray(GIVEN.filter((g) => g.about === 'place'))),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        (given, words, photos, track) => {
          const r: SheetReport = {
            ...given.reduce((at, g) => g.on(at), report()),
            photos: photos ? [photo(false)] : [],
            ...(track ? { activityId: 'a' } : {}),
          };
          const p = post(r, { title: words ? 'A good day' : '' });
          const said = lakeChangeWords(p, r);
          // Nothing but places given: the whole of it is what goes.
          const [comes = '', goes = ''] = onlyPlaces(said)
            ? ['', said]
            : said.split(/(?= What was about | Nothing )/);
          const removed = reportRemovalWords(p, r);
          const fromShore = given.some((g) => g.said === 'how you saw it');
          for (const g of GIVEN) {
            const there = given.includes(g);
            const thing = fromShore && g.said === 'when you were out' ? 'when you looked' : g.said;
            expect(named(comes, thing)).toBe(there && g.about === 'day');
            expect(named(goes, thing)).toBe(there && g.about === 'place');
            expect(named(removed, thing)).toBe(there);
          }
          expect(named(comes, 'your words')).toBe(words);
          expect(named(comes, 'your photos')).toBe(photos);
          expect(named(comes, 'your GPS track')).toBe(track);
          expect(removed.includes('Your words stay')).toBe(words);
          expect(removed.includes('Its photos stay')).toBe(photos);
          expect(removed.includes('Its GPS track leaves')).toBe(track);
        },
      ),
    );
  });

  it('says what goes really goes, and what comes really comes', () => {
    for (const g of GIVEN) {
      const after = withoutLake(g.on(report()), 'new');
      expect(answersGiven(after).includes(g.said), g.said).toBe(g.about === 'day');
      expect(placesThatGo(after), g.said).toBeNull();
    }
  });
});

const onlyPlaces = (said: string) => said.startsWith('What was about');
/** Is this item in the list? *how it was* isn't *how thick it was*, and *the ice* isn't *the ice …*. */
const named = (said: string, item: string) =>
  new RegExp(`(?:: |, |and )${item}(?=[,.]| and )`).test(said);

const change = (r: SheetReport) => lakeChangeWords(post(r), r);

describe('what changing the lake is said to do', () => {
  it('names nothing when nothing is about a place', () => {
    expect(change(report(reading('r1')))).toBe(
      'This comes with you: how thick it was. Nothing you’ve said is about a place on Mascoma Lake, so nothing goes.',
    );
    expect(change({ ...report(), bodyName: undefined, photos: [photo(false)] })).toBe(
      'This comes with you: your photos. Nothing you’ve said is about a place on that lake, so nothing goes.',
    );
    expect(change(report())).toBe('There’s nothing on this report yet, so nothing goes.');
  });

  it('names each thing that goes, and that readings keep their numbers', () => {
    const all = report(
      { type: 'setScalar', key: 'putInId', value: 'launch' },
      { type: 'setScalar', key: 'parkingAreaId', value: 'lot' },
      { type: 'select', field: 'accessConditions', key: 'plowed_in', value: 'plowed_in' },
      {
        type: 'select',
        field: 'iceTypes',
        key: 'black_ice',
        value: { type: 'black_ice', where: { sector: 'N' } },
      },
      { type: 'answerPassed', hazardId: 'h', verdict: 'still_there' },
      reading('r1', 'N'),
      reading('r2', 'S'),
    );
    const words = change({
      ...withSpot(all, { coord: { lat: 1, lng: 2 }, key: 'k' }),
      photos: [photo(true)],
    });
    expect(words).toContain(
      'What was about Mascoma Lake goes: where you got on, where you parked, what you said about getting on, which part of the lake you saw things on, the spot where someone went through, your answers about its hazards, and where your photos are on its map.',
    );
    expect(words).toContain(
      'The 2 thicknesses you gave for places there keep their numbers and lose their places.',
    );
  });

  it('says of a reading only what was said: held isn’t how thick, and what they were told isn’t measured', () => {
    const at = { where: { sector: 'N' as const } };
    const said = (key: string, value: object): SheetAction =>
      ({ type: 'select', field: 'thickness', key, value }) as SheetAction;
    const held = said('h1', { method: 'estimated', supportable: true, ...at });
    const told = said('t1', { method: 'told', valueCm: 5, ...at });
    const poked = said('p1', { method: 'poke', pokeCount: 3 });

    expect(answersGiven(report(held))).toEqual(['whether the ice held']);
    expect(answersGiven(report(told))).toEqual(['how thick it was']);
    expect(answersGiven(report(poked))).toEqual(['your pole test']);
    expect(
      answersGiven(report(said('b1', { method: 'told', minCm: 5, supportable: false }))),
    ).toEqual(['how thick it was', 'whether the ice held']);
    expect(change(report(told))).not.toMatch(/measured/);
    expect(change(report(held))).toBe(
      'This comes with you: whether the ice held. What you said of the ice at one place there stays, without the place.',
    );
    expect(
      placesThatGo(report(told, held, said('h2', { method: 'poke', supportable: false, ...at }))),
    ).toBe(
      'The thickness you gave for a place there keeps its number and loses the place. What you said of the ice at 2 places there stays, without the places.',
    );
    expect(reportRemovalWords(post(report(held)), report(held))).toMatch(
      /^Its answers go with it: whether the ice held\./,
    );
    // Typed and not read as a number yet, it's still how thick they'd say it was.
    const typed = {
      ...report(),
      sheet: { ...report().sheet, typedThickness: { x: { value: '3' } } },
    };
    expect(answersGiven(typed as never)).toEqual(['how thick it was']);
    // A number left behind for *No number* isn't their answer any more.
    const leftBehind = (over: object) => ({
      ...report(),
      sheet: {
        ...report().sheet,
        typedThickness: {
          x: { method: 'measured', value: '3', min: '', max: '', pokes: '', ...over },
        },
      },
    });
    expect(answersGiven(leftBehind({ mode: 'spot' }) as never)).toEqual([]);
    expect(answersGiven(leftBehind({ mode: 'range' }) as never)).toEqual([]);
    expect(answersGiven(leftBehind({ mode: 'single' }) as never)).toEqual(['how thick it was']);
  });

  it('a spot with nothing but its place goes with the lake, named, and text beside a place stays', () => {
    const typed = { mode: 'spot', method: 'estimated', value: '', min: '', max: '', pokes: '' };
    const where = { sector: 'N' };
    const left = (over: object) => ({
      ...report(),
      sheet: { ...report().sheet, typedThickness: { 'reading:1': { ...typed, where, ...over } } },
    });
    const spot = left({}) as never;
    expect(placesThatGo(spot)).toMatch(/goes: the place of a spot you hadn’t finished\.$/);
    expect(withoutLake(spot, 'k2').sheet.typedThickness).toBeUndefined();
    const unread = left({ mode: 'single', value: '3 or so' }) as never;
    expect(withoutLake(unread, 'k2').sheet.typedThickness).toEqual({
      'reading:1': { ...typed, mode: 'single', value: '3 or so' },
    });
    // The same of one that was on the sheet, its answer since taken off.
    const emptied = {
      ...report(),
      sheet: sheetReducer(report().sheet, {
        type: 'select',
        field: 'thickness',
        key: 'reading:1',
        value: { method: 'told', where: { sector: 'N' } },
      }),
    };
    expect(placesThatGo(emptied)).toMatch(/goes: the place of a spot you hadn’t finished\.$/);
    expect(withoutLake(emptied, 'k2').sheet.fields.thickness.chips).toEqual([]);
  });

  it('names a spot they hadn’t finished, their line and their photos together, and keeps none of their places', () => {
    const typed = { mode: 'spot', method: 'told', value: '', min: '', max: '', pokes: '' };
    const base = report(
      { type: 'setScalar', key: 'showPutIn', value: false },
      { type: 'setScalar', key: 'point', value: { lat: 43.6, lng: -72.1 } },
      { type: 'setScalar', key: 'accessNote', value: 'By the bend.' },
      { type: 'setScalar', key: 'parkingAreaId', value: 'lot' },
    );
    const taken = { lat: 43.601, lng: -72.1 };
    const r = {
      ...base,
      photos: [{ ...photo(true), coord: taken, fileCoord: taken }],
      sheet: {
        ...base.sheet,
        typedThickness: { 'reading:1': { ...typed, where: { sector: 'N' } } },
      },
    } as never as SheetReport;
    expect(placesThatGo(r)).toBe(
      'What was about Mascoma Lake goes: where you got on, where you parked, what you said about getting on, the place of a spot you hadn’t finished, and where your photos are on its map.',
    );
    const off = withoutLake(r, 'new');
    expect(off.sheet).not.toHaveProperty('typedThickness');
    expect(off.sheet).not.toHaveProperty('spotLine');
    // The photo's own word stays, for the lake they pick next, and so does the switch.
    expect(off.photos).toMatchObject([
      { fileCoord: taken, placeOnMap: false, unplacedByApp: true },
    ]);
    expect(off.sheet.scalars.showPutIn).toBe(false);
  });

  it('which of its hazards a sighting was goes too', () => {
    const seen = {
      type: 'open' as const,
      where: { point: { coord: { lat: 43.65, lng: -72.15 }, radiusMeters: 75 } },
    };
    const r = report(
      { type: 'select', field: 'sightings', key: 'open', value: seen },
      { type: 'answerSame', sighting: sheetSightingKey(seen) as string, hazardId: 'hz' },
    );
    expect(change(r)).toContain('and your answers about its hazards.');
    expect(withoutLake(r, 'new').sheet.scalars).not.toHaveProperty('sameAs');
  });

  it('says one thing alone, and one reading', () => {
    const words = change(
      report({ type: 'setScalar', key: 'accessNote', value: 'Icy' }, reading('r1', 'N')),
    );
    expect(words).toContain('What was about Mascoma Lake goes: what you said about getting on.');
    expect(words).toMatch(
      /The thickness you gave for a place there keeps its number and loses the place/,
    );
  });

  it.each([
    ['point', { type: 'setScalar', key: 'point', value: { lat: 1, lng: 2 } }, 'where you got on'],
  ] as [string, SheetAction, string][])('says %s', (_what, action, said) => {
    expect(change(report(action))).toContain(`goes: ${said}.`);
  });

  it('says hazards come off the report and stay on the map, drawn here or offered', () => {
    const drawn = report({ type: 'setScalar', key: 'hazardIds', value: ['h'] });
    expect(change(drawn)).toBe(
      'The hazard you added there comes off this report, and stays on the map.',
    );
    const offered = { ...drawn, bundleCandidateIds: ['h', 'i', 'j'], unbundledHazardIds: ['j'] };
    expect(change(offered)).toBe(
      'The 2 hazards you added there come off this report, and stay on the map.',
    );
    expect(reportRemovalWords(post(drawn), drawn)).toMatch(/^The hazard you added there comes off/);
  });
});

describe('what removing one of several lakes is said to do', () => {
  it('says when there’s nothing on it', () => {
    expect(reportRemovalWords(post(report()), report())).toBe(
      'You haven’t added anything for this lake yet. The rest of your post stays.',
    );
  });
});
