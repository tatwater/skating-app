import {
  ACCESS_FINDINGS_NEED_PLACE,
  ACCESS_LINE_MAX_CHARS,
  ACCESS_LINE_NEEDS_PLACE,
  accessConditionFilings,
  emptySheet,
  GETTING_ON_NOTE_HINT,
  GETTING_ON_NOTE_KEPT_BACK,
  SHOW_PUT_IN_LABEL,
  SHOW_PUT_IN_OFF_LINE,
  SHOW_PUT_IN_OFF_NOTE,
  type SheetAction,
  type SheetReport,
  sheetReducer,
  showPutInExplainer,
  toReportInput,
} from '@skating/core';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakes, resetFakes } from '../testMocks';
import { AccessPanel } from './AccessPanel';
import {
  type ConsoleMode,
  ConsoleModeProvider,
  useConsoleMode,
  useMapQuestion,
} from './ConsoleMode';
import type { SheetBody } from './useSheetBody';

vi.mock('convex/react', async () => (await import('../testMocks')).convexReact);
beforeEach(resetFakes);

const NOW = Date.UTC(2026, 0, 10, 20);
const LAUNCH = { lat: 43.9, lng: -72.15 };

const body: SheetBody = {
  waterBodyId: 'wb1',
  name: 'Lake Morey',
  polygon: null,
  // No silhouette: the map needs a polygon, and the chip rows are what this test is about.
  silhouette: null,
  frame: null,
  bays: [],
  landmarks: [],
  putIns: [{ id: 'put-1', coord: LAUNCH, name: 'State launch', kind: 'putIn' }],
  parking: [{ id: 'lot-1', coord: { lat: 43.9, lng: -72.16 }, name: 'Town lot', kind: 'parking' }],
  hazards: [],
  recentCards: [],
  sunAt: () => null,
  timeZone: 'America/New_York',
};

/** The launches are offered inside the put-in question (A10-6): open it, as the author would. */
function openPutIn() {
  fireEvent.click(screen.getByRole('button', { name: 'Choose on the lake' }));
}

/**
 * The instrument's Done, which leaves the mode from outside the question; the mode it holds; and
 * the pin a chip is pointing at, as the instrument reads it.
 */
let lastMode: ConsoleMode | null = null;
const modeNow = () => lastMode;
function InstrumentDone() {
  const { exit, mode, highlightPinId } = useConsoleMode();
  lastMode = mode;
  return (
    <>
      <button type="button" onClick={exit}>
        Instrument done
      </button>
      <output data-testid="mode">{mode?.kind ?? 'none'}</output>
      <output data-testid="pointed">{highlightPinId ?? 'none'}</output>
    </>
  );
}

/** A place question of another section's, opened by its button. */
const ASKED: ConsoleMode = {
  kind: 'where',
  label: 'Glass',
  question: 'Where was the glass?',
  where: undefined,
  onChange: () => {},
};
function AnotherQuestion() {
  const [open, setOpen] = useState(false);
  useMapQuestion(open ? ASKED : null);
  return (
    <button type="button" onClick={() => setOpen(true)}>
      Ask something else
    </button>
  );
}

const pointed = () => screen.getByTestId('pointed').textContent;

/** Drive the real reducer, so the panel is asserted against the rules and not against a spy. */
function renderPanel(
  opts: {
    editing?: boolean;
    accessKept?: boolean;
    instrument?: boolean;
    body?: SheetBody;
    point?: typeof LAUNCH;
    report?: Partial<SheetReport>;
    keptLine?: string;
  } = {},
) {
  const dispatched: SheetAction[] = [];
  let latest: SheetReport | undefined;
  function Wrapper() {
    const [report, setReport] = useState<SheetReport>(() => ({
      id: 'r1',
      idempotencyKey: 'k1',
      sheet: opts.point
        ? sheetReducer(emptySheet(NOW, 'wb1'), {
            type: 'setScalar',
            key: 'point',
            value: opts.point,
          })
        : emptySheet(NOW, 'wb1'),
      photos: [],
      keptPhotoIds: [],
      bundleCandidateIds: [],
      unbundledHazardIds: [],
      ...opts.report,
    }));
    latest = report;
    return (
      <AccessPanel
        report={report}
        body={opts.body ?? body}
        dispatch={(action) => {
          dispatched.push(action);
          setReport((r) => ({ ...r, sheet: sheetReducer(r.sheet, action) }));
        }}
        setReport={(update) => setReport(update)}
        gaps={new Set()}
        editing={opts.editing ?? false}
        accessKept={opts.accessKept ?? false}
        keptLine={opts.keptLine}
        timeZone="America/New_York"
      />
    );
  }
  render(
    <ConsoleModeProvider instrument={opts.instrument ?? true}>
      <Wrapper />
      <InstrumentDone />
      <AnotherQuestion />
    </ConsoleModeProvider>,
  );
  return { dispatched, get: () => latest as SheetReport };
}

