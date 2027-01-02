import {
  addSpotWords,
  emptySheet,
  hasUnreadThickness,
  inchesToCm,
  MEASUREMENT_UNSAID_WORDS,
  markSpot,
  type ObservedFrom,
  ONE_NUMBER_EACH,
  PLACED_UNSAID_POST,
  placedUnsaid,
  RANGE_BACKWARD,
  type ReportSheetState,
  readingFigure,
  readingLabel,
  type SheetAction,
  type SheetReport,
  sheetReducer,
  spotUnsaidWords,
  THICKNESS_BAND_HINT,
  THICKNESS_BAND_LABELS,
  THICKNESS_BANDS,
  THICKNESS_METHOD_LABELS,
  type ThicknessReadingInput,
  thicknessBandKey,
  toReportInput,
  type Units,
  unreadThicknessWords,
} from '@skating/core';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import fc from 'fast-check';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UnitsProvider } from '@/lib/units';
import { type ConsoleMode, ConsoleModeProvider, useConsoleMode } from './ConsoleMode';
import {
  FINISH_THIS_ONE,
  FIRST_THIS_ONE,
  readingGoes,
  SPOT_MODE,
  SPOT_PLACE_HINT,
  ThicknessPanel,
  thicknessHolds,
  toFinish,
} from './ThicknessPanel';
import type { SheetBody } from './useSheetBody';

const NOW = Date.UTC(2026, 0, 10, 20);
const ADD_SPOT = addSpotWords(undefined) ?? '';

const body: SheetBody = {
  waterBodyId: 'wb1',
  name: 'Lake Morey',
  polygon: null,
  silhouette: null,
  frame: null,
  bays: [],
  landmarks: [],
  putIns: [],
  parking: [],
  hazards: [],
  recentCards: [],
  sunAt: () => null,
  timeZone: 'America/New_York',
};

/**
 * Drive the real reducer, so the panel is asserted against the rules and not against a spy — inside
 * the console's mode, so a where question is asserted against the mode the instrument would read.
 */
function renderPanel({
  instrument = true,
  start = [],
  kept,
  units = 'us',
}: {
  instrument?: boolean;
  start?: ThicknessReadingInput[];
  /** The sheet as a draft has it, in place of a new one. */
  kept?: ReportSheetState | undefined;
  units?: Units;
} = {}) {
  let latest: SheetReport | undefined;
  let ctx: ReturnType<typeof useConsoleMode> | undefined;
  let dispatch: (action: SheetAction) => void = () => {};
  function Probe() {
    ctx = useConsoleMode();
    return null;
  }
  function Wrapper() {
    const [report, setReport] = useState<SheetReport>(() => ({
      id: 'r1',
      idempotencyKey: 'k1',
      sheet: start.reduce(
        (sheet, value, i) =>
          sheetReducer(sheet, {
            type: 'select',
            field: 'thickness',
            key: `reading:${i + 1}`,
            value,
          }),
        kept ?? emptySheet(NOW, 'wb1'),
      ),
      photos: [],
      keptPhotoIds: [],
      bundleCandidateIds: [],
      unbundledHazardIds: [],
    }));
    latest = report;
    dispatch = (action) => setReport((r) => ({ ...r, sheet: sheetReducer(r.sheet, action) }));
    return (
      <ThicknessPanel
        report={report}
        body={body}
        dispatch={dispatch}
        setReport={(update) => setReport(update)}
        gaps={new Set()}
        editing={false}
        timeZone="America/New_York"
      />
    );
  }
  const { unmount } = render(
    <UnitsProvider units={units}>
      <ConsoleModeProvider instrument={instrument}>
        <Wrapper />
        <Probe />
      </ConsoleModeProvider>
    </UnitsProvider>,
  );
  const chips = () => latest?.sheet.fields.thickness.chips ?? [];
  const whole = () =>
    chips()
      .filter((c) => c.key.startsWith('reading:'))
      .map((c) => c.value as ThicknessReadingInput);
  /** Without the words it was typed in, which `asTyped` gives. */
  const readings = () => whole().map(({ asTyped: _, ...reading }) => reading);
  const mode = () => ctx?.mode ?? null;
  /** The where mode the instrument would read; fails the test when none is armed. */
  const whereMode = (): Extract<ConsoleMode, { kind: 'where' }> => {
    const m = mode();
    if (m?.kind !== 'where') throw new Error(`expected a where mode, got ${m?.kind ?? 'none'}`);
    return m;
  };
  return {
    chips,
    readings,
    asTyped: () => whole().map((r) => r.asTyped),
    /** Kept as a draft and opened again, as the browser's own storage brings it back. */
    reopen: () => {
      unmount();
      return renderPanel({
        kept: JSON.parse(JSON.stringify(latest?.sheet)) as ReportSheetState,
        units,
      });
    },
    typed: () => latest?.sheet.typedThickness,
    sheet: () => latest?.sheet as ReportSheetState,
    unmount,
    /** An answer given elsewhere on the sheet. */
    dispatch: (action: SheetAction) => dispatch(action),
    scope: () => latest?.sheet.scalars.thicknessScope,
    mode,
    whereMode,
    /** The instrument's own Done. */
    exit: () => act(() => ctx?.exit()),
  };
}

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
/** *Remove*, and the question it asks answered. */
const remove = (which = 0) => {
  fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[which] as HTMLElement);
  click('Remove reading');
};
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const near = (cm: number | undefined, inches: number) =>
  expect(cm).toBeCloseTo(inchesToCm(inches), 5);

describe('ThicknessPanel', () => {
  it('takes a quick band, toggles it off, and asks for a scope only once there is a figure', () => {
    const p = renderPanel();
    const first = THICKNESS_BAND_LABELS.us[THICKNESS_BANDS[0]];
    expect(screen.queryByRole('button', { name: 'At this spot' })).toBeNull();
    click(first);
    expect(p.chips()).toHaveLength(1);
    click('At this spot');
    expect(p.scope()).toBe('at_spot');
    click('At this spot');
    expect(p.scope()).toBeUndefined();
    click(first);
    expect(p.chips()).toHaveLength(0);
    click("Didn't check");
    expect(p.chips()).toHaveLength(0);
  });

  it.each([
    ['us', 'inches', 'in', '8 cm'],
    ['metric', 'centimeters', 'cm', '3 in'],
  ] as const)(
    'keeps the unit beside a number once it’s typed (%s)',
    (units, name, short, other) => {
      renderPanel({ units });
      const beside = (label: string) =>
        screen.getByLabelText(label).parentElement?.querySelector('[data-slot="thickness-unit"]')
          ?.textContent ?? null;
      click('+ A measurement');
      const box = `Thickness in ${name}`;
      // The placeholder says it while the box is empty.
      expect(screen.getByLabelText(box)).toHaveAttribute('placeholder', name);
      expect(beside(box)).toBeNull();
      type(box, '4');
      expect(beside(box)).toBe(short);
      // Text with a unit of its own is in that one.
      type(box, other);
      expect(beside(box)).toBeNull();
      type(box, '3-4');
      expect(beside(box)).toBe(short);
      click('A range');
      expect(beside(`At least, in ${name}`)).toBe(short);
      expect(beside(`At most, in ${name}`)).toBe(short);
    },
  );

  it('lights Didn’t check only for somebody who pressed it, and keeps it with the draft', () => {
    const p = renderPanel();
    const lit = () =>
      screen.getByRole('button', { name: "Didn't check" }).getAttribute('aria-pressed') === 'true';
    const first = THICKNESS_BAND_LABELS.us[THICKNESS_BANDS[0]];
    click(first);
    click(first);
    // Taking a range off says nothing about whether they checked.
    expect(lit()).toBe(false);
    click("Didn't check");
    expect(lit()).toBe(true);
    p.reopen();
    expect(lit()).toBe(true);
    click(first);
    click(first);
    expect(lit()).toBe(false);
  });

  it('asks before a reading with anything in it goes, names what goes, and lets a blank one go', () => {
    const p = renderPanel({
      start: [
        { method: 'measured', valueCm: inchesToCm(4), supportable: true, where: { sector: 'N' } },
      ],
    });
    click('Remove');
    const asked = screen.getByRole('alertdialog', { name: 'Remove this reading?' });
    expect(asked).toHaveTextContent('This goes: 4″, that it held, and where it was.');
    click('Keep it');
    expect(p.readings()).toHaveLength(1);
    remove();
    expect(p.readings()).toEqual([]);
    click('+ A measurement');
    click('Remove');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.queryByLabelText('Thickness in inches')).toBeNull();
  });

  it('names what goes with a reading, each thing only where there is one', () => {
    expect(readingGoes({ method: 'measured' }, false)).toBeNull();
    expect(readingGoes({ method: 'measured' }, true)).toBe('This goes: what you typed.');
    expect(readingGoes({ method: 'estimated', supportable: false }, true)).toBe(
      'This goes: what you typed and that it didn’t hold.',
    );
    expect(readingGoes({ method: 'measured', valueCm: inchesToCm(4) }, true)).toBe(
      'This goes: 4″ and the rest of what you typed.',
    );
    // In the reader's own units, and as it was typed to whoever reads in that one.
    expect(readingGoes({ method: 'measured', valueCm: 8 }, false, 'metric')).toBe(
      'This goes: 8 cm.',
    );
    const typed = { method: 'measured', valueCm: 8.255, asTyped: { unit: 'in', low: '3 1/4' } };
    expect(readingGoes(typed as ThicknessReadingInput, false)).toBe('This goes: 3 1/4″.');
  });

  it('marks a kept reading that has no number, which is where Post goes', () => {
    renderPanel({ start: [{ method: 'measured', valueCm: 10 }, { method: 'measured' }] });
    const marked = document.querySelectorAll('[data-to-fix]');
    expect(marked).toHaveLength(1);
    expect(marked[0]?.querySelector('input')).toBe(
      screen.getAllByLabelText('Thickness in inches')[1],
    );
  });

  it('leaves what is above the editor alone while a number comes and goes, so its buttons stay put', () => {
    const p = renderPanel();
    click('+ A measurement');
    const above = screen.getByRole('button', { name: 'Everywhere I tested' });
    type('Thickness in inches', '4');
    click('A range');
    expect(p.readings()).toEqual([]);
    expect(above).toBeInTheDocument();
    remove();
    expect(above).not.toBeInTheDocument();
  });

  it('says a band goes out as an estimate, where it is picked, and never of a measurement', () => {
    const p = renderPanel();
    expect(screen.queryByText(THICKNESS_BAND_HINT)).toBeNull();
    click(THICKNESS_BAND_LABELS.us['3_4']);
    click('Everywhere I tested');
    expect(p.chips()[0]?.value.method).toBe('estimated');
    expect(screen.getByText(THICKNESS_BAND_HINT)).toBeInTheDocument();
    click(THICKNESS_BAND_LABELS.us['3_4']);
    click('+ A measurement');
    type('Thickness in inches', '3-4');
    expect(p.readings()[0]?.method).toBe('measured');
    expect(screen.queryByText(THICKNESS_BAND_HINT)).toBeNull();
  });

  it('records a measurement in inches, the method, and the skater’s own word', () => {
    const p = renderPanel();
    click('+ A measurement');
    // A fresh editor stores nothing until something is said in it.
    expect(p.readings()).toEqual([]);
    click('Held me');
    // The word alone is a reading, and an estimate until a figure is measured.
    expect(p.readings()).toEqual([{ method: 'estimated', supportable: true }]);
    type('Thickness in inches', '4.5');
    near(p.readings()[0]?.valueCm, 4.5);
    expect(p.readings()[0]?.method).toBe('measured');
    expect(p.readings()[0]?.supportable).toBe(true);
    click(THICKNESS_METHOD_LABELS.estimated);
    expect(p.readings()[0]?.method).toBe('estimated');
    click('Held me');
    expect(p.readings()[0]?.supportable).toBeUndefined();
    click("Didn't hold me");
    expect(p.readings()[0]?.supportable).toBe(false);
  });

  it('takes a range with either end alone, and a poke count with a guess', () => {
    const p = renderPanel();
    click('+ A measurement');
    click('A range');
    type('At least, in inches', '4');
    expect(p.readings()[0]?.valueCm).toBeUndefined();
    near(p.readings()[0]?.minCm, 4);
    expect(p.readings()[0]?.maxCm).toBeUndefined();
    type('At most, in inches', '6');
    near(p.readings()[0]?.maxCm, 6);
    // *At most* alone counts from zero: a top with no floor would be refused at Post.
    type('At least, in inches', '');
    expect(p.readings()[0]?.minCm).toBe(0);
    near(p.readings()[0]?.maxCm, 6);
    expect(screen.getByLabelText('At least, in inches')).toHaveValue('');

    click('Pokes');
    type('Pokes to go through', '3.4');
    expect(p.readings()[0]).toMatchObject({ method: 'poke', pokeCount: 3 });
    type('Your guess, in inches', '3');
    near(p.readings()[0]?.valueCm, 3);
    // Back to a number: a poke reading's method falls back to an estimate.
    click('A number');
    expect(p.readings()[0]?.method).toBe('estimated');
  });

  it('settles one reading and opens the next; Remove drops a stored one and closes a blank one', () => {
    const p = renderPanel();
    click('+ A measurement');
    type('Thickness in inches', '4');
    click('+ A measurement');
    const fields = screen.getAllByLabelText('Thickness in inches');
    expect(fields).toHaveLength(2);
    // The fresh editor is the second one; the first is the stored chip's.
    fireEvent.change(fields[1] as HTMLElement, { target: { value: '5' } });
    expect(p.readings()).toHaveLength(2);

    // A where per reading: the picker opens under the reading's own chip.
    expect(screen.queryByLabelText('Where on the lake')).toBeNull();
    fireEvent.click(
      screen.getAllByRole('button', { name: 'Choose on the lake' })[0] as HTMLElement,
    );
    expect(screen.getByLabelText('Where on the lake')).toBeInTheDocument();

    remove();
    expect(p.readings()).toHaveLength(1);
    click('+ A measurement');
    const blank = screen.getAllByRole('button', { name: 'Remove' }).at(-1) as HTMLElement;
    fireEvent.click(blank);
    expect(p.readings()).toHaveLength(1);
  });

  it('offers a place on the fresh editor, and a place chosen before the first digit rides it', () => {
    const p = renderPanel();
    click('+ A measurement');
    // The state the founder hit: nothing typed yet, and the place is already askable.
    expect(screen.getByText('Where did you measure?')).toBeInTheDocument();
    click('Choose on the lake');
    expect(screen.getByLabelText('Where on the lake')).toBeInTheDocument();
    expect(p.whereMode().label).toBe('New measurement');
    // It was drilled in one place, so the spot is asked for first and nobody's asked how much of the lake.
    const spot = screen.getByRole('button', { name: 'A point on the lake' });
    const part = screen.getByRole('button', { name: 'North end' });
    expect(spot.compareDocumentPosition(part)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    for (const amount of ['Mostly', 'Large areas', 'In patches'])
      expect(screen.queryByRole('button', { name: amount })).toBeNull();

    // A sector on the ring, before there is a chip to hold it: nothing is stored yet…
    act(() => p.whereMode().onChange({ sector: 'N' }));
    expect(p.readings()).toEqual([]);
    expect(p.whereMode().where).toEqual({ sector: 'N' });
    // …and the first digit carries it.
    type('Thickness in inches', '4');
    expect(p.readings()[0]?.where).toEqual({ sector: 'N' });
    // The banner names the measurement by its figure once it has one.
    expect(p.whereMode().label).toBe('4″ measurement');

    // A click on the water places the point for this reading, in place of the part.
    const coord = { lat: 43.9, lng: -72.1 };
    act(() => p.whereMode().onChange(markSpot(p.whereMode().where, coord, null)));
    expect(p.readings()[0]?.where).toEqual({ point: { coord, radiusMeters: 75 } });
    act(() => p.whereMode().onChange({ sector: 'N' }));

    // Done closes the question and leaves the mode; the chip names what was picked.
    click('Done');
    expect(p.mode()).toBeNull();
    expect(screen.queryByLabelText('Where on the lake')).toBeNull();
    expect(screen.getByRole('button', { name: 'North end' })).toBeInTheDocument();
  });

  it('keeps one where question open, moves it between readings, and closes it with its reading', () => {
    const p = renderPanel();
    click('+ A measurement');
    type('Thickness in inches', '4');
    click('+ A measurement');
    fireEvent.change(screen.getAllByLabelText('Thickness in inches')[1] as HTMLElement, {
      target: { value: '5' },
    });

    const choose = () => screen.getAllByRole('button', { name: 'Choose on the lake' });
    fireEvent.click(choose()[0] as HTMLElement);
    expect(p.whereMode().label).toBe('4″ measurement');
    // The second reading's chip moves the question — and the mode — to it.
    expect(choose()).toHaveLength(1);
    fireEvent.click(choose()[0] as HTMLElement);
    expect(screen.getAllByLabelText('Where on the lake')).toHaveLength(1);
    expect(p.whereMode().label).toBe('5″ measurement');
    act(() => p.whereMode().onChange({ sector: 'S' }));
    expect(p.readings().map((r) => r.where)).toEqual([undefined, { sector: 'S' }]);

    // The instrument's Done closes the block that armed it.
    p.exit();
    expect(screen.queryByLabelText('Where on the lake')).toBeNull();
    expect(p.mode()).toBeNull();

    // Removing a reading with its question open closes the question and the mode.
    fireEvent.click(choose()[0] as HTMLElement);
    expect(p.whereMode().label).toBe('4″ measurement');
    remove();
    expect(p.readings()).toHaveLength(1);
    expect(screen.queryByLabelText('Where on the lake')).toBeNull();
    expect(p.mode()).toBeNull();
  });

  it('closes a blank editor’s question with it, and a new measurement starts with no place', () => {
    const p = renderPanel();
    click('+ A measurement');
    click('Choose on the lake');
    act(() => p.whereMode().onChange({ sector: 'E' }));
    remove();
    expect(p.mode()).toBeNull();
    click('+ A measurement');
    expect(screen.queryByLabelText('Where on the lake')).toBeNull();
    type('Thickness in inches', '3');
    expect(p.readings()[0]?.where).toBeUndefined();
  });

  it('on a phone, opens the map for a point only when asked', () => {
    const p = renderPanel({ instrument: false });
    click('+ A measurement');
    click('Choose on the lake');
    expect(screen.getByLabelText('Where on the lake')).toBeInTheDocument();
    expect(p.mode()).toBeNull();
    // The chips still answer without the map.
    click('North end');
    type('Thickness in inches', '2');
    expect(p.readings()[0]?.where).toEqual({ sector: 'N' });
    click('A point on the lake');
    expect(p.whereMode().where).toEqual({ sector: 'N' });
    expect(p.whereMode().question).toBe('Where did you measure?');
  });

  it('names a place it cannot put in words by what it is', () => {
    const p = renderPanel();
    click('+ A measurement');
    type('Thickness in inches', '4');
    click('Choose on the lake');
    // An unnamed point on the water…
    act(() => p.whereMode().onChange(markSpot(undefined, { lat: 43.9, lng: -72.1 }, null)));
    click('Done');
    click('A point on the lake');
    // …and a bay this sheet has no name for: a part of the lake, never the whole of it.
    act(() => p.whereMode().onChange({ subAreaId: 'gone' }));
    click('Done');
    expect(screen.getByRole('button', { name: 'Somewhere on the lake' })).toBeInTheDocument();
  });

  it('names a reading by its figure, never by the skater’s word', () => {
    expect(readingLabel({ method: 'measured' })).toBe('New measurement');
    expect(readingLabel({ method: 'measured', valueCm: inchesToCm(4.5), supportable: true })).toBe(
      '4.5″ measurement',
    );
    expect(readingLabel({ method: 'estimated', minCm: inchesToCm(4), maxCm: inchesToCm(6) })).toBe(
      '4–6″ measurement',
    );
    expect(readingLabel({ method: 'estimated', minCm: inchesToCm(4) })).toBe('4″+ measurement');
    expect(readingLabel({ method: 'poke', pokeCount: 3 })).toBe('3 pokes measurement');
    // Unless the word is all there is.
    expect(readingLabel({ method: 'estimated', supportable: true })).toBe('Spot that held');
    expect(readingLabel({ method: 'estimated', supportable: false })).toBe('Spot that didn’t hold');
  });

  it('asks a quick band whether it held them, takes it back, and keeps it when the band is corrected', () => {
    const p = renderPanel();
    const [thin, next] = THICKNESS_BANDS;
    expect(screen.queryByRole('group', { name: 'Did it hold you?' })).toBeNull();
    click(THICKNESS_BAND_LABELS.us[thin]);
    expect(p.chips()[0]?.value.supportable).toBeUndefined();
    click("Didn't hold me");
    expect(p.chips()[0]?.value.supportable).toBe(false);
    click(THICKNESS_BAND_LABELS.us[next]);
    expect(p.chips().map((c) => c.key)).toEqual([thicknessBandKey(next)]);
    expect(p.chips()[0]?.value.supportable).toBe(false);
    click("Didn't hold me");
    expect(p.chips()[0]?.value.supportable).toBeUndefined();
    // With no word given, a corrected band has none either.
    click(THICKNESS_BAND_LABELS.us[thin]);
    expect(p.chips()[0]?.value.supportable).toBeUndefined();
  });

  it('adds a spot with no number: whether it held, and where', () => {
    const p = renderPanel();
    click(ADD_SPOT);
    expect(p.readings()).toEqual([]);
    expect(screen.queryByLabelText('Thickness in inches')).toBeNull();
    expect(screen.getByText(SPOT_PLACE_HINT)).toBeInTheDocument();
    click('Choose on the lake');
    expect(p.whereMode().label).toBe('New spot');
    act(() => p.whereMode().onChange({ sector: 'N' }));
    expect(p.readings()).toEqual([]);
    click("Didn't hold me");
    expect(p.readings()).toEqual([
      { method: 'estimated', supportable: false, where: { sector: 'N' } },
    ]);
    expect(p.whereMode().label).toBe('Spot that didn’t hold');
    expect(screen.queryByText(SPOT_PLACE_HINT)).toBeNull();
    // The word is all this one is, so it can be changed and not emptied.
    click("Didn't hold me");
    expect(p.readings()[0]?.supportable).toBe(false);
    click('Held me');
    expect(p.readings()[0]?.supportable).toBe(true);
    remove();
    expect(p.readings()).toEqual([]);
  });

  it('turns an open blank editor from a measurement to a spot, and takes a number for a spot later', () => {
    const p = renderPanel();
    click('+ A measurement');
    click(ADD_SPOT);
    click(ADD_SPOT);
    expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(1);
    click("Didn't hold me");
    click('A number');
    type('Thickness in inches', '1.5');
    expect(p.readings()).toHaveLength(1);
    expect(p.readings()[0]).toMatchObject({ method: 'measured', supportable: false });
    near(p.readings()[0]?.valueCm, 1.5);
  });

  it('forgets a number that is cleared again, and keeps the place for the next one', () => {
    const p = renderPanel();
    click('+ A measurement');
    type('Thickness in inches', '4');
    click('Choose on the lake');
    act(() => p.whereMode().onChange({ sector: 'N' }));
    type('Thickness in inches', '');
    expect(p.readings()).toEqual([]);
    type('Thickness in inches', '1.5');
    expect(p.readings()).toHaveLength(1);
    near(p.readings()[0]?.valueCm, 1.5);
    expect(p.readings()[0]?.where).toEqual({ sector: 'N' });
  });

  it('opens a stored figure to the hundredth, so a quarter inch survives an edit', () => {
    const note = 'By the dock';
    const p = renderPanel({
      start: [
        { method: 'measured', valueCm: inchesToCm(1.25), note },
        { method: 'measured', minCm: inchesToCm(1.96), maxCm: inchesToCm(2.75) },
      ],
    });
    expect(screen.getByLabelText('Thickness in inches')).toHaveValue('1.25');
    expect(screen.getByLabelText('At least, in inches')).toHaveValue('1.96');
    expect(screen.getByLabelText('At most, in inches')).toHaveValue('2.75');
    // Changing something else rebuilds the reading from what is on screen, and loses nothing.
    fireEvent.click(screen.getAllByRole('button', { name: 'Held me' })[0] as HTMLElement);
    near(p.readings()[0]?.valueCm, 1.25);
    expect(p.readings()[0]).toMatchObject({ supportable: true, note });
  });

  it('reopens a spot with no number as one', () => {
    renderPanel({ start: [{ method: 'estimated', supportable: false, where: { sector: 'N' } }] });
    expect(screen.getByRole('button', { name: 'No number' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText('Where was that?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'North end' })).toBeInTheDocument();
  });

  it('asks where that was, not where they measured, once there was nothing they measured', () => {
    renderPanel();
    const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    click('+ A measurement');
    expect(screen.getByText('Where did you measure?')).toBeInTheDocument();
    click(SPOT_MODE);
    expect(screen.getByText('Where was that?')).toBeInTheDocument();
    click('A number');
    expect(screen.getByText('Where did you measure?')).toBeInTheDocument();
    click('told by someone else');
    expect(screen.getByText('Where was that?')).toBeInTheDocument();
    // With a number typed and then left behind, still.
    fireEvent.change(screen.getByLabelText('Thickness in inches'), { target: { value: '2' } });
    click(SPOT_MODE);
    expect(screen.getByText('Where was that?')).toBeInTheDocument();
  });

  it('closes a blank editor on Didn’t check', () => {
    const p = renderPanel();
    click('+ A measurement');
    click("Didn't check");
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    expect(p.readings()).toEqual([]);
  });
});

it('doesn’t ask somebody who looked from shore whether they were on it', () => {
  const thin = sheetReducer(emptySheet(NOW, 'wb1'), {
    type: 'select',
    field: 'thickness',
    key: 't',
    value: { method: 'estimated', valueCm: 2.54 },
  });
  const from = (value: 'on_ice' | 'shore') =>
    sheetReducer(thin, { type: 'select', field: 'observedFrom', key: value, value });
  const asked = () =>
    within(screen.getByRole('group', { name: 'How far did you go?' }))
      .getAllByRole('button')
      .map((b) => b.textContent);
  const { unmount } = renderPanel({ kept: from('on_ice') });
  expect(asked()).toEqual([
    'Checked from shore',
    'Stepped on it',
    'Stayed near shore',
    'Skated it',
  ]);
  unmount();
  renderPanel({ kept: from('shore') });
  expect(asked()).toEqual(['Checked from shore', 'Stayed near shore']);
});

describe('ThicknessPanel: a thickness as people type it', () => {
  it('reads a fraction into the number, says which, and keeps it through a redraw', () => {
    const p = renderPanel();
    click('+ A measurement');
    type('Thickness in inches', '3 1/2');
    near(p.readings()[0]?.valueCm, 3.5);
    expect(screen.getByText('That’s 3 1/2″.')).toBeInTheDocument();
    // Settled into the list, as a draft picked up again and a report being edited both open it.
    click('+ A measurement');
    expect(screen.getAllByLabelText('Thickness in inches')[0]).toHaveValue('3 1/2');
    near(p.readings()[0]?.valueCm, 3.5);
  });

  it('says nothing back for a plain number', () => {
    renderPanel();
    click('+ A measurement');
    type('Thickness in inches', '3.5');
    expect(screen.queryByText(/That’s/)).toBeNull();
  });

  it('reads both ends of a range and the guess beside the pokes', () => {
    const p = renderPanel();
    click('+ A measurement');
    click('A range');
    type('At least, in inches', '2½');
    type('At most, in inches', '3-3/4"');
    near(p.readings()[0]?.minCm, 2.5);
    near(p.readings()[0]?.maxCm, 3.75);
    click('Pokes');
    type('Pokes to go through', '4');
    type('Your guess, in inches', '3/4');
    near(p.readings()[0]?.valueCm, 0.75);
    expect(p.readings()[0]?.pokeCount).toBe(4);
  });

  it('takes centimeters as centimeters', () => {
    const p = renderPanel();
    click('+ A measurement');
    type('Thickness in inches', '9 cm');
    expect(p.readings()[0]?.valueCm).toBe(9);
    expect(p.asTyped()).toEqual([{ unit: 'cm', low: '9' }]);
    // Said back as everyone reading in inches will see it.
    expect(screen.getByText('That’s 3.5″.')).toBeInTheDocument();
  });

  it('asks in centimeters and reads what is typed as centimeters, for somebody who reads in them', () => {
    const p = renderPanel({ units: 'metric' });
    for (const band of THICKNESS_BANDS)
      expect(
        screen.getByRole('button', { name: THICKNESS_BAND_LABELS.metric[band] }),
      ).toBeInTheDocument();
    click('+ A measurement');
    expect(screen.queryByLabelText('Thickness in inches')).toBeNull();
    type('Thickness in centimeters', '8');
    expect(p.readings()).toEqual([{ method: 'measured', valueCm: 8 }]);
    expect(p.asTyped()).toEqual([{ unit: 'cm', low: '8' }]);
    click('A range');
    type('At least, in centimeters', '4.5');
    type('At most, in centimeters', '6');
    expect(p.readings()).toEqual([{ method: 'measured', minCm: 4.5, maxCm: 6 }]);
    expect(p.asTyped()).toEqual([{ unit: 'cm', low: '4.5', high: '6' }]);
  });

  it('lights the same quick range whichever units it was tapped in', () => {
    const p = renderPanel({ units: 'metric' });
    click(THICKNESS_BAND_LABELS.metric.under_2);
    const inUs = renderPanel();
    click(THICKNESS_BAND_LABELS.us.under_2);
    expect(p.chips()[0]?.value).toEqual(inUs.chips()[0]?.value);
  });

  it('never leaves half a fraction stored, and speaks up only once they leave the box', () => {
    const p = renderPanel();
    click('+ A measurement');
    type('Thickness in inches', '3');
    near(p.readings()[0]?.valueCm, 3);
    type('Thickness in inches', '3 1/');
    expect(p.readings()).toEqual([]);
    expect(screen.queryByText(/^We couldn’t read that/)).toBeNull();
    fireEvent.blur(screen.getByLabelText('Thickness in inches'));
    expect(screen.getByRole('status')).toHaveTextContent(unreadThicknessWords(true));
    expect(screen.getByLabelText('Thickness in inches')).toBeInvalid();
    type('Thickness in inches', '3 1/2');
    expect(screen.queryByText(/^We couldn’t read that/)).toBeNull();
    near(p.readings()[0]?.valueCm, 3.5);
  });

  it('keeps the text and the place of one it can’t read, rather than opening another over it', () => {
    const p = renderPanel();
    click('+ A measurement');
    click('Choose on the lake');
    act(() => p.whereMode().onChange({ sector: 'N' }));
    p.exit();
    type('Thickness in inches', 'about 3');
    click('+ A measurement');
    click(ADD_SPOT);
    expect(screen.getByLabelText('Thickness in inches')).toHaveValue('about 3');
    expect(screen.getByLabelText('Thickness in inches')).toHaveFocus();
    // Why there's no second one, for as long as that's so.
    expect(screen.getByText(FIRST_THIS_ONE)).toBeInTheDocument();
    type('Thickness in inches', '3 1/4');
    expect(screen.queryByText(FIRST_THIS_ONE)).toBeNull();
    near(p.readings()[0]?.valueCm, 3.25);
    expect(p.readings()[0]?.where).toEqual({ sector: 'N' });
  });

  it('does not round what is stored when something else about it is changed', () => {
    const valueCm = inchesToCm(3.0625);
    const p = renderPanel({ start: [{ method: 'measured', valueCm }] });
    click('Held me');
    expect(p.readings()[0]).toEqual({ method: 'measured', valueCm, supportable: true });
  });

  it('reads a range typed in the one box, says so, and reopens it as the range it is', () => {
    const p = renderPanel();
    click('+ A measurement');
    click('Choose on the lake');
    act(() => p.whereMode().onChange({ sector: 'S' }));
    p.exit();
    type('Thickness in inches', '3-4"');
    expect(p.readings()).toEqual([
      {
        method: 'measured',
        minCm: inchesToCm(3),
        maxCm: inchesToCm(4),
        where: { sector: 'S' },
      },
    ]);
    expect(screen.getByRole('status')).toHaveTextContent('That’s 3 to 4″.');
    fireEvent.blur(screen.getByLabelText('Thickness in inches'));
    expect(screen.getByLabelText('Thickness in inches')).toBeValid();
    click('+ A measurement');
    expect(screen.getByLabelText('At least, in inches')).toHaveValue('3');
    expect(screen.getByLabelText('At most, in inches')).toHaveValue('4');
    expect(screen.getByRole('button', { name: 'South end' })).toBeInTheDocument();
  });

  it('reads a floor, and takes a number typed over it as the number', () => {
    const p = renderPanel();
    click('+ A measurement');
    type('Thickness in inches', 'at least 4');
    expect(p.readings()).toEqual([{ method: 'measured', minCm: inchesToCm(4) }]);
    expect(screen.getByText('That’s at least 4″.')).toBeInTheDocument();
    type('Thickness in inches', '4');
    expect(p.readings()).toEqual([{ method: 'measured', valueCm: inchesToCm(4) }]);
  });

  it('flags a range the wrong way round, and stores none of it', () => {
    const p = renderPanel();
    click('+ A measurement');
    type('Thickness in inches', '4-3');
    fireEvent.blur(screen.getByLabelText('Thickness in inches'));
    expect(p.readings()).toEqual([]);
    expect(screen.getByRole('status')).toHaveTextContent('put the smaller number first');
    expect(screen.getByLabelText('Thickness in inches')).toBeInvalid();
  });

  it('takes a typed range along to the two boxes and back, and to the guess beside the pokes', () => {
    const p = renderPanel();
    click('+ A measurement');
    type('Thickness in inches', '3 1/2 - 4');
    click('A range');
    expect(screen.getByLabelText('At least, in inches')).toHaveValue('3 1/2');
    expect(screen.getByLabelText('At most, in inches')).toHaveValue('4');
    type('At most, in inches', '5');
    click('A number');
    expect(screen.getByLabelText('Thickness in inches')).toHaveValue('3 1/2–5');
    near(p.readings()[0]?.maxCm, 5);
    click('A range');
    type('At most, in inches', '');
    click('Pokes');
    expect(screen.getByLabelText('Your guess, in inches')).toHaveValue('3 1/2+');
    type('Pokes to go through', '4');
    expect(p.readings()).toEqual([{ method: 'poke', pokeCount: 4, minCm: inchesToCm(3.5) }]);
    type('Your guess, in inches', '');
    expect(p.readings()).toEqual([{ method: 'poke', pokeCount: 4 }]);
    // With no range typed, the two boxes open empty, as they always did.
    type('Your guess, in inches', '3');
    click('A range');
    type('At least, in inches', '');
    type('At most, in inches', '6');
    click('A number');
    expect(screen.getByLabelText('Thickness in inches')).toHaveValue('0–6');
  });

  it('keeps an end it can’t read as text across the switch, and brings back nothing replaced', () => {
    const p = renderPanel();
    click('+ A measurement');
    click('A range');
    type('At least, in inches', '3-4');
    type('At most, in inches', '5');
    click('A number');
    expect(screen.getByLabelText('Thickness in inches')).toHaveValue('3-4–5');
    expect(p.readings()).toEqual([]);
    type('Thickness in inches', '3-4');
    click('A range');
    click('A number');
    type('Thickness in inches', '6');
    click('A range');
    expect(screen.getByLabelText('At least, in inches')).toHaveValue('');
    expect(screen.getByLabelText('At most, in inches')).toHaveValue('');
  });

  it('has a number to go back to when A range was opened and left empty, and not once it was used', () => {
    const p = renderPanel();
    click('+ A measurement');
    type('Thickness in inches', '4');
    click('A range');
    click('A number');
    expect(screen.getByLabelText('Thickness in inches')).toHaveValue('4');
    near(p.readings()[0]?.valueCm, 4);
    click('A range');
    type('At least, in inches', '3');
    type('At least, in inches', '');
    click('A number');
    expect(screen.getByLabelText('Thickness in inches')).toHaveValue('');
  });

  const method = (name: 'measured' | 'estimated') =>
    screen
      .getByRole('button', { name: THICKNESS_METHOD_LABELS[name] })
      .getAttribute('aria-pressed');

  it('keeps a measured number measured through Pokes and back, folded or kept in between', () => {
    for (const leave of [false, true]) {
      const p = renderPanel();
      click('+ A measurement');
      type('Thickness in inches', '4');
      click('Pokes');
      expect(p.readings()).toEqual([{ method: 'poke', valueCm: inchesToCm(4) }]);
      const now = leave ? p.reopen() : p;
      click('A number');
      expect(method('measured')).toBe('true');
      expect(now.readings()).toEqual([{ method: 'measured', valueCm: inchesToCm(4) }]);
      expect(now.typed()).toBeUndefined();
      now.unmount();
    }
  });

  it('keeps an estimate an estimate, and never calls a guess beside the pokes measured', () => {
    const p = renderPanel();
    click('+ A measurement');
    type('Thickness in inches', '4');
    click(THICKNESS_METHOD_LABELS.estimated);
    click('Pokes');
    click('A range');
    expect(method('estimated')).toBe('true');
    click(THICKNESS_METHOD_LABELS.measured);
    click('Pokes');
    type('Your guess, in inches', '5');
    click('A number');
    expect(method('estimated')).toBe('true');
    expect(p.readings()).toEqual([{ method: 'estimated', valueCm: inchesToCm(5) }]);
  });

  it('opens a stored poke test’s guess as an estimate, and one with no guess ready to measure', () => {
    const { unmount } = renderPanel({
      start: [{ method: 'poke', pokeCount: 4, valueCm: inchesToCm(3) }],
    });
    click('A number');
    expect(method('estimated')).toBe('true');
    unmount();
    renderPanel({ start: [{ method: 'poke', pokeCount: 4 }] });
    click('A number');
    expect(method('measured')).toBe('true');
  });

  it('asks for one number in each of a range’s boxes', () => {
    const p = renderPanel();
    click('+ A measurement');
    click('A range');
    type('At least, in inches', '3-4');
    fireEvent.blur(screen.getByLabelText('At least, in inches'));
    expect(screen.getByText(ONE_NUMBER_EACH)).toBeInTheDocument();
    expect(p.readings()).toEqual([]);
  });

  it('says a range runs backward once they’ve left it, holds it, and keeps it for a draft', () => {
    const p = renderPanel();
    click('+ A measurement');
    click('A range');
    const [low, high] = ['At least, in inches', 'At most, in inches'];
    type(low, '6 1/2');
    fireEvent.blur(screen.getByLabelText(low));
    expect(p.readings()).toMatchObject([{ minCm: inchesToCm(6.5) }]);
    type(high, '4.5');
    // Not while they're still in the box: it may be on its way to 45.
    expect(screen.queryByText(RANGE_BACKWARD)).toBeNull();
    expect(p.readings()).toEqual([]);
    fireEvent.blur(screen.getByLabelText(high));
    expect(screen.getByText(RANGE_BACKWARD)).toBeInTheDocument();
    for (const name of [low, high]) {
      expect(screen.getByLabelText(name)).toBeInvalid();
      expect(screen.getByLabelText(name)).toHaveAccessibleDescription(RANGE_BACKWARD);
    }

    const again = p.reopen();
    expect(screen.getByLabelText(low)).toHaveValue('6 1/2');
    expect(screen.getByLabelText(high)).toHaveValue('4.5');
    expect(screen.getByText(RANGE_BACKWARD)).toBeInTheDocument();
    type(high, '8');
    expect(screen.queryByText(RANGE_BACKWARD)).toBeNull();
    expect(screen.getByLabelText(low)).toBeValid();
    expect(again.readings()).toMatchObject([{ minCm: inchesToCm(6.5), maxCm: inchesToCm(8) }]);
    expect(again.typed()).toBeUndefined();
  });

  it('shows a stored guess that is a range beside its pokes, and does not round it', () => {
    const stored: ThicknessReadingInput = {
      method: 'poke',
      pokeCount: 5,
      minCm: inchesToCm(3.0625),
      maxCm: 10.16,
    };
    const p = renderPanel({ start: [stored] });
    expect(screen.getByLabelText('Your guess, in inches')).toHaveValue('3.06–4');
    click('Held me');
    expect(p.readings()).toEqual([{ ...stored, supportable: true }]);
    const floor = renderPanel({ start: [{ method: 'poke', pokeCount: 5, minCm: 10.16 }] });
    fireEvent.click(screen.getAllByRole('button', { name: 'Held me' }).at(-1) as HTMLElement);
    expect(floor.readings()[0]).toMatchObject({ minCm: 10.16, supportable: true });
    expect(floor.readings()[0]?.maxCm).toBeUndefined();
  });
});

describe('ThicknessPanel: text it can’t read, through a draft', () => {
  const box = () => screen.getByLabelText('Thickness in inches');

  it.each(['11/2', '3 or so', '4-3'])(
    'has “%s” back in the box, flagged, and stores no reading',
    (text) => {
      const p = renderPanel();
      click('+ A measurement');
      click(THICKNESS_METHOD_LABELS.estimated);
      click('Choose on the lake');
      act(() => p.whereMode().onChange({ sector: 'N' }));
      p.exit();
      type('Thickness in inches', text);
      const again = p.reopen();
      expect(box()).toHaveValue(text);
      expect(box()).toBeInvalid();
      expect(screen.getByRole('status')).toHaveTextContent(unreadThicknessWords(true));
      expect(again.readings()).toEqual([]);
      expect(screen.getByRole('button', { name: "Didn't check" })).toHaveAttribute(
        'aria-pressed',
        'false',
      );
      type('Thickness in inches', '3 1/2');
      expect(again.readings()).toEqual([
        { method: 'estimated', valueCm: inchesToCm(3.5), where: { sector: 'N' } },
      ]);
      expect(again.typed()).toBeUndefined();
    },
  );

  it('keeps a place chosen after the text', () => {
    const p = renderPanel();
    click('+ A measurement');
    type('Thickness in inches', '3 or so');
    click('Choose on the lake');
    act(() => p.whereMode().onChange({ sector: 'S' }));
    const again = p.reopen();
    expect(screen.getByRole('button', { name: 'South end' })).toBeInTheDocument();
    click('South end');
    act(() => again.whereMode().onChange(undefined));
    expect(Object.values(again.typed() ?? {})[0]).not.toHaveProperty('where');
  });

  it('has both of a range’s boxes back, the one it could read and the one it couldn’t', () => {
    const p = renderPanel();
    click('+ A measurement');
    click('A range');
    type('At least, in inches', '3x');
    type('At most, in inches', '6');
    // Never half a range nobody typed.
    expect(p.readings()).toEqual([]);
    const again = p.reopen();
    expect(screen.getByLabelText('At least, in inches')).toHaveValue('3x');
    expect(screen.getByLabelText('At least, in inches')).toBeInvalid();
    expect(screen.getByLabelText('At most, in inches')).toHaveValue('6');
    expect(screen.getByLabelText('At most, in inches')).toBeValid();
    type('At least, in inches', '3');
    near(again.readings()[0]?.minCm, 3);
    near(again.readings()[0]?.maxCm, 6);
    expect(again.typed()).toBeUndefined();
  });

  it('has the guess beside the pokes back, with the count and the word it was given', () => {
    const p = renderPanel();
    click('+ A measurement');
    click('Pokes');
    type('Pokes to go through', '4');
    click('Held me');
    type('Your guess, in inches', '3 or so');
    const again = p.reopen();
    expect(screen.getByRole('button', { name: 'Pokes' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Your guess, in inches')).toHaveValue('3 or so');
    expect(screen.getByLabelText('Your guess, in inches')).toBeInvalid();
    expect(screen.getByLabelText('Pokes to go through')).toHaveValue('4');
    expect(again.readings()).toEqual([{ method: 'poke', pokeCount: 4, supportable: true }]);
    type('Your guess, in inches', '3');
    near(again.readings()[0]?.valueCm, 3);
    expect(again.readings()[0]?.pokeCount).toBe(4);
  });

  it('has a guess back as a poke when the word is all the report has of it', () => {
    const p = renderPanel();
    click('+ A measurement');
    click('Pokes');
    click('Held me');
    type('Your guess, in inches', '3 or so');
    expect(p.readings()).toEqual([{ method: 'estimated', supportable: true }]);
    p.reopen();
    expect(screen.getByLabelText('Your guess, in inches')).toHaveValue('3 or so');
  });

  const WAITS = /^The 4″ you typed isn’t on your report now/;

  it('has a number behind an empty range back, off the report and out of Post’s way', () => {
    const p = renderPanel();
    click('+ A measurement');
    type('Thickness in inches', '4');
    click('A range');
    expect(screen.getByText(WAITS)).toBeInTheDocument();
    const again = p.reopen();
    expect(screen.getByRole('button', { name: "Didn't check" })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(screen.getByLabelText('At least, in inches')).toHaveValue('');
    expect(screen.getByText(WAITS)).toBeInTheDocument();
    expect(again.readings()).toEqual([]);
    expect(hasUnreadThickness(again.sheet())).toBe(false);
    click('A number');
    expect(box()).toHaveValue('4');
    expect(again.readings()).toEqual([{ method: 'measured', valueCm: inchesToCm(4) }]);
    expect(again.typed()).toBeUndefined();
    expect(screen.queryByText(WAITS)).toBeNull();
  });

  it('lets go of the waiting number once the range is typed', () => {
    const p = renderPanel();
    click('+ A measurement');
    type('Thickness in inches', '4');
    click('A range');
    type('At least, in inches', '3');
    expect(p.typed()).toBeUndefined();
    expect(screen.queryByText(WAITS)).toBeNull();
  });

  it('has the number behind No number and the count behind a figure back too', () => {
    const p = renderPanel();
    click('+ A measurement');
    type('Thickness in inches', '4');
    click(SPOT_MODE);
    click('Held me');
    const again = p.reopen();
    expect(screen.getByText(WAITS)).toBeInTheDocument();
    expect(again.readings()).toEqual([{ method: 'estimated', supportable: true }]);
    click('Pokes');
    type('Pokes to go through', '6');
    click('A number');
    const third = again.reopen();
    expect(third.readings()).toEqual([
      { method: 'measured', valueCm: inchesToCm(4), supportable: true },
    ]);
    click('Pokes');
    expect(screen.getByLabelText('Pokes to go through')).toHaveValue('6');
  });

  it('says text nobody could read is still there behind No number', () => {
    const p = renderPanel();
    click('+ A measurement');
    type('Thickness in inches', 'abt 4');
    click(SPOT_MODE);
    const said = 'The “abt 4” you typed isn’t on your report now. It’s still here if you go back.';
    expect(screen.getByText(said)).toBeInTheDocument();
    p.reopen();
    expect(screen.getByText(said)).toBeInTheDocument();
    click('A number');
    expect(screen.queryByText(said)).toBeNull();
    expect(box()).toHaveValue('abt 4');
  });

  it('takes the waiting number along when the other button reopens the editor', () => {
    const p = renderPanel();
    click('+ A measurement');
    type('Thickness in inches', '4');
    click('A range');
    click(ADD_SPOT);
    expect(p.readings()).toEqual([]);
    expect(screen.getByText(WAITS)).toBeInTheDocument();
    click('+ A measurement');
    expect(box()).toHaveValue('4');
    expect(p.readings()).toEqual([{ method: 'measured', valueCm: inchesToCm(4) }]);
  });

  it('lets go of the text with its reading, and on Didn’t check', () => {
    const p = renderPanel({ start: [{ method: 'measured', valueCm: inchesToCm(4) }] });
    type('Thickness in inches', '4ish');
    expect(p.typed()).toHaveProperty('reading:1');
    remove();
    expect(p.typed()).toBeUndefined();
    click('+ A measurement');
    type('Thickness in inches', '4ish');
    click("Didn't check");
    expect(p.typed()).toBeUndefined();
    expect(p.readings()).toEqual([]);
  });

  it('says there’s one to fix on the folded line, and not while it’s being typed', () => {
    renderPanel();
    click('+ A measurement');
    type('Thickness in inches', '3 1/');
    expect(screen.queryByText('One to fix')).toBeNull();
    click(/^Thickness/);
    expect(screen.getByText('One to fix')).toBeInTheDocument();
  });
});

describe('a figure somebody else gave them (D539)', () => {
  const TOLD = THICKNESS_METHOD_LABELS.told;
  const chip = (name: string) => screen.getByRole('button', { name });

  it('is marked as theirs beside the number, and asks after them, not you', () => {
    const { readings } = renderPanel();
    fireEvent.click(chip('+ A measurement'));
    fireEvent.change(screen.getByLabelText('Thickness in inches'), { target: { value: '4' } });
    expect(chip('measured')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(chip(TOLD));
    expect(readings()).toEqual([{ method: 'told', valueCm: inchesToCm(4) }]);
    expect(screen.getByRole('group', { name: 'Did it hold them?' })).toBeInTheDocument();
    expect(screen.getByText('Where was that?')).toBeInTheDocument();
    fireEvent.click(chip("Didn't hold them"));
    expect(readings()).toEqual([{ method: 'told', valueCm: inchesToCm(4), supportable: false }]);
    // The number gone, the word is still theirs.
    fireEvent.click(chip('No number'));
    expect(readings()).toEqual([{ method: 'told', supportable: false }]);
    fireEvent.click(chip(TOLD));
    expect(readings()).toEqual([{ method: 'estimated', supportable: false }]);
    expect(chip("Didn't hold me")).toHaveAttribute('aria-pressed', 'true');
  });

  it('opens again as theirs in an edit', () => {
    renderPanel({ start: [{ method: 'told', supportable: true }] });
    expect(chip(TOLD)).toHaveAttribute('aria-pressed', 'true');
    expect(chip('Held them')).toHaveAttribute('aria-pressed', 'true');
  });

  it('is where a report somebody told them starts', () => {
    const { readings } = renderPanel({
      kept: sheetReducer(emptySheet(NOW, 'wb1'), {
        type: 'select',
        field: 'observedFrom',
        key: 'secondhand',
        value: 'secondhand',
      }),
    });
    fireEvent.click(chip('+ A measurement'));
    fireEvent.change(screen.getByLabelText('Thickness in inches'), { target: { value: '4' } });
    expect(readings()).toEqual([{ method: 'told', valueCm: inchesToCm(4) }]);
  });
});

describe('off the ice (D728)', () => {
  const chip = (name: string) => screen.queryByRole('button', { name });
  const saidFrom = (value: ObservedFrom, start: ThicknessReadingInput[] = []) =>
    renderPanel({
      start,
      kept: sheetReducer(emptySheet(NOW, 'wb1'), {
        type: 'select',
        field: 'observedFrom',
        key: value,
        value,
      }),
    });

  it('from shore it asks neither whether it held them nor whether it was all of where they tested', () => {
    saidFrom('shore');
    click(THICKNESS_BAND_LABELS.us['3_4']);
    expect(screen.queryByText(/Did it hold/)).toBeNull();
    expect(chip('Everywhere I tested')).toBeNull();
    expect(chip('At this spot')).toBeInTheDocument();
    expect(chip(ADD_SPOT)).toBeNull();
    click('+ A measurement');
    type('Thickness in inches', '4');
    expect(screen.queryByText(/Did it hold/)).toBeNull();
  });

  it('a figure somebody gave them can only have not held them, and was never measured by you', () => {
    const { readings } = saidFrom('secondhand');
    click('+ A measurement');
    expect(screen.getByText('Where was that?')).toBeInTheDocument();
    type('Thickness in inches', '4');
    // Pressed *measured*, it's still not theirs to have measured.
    click('measured');
    expect(screen.getByText('Where was that?')).toBeInTheDocument();
    expect(screen.queryByText('Where did you measure?')).toBeNull();
    expect(chip('Held them')).toBeNull();
    click("Didn't hold them");
    expect(readings()[0]?.supportable).toBe(false);
    expect(chip("+ A spot that didn't hold")).toBeInTheDocument();
  });

  it('what was said before keeps its number and nothing that it held, and a spot that only held isn’t there', () => {
    saidFrom('shore', [
      { method: 'measured', valueCm: inchesToCm(4), supportable: true },
      { method: 'estimated', supportable: true },
    ]);
    expect(screen.getByLabelText('Thickness in inches')).toHaveValue('4');
    expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(1);
    expect(screen.queryByText(/Did it hold/)).toBeNull();
  });
});

describe('a spot with its place and nothing else (D748)', () => {
  const from = (observedFrom: ObservedFrom) =>
    sheetReducer(emptySheet(NOW, 'wb1'), {
      type: 'select',
      field: 'observedFrom',
      key: observedFrom,
      value: observedFrom,
    });
  const SAID = { name: "Didn't hold them" };
  const unsaid = (p: ReturnType<typeof renderPanel>) => placedUnsaid(p.sheet());

  it('opens secondhand with the one answer given, which one press takes off and another gives back', () => {
    const p = renderPanel({ kept: from('secondhand') });
    click(addSpotWords('secondhand') as string);
    expect(screen.getByRole('button', SAID)).toHaveAttribute('aria-pressed', 'true');
    expect(p.readings()).toEqual([{ method: 'told', supportable: false }]);
    click(SAID.name);
    expect(p.readings()).toEqual([]);
    click(SAID.name);
    click('Choose on the lake');
    click('North end');
    expect(p.readings()).toEqual([{ method: 'told', supportable: false, where: { sector: 'N' } }]);
    click(SAID.name);
    expect(p.readings()).toEqual([]);
    expect(unsaid(p)).toBe('reading:1');
    expect(screen.getByText(spotUnsaidWords('secondhand'))).toBeInTheDocument();
  });

  it('is one spot however often the button is pressed, and the other button makes a measurement of it', () => {
    const p = renderPanel({ kept: from('secondhand') });
    const told = { method: 'told', supportable: false };
    click(addSpotWords('secondhand') as string);
    click(addSpotWords('secondhand') as string);
    expect(p.readings()).toEqual([told]);
    click('+ A measurement');
    expect(p.readings()).toEqual([]);
    expect(screen.getByRole('button', SAID)).toHaveAttribute('aria-pressed', 'false');
    type('Thickness in inches', '3');
    expect(p.readings()).toEqual([{ method: 'told', valueCm: inchesToCm(3) }]);
    // One that's been placed is a spot of its own.
    click(addSpotWords('secondhand') as string);
    fireEvent.click(
      screen.getAllByRole('button', { name: 'Choose on the lake' }).at(-1) as HTMLElement,
    );
    click('North end');
    click(addSpotWords('secondhand') as string);
    expect(p.readings()).toEqual([
      { method: 'told', valueCm: inchesToCm(3) },
      { ...told, where: { sector: 'N' } },
      told,
    ]);
  });

  it('has that answer given when a blank measurement is made the spot, with its place', () => {
    const p = renderPanel({ kept: from('secondhand') });
    const told = { method: 'told', supportable: false };
    click('+ A measurement');
    click(addSpotWords('secondhand') as string);
    expect(p.readings()).toEqual([told]);
    click('+ A measurement');
    click('Choose on the lake');
    click('North end');
    click(addSpotWords('secondhand') as string);
    expect(p.readings()).toEqual([{ ...told, where: { sector: 'N' } }]);
    expect(p.sheet().typedThickness).toBeUndefined();
    expect(unsaid(p)).toBeNull();
  });

  it('says what’s missing of an earlier one too, once its answer is taken off, and goes back to it', () => {
    const p = renderPanel({ kept: from('secondhand') });
    click(addSpotWords('secondhand') as string);
    click('Choose on the lake');
    click('North end');
    click('Done');
    click('+ A measurement');
    const [answer] = screen.getAllByRole('button', SAID);
    fireEvent.click(answer as HTMLElement);
    expect(thicknessHolds(p.sheet())).toBe(PLACED_UNSAID_POST);
    expect(screen.getByText(spotUnsaidWords('secondhand'))).toBeInTheDocument();
    expect(toFinish(document.body)).toBe(answer);
    fireEvent.click(answer as HTMLElement);
    expect(thicknessHolds(p.sheet())).toBeNull();
  });

  it('from shore keeps that it didn’t hold, which nobody there could say again', () => {
    const p = renderPanel({ kept: from('on_ice') });
    click(ADD_SPOT);
    click("Didn't hold me");
    act(() => p.dispatch(fromAction('shore')));
    click("Didn't hold me");
    expect(p.readings()).toEqual([{ method: 'estimated', supportable: false }]);
  });

  it('goes back to what’s missing, and not to the place that’s been given', () => {
    const p = renderPanel({ kept: from('on_ice') });
    click(ADD_SPOT);
    click('Choose on the lake');
    click('North end');
    act(() => p.dispatch(fromAction('shore')));
    expect(toFinish(document.body)).toBe(screen.getByRole('button', { name: 'A number' }));
  });

  it('gives no answer for somebody who was on the ice, and says it’s still to come once it’s placed', () => {
    const p = renderPanel({ kept: from('on_ice') });
    click(ADD_SPOT);
    for (const name of ['Held me', "Didn't hold me"])
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText(SPOT_PLACE_HINT)).toBeInTheDocument();
    click('Choose on the lake');
    click('North end');
    expect(screen.queryByText(SPOT_PLACE_HINT)).toBeNull();
    expect(screen.getByText(spotUnsaidWords('on_ice'))).toBeInTheDocument();
    expect(unsaid(p)).toBe('reading:1');
    click('Held me');
    expect(unsaid(p)).toBeNull();
    expect(screen.queryByText(spotUnsaidWords('on_ice'))).toBeNull();
    // The chosen one still stays until the other is chosen, where there is another.
    click('Held me');
    expect(p.readings()).toEqual([
      { method: 'estimated', supportable: true, where: { sector: 'N' } },
    ]);
  });

  it('opens again from a draft as the spot it was', () => {
    const p = renderPanel({ kept: from('on_ice') });
    click(ADD_SPOT);
    click('Choose on the lake');
    click('North end');
    const again = p.reopen();
    expect(screen.getByRole('button', { name: SPOT_MODE })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'North end' })).toBeInTheDocument();
    click("Didn't hold me");
    expect(again.readings()).toEqual([
      { method: 'estimated', supportable: false, where: { sector: 'N' } },
    ]);
    expect(again.sheet().typedThickness).toBeUndefined();
  });

  it('is finished before another is added, and Didn’t check leaves it be', () => {
    const p = renderPanel({ kept: from('on_ice') });
    click(ADD_SPOT);
    click(ADD_SPOT);
    expect(screen.queryByText(FINISH_THIS_ONE)).toBeNull();
    click('Choose on the lake');
    click('North end');
    click(ADD_SPOT);
    expect(screen.getByText(FINISH_THIS_ONE)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Held me' })).toHaveFocus();
    click("Didn't check");
    expect(unsaid(p)).toBe('reading:1');
    click('Held me');
    expect(screen.queryByText(FINISH_THIS_ONE)).toBeNull();
  });

  it('lets go of it with the place, and with Remove, which says where it was goes too', () => {
    const p = renderPanel({ kept: from('on_ice') });
    click(ADD_SPOT);
    click('Choose on the lake');
    click('North end');
    click('North end');
    expect(p.sheet().typedThickness).toBeUndefined();
    click('North end');
    click('Remove');
    expect(screen.getByText('This goes: where it was.')).toBeInTheDocument();
    click('Remove reading');
    expect(p.sheet().typedThickness).toBeUndefined();
    expect(unsaid(p)).toBeNull();
  });

  it('from shore asks for a number, since nobody there can say that it held', () => {
    const p = renderPanel({ kept: from('on_ice') });
    click(ADD_SPOT);
    click('Choose on the lake');
    click('North end');
    act(() => p.dispatch(fromAction('shore')));
    expect(screen.getByText(spotUnsaidWords('shore'))).toBeInTheDocument();
    expect(unsaid(p)).toBe('reading:1');
    click('A number');
    type('Thickness in inches', '3');
    expect(p.readings()).toEqual([
      { method: 'measured', valueCm: inchesToCm(3), where: { sector: 'N' } },
    ]);
  });

  const fromAction = (observedFrom: ObservedFrom) =>
    ({
      type: 'select',
      field: 'observedFrom',
      key: observedFrom,
      value: observedFrom,
    }) as const;

  /** Anything in the section somebody can press, or say of how they saw it, by name. */
  const PRESSES = [
    '+ A measurement',
    /^\+ A spot/,
    'A number',
    'A range',
    'Pokes',
    'No number',
    'Held me',
    'Held them',
    /^Didn't hold/,
    "Someone else's",
    'Choose on the lake',
    'North end',
    'Near shore',
    'Done',
    'Skip',
    "Didn't check",
    'type',
    'clear',
    'on_ice',
    'secondhand',
    'shore',
  ] as const;

  it('never ends with a place they gave for it neither sent nor said to be still to finish', () => {
    fc.assert(
      fc.property(
        fc.constantFrom<ObservedFrom>('on_ice', 'secondhand'),
        fc.array(fc.constantFrom(...PRESSES), { minLength: 1, maxLength: 14 }),
        (starts, presses) => {
          const p = renderPanel({ kept: from(starts) });
          try {
            /** Every spot with a place, once: with a reading, still waiting for one, or both while it's typed. */
            const placed = () => [
              ...new Set([
                ...p.chips().flatMap((c) => (c.value.where ? [c.key] : [])),
                ...Object.entries(p.sheet().typedThickness ?? {}).flatMap(([key, t]) =>
                  t.where ? [key] : [],
                ),
              ]),
            ];
            click(addSpotWords(starts) as string);
            click('Choose on the lake');
            click('North end');
            for (const press of presses) {
              const before = placed().length;
              const answering =
                typeof press === 'string' && /North end|Near shore|Skip/.test(press);
              if (press === 'on_ice' || press === 'secondhand' || press === 'shore')
                act(() => p.dispatch(fromAction(press)));
              else if (press === 'type' || press === 'clear') {
                const box = screen.queryAllByRole('textbox')[0];
                if (box) fireEvent.change(box, { target: { value: press === 'type' ? '3' : '' } });
              } else {
                const button = screen.queryAllByRole('button', { name: press }).at(-1);
                if (button) fireEvent.click(button);
              }
              // Only saying where takes a place back.
              if (!answering) expect(placed().length).toBeGreaterThanOrEqual(before);
              const waits = thicknessHolds(p.sheet()) !== null;
              for (const r of p.readings()) {
                if (r.where === undefined || readingFigure(r) !== null) continue;
                // One kept with nothing in it is refused at *Post* by name (`postRefusals`).
                expect(document.querySelector('[data-to-fix]')).not.toBeNull();
              }
              const unsent = Object.entries(p.sheet().typedThickness ?? {}).some(
                ([key, t]) => t.where && !p.chips().some((c) => c.key === key),
              );
              expect(unsent && !waits).toBe(false);
            }
          } finally {
            p.unmount();
          }
        },
      ),
      { numRuns: 60 },
    );
  });
});

describe('the same place as something said higher up', () => {
  it('is one press, and only its place', () => {
    const { readings } = renderPanel({
      start: [{ method: 'measured', valueCm: 10 }],
      kept: sheetReducer(emptySheet(NOW, 'wb1'), {
        type: 'select',
        field: 'iceTypes',
        key: 'black_ice',
        value: { type: 'black_ice', where: { sector: 'N', extent: 'patches' } },
      }),
    });
    click('Choose on the lake');
    expect(readings()[0]?.where).toBeUndefined();
    click('Same place as the black ice');
    expect(readings()[0]?.where).toEqual({ sector: 'N' });
  });
});

describe('the box a new measurement is typed in', () => {
  const pointer = (coarse: boolean) =>
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: coarse && query.includes('coarse'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  const frame = () =>
    act(async () => {
      await new Promise((done) => requestAnimationFrame(() => done(null)));
    });
  afterEach(() => vi.unstubAllGlobals());

  it('has the caret as it opens, so what’s typed next is the number', async () => {
    pointer(false);
    renderPanel();
    click('+ A measurement');
    await frame();
    expect(screen.getByLabelText('Thickness in inches')).toHaveFocus();
  });

  it('on a phone waits for a tap, with the keyboard down', async () => {
    pointer(true);
    renderPanel();
    click('+ A measurement');
    await frame();
    expect(screen.getByLabelText('Thickness in inches')).not.toHaveFocus();
  });
});

describe('where the readings were taken is said of the ones there were (D765)', () => {
  const EVERYWHERE = 'Everywhere I tested';
  const lit = () =>
    screen.getByRole('button', { name: EVERYWHERE }).getAttribute('aria-pressed') === 'true';
  const sent = (p: ReturnType<typeof renderPanel>) => toReportInput(p.sheet()).iceThickness?.scope;

  it.each([
    ['a range', () => click(THICKNESS_BAND_LABELS.us['3_4'])],
    [
      'a measurement',
      () => {
        click('+ A measurement');
        type('Thickness in inches', '3');
      },
    ],
    [
      'pokes',
      () => {
        click('+ A measurement');
        click('Pokes');
        type('Pokes to go through', '4');
      },
    ],
  ])('never of %s given after the last of them was removed', (_name, give) => {
    const p = renderPanel({ start: [{ method: 'measured', valueCm: inchesToCm(4) }] });
    click(EVERYWHERE);
    expect(sent(p)).toBe('everywhere_tested');
    remove();
    expect(p.scope()).toBeUndefined();
    give();
    expect(lit()).toBe(false);
    expect(sent(p)).toBeUndefined();
  });

  it('nor of one added again after the one being typed went', () => {
    const p = renderPanel();
    click('+ A measurement');
    click(EVERYWHERE);
    expect(lit()).toBe(true);
    type('Thickness in inches', '4');
    // Put right, it's the same one.
    type('Thickness in inches', '');
    expect(lit()).toBe(true);
    type('Thickness in inches', '5');
    expect(sent(p)).toBe('everywhere_tested');
    remove();
    click('+ A measurement');
    expect(lit()).toBe(false);
    type('Thickness in inches', '3');
    expect(sent(p)).toBeUndefined();
  });

  it('nor of the other kind, where the one it was said of had nothing in it', () => {
    const p = renderPanel();
    click(ADD_SPOT);
    click(EVERYWHERE);
    click('+ A measurement');
    expect(lit()).toBe(false);
    type('Thickness in inches', '3');
    expect(sent(p)).toBeUndefined();
  });

  it('stays while one of them is left, and with a draft opened again', () => {
    const start = [4, 5].map((inches) => ({
      method: 'measured' as const,
      valueCm: inchesToCm(inches),
    }));
    const p = renderPanel({ start });
    click(EVERYWHERE);
    remove();
    expect(lit()).toBe(true);
    const again = p.reopen();
    expect(lit()).toBe(true);
    remove();
    click(THICKNESS_BAND_LABELS.us['3_4']);
    expect(lit()).toBe(false);
    expect(sent(again)).toBeUndefined();
  });

  it('isn’t asked about one that’s kept back while they weren’t out there', () => {
    const p = renderPanel({ start: [{ method: 'estimated', supportable: true }] });
    expect(screen.getByRole('button', { name: 'At this spot' })).toBeInTheDocument();
    act(() =>
      p.dispatch({ type: 'select', field: 'observedFrom', key: 'secondhand', value: 'secondhand' }),
    );
    expect(screen.queryByRole('button', { name: 'At this spot' })).toBeNull();
    click(THICKNESS_BAND_LABELS.us['3_4']);
    expect(screen.getByRole('button', { name: 'At this spot' })).toBeInTheDocument();
  });
});

describe('a measurement with its place and no number (D766)', () => {
  const said = () => screen.queryByText(MEASUREMENT_UNSAID_WORDS) !== null;

  it('says in its card that it isn’t on the report, until there’s a number or something to put right', () => {
    const p = renderPanel({ instrument: false });
    click('+ A measurement');
    expect(said()).toBe(false);
    click('Choose on the lake');
    click('Middle');
    expect(placedUnsaid(p.sheet())).not.toBeNull();
    expect(said()).toBe(true);
    // What's in the box says for itself what's wrong with it.
    type('Thickness in inches', 'thin');
    expect(said()).toBe(false);
    type('Thickness in inches', '');
    expect(said()).toBe(true);
    click('Held me');
    expect(said()).toBe(false);
    click('Held me');
    type('Thickness in inches', '4');
    expect(said()).toBe(false);
  });

  it('says it of one that was already on the sheet too', () => {
    renderPanel({
      start: [{ method: 'measured', valueCm: inchesToCm(4), where: { sector: 'N' } }],
    });
    expect(said()).toBe(false);
    type('Thickness in inches', '');
    expect(said()).toBe(true);
  });
});