describe('the put-in (§7.1 / D198)', () => {
  it('choosing a launch stores its id and its coordinate as the report’s point', () => {
    const { get } = renderPanel();
    openPutIn();
    fireEvent.click(screen.getByRole('button', { name: 'State launch' }));
    expect(get().sheet.scalars.putInId).toBe('put-1');
    // The question closes on *Done* and the answer reads back on the chip that opened it.
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('button', { name: 'State launch' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(get().sheet.scalars.point).toEqual(LAUNCH);
  });

  it('says how many launches the list leaves out, and how to say you got on at one', () => {
    renderPanel({ body: { ...body, leftOut: 12 } });
    expect(screen.queryByText(/aren’t in this list/)).toBeNull();
    openPutIn();
    expect(
      screen.getByText(
        '12 more launches aren’t in this list. If you got on at one, choose “Somewhere else”, then its spot on the map.',
      ),
    ).toBeInTheDocument();
    // The words it sends them to are the chip's own.
    expect(screen.getByRole('button', { name: /^Somewhere else/ })).toBeInTheDocument();
  });

  it('says nothing of it where the list has them all', () => {
    renderPanel({ body: { ...body, leftOut: 0 } });
    openPutIn();
    expect(screen.queryByText(/in this list/)).toBeNull();
  });

  /**
   * The point *was* the launch's coordinate. Left behind when the launch is un-chosen it reads as
   * *Somewhere else · set* and posts as a nameless proposal for a launch the corpus already has.
   */
  it('leaving the mode from the instrument closes the question, so the block never outlives it', () => {
    renderPanel();
    openPutIn();
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
    // Escape is the sheet's (one per screen): the question stays.
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Instrument done' }));
    expect(screen.queryByRole('button', { name: 'Done' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Choose on the lake' })).toBeInTheDocument();
  });

  it('leaves the map while its section is folded, and stops asking for a click another question would get', () => {
    renderPanel();
    openPutIn();
    expect(screen.getByTestId('mode')).toHaveTextContent('putIn');
    const section = screen.getByRole('button', { name: /^Access/ });
    fireEvent.click(section);
    expect(screen.getByTestId('mode')).toHaveTextContent('none');
    fireEvent.click(section);
    expect(screen.getByTestId('mode')).toHaveTextContent('putIn');
    fireEvent.click(screen.getByRole('button', { name: 'Somewhere else' }));
    expect(screen.getByRole('button', { name: /^Click the shore/ })).toBeInTheDocument();
    // Another question of the sheet opens.
    fireEvent.click(screen.getByRole('button', { name: 'Ask something else' }));
    expect(screen.getByTestId('mode')).toHaveTextContent('where');
    expect(screen.queryByRole('button', { name: /^Click the shore/ })).toBeNull();
  });

  it('un-choosing the launch un-places the pin it placed', () => {
    const { get } = renderPanel();
    openPutIn();
    fireEvent.click(screen.getByRole('button', { name: 'State launch' }));
    fireEvent.click(screen.getByRole('button', { name: 'State launch' }));
    expect(get().sheet.scalars.putInId).toBeUndefined();
    expect(get().sheet.scalars.point).toBeUndefined();
  });
});

describe('the put-in on a phone, with no map beside the sheet (row 9)', () => {
  const many: SheetBody = {
    ...body,
    putIns: Array.from({ length: 6 }, (_, i) => ({
      id: `put-${i}`,
      coord: { lat: 43.9 + i / 100, lng: -72.15 },
      name: `Launch ${i}`,
      kind: 'putIn' as const,
    })),
  };

  it('names every launch, and opens no map by itself', () => {
    const { get } = renderPanel({ instrument: false, body: many });
    fireEvent.click(screen.getByRole('button', { name: 'Choose a launch' }));
    expect(screen.getByTestId('mode')).toHaveTextContent('none');
    // All six, not the desktop's four: the map that holds the rest isn't here.
    for (let i = 0; i < 6; i++) {
      expect(screen.getByRole('button', { name: `Launch ${i}` })).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole('button', { name: 'Launch 5' }));
    expect(get().sheet.scalars.putInId).toBe('put-5');
  });

  it('names a handful of a big lake’s, with the map before them and the rest behind More', () => {
    const big: SheetBody = {
      ...body,
      putIns: Array.from({ length: 40 }, (_, i) => ({
        id: `put-${i}`,
        coord: { lat: 43 + i / 100, lng: -72.15 },
        name: `Launch ${i}`,
        kind: 'putIn' as const,
      })),
    };
    const { get } = renderPanel({ instrument: false, body: big });
    fireEvent.click(screen.getByRole('button', { name: 'Choose a launch' }));
    const launches = () => screen.getAllByRole('button', { name: /^Launch \d/ });
    const names = () => launches().map((b) => b.textContent);
    expect(launches()).toHaveLength(6);
    const map = screen.getByRole('button', { name: 'Choose on the map' });
    expect(map.compareDocumentPosition(launches()[0] as HTMLElement)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    // Choosing one leaves every one of them where it was.
    const before = names();
    fireEvent.click(screen.getByRole('button', { name: 'Launch 4' }));
    expect(names()).toEqual(before);
    fireEvent.click(screen.getByRole('button', { name: /^More launches · 34/ }));
    expect(launches()).toHaveLength(18);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'launch 37' } });
    // What they've chosen is there whatever they look for.
    expect(names()).toEqual(['Launch 37', 'Launch 4']);
    fireEvent.click(screen.getByRole('button', { name: 'Launch 37' }));
    expect(get().sheet.scalars.putInId).toBe('put-37');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'nowhere' } });
    expect(names()).toEqual(['Launch 37']);
    expect(screen.getByText(/^No launch here by that name/)).toBeInTheDocument();
    // Asked again, it goes by what was chosen: that one and its neighbors.
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    fireEvent.click(screen.getByRole('button', { name: 'Launch 37' }));
    expect(names()[0]).toBe('Launch 37');
    expect(launches()).toHaveLength(6);
  });

  it('begins with the launches and lots of the bay the lake was found by', () => {
    const at = (kind: 'putIn' | 'parking', name: string, lat: number) => ({
      id: `${kind}-${name}`,
      coord: { lat, lng: -72.15 },
      name,
      kind,
    });
    // The mouth is further from the bay's middle than the cove next to it is.
    const along = (kind: 'putIn' | 'parking', word: string) => [
      at(kind, `${word} far`, 44.3),
      at(kind, `${word} cove`, 44.095),
      at(kind, `${word} mouth`, 43.992),
      at(kind, `${word} head`, 44.05),
    ];
    renderPanel({
      body: {
        ...body,
        bays: [
          {
            id: 'north',
            name: 'North Bay',
            bbox: { minLat: 43.99, maxLat: 44.09, minLng: -72.2, maxLng: -72.1 },
            polygon: {
              type: 'Polygon' as const,
              coordinates: [
                [
                  [-72.2, 43.99],
                  [-72.1, 43.99],
                  [-72.1, 44.09],
                  [-72.2, 44.09],
                  [-72.2, 43.99],
                ],
              ],
            },
          },
        ],
        bayId: 'north',
        putIns: along('putIn', 'Ramp'),
        parking: along('parking', 'Lot'),
      },
    });
    openPutIn();
    const said = (word: RegExp) =>
      screen.getAllByRole('button', { name: word }).map((b) => b.textContent);
    expect(said(/^Ramp/)).toEqual(['Ramp head', 'Ramp mouth', 'Ramp cove', 'Ramp far']);
    expect(said(/^Lot/)).toEqual(['Lot head', 'Lot mouth', 'Lot cove', 'Lot far']);
    // And both say so.
    expect(screen.getAllByText('Starts with the ones nearest North Bay')).toHaveLength(2);
  });

  it('lists the lots nearest where they got on, a handful at a time', () => {
    renderPanel({
      body: {
        ...body,
        parking: Array.from({ length: 73 }, (_, i) => ({
          id: `lot-${i}`,
          coord: { lat: LAUNCH.lat + (72 - i) / 100, lng: LAUNCH.lng },
          name: `Lot ${i}`,
          kind: 'parking' as const,
        })),
      },
      point: LAUNCH,
    });
    const lots = screen.getAllByRole('button', { name: /^Lot \d/ }).map((b) => b.textContent);
    expect(lots).toEqual(['Lot 72', 'Lot 71', 'Lot 70', 'Lot 69', 'Lot 68', 'Lot 67']);
    expect(screen.getByRole('button', { name: /^More parking · 67/ })).toBeInTheDocument();
    expect(
      screen.getByText('Starts with the ones nearest the spot you marked'),
    ).toBeInTheDocument();
  });

  it('asks on the map for a launch or a shore spot, showing what was said', () => {
    const { get } = renderPanel({ instrument: false, body: many });
    fireEvent.click(screen.getByRole('button', { name: 'Choose a launch' }));
    fireEvent.click(screen.getByRole('button', { name: 'Choose on the map' }));
    const first = modeNow();
    if (first?.kind !== 'putIn') throw new Error('expected the put-in question');
    expect(first.placed).toBeUndefined();
    act(() => first.onPickShore({ lat: 43.91, lng: -72.14 }));
    expect(get().sheet.scalars.point).toEqual({ lat: 43.91, lng: -72.14 });
    // Set, the chip opens the map on it: a stray tap never drops a spot already placed.
    fireEvent.click(screen.getByRole('button', { name: 'Somewhere else · set' }));
    expect(get().sheet.scalars.point).toEqual({ lat: 43.91, lng: -72.14 });
    const again = modeNow();
    expect(again?.placed).toEqual({ coord: { lat: 43.91, lng: -72.14 } });
    act(() => again?.onClear?.());
    expect(get().sheet.scalars.point).toBeUndefined();
  });

  it('two lots can be chosen on the map, by the names the chips have', () => {
    const lot = (id: string, lat: number, name: string) => ({
      id,
      coord: { lat, lng: -72.16 },
      name,
      kind: 'parking' as const,
    });
    const { get } = renderPanel({
      instrument: false,
      body: {
        ...body,
        parking: [
          lot('lot-1', 43.9, 'Alton Bay parking, south'),
          lot('lot-2', 43.95, 'Alton Bay parking, north'),
        ],
      },
    });
    expect(screen.getByRole('button', { name: 'Alton Bay parking, south' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Choose on the map' }));
    const mode = modeNow();
    if (mode?.kind !== 'lot') throw new Error('expected the lot question');
    act(() => mode.onPickPin('lot-2'));
    expect(get().sheet.scalars.parkingAreaId).toBe('lot-2');
  });

  it('one lot needs no map', () => {
    renderPanel({ instrument: false });
    expect(screen.queryByRole('button', { name: 'Choose on the map' })).toBeNull();
  });

  it('says what the put-in checkbox does without a hover', () => {
    renderPanel({ instrument: false, point: LAUNCH });
    expect(screen.getByText(showPutInExplainer(false))).toBeInTheDocument();
  });

  it('the laptop arms put-in mode by opening the question', () => {
    renderPanel();
    openPutIn();
    expect(screen.getByTestId('mode')).toHaveTextContent('putIn');
  });
});

describe('the conditions (§7.2 / D197)', () => {
  it('are offered only once a put-in or a lot is chosen', () => {
    renderPanel();
    expect(screen.getByText(/Pick your put-in or lot/)).toBeInTheDocument();
    openPutIn();
    fireEvent.click(screen.getByRole('button', { name: 'State launch' }));
    expect(screen.getByRole('button', { name: 'Plank needed' })).toBeInTheDocument();
  });

  it('are every chip a report may file, the three problems with them, and no praise (D743)', () => {
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Town lot' }));
    for (const label of ['Lot plowed', 'Not plowed', 'Lot full', 'Gate locked'])
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
    for (const label of ['Road closed', 'Private, no access', /easy/i])
      expect(screen.queryByRole('button', { name: label })).not.toBeInTheDocument();
  });

  it('pressing Lot plowed lets go of Not plowed, and the other way about (D743)', () => {
    const { get } = renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Town lot' }));
    const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    const on = () =>
      screen
        .getAllByRole('button', { pressed: true })
        .map((b) => b.textContent)
        .filter((name) => name !== 'Town lot');
    press('Snowed in');
    press('Not plowed');
    press('Lot plowed');
    expect(on()).toEqual(['Lot plowed', 'Snowed in']);
    press('Not plowed');
    expect(on()).toEqual(['Not plowed', 'Snowed in']);
    expect(accessConditionFilings(get().sheet).map((f) => f.reason)).toEqual([
      'snowed_in',
      'not_plowed',
    ]);
  });

  it('the line is there with a place chosen and nothing else, and says so if the place goes (D620)', () => {
    const { get } = renderPanel();
    expect(screen.queryByLabelText(/what you found at the launch/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Town lot' }));
    // The line has no chip: it is one of the things to find there in no list.
    expect(screen.queryByRole('button', { name: 'Worth knowing' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/what you found at the launch/i), {
      target: { value: 'Park on the left.' },
    });
    expect(accessConditionFilings(get().sheet)).toMatchObject([
      { parkingAreaId: 'lot-1', reason: 'other_condition', note: 'Park on the left.' },
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Town lot' }));
    expect(screen.getByText(ACCESS_LINE_NEEDS_PLACE)).toBeInTheDocument();
    // Picked again, it's as they left it.
    fireEvent.click(screen.getByRole('button', { name: 'Town lot' }));
    expect(screen.getByLabelText(/what you found at the launch/i)).toHaveValue('Park on the left.');
  });

  it('a line by itself that a save would take off is said before the save', () => {
    renderPanel({ editing: true });
    fireEvent.click(screen.getByRole('button', { name: 'Town lot' }));
    fireEvent.change(screen.getByLabelText(/what you found at the launch/i), {
      target: { value: 'Park on the left.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Town lot' }));
    expect(screen.getByText(/saving takes the line you wrote off this report/)).toBeInTheDocument();
  });

  it('the line keeps every word, says what room is left, and says when it’s past it', () => {
    const { get } = renderPanel();
    openPutIn();
    fireEvent.click(screen.getByRole('button', { name: 'State launch' }));
    fireEvent.click(screen.getByRole('button', { name: 'Plank needed' }));
    const line = screen.getByLabelText(/what you found at the launch/i);
    fireEvent.change(line, { target: { value: 'By the ramp' } });
    expect(line).toHaveAccessibleDescription('');
    fireEvent.change(line, { target: { value: 'x'.repeat(ACCESS_LINE_MAX_CHARS - 5) } });
    expect(line).toHaveAccessibleDescription('5 characters left');
    expect(line).toBeValid();
    // Pasted: two lines are one, and none of it is gone.
    const pasted = `${'x'.repeat(ACCESS_LINE_MAX_CHARS)}\n and more`;
    fireEvent.change(line, { target: { value: pasted } });
    expect(line).toHaveValue(`${'x'.repeat(ACCESS_LINE_MAX_CHARS)} and more`);
    expect(get().sheet.scalars.accessNote).toHaveLength(ACCESS_LINE_MAX_CHARS + 9);
    expect(line).toBeInvalid();
    expect(line).toHaveAccessibleDescription(/^9 characters too long\. It’s all still here/);
    fireEvent.change(line, { target: { value: 'By the ramp' } });
    expect(line).toBeValid();
  });

  it('are changed on the edit door like anything else, which says where else that shows', () => {
    const { get } = renderPanel({ editing: true });
    fireEvent.click(screen.getByRole('button', { name: 'Town lot' }));
    fireEvent.click(screen.getByRole('button', { name: 'Icy lot' }));
    fireEvent.change(screen.getByLabelText(/what you found at the launch/i), {
      target: { value: 'Spikes help.' },
    });
    expect(screen.getByText(/changes on the lake’s page too/)).toBeInTheDocument();
    expect(get().sheet.fields.accessConditions.chips[0]?.value).toBe('icy_lot');
    expect(get().sheet.scalars.accessNote).toBe('Spikes help.');
    // Nothing is asked of the server: what was filed came with the edit.
    expect(fakes.calls).toEqual([]);
    // With no lot or launch left there's nothing to keep it on, and that is said before the save.
    fireEvent.click(screen.getByRole('button', { name: 'Town lot' }));
    expect(screen.getByText(/saving takes icy lot off this report/)).toBeInTheDocument();
  });

  /** An edit that couldn't read what was filed can't change it either: it shows it instead. */
  it('are shown as they were filed on an edit that doesn’t know them, to read and not to change', () => {
    fakes.queries.set('accessAlerts:forReport', {
      places: [{ name: 'Town lot', reasons: ['icy_lot'] }],
      notes: ['Spikes help.'],
    });
    const { get } = renderPanel({ editing: true, accessKept: true });
    expect(document.querySelector('[data-slot="access-found"]')).toHaveTextContent(
      'Town lot: Icy lotSpikes help.',
    );
    expect(screen.getByText(/They move with the report’s day/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Plank needed' })).not.toBeInTheDocument();
    expect(fakes.calls).toContainEqual({
      name: 'accessAlerts:forReport',
      args: { reportId: 'r1' },
    });
    // Folded, the row still says so. Nothing of it is on the sheet, so a save can't file it again.
    fireEvent.click(screen.getByRole('button', { name: /^Access/ }));
    expect(screen.getByRole('button', { name: /^Access/ })).toHaveTextContent('Icy lot');
    expect(get().sheet.fields.accessConditions.chips).toEqual([]);
  });

  it('say nothing in Edit of a lot with none: its chip says it', () => {
    fakes.queries.set('accessAlerts:forReport', {
      places: [],
      notes: [],
      parkedAt: { name: 'Town lot' },
    });
    renderPanel({ editing: true, accessKept: true });
    expect(document.querySelector('[data-slot="access-found"]')).toBeNull();
    expect(screen.queryByText(/They move with the report’s day/)).toBeNull();
  });

  it('are not asked for on a new report', () => {
    renderPanel();
    expect(fakes.calls).toEqual([]);
  });
});

describe('a spot they placed by hand (D742)', () => {
  const SHORE = { lat: 43.905, lng: -72.15 };
  const line = () => screen.getByLabelText('A line about where you got on');

  it('takes a line in their own words, says how far it goes, and keeps it on the report', () => {
    const { get } = renderPanel({ point: SHORE });
    // No launch or lot, so nothing to file a condition against.
    expect(screen.queryByRole('button', { name: 'Plank needed' })).not.toBeInTheDocument();
    expect(screen.getByText(GETTING_ON_NOTE_HINT)).toBeInTheDocument();
    fireEvent.change(line(), { target: { value: 'I parked at the bend.' } });
    expect(toReportInput(get().sheet).gettingOnNote).toBe('I parked at the bend.');
    expect(accessConditionFilings(get().sheet)).toEqual([]);
    fireEvent.change(line(), { target: { value: 'x'.repeat(ACCESS_LINE_MAX_CHARS + 1) } });
    expect(line()).toBeInvalid();
  });

  /** The phone moves where they got on and leaves what was filed: here that stays, and is said to. */
  it('keeps what was filed at a launch in sight beside the line, in an edit that leaves it alone', () => {
    fakes.queries.set('accessAlerts:forReport', {
      places: [{ name: 'State launch', reasons: ['plank_needed'] }],
      notes: [],
    });
    const { get } = renderPanel({ editing: true, accessKept: true, point: SHORE });
    expect(line()).toBeInTheDocument();
    expect(document.querySelector('[data-slot="access-found"]')).toHaveTextContent(
      'State launch: Plank needed',
    );
    expect(screen.getByText(/the rest stays as it is/)).toBeInTheDocument();
    // A launch picked now has no chips here, and the line can't go up with it.
    fireEvent.change(line(), { target: { value: 'I parked at the bend.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Town lot' }));
    expect(screen.queryByRole('button', { name: 'Icy lot' })).toBeNull();
    expect(screen.getByText(/so saving leaves it off\.$/)).toBeInTheDocument();
    expect(toReportInput(get().sheet).gettingOnNote).toBeUndefined();
  });

  it('says before saving that the line goes with the spot, a lot picked or not, and how to keep it', () => {
    const kept = 'I parked at the bend.';
    const { get } = renderPanel({ editing: true, accessKept: true, point: SHORE, keptLine: kept });
    fireEvent.change(line(), { target: { value: kept } });
    expect(screen.queryByText(/off this report/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Somewhere else' }));
    fireEvent.click(screen.getByRole('button', { name: 'Somewhere else · set' }));
    expect(screen.getByText(/^Nothing says where you got on/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Town lot' }));
    expect(
      screen.getByText(
        'You took off the spot you placed, so saving leaves your line about it off this report. Mark the spot again to keep it.',
      ),
    ).toBeInTheDocument();
    expect(toReportInput(get().sheet)).toMatchObject({ point: null, gettingOnNote: null });
  });

  it.each([
    [true, 'saving'],
    [false, 'posting'],
  ])('takes the line out of the box with the spot, and says so (editing: %s)', (editing, doing) => {
    const kept = 'I parked at the bend.';
    const { get } = renderPanel({ editing, point: SHORE });
    fireEvent.change(line(), { target: { value: kept } });
    fireEvent.click(screen.getByRole('button', { name: 'Somewhere else' }));
    fireEvent.click(screen.getByRole('button', { name: 'Somewhere else · set' }));
    fireEvent.click(screen.getByRole('button', { name: 'Town lot' }));
    expect(screen.getByLabelText('A line about what you found at the launch')).toHaveValue('');
    expect(
      screen.getByText(
        `You took off the spot you placed, so ${doing} leaves your line about it off this report. Mark the spot again to keep it.`,
      ),
    ).toBeInTheDocument();
    expect(accessConditionFilings(get().sheet)).toEqual([]);
  });

  it.each([
    [true, 'stays on the report'],
    [false, 'goes on your report'],
  ])(
    'beside a lot with the put-in hidden, keeps the box for the lot (editing: %s)',
    (editing, where) => {
      const kept = 'I parked at the bend.';
      const { get } = renderPanel({ editing, point: SHORE });
      fireEvent.change(line(), { target: { value: kept } });
      fireEvent.click(screen.getByRole('button', { name: 'Town lot' }));
      // Shown, it's what they say of the lot.
      expect(screen.getByLabelText('A line about what you found at the launch')).toHaveValue(kept);
      fireEvent.click(screen.getByRole('checkbox', { name: SHOW_PUT_IN_LABEL }));
      const box = screen.getByLabelText('A line about what you found at the launch');
      expect(box).toHaveValue('');
      expect(
        screen.getByText(
          `Your line about the spot you placed ${where}, and only you and our moderators see it.`,
        ),
      ).toBeInTheDocument();
      fireEvent.change(box, { target: { value: 'Two cars fit.' } });
      expect(accessConditionFilings(get().sheet).map(({ note }) => note)).toEqual([
        'Two cars fit.',
      ]);
      expect(toReportInput(get().sheet).gettingOnNote).toBe(kept);
    },
  );

  it('says it’s kept back with the put-in', () => {
    renderPanel({ point: SHORE });
    fireEvent.click(screen.getByRole('checkbox', { name: SHOW_PUT_IN_LABEL }));
    expect(screen.getByText(GETTING_ON_NOTE_KEPT_BACK)).toBeInTheDocument();
    expect(screen.queryByText(GETTING_ON_NOTE_HINT)).toBeNull();
    // That one is about what goes on the lake's page, and nothing here does.
    expect(screen.queryByText(SHOW_PUT_IN_OFF_NOTE)).toBeNull();
  });

  it.each([
    [false, ACCESS_FINDINGS_NEED_PLACE],
    [
      true,
      'Saving takes icy lot and plank needed off this report and the lake’s page. Pick a launch or lot from the list to keep it.',
    ],
  ])('says what becomes of chips picked for a lot since let go (editing: %s)', (editing, words) => {
    renderPanel({ point: SHORE, editing });
    const lot = () => fireEvent.click(screen.getByRole('button', { name: 'Town lot' }));
    lot();
    fireEvent.click(screen.getByRole('button', { name: 'Icy lot' }));
    fireEvent.click(screen.getByRole('button', { name: 'Plank needed' }));
    lot();
    expect(screen.getByText(words)).toBeInTheDocument();
  });
});

describe('somewhere people get on that the lake has no launch at (D745)', () => {
  const SPOT = { lat: 43.91, lng: -72.15 };
  const withSpot: SheetBody = {
    ...body,
    spots: [{ id: 'unlisted:43.91,-72.15', coord: SPOT, name: 'North side launch', kind: 'putIn' }],
  };

  it('is chosen like a launch, and goes on the report as a place and no launch', () => {
    const { get } = renderPanel({ body: withSpot });
    openPutIn();
    fireEvent.click(screen.getByRole('button', { name: 'State launch' }));
    fireEvent.click(screen.getByRole('button', { name: 'North side launch' }));
    expect(get().sheet.scalars.point).toEqual(SPOT);
    expect(get().sheet.scalars.putInId).toBeUndefined();
    // It reads as itself, not as *Somewhere else*, and it's theirs to say a line about.
    expect(screen.getByRole('button', { name: 'Somewhere else' })).toBeInTheDocument();
    expect(screen.getByLabelText('A line about where you got on')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'North side launch' }));
    expect(get().sheet.scalars.point).toBeUndefined();
  });

  it('waiting for a click on the shore leaves the launch in force as the one that’s lit', () => {
    renderPanel({});
    openPutIn();
    fireEvent.click(screen.getByRole('button', { name: 'State launch' }));
    const lit = (name: string) =>
      screen.getByRole('button', { name }).getAttribute('aria-pressed') === 'true';
    expect(lit('State launch')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Somewhere else' }));
    expect(lit('State launch')).toBe(true);
    expect(lit('Click the shore…')).toBe(false);
  });

  it('a phone offers somewhere else before a spot is placed, and its chip opens the map', () => {
    const { get } = renderPanel({ instrument: false });
    fireEvent.click(screen.getByRole('button', { name: 'Choose a launch' }));
    fireEvent.click(screen.getByRole('button', { name: 'Somewhere else' }));
    const mode = modeNow();
    if (mode?.kind !== 'putIn') throw new Error('not asking');
    act(() => mode.onPickShore(SPOT));
    expect(get().sheet.scalars.point).toEqual(SPOT);
    expect(screen.getByRole('button', { name: 'Somewhere else · set' })).toBeInTheDocument();
  });

  it('is on the map a phone opens, chosen there by its pin', () => {
    const { get } = renderPanel({ body: withSpot, instrument: false });
    fireEvent.click(screen.getByRole('button', { name: 'Choose a launch' }));
    fireEvent.click(screen.getByRole('button', { name: 'Choose on the map' }));
    const mode = modeNow();
    if (mode?.kind !== 'putIn') throw new Error('not asking');
    act(() => mode.onPickPin('unlisted:43.91,-72.15', 'putIn'));
    expect(get().sheet.scalars).toMatchObject({ point: SPOT });
    expect(get().sheet.scalars.putInId).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Choose on the map' }));
    expect(modeNow()).toMatchObject({ placed: { pinId: 'unlisted:43.91,-72.15' } });
  });
});

describe('the put-in opt-out (Phase 04 #7)', () => {
  it('is a checkbox, checked by default, that turns the put-in off and back on', () => {
    const { get } = renderPanel({ point: LAUNCH });
    // Not a pressed chip: a filled chip reads as primary, never as on.
    expect(screen.queryByRole('button', { name: SHOW_PUT_IN_LABEL })).not.toBeInTheDocument();
    const box = screen.getByRole('checkbox', { name: SHOW_PUT_IN_LABEL });
    expect(box).toHaveAttribute('aria-checked', 'true');
    expect(get().sheet.scalars.showPutIn).toBeUndefined();
    fireEvent.click(box);
    expect(get().sheet.scalars.showPutIn).toBe(false);
    expect(box).toHaveAttribute('aria-checked', 'false');
    // The label is part of the target.
    fireEvent.click(screen.getByText(SHOW_PUT_IN_LABEL));
    expect(get().sheet.scalars.showPutIn).toBe(true);
    expect(box).toHaveAttribute('aria-checked', 'true');
  });

  it('says what it does as the row’s tip, to the keyboard too', async () => {
    renderPanel({ point: LAUNCH });
    act(() => screen.getByRole('checkbox', { name: SHOW_PUT_IN_LABEL }).focus());
    expect(await screen.findByText(showPutInExplainer(false))).toBeInTheDocument();
  });

  it('prints one line of it while it’s off, where the rest is only a tip', () => {
    renderPanel({ point: LAUNCH });
    expect(screen.queryByText(SHOW_PUT_IN_OFF_LINE)).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: SHOW_PUT_IN_LABEL }));
    expect(screen.getByText(SHOW_PUT_IN_OFF_LINE)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: SHOW_PUT_IN_LABEL }));
    expect(screen.queryByText(SHOW_PUT_IN_OFF_LINE)).toBeNull();
  });

  it('says it once on a phone, where all of it is printed', () => {
    renderPanel({ instrument: false, point: LAUNCH });
    fireEvent.click(screen.getByRole('checkbox', { name: SHOW_PUT_IN_LABEL }));
    expect(screen.getByText(showPutInExplainer(false))).toBeInTheDocument();
    expect(screen.queryByText(SHOW_PUT_IN_OFF_LINE)).toBeNull();
  });
});

describe('when there’s a place for the checkbox to be about', () => {
  const box = () => screen.queryByRole('checkbox', { name: SHOW_PUT_IN_LABEL });
  const photo = { id: 'p', fullUri: '', thumbUri: '', placeOnMap: false };
  const scalar = (key: 'putInId' | 'parkingAreaId', value: string) =>
    sheetReducer(emptySheet(NOW, 'wb1'), { type: 'setScalar', key, value });

  it('isn’t there on a report that says nowhere, nor with a photo that doesn’t', () => {
    renderPanel({ report: { photos: [photo] } });
    expect(box()).toBeNull();
  });

  it.each<[string, Partial<SheetReport>]>([
    ['a track from a watch or a file', { activityId: 'a1' }],
    ['a track recorded here', { trackDraftId: 't1' }],
    ['a put-in', { sheet: scalar('putInId', 'put-1') }],
    ['a parking spot', { sheet: scalar('parkingAreaId', 'lot-1') }],
    ['a photo with a location', { photos: [{ ...photo, coord: LAUNCH }] }],
    ['photos that are up already, whose places aren’t read here', { keptPhotoIds: ['k1'] }],
  ])('is there with %s', (_, report) => {
    renderPanel({ report });
    expect(box()).toBeInTheDocument();
  });

  it('is never hidden while a remembered off is in force, nor from under the press that ends it', () => {
    const { get } = renderPanel({
      report: { sheet: emptySheet(NOW, 'wb1', { showPutIn: false }) },
    });
    expect(box()).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(box() as HTMLElement);
    expect(get().sheet.scalars.showPutIn).toBe(true);
    expect(box()).toHaveAttribute('aria-checked', 'true');
  });
});

describe('a put-in kept off the report', () => {
  const atLot = sheetReducer(emptySheet(NOW, 'wb1'), {
    type: 'setScalar',
    key: 'parkingAreaId',
    value: 'lot-1',
  });
  it.each([true, false])(
    'says what still goes on the lake’s page (map beside it: %s)',
    (instrument) => {
      renderPanel({ instrument, report: { sheet: atLot } });
      expect(screen.queryByText(SHOW_PUT_IN_OFF_NOTE)).toBeNull();
      fireEvent.click(screen.getByRole('checkbox', { name: SHOW_PUT_IN_LABEL }));
      expect(screen.getByText(SHOW_PUT_IN_OFF_NOTE)).toBeInTheDocument();
    },
  );
});

describe('a chip points at its pin on the instrument', () => {
  const lots: SheetBody = {
    ...body,
    parking: [
      {
        id: 'lot-1',
        coord: { lat: 43.9, lng: -72.16 },
        name: 'South side parking',
        kind: 'parking',
      },
      {
        id: 'lot-2',
        coord: { lat: 43.91, lng: -72.16 },
        name: 'North side parking',
        kind: 'parking',
      },
    ],
  };
  const lot = (i: number) =>
    screen.getByRole('button', {
      name: ['South side parking', 'North side parking'][i] as string,
    }) as HTMLButtonElement;

  it('a hovered lot lights its own pin, with no question open, and lets go on leaving', () => {
    const { get } = renderPanel({ body: lots });
    expect(pointed()).toBe('none');
    fireEvent.pointerEnter(lot(1));
    expect(pointed()).toBe('lot-2');
    expect(screen.getByTestId('mode')).toHaveTextContent('none');
    fireEvent.pointerLeave(lot(1));
    fireEvent.pointerEnter(lot(0));
    expect(pointed()).toBe('lot-1');
    // Checked on the map, then chosen; a second click takes it back.
    fireEvent.click(lot(0));
    expect(get().sheet.scalars.parkingAreaId).toBe('lot-1');
    fireEvent.click(lot(0));
    expect(get().sheet.scalars.parkingAreaId).toBeUndefined();
    fireEvent.pointerLeave(lot(0));
    expect(pointed()).toBe('none');
  });

  it('a focused launch lights its pin inside put-in mode, and blurring lets go', () => {
    renderPanel();
    openPutIn();
    expect(screen.getByTestId('mode')).toHaveTextContent('putIn');
    const launch = screen.getByRole('button', { name: 'State launch' });
    fireEvent.focus(launch);
    expect(pointed()).toBe('put-1');
    fireEvent.blur(launch);
    expect(pointed()).toBe('none');
  });

  it('the launch chips still answer the question while they point', () => {
    const { get } = renderPanel();
    openPutIn();
    const launch = screen.getByRole('button', { name: 'State launch' });
    fireEvent.pointerEnter(launch);
    fireEvent.click(launch);
    expect(get().sheet.scalars.putInId).toBe('put-1');
    expect(pointed()).toBe('put-1');
  });

  it('a chip that goes while pointed at lets go — the question closing under the pointer', () => {
    renderPanel();
    openPutIn();
    fireEvent.pointerEnter(screen.getByRole('button', { name: 'State launch' }));
    expect(pointed()).toBe('put-1');
    // Closed from the instrument: the chip unmounts with no pointerleave.
    fireEvent.click(screen.getByRole('button', { name: 'Instrument done' }));
    expect(screen.queryByRole('button', { name: 'State launch' })).not.toBeInTheDocument();
    expect(pointed()).toBe('none');
  });

  it('folding the section lets go, though its chips stay mounted', () => {
    renderPanel({ body: lots });
    fireEvent.pointerEnter(lot(0));
    expect(pointed()).toBe('lot-1');
    fireEvent.click(screen.getByRole('button', { name: /^Access/ }));
    expect(pointed()).toBe('none');
  });

  it('a chip lets go only of its own pin, never one a neighbor has since taken', () => {
    renderPanel({ body: lots });
    fireEvent.focus(lot(0));
    fireEvent.pointerEnter(lot(1));
    expect(pointed()).toBe('lot-2');
    fireEvent.blur(lot(0));
    expect(pointed()).toBe('lot-2');
  });

  it('the shore spot, once set, points at its own mark', () => {
    renderPanel({ point: LAUNCH });
    fireEvent.click(screen.getByRole('button', { name: 'Somewhere else' }));
    fireEvent.pointerEnter(screen.getByRole('button', { name: 'Somewhere else · set' }));
    expect(pointed()).toBe('point');
  });

  it('a phone has no instrument to light: pointing arms nothing', () => {
    renderPanel({ instrument: false, body: lots });
    fireEvent.pointerEnter(lot(1));
    fireEvent.focus(lot(1));
    expect(pointed()).toBe('none');
  });
});

describe('the pointed pin goes with the instrument', () => {
  function Probe() {
    const { highlightPinId, setHighlightPinId } = useConsoleMode();
    return (
      <>
        <button type="button" onClick={() => setHighlightPinId('lot-1')}>
          Point
        </button>
        <output data-testid="pointed">{highlightPinId ?? 'none'}</output>
      </>
    );
  }

  it('is dropped when the window narrows to a phone, and doesn’t come back when it widens', () => {
    const { rerender } = render(
      <ConsoleModeProvider>
        <Probe />
      </ConsoleModeProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Point' }));
    expect(pointed()).toBe('lot-1');
    rerender(
      <ConsoleModeProvider instrument={false}>
        <Probe />
      </ConsoleModeProvider>,
    );
    expect(pointed()).toBe('none');
    // Setting it on a phone is a no-op.
    fireEvent.click(screen.getByRole('button', { name: 'Point' }));
    rerender(
      <ConsoleModeProvider>
        <Probe />
      </ConsoleModeProvider>,
    );
    expect(pointed()).toBe('none');
  });
});

describe('what a desk has no business offering', () => {
  it('has no *use my location* — a browser fix would place the put-in at the author’s desk', () => {
    renderPanel();
    expect(screen.queryByRole('button', { name: /my location/i })).not.toBeInTheDocument();
  });
});
