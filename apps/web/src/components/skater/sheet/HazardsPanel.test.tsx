import {
  drawnHazardKey,
  emptySheet,
  HAZARD_VERDICTS,
  HAZARDS_NOT_READ,
  LOOKING_UP_HAZARDS,
  NO_KNOWN_HAZARDS,
  openPostSheet,
  type SheetAction,
  type SheetReport,
  sheetReducer,
  sheetSightingKey,
  TAKEN_BACK_SIGHTING_HINT,
  type Units,
} from '@skating/core';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ConvexError } from 'convex/values';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetSheetStoreForTests, setSheet } from '@/lib/sheetStore';
import {
  EMPTY_HAZARD_DRAFT,
  type HazardDraft,
  useHazardDraftStore,
} from '@/stores/hazardDraftStore';
import { pinBoardClock } from '@/test/pinBoardClock';
import { convexReact, fakes, resetFakes } from '../testMocks';
import type { ConsoleMode } from './ConsoleMode';
import { SHEET_HAZARD_WORDS } from './SheetHazards';
import type { SheetBody, SheetHazard } from './useSheetBody';

vi.mock('convex/react', () => convexReact);
vi.mock('@/components/HazardBundlePrompt', () => ({
  HazardBundlePrompt: () => <p>bundle prompt</p>,
}));
const toasts = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@/components/kit/toast', async (load) => ({
  ...(await load<typeof import('@/components/kit/toast')>()),
  toast: toasts.toast,
}));
vi.mock('./sheetSlots', () => ({
  useSheetContainer: () => null,
  ReportHazardButton: ({ resume }: { resume?: boolean }) => (
    <button type="button">{resume ? 'Finish it' : 'Mark one here'}</button>
  ),
}));

const { UnitsProvider } = await import('@/lib/units');
const { HazardsPanel } = await import('./HazardsPanel');
const { ConsoleModeProvider, useConsoleMode } = await import('./ConsoleMode');
const { forgetOfferedHazards } = await import('./useOfferedHazards');

const NOW = Date.UTC(2026, 0, 10, 20);

function hazard(id: string, type: string, lat: number, createdByUserId?: string): SheetHazard {
  return {
    id,
    type: type as SheetHazard['type'],
    shape: {
      geometryKind: 'point_radius',
      geometry: { type: 'Point', coordinates: [-72.15, lat] },
    },
    bbox: { minLat: lat, maxLat: lat, minLng: -72.15, maxLng: -72.15 },
    label: type,
    ...(createdByUserId !== undefined ? { createdByUserId } : {}),
  } as unknown as SheetHazard;
}

function bodyWith(hazards: SheetHazard[]): SheetBody {
  return {
    waterBodyId: 'wb1',
    name: 'Lake Morey',
    polygon: null,
    silhouette: null,
    frame: null,
    bays: [],
    landmarks: [],
    putIns: [{ id: 'put-1', coord: { lat: 43.9, lng: -72.15 }, name: 'Launch', kind: 'putIn' }],
    parking: [],
    hazards,
    recentCards: [],
    sunAt: () => null,
    timeZone: 'America/New_York',
  };
}

function renderPanel(
  body: SheetBody | null,
  opts: {
    editing?: boolean;
    instrument?: boolean;
    hazardIds?: string[];
    passedVerdicts?: SheetReport['sheet']['scalars']['passedVerdicts'];
    pre?: SheetAction[];
    activityId?: string;
    putInId?: string;
    units?: Units;
  } = {},
) {
  let latest: SheetReport | undefined;
  const said: boolean[] = [];
  let send: (action: SheetAction) => void = () => {};
  let mode: ConsoleMode | null = null;
  function ModeProbe() {
    mode = useConsoleMode().mode;
    return null;
  }
  function Wrapper() {
    const [report, setReport] = useState<SheetReport>(() => {
      const sheet = (opts.pre ?? []).reduce(sheetReducer, emptySheet(NOW, 'wb1'));
      return {
        id: 'r1',
        idempotencyKey: 'k1',
        sheet: {
          ...sheet,
          scalars: {
            ...sheet.scalars,
            putInId: opts.putInId ?? 'put-1',
            hazardIds: opts.hazardIds ?? [],
            passedVerdicts: opts.passedVerdicts ?? {},
          },
        },
        photos: [],
        keptPhotoIds: [],
        bundleCandidateIds: [],
        unbundledHazardIds: [],
        ...(opts.activityId !== undefined ? { activityId: opts.activityId } : {}),
      };
    });
    latest = report;
    send = (action) => setReport((r) => ({ ...r, sheet: sheetReducer(r.sheet, action) }));
    return (
      <HazardsPanel
        report={report}
        body={body}
        dispatch={send}
        setReport={(update, how) => {
          said.push(how?.quiet === true);
          setReport(update);
        }}
        gaps={new Set()}
        editing={opts.editing ?? false}
        timeZone="America/New_York"
      />
    );
  }
  render(
    <UnitsProvider units={opts.units ?? 'us'}>
      <ConsoleModeProvider instrument={opts.instrument ?? true}>
        <Wrapper />
        <ModeProbe />
      </ConsoleModeProvider>
    </UnitsProvider>,
  );
  return {
    verdicts: () => latest?.sheet.scalars.passedVerdicts ?? {},
    hazardIds: () => latest?.sheet.scalars.hazardIds,
    report: () => latest,
    /** Whether each change to the report was the sheet's own doing, and nothing of theirs to save. */
    quiet: () => said,
    mode: () => mode,
    dispatch: (action: SheetAction) => send(action),
  };
}

// The rows say days ("yesterday"), by a clock the panel reads itself.
pinBoardClock();

beforeEach(() => {
  resetFakes();
  resetSheetStoreForTests();
  forgetOfferedHazards();
  toasts.toast.mockClear();
  fakes.queries.set('profiles:current', { _id: 'me' });
  fakes.queries.set('hazardAnswers:mine', []);
  fakes.queries.set('hazards:listForReport', []);
  fakes.queries.set('hazardWithdrawal:offer', { open: true, crossings: 0 });
  fakes.queries.set('bodyFeatures:listForBody', []);
  fakes.queries.set('accidents:forBody', null);
  useHazardDraftStore.setState({ draft: null, aside: {} });
});

const begun = (waterBodyId: string, over: Partial<HazardDraft> = {}): HazardDraft => ({
  ...EMPTY_HAZARD_DRAFT,
  draftId: 'd1',
  waterBodyId,
  hazardType: 'pressure_ridge',
  note: 'Runs from the point',
  ...over,
});

describe('an answer given somewhere else in the sheet', () => {
  it('is shown and can be changed, though eight others are nearer, and though the hazard is theirs', () => {
    const near = Array.from({ length: 9 }, (_, i) => hazard(`n${i}`, 'thin_ice', 43.9 + i / 1000));
    const far = hazard('far', 'pressure_ridge', 44.9);
    const mine = hazard('mine', 'open_water', 45, 'me');
    const p = renderPanel(bodyWith([...near, far, mine]), {
      passedVerdicts: { far: 'still_there', mine: 'still_there' },
    });
    expect(screen.getAllByText('Still there')).toHaveLength(10);
    const row = screen
      .getAllByRole('group')
      .find((g) => g.querySelector('p')?.textContent?.startsWith('Pressure ridge'));
    fireEvent.click(within(row as HTMLElement).getByRole('button', { name: 'Fully healed' }));
    expect(p.verdicts()).toMatchObject({ far: 'fully_healed', mine: 'still_there' });
  });
});

describe('a hazard begun and never posted', () => {
  const note = () => document.querySelector('[data-slot="unfinished-hazard"]')?.textContent;
  const square = () => document.querySelector('[data-state]')?.getAttribute('data-state');

  it('says it won’t go with the report, and the way back into it', () => {
    useHazardDraftStore.setState({ draft: begun('wb1') });
    renderPanel(bodyWith([]));
    expect(note()).toMatch(/^Pressure ridge: you started this one .* won’t go up with this report/);
    expect(screen.getByRole('button', { name: 'Finish it' })).toBeInTheDocument();
    expect(square()).toBe('needed');
    // Folded, the line says it still.
    const line = screen.getByRole('button', { name: /^Hazards/ });
    if (line.getAttribute('aria-expanded') === 'true') fireEvent.click(line);
    const folded = line.querySelector('[data-slot="sheet-section-value"]');
    expect(folded).toHaveTextContent('One not posted yet');
  });

  it('finds one set aside for this lake while another’s is open', () => {
    useHazardDraftStore.setState({
      draft: begun('elsewhere', { draftId: 'd2' }),
      aside: {
        wb1: { draft: begun('wb1', { hazardType: null }), restored: false, photoFiles: [] },
      },
    });
    renderPanel(bodyWith([]));
    expect(note()).toMatch(/^A hazard: you started/);
  });

  it.each([
    ['another lake’s', begun('elsewhere')],
    ['one with nothing in it but its kind', begun('wb1', { note: '' })],
  ])('says nothing about %s', (_, draft) => {
    useHazardDraftStore.setState({ draft });
    renderPanel(bodyWith([]));
    expect(note()).toBeUndefined();
    expect(square()).toBe('empty');
    expect(screen.getByRole('button', { name: 'Mark one here' })).toBeInTheDocument();
  });

  it('keeps the button it was opened from as the draft appears behind it', () => {
    renderPanel(bodyWith([]));
    const button = screen.getByRole('button', { name: 'Mark one here' });
    act(() => useHazardDraftStore.setState({ draft: begun('wb1') }));
    expect(screen.getByRole('button', { name: 'Finish it' })).toBe(button);
  });
});

describe('the hazards it has put on the map', () => {
  const row = (id: string, over: object = {}) => ({
    id,
    type: 'open_water',
    placeLine: 'North Cove',
    firstReportedAt: Date.now(),
    createdAt: Date.now(),
    retired: false,
    expired: false,
    mayTakeBack: true,
    ...over,
  });
  /** Armed on the first press, sent on the second. */
  const removeIt = async () => {
    const remove = await screen.findByRole('button', { name: /^Remove hazard/ });
    fireEvent.click(remove);
    fireEvent.click(remove);
  };
  const ownList = (hazards: object[], takenBack: string[] = []) => ({ hazards, takenBack });
  const rows = () =>
    [...document.querySelectorAll('[data-slot="sheet-hazards"] li')].map((li) => li.textContent);

  it('a new report lists what it drew, and asks nothing with none', () => {
    fakes.queries.set('hazards:listOwn', (args: unknown) =>
      ownList((args as { hazardIds: string[] }).hazardIds.map((id) => row(id))),
    );
    renderPanel(bodyWith([]));
    expect(rows()).toEqual([]);
    expect(fakes.calls.some((call) => call.name === 'hazards:listOwn')).toBe(false);
    cleanup();
    renderPanel(bodyWith([]), { hazardIds: ['h7'] });
    expect(rows()).toEqual(['Open water / leadNorth Cove · Reported todaySee on mapTake it back']);
    expect(screen.getByText('On the map already')).toBeInTheDocument();
    expect(screen.getByText(SHEET_HAZARD_WORDS.writing)).toBeInTheDocument();
  });

  it('an edit says one it had was moved and then taken off, and a new report never does', () => {
    fakes.queries.set('hazards:listOwn', ownList([]));
    fakes.queries.set('reports:get', { movedThenTakenBack: [drawnHazardKey('pressure_ridge')] });
    renderPanel(bodyWith([]));
    expect(screen.queryByText(TAKEN_BACK_SIGHTING_HINT)).toBeNull();
    cleanup();
    setSheet({
      ...openPostSheet('body', { waterBodyId: 'wb1' }, NOW, () => 'id'),
      mode: { kind: 'edit', reportId: 'r1' },
    });
    renderPanel(bodyWith([]), { editing: true });
    expect(screen.getByText(TAKEN_BACK_SIGHTING_HINT)).toBeInTheDocument();
    setSheet(null);
  });

  it('two of a kind in one report are told apart, in their rows, their buttons and the question', async () => {
    const ridge = (id: string, lat: number, extentMeters: number) =>
      row(id, {
        type: 'pressure_ridge',
        coord: { lat, lng: -72.15 },
        geometryKind: 'line',
        extentMeters,
      });
    fakes.queries.set(
      'hazards:listOwn',
      ownList([ridge('h7', 43.91, 366), ridge('h8', 43.9, 122)]),
    );
    const p = renderPanel(bodyWith([]), { hazardIds: ['h7', 'h8'] });
    expect(rows()).toEqual([
      'Pressure ridgeNorth Cove, the north one · Reported today · A line about 1,200 ft longSee on mapTake it back',
      'Pressure ridgeNorth Cove, the south one · Reported today · A line about 400 ft longSee on mapTake it back',
    ]);
    fireEvent.click(
      screen.getByRole('button', {
        name: 'See on map: Pressure ridge · North Cove, the south one',
      }),
    );
    expect(p.mode()).toEqual({ kind: 'look', hazardId: 'h8', label: 'Pressure ridge' });
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Take it back: Pressure ridge · North Cove, the south one',
      }),
    );
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
      'Pressure ridge · North Cove, the south one · Reported today · A line about 400 ft long',
    );
  });

  it('takes one back, and the report lets go of it', async () => {
    fakes.queries.set('hazards:listOwn', ownList([row('h7'), row('h8', { type: 'thin_ice' })]));
    const p = renderPanel(bodyWith([]), { hazardIds: ['h7', 'h8'] });
    fireEvent.click(
      screen.getByRole('button', { name: 'Take it back: Open water / lead · North Cove' }),
    );
    await removeIt();
    await waitFor(() => expect(p.hazardIds()).toEqual(['h8']));
    expect(p.report()?.hazardsChanged).toBe(true);
    expect(p.quiet().at(-1)).toBe(false);
    expect(fakes.mutations.get('hazardWithdrawal:withdraw')).toHaveBeenCalledWith({
      hazardId: 'h7',
    });
    expect(toasts.toast).toHaveBeenCalledWith({ title: 'Your hazard is off the map.' });
  });

  it('lets go of one taken back from its own page, so nothing says it’s still up', async () => {
    fakes.queries.set('hazards:listOwn', ownList([row('h8')], ['h7']));
    const p = renderPanel(bodyWith([]), { hazardIds: ['h7', 'h8'] });
    await waitFor(() => expect(p.hazardIds()).toEqual(['h8']));
    expect(rows()).toHaveLength(1);
    // Not done here, so nothing leaving this would have to say.
    expect(p.report()?.hazardsChanged).toBeUndefined();
  });

  it('keeps the ones it lists while it asks about one more with them', () => {
    fakes.queries.set('hazards:listOwn', (args: unknown) =>
      (args as { hazardIds: string[] }).hazardIds.length > 1 ? undefined : ownList([row('h7')]),
    );
    const p = renderPanel(bodyWith([]), { hazardIds: ['h7'] });
    act(() => p.dispatch({ type: 'setScalar', key: 'hazardIds', value: ['h7', 'h8'] }));
    expect(rows()).toHaveLength(1);
  });

  it('one somebody else has confirmed says why it stays, where the button would be', () => {
    fakes.queries.set('hazards:listOwn', ownList([row('h7')]));
    fakes.queries.set('hazardWithdrawal:offer', {
      open: false,
      why: 'confirmed',
      said: 'still_there',
    });
    renderPanel(bodyWith([]), { hazardIds: ['h7'] });
    expect(rows()[0]).toMatch(/Another skater has said it’s there, so it stays on the map\.$/);
    expect(screen.queryByRole('button', { name: /^Take it back/ })).toBeNull();
  });

  it('refused, it stays on the report, and the reason is a toast', async () => {
    fakes.queries.set('hazards:listOwn', ownList([row('h7')]));
    fakes.mutations.set(
      'hazardWithdrawal:withdraw',
      vi.fn().mockRejectedValue(new ConvexError('Another skater has reported this.')),
    );
    const p = renderPanel(bodyWith([]), { hazardIds: ['h7'] });
    fireEvent.click(
      screen.getByRole('button', { name: 'Take it back: Open water / lead · North Cove' }),
    );
    await removeIt();
    await waitFor(() =>
      expect(toasts.toast).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Another skater has reported this.' }),
      ),
    );
    expect(p.hazardIds()).toEqual(['h7']);
  });

  it('an edit lists the report’s own, with no way to take back one that isn’t yours alone', () => {
    const post = openPostSheet('page', {}, NOW, () => 'id');
    setSheet({ ...post, mode: { kind: 'edit', reportId: 'rep-1' } });
    fakes.queries.set('hazards:listForReport', [
      row('h1', { mayTakeBack: false }),
      row('h2', { type: 'thin_ice', retired: true }),
      row('h3', { type: 'ridge_crossing', expired: true }),
    ]);
    renderPanel(bodyWith([]), { editing: true });
    expect(fakes.calls).toContainEqual({
      name: 'hazards:listForReport',
      args: { reportId: 'rep-1' },
    });
    expect(screen.getByText('In this report')).toBeInTheDocument();
    expect(screen.getByText(SHEET_HAZARD_WORDS.editing)).toBeInTheDocument();
    expect(rows()).toEqual([
      'Open water / leadNorth Cove · Reported todaySee on map',
      'Thin iceNorth Cove · Reported today · RetiredTake it back',
      expect.stringMatching(/ · Aged off the mapTake it back$/),
    ]);
  });

  it('taken back from a report that’s up, there’s nothing left to save', async () => {
    const post = openPostSheet('page', {}, NOW, () => 'id');
    setSheet({ ...post, mode: { kind: 'edit', reportId: 'rep-1' } });
    fakes.queries.set('hazards:listForReport', [row('h7')]);
    const p = renderPanel(bodyWith([]), { editing: true, hazardIds: ['h7'] });
    fireEvent.click(
      screen.getByRole('button', { name: 'Take it back: Open water / lead · North Cove' }),
    );
    await removeIt();
    await waitFor(() => expect(p.report()?.hazardsChanged).toBe(true));
    expect(p.quiet().at(-1)).toBe(true);
  });

  it('an edit says one begun won’t go up with Save', () => {
    useHazardDraftStore.setState({ draft: begun('wb1') });
    renderPanel(bodyWith([]), { editing: true });
    expect(document.querySelector('[data-slot="unfinished-hazard"]')).toHaveTextContent(
      'Saving won’t post it.',
    );
  });
});

describe('HazardsPanel', () => {
  it('says what an empty list means and does not mean — never an all-clear (D3)', () => {
    renderPanel(bodyWith([]));
    const words = screen.getByText(NO_KNOWN_HAZARDS);
    // No line of it can have the "safe" without the "not".
    expect(words.textContent?.split(' ')).toContain(
      'not\u00A0mean\u00A0the\u00A0ice\u00A0is\u00A0safe',
    );
    expect(document.body.textContent).not.toMatch(/all clear|no open hazards/i);
  });

  it('never says none is known in a report that someone went through the ice', () => {
    renderPanel(bodyWith([]), {
      pre: [{ type: 'setScalar', key: 'accident', value: { who: ['me'] } }],
    });
    // Not "see above": over it is the author's own section, and no notice.
    expect(
      screen.getByText('No hazards are marked on this lake now, but someone went through the ice.'),
    ).toBeVisible();
    expect(document.body.textContent).not.toMatch(/No known hazards/);
  });

  const askedOfTheLake = () =>
    fakes.calls.filter((c) => ['bodyFeatures:listForBody', 'accidents:forBody'].includes(c.name));

  it('knows what the lake’s page does: a spot weak every season, and someone having gone through', () => {
    fakes.queries.set('bodyFeatures:listForBody', [{ _id: 'f1', type: 'spring_current' }]);
    renderPanel(bodyWith([]));
    expect(
      screen.getByText(
        'No hazards are marked on this lake now. Weak every season: spring / current.',
      ),
    ).toBeVisible();
    cleanup();
    fakes.queries.set('accidents:forBody', { reportId: 'r9' });
    renderPanel(bodyWith([]));
    expect(
      screen.getByText(
        'No hazards are marked on this lake now, but someone went through the ice. Weak every season: spring / current.',
      ),
    ).toBeVisible();
    expect(document.body.textContent).not.toMatch(/No known hazards/);
  });

  it.each(['bodyFeatures:listForBody', 'accidents:forBody'])(
    'never says none is known before %s has answered',
    (name) => {
      const had = fakes.queries.get(name);
      fakes.queries.delete(name);
      const p = renderPanel(bodyWith([]));
      expect(screen.getByText(LOOKING_UP_HAZARDS)).toBeVisible();
      expect(document.body.textContent).not.toMatch(/No known hazards|No hazards are/);
      fakes.queries.set(name, had);
      act(() => p.dispatch({ type: 'setHeld', key: 'a' }));
      expect(screen.getByText(NO_KNOWN_HAZARDS)).toBeVisible();
    },
  );

  it.each(['bodyFeatures:listForBody', 'accidents:forBody'])(
    'says it couldn’t look them up when %s fails, and keeps the form',
    (name) => {
      fakes.queries.set(name, new Error('Server Error'));
      renderPanel(bodyWith([]));
      expect(screen.getByText(HAZARDS_NOT_READ)).toBeVisible();
      expect(screen.getByRole('button', { name: 'Mark one here' })).toBeVisible();
    },
  );

  it('says it couldn’t look them up with no connection, and not that it’s still looking', () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    fakes.connected = false;
    renderPanel({ ...bodyWith([]), loading: true, hazardsUnread: true });
    expect(screen.getByText(HAZARDS_NOT_READ)).toBeVisible();
    cleanup();
    // What was read before the signal went still stands.
    renderPanel(bodyWith([]));
    expect(screen.getByText(NO_KNOWN_HAZARDS)).toBeVisible();
    cleanup();
    fakes.queries.delete('accidents:forBody');
    renderPanel(bodyWith([]));
    expect(screen.getByText(HAZARDS_NOT_READ)).toBeVisible();
    online.mockRestore();
  });

  it('never takes hazards that haven’t been read for none, on their way or not', () => {
    const unread = { ...bodyWith([]), hazardsUnread: true as const };
    renderPanel({ ...unread, loading: true });
    expect(screen.getByText(LOOKING_UP_HAZARDS)).toBeVisible();
    cleanup();
    renderPanel(unread);
    expect(screen.getByText(HAZARDS_NOT_READ)).toBeVisible();
    expect(askedOfTheLake()).toEqual([]);
  });

  it('asks the lake nothing more where there are hazards to ask about', () => {
    renderPanel(bodyWith([hazard('h1', 'open_water', 43.901)]));
    expect(askedOfTheLake()).toEqual([]);
  });

  it('asks about others’ hazards nearest the put-in first, never the author’s own', () => {
    renderPanel(
      bodyWith([
        hazard('far', 'thin_ice', 43.99),
        hazard('mine', 'open_water', 43.9, 'me'),
        hazard('near', 'pressure_ridge', 43.901),
      ]),
    );
    expect(screen.getByText('Did you see any of these?')).toBeInTheDocument();
    const rows = [...document.querySelectorAll('p.font-semibold')].map((p) => p.textContent);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatch(/ridge/i);
    expect(rows[1]).toMatch(/thin/i);
    // The bundle prompt waits for an end time; the hand-off to mark one doesn't.
    expect(screen.queryByText('bundle prompt')).toBeNull();
    expect(screen.getByRole('button', { name: 'Mark one here' })).toBeInTheDocument();
  });

  it('files the answer the skater gives, and only that', () => {
    const p = renderPanel(bodyWith([hazard('h1', 'thin_ice', 43.901)]));
    expect(p.verdicts()).toEqual({});
    fireEvent.click(screen.getByRole('button', { name: 'Healing, not safe' }));
    expect(p.verdicts()).toEqual({ h1: 'healing_unsafe' });
  });

  it('names a crossing marker’s “still there” as a crossing', () => {
    renderPanel(bodyWith([hazard('x1', 'ridge_crossing', 43.901)]));
    expect(screen.getByRole('button', { name: 'Crossed here' })).toBeInTheDocument();
    // And the rest as a crossing's: a danger's "healing" is what one that's gotten worse is filed as.
    expect(screen.getByRole('button', { name: 'Looks dicey now' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ridge closed' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /heal/i })).toBeNull();
  });

  it('waits for the viewer before offering anything, and an edit can add one but bundles none', () => {
    fakes.queries.set('profiles:current', undefined);
    renderPanel(bodyWith([hazard('h1', 'thin_ice', 43.901)]), { editing: true });
    expect(screen.queryByText('Did you see any of these?')).toBeNull();
    expect(screen.queryByText('bundle prompt')).toBeNull();
    expect(screen.getByRole('button', { name: 'Mark one here' })).toBeInTheDocument();
  });

  // Two of a kind read the same without it, on a laptop as on a phone.
  it.each([
    ['on a phone, opening the lake over the sheet', false],
    ['on a laptop, on the map beside it', true],
  ])('says where each one is and shows it: %s', (_, instrument) => {
    const p = renderPanel(
      {
        ...bodyWith([hazard('h1', 'pressure_ridge', 43.901)]),
        landmarks: [
          {
            _id: 'lm',
            name: 'Shakoma Beach',
            kind: 'beach',
            point: { lat: 43.901, lng: -72.15 },
            aliases: [],
            prominence: 1,
          },
        ],
      },
      { instrument },
    );
    expect(document.querySelector('p.font-semibold')?.textContent).toBe(
      'Pressure ridgeBy Shakoma Beach · A spot',
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'See on map: Pressure ridge · By Shakoma Beach' }),
    );
    expect(p.mode()).toEqual({ kind: 'look', hazardId: 'h1', label: 'Pressure ridge' });
  });

  it('an edit lights what the report said when it was posted, until it’s answered again', () => {
    const post = openPostSheet('page', {}, NOW, () => 'id');
    setSheet({ ...post, mode: { kind: 'edit', reportId: 'rep-1' } });
    fakes.queries.set('hazardAnswers:inReport', [{ id: 'h1', verdict: 'still_there' }]);
    fakes.queries.set('hazardAnswers:mine', [
      { hazardId: 'h1', verdict: 'still_there', at: Date.now() },
    ]);
    const p = renderPanel(bodyWith([hazard('h1', 'open_water', 43.901)]), { editing: true });
    const chip = (name: string) => screen.getByRole('button', { name });
    expect(chip('Still there')).toHaveAttribute('aria-pressed', 'true');
    // It's this report's, not one from before it.
    expect(screen.queryByText(/^You answered/)).toBeNull();
    // Not looking wouldn't take it back, so it isn't offered as if it did.
    expect(screen.queryByRole('button', { name: "Didn't look" })).toBeNull();
    // Nothing is sent for one left as it was.
    expect(p.verdicts()).toEqual({});
    fireEvent.click(chip('Healing, not safe'));
    expect(chip('Still there')).toHaveAttribute('aria-pressed', 'false');
    expect(p.verdicts()).toEqual({ h1: 'healing_unsafe' });
  });

  it('an edit sets out from no answer where they’ve answered about it again since', () => {
    const post = openPostSheet('page', {}, NOW, () => 'id');
    setSheet({ ...post, mode: { kind: 'edit', reportId: 'rep-1' } });
    const at = Date.now() - 86_400_000;
    fakes.queries.set('hazardAnswers:inReport', [
      { id: 'h1', verdict: 'still_there', againAt: at },
    ]);
    fakes.queries.set('hazardAnswers:mine', [{ hazardId: 'h1', verdict: 'healing_unsafe', at }]);
    renderPanel(bodyWith([hazard('h1', 'open_water', 43.901)]), { editing: true });
    expect(screen.queryByRole('button', { pressed: true })).toBeNull();
    expect(screen.getByText('You answered “Healing, not safe” yesterday.')).toBeVisible();
  });

  // Whatever came in after them would push them down from under a finger, or change what one says.
  it.each([
    ['whose hazards are whose', 'profiles:current', { _id: 'me' }, {}],
    ['what they’ve answered before', 'hazardAnswers:mine', [], {}],
    [
      'what this report has put up',
      'hazards:listOwn',
      { hazards: [], takenBack: [] },
      {
        hazardIds: ['h7'],
      },
    ],
    ['what the report being edited says', 'hazardAnswers:inReport', [], { editing: true }],
    ['and what that one put up', 'hazards:listForReport', [], { editing: true }],
    ['where their track went', 'gpsActivities:listMine', [], { activityId: 'a1' }],
  ])('asks about none until it knows %s', (_, name, answer, opts) => {
    const post = openPostSheet('page', {}, NOW, () => 'id');
    setSheet({ ...post, mode: { kind: 'edit', reportId: 'rep-1' } });
    fakes.queries.set('hazardAnswers:inReport', []);
    fakes.queries.delete(name);
    const p = renderPanel(bodyWith([hazard('h1', 'open_water', 43.901)]), opts);
    expect(screen.queryByRole('group')).toBeNull();
    // Nor does it say there are none, or nothing at all.
    expect(screen.queryByText(NO_KNOWN_HAZARDS)).toBeNull();
    expect(screen.getByText('Looking up the hazards here…')).toBeVisible();
    fakes.queries.set(name, answer);
    act(() => p.dispatch({ type: 'setHeld', key: 'a' }));
    expect(screen.queryByText('Looking up the hazards here…')).toBeNull();
    expect(screen.getByRole('group')).toBeVisible();
    // Asked again, the ones that are up stay.
    fakes.queries.delete(name);
    act(() => p.dispatch({ type: 'setHeld', key: 'b' }));
    expect(screen.getByRole('group')).toBeVisible();
  });

  it('waits for a track found out about while the section was folded, too', () => {
    fakes.queries.set('gpsActivities:listMine', []);
    const p = renderPanel(bodyWith([hazard('h1', 'open_water', 43.901)]), {
      activityId: 'a1',
      pre: [{ type: 'setCollapsed', section: 'hazards', collapsed: true }],
    });
    fakes.queries.delete('gpsActivities:listMine');
    act(() => p.dispatch({ type: 'setCollapsed', section: 'hazards', collapsed: false }));
    expect(screen.queryByRole('group')).toBeNull();
    fakes.queries.set('gpsActivities:listMine', []);
    act(() => p.dispatch({ type: 'setHeld', key: 'a' }));
    expect(screen.getByRole('group')).toBeVisible();
  });

  it('while the lake is still coming in, neither asks about any nor says there are none', () => {
    renderPanel({ ...bodyWith([hazard('h1', 'thin_ice', 43.901)]), loading: true });
    expect(screen.queryByRole('group')).toBeNull();
    cleanup();
    renderPanel({ ...bodyWith([]), loading: true, hazardsUnread: true });
    expect(screen.queryByText(NO_KNOWN_HAZARDS)).toBeNull();
  });

  // Two words for one answer read as two answers, and one of them isn't on any button here.
  it.each(
    HAZARD_VERDICTS.filter((v) => v !== 'never_existed').flatMap((v) => [
      [v, 'open_water'] as const,
      [v, 'ridge_crossing'] as const,
    ]),
  )(
    'quotes an earlier answer (%s, %s) in the words of the button that gives it',
    (verdict, type) => {
      fakes.queries.set('hazardAnswers:mine', [{ hazardId: 'h1', verdict, at: Date.now() }]);
      renderPanel(bodyWith([hazard('h1', type, 43.901)]));
      const quoted = /“(.+)”/.exec(screen.getByText(/^You answered/).textContent ?? '')?.[1] ?? '';
      fireEvent.click(screen.getByRole('button', { name: quoted }));
      expect(screen.getByRole('button', { name: quoted, pressed: true })).toBeVisible();
    },
  );

  it('says what was last said of each, and what they said of it before', () => {
    const DAY = 86_400_000;
    const seen = {
      type: 'ridge_crossing' as const,
      firstReportedAt: Date.now() - DAY,
      createdAt: Date.now() - DAY,
      lastConfirmedAt: Date.now() - DAY,
      confirmCount: 1,
    };
    fakes.queries.set('hazardAnswers:mine', [
      { hazardId: 'x1', verdict: 'healing_unsafe', at: Date.now() - DAY },
    ]);
    renderPanel(
      bodyWith([
        {
          ...hazard('x1', 'ridge_crossing', 43.901),
          seen,
          healingState: 'healing_unsafe',
          provisional: true,
        },
      ]),
    );
    const row = screen.getByRole('group', { name: /^Ridge crossing/ });
    expect(row).toHaveTextContent(/Dicey/);
    expect(row).toHaveTextContent(/Unconfirmed/);
    expect(row).toHaveTextContent('1 other skater got across too, not yet confirmed by a second');
    expect(row).toHaveTextContent('You answered “Looks dicey now” yesterday.');
    expect(row).not.toHaveTextContent(/heal/i);
    // Answered here, the line stays: going, it would move the answers up from under the finger on one.
    fireEvent.click(screen.getByRole('button', { name: 'Crossed here' }));
    expect(screen.getByText(/^You answered/)).toBeVisible();
    expect(row).toHaveTextContent('Goes in with your report. Press it again to take it back.');
  });

  it('gives an answer in one press, says so, and takes it back in another', () => {
    const p = renderPanel(bodyWith([hazard('h1', 'thin_ice', 43.901)]));
    const healed = screen.getByRole('button', { name: 'Fully healed' });
    const note = () => document.querySelector('[data-slot="answer-given"]')?.textContent;
    expect(note()).toBeUndefined();
    fireEvent.click(healed);
    expect(p.verdicts()).toEqual({ h1: 'fully_healed' });
    expect(note()).toBe('Goes in with your report. Press it again to take it back.');
    fireEvent.click(healed);
    expect(p.verdicts()).toEqual({});
    expect(healed).toHaveAttribute('aria-pressed', 'false');
    expect(note()).toBeUndefined();
  });

  it('keeps every row where it is when a launch is chosen, and answers nothing for a press meant for it', () => {
    const p = renderPanel(
      bodyWith([
        hazard('south', 'thin_ice', 43.901),
        hazard('north', 'open_water', 44.2),
        ...Array.from({ length: 8 }, (_, i) => hazard(`far${i}`, 'overflow', 44.3 + i / 100)),
      ]),
    );
    const order = () =>
      [...document.querySelectorAll('p.font-semibold')].map((row) => row.textContent);
    const before = order();
    expect(before).toHaveLength(8);
    act(() => p.dispatch({ type: 'setScalar', key: 'putInId', value: undefined }));
    act(() => p.dispatch({ type: 'setScalar', key: 'point', value: { lat: 44.37, lng: -72.15 } }));
    expect(order()).toEqual(before);
    // Long enough on the screen to have been aimed at.
    const later = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 1000);
    const at = { clientX: 100, clientY: 400, detail: 1 };
    fireEvent.click(document.body, at);
    fireEvent.click(screen.getAllByRole('button', { name: 'Still there' })[0] as HTMLElement, at);
    expect(p.verdicts()).toEqual({});
    fireEvent.click(screen.getAllByRole('button', { name: 'Still there' })[0] as HTMLElement, {
      ...at,
      clientY: 500,
    });
    expect(p.verdicts()).toEqual({ south: 'still_there' });
    later.mockRestore();
  });

  it.each([
    ['us', 18, '60 ft off'],
    ['metric', 18, '20 m off'],
    ['us', 1, 'you were near it'],
    ['metric', 1, 'you were near it'],
  ] as const)('says how far off their track one was (%s, %i m)', (units, meters, off) => {
    // From the edge of a five-meter spot.
    const lng = -72.15 + (5 + meters) / (111_320 * Math.cos((43.901 * Math.PI) / 180));
    fakes.queries.set('gpsActivities:listMine', [
      {
        activityId: 'a1',
        startTime: NOW,
        path: {
          type: 'LineString',
          coordinates: [
            [lng, 43.9],
            [lng, 43.901],
            [lng, 43.902],
          ],
        },
      },
    ]);
    const spot = hazard('h1', 'thin_ice', 43.901);
    renderPanel(bodyWith([{ ...spot, shape: { ...spot.shape, radiusMeters: 5 } }]), {
      activityId: 'a1',
      units,
    });
    expect(screen.getByText('You skated past these')).toBeVisible();
    expect(document.querySelector('[data-slot="track-says"]')).toHaveTextContent(off);
    // Not in the row's own words, where it would take a line of its own.
    expect(document.querySelector('p.font-semibold')).not.toHaveTextContent(off);
  });

  const lake = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) =>
    hazard(`h${i}`, i % 2 ? 'thin_ice' : 'overflow', 43.9 + i / 100),
  );
  const ids = () =>
    [...document.querySelectorAll('[data-slot="offered-hazards"] [data-hazard]')].map((row) =>
      row.getAttribute('data-hazard'),
    );
  const order = () => document.querySelector('[data-slot="list-order"]')?.textContent;

  it('with no launch said, starts with the bay the lake was found by', () => {
    const body = {
      ...bodyWith(lake),
      bays: [
        {
          id: 'north',
          name: 'North Bay',
          bbox: { minLat: 43.965, maxLat: 44, minLng: -72.2, maxLng: -72.1 },
          polygon: {
            type: 'Polygon' as const,
            coordinates: [
              [
                [-72.2, 43.965],
                [-72.1, 43.965],
                [-72.1, 44],
                [-72.2, 44],
                [-72.2, 43.965],
              ],
            ],
          },
        },
      ],
      bayId: 'north',
    };
    renderPanel(body, { putInId: 'none' });
    expect(order()).toBe('Starts with the ones nearest North Bay');
    expect(new Set(ids().slice(0, 3))).toEqual(new Set(['h7', 'h8', 'h9']));
    expect(ids().slice(3)).toEqual(['h6', 'h5', 'h4', 'h3', 'h2']);
    // A launch they've said is nearer to where they were.
    cleanup();
    forgetOfferedHazards();
    renderPanel(body);
    expect(ids()[0]).toBe('h0');
  });

  it('says which come first, and still says it of that launch once another is chosen', () => {
    const body = bodyWith(lake);
    body.putIns = [
      { ...body.putIns[0], name: 'Fox Landing' } as (typeof body.putIns)[number],
      { id: 'put-2', coord: { lat: 43.99, lng: -72.15 }, name: 'Launch', kind: 'putIn' },
    ];
    const p = renderPanel(body);
    expect(order()).toBe('Starts with the ones nearest Fox Landing');
    act(() => p.dispatch({ type: 'setScalar', key: 'putInId', value: 'put-2' }));
    act(() => p.dispatch({ type: 'setScalar', key: 'point', value: { lat: 43.99, lng: -72.15 } }));
    expect(order()).toBe('Starts with the ones nearest Fox Landing');
    // A report opened with that one, which nobody has named, doesn't call it "Launch".
    cleanup();
    forgetOfferedHazards();
    renderPanel(body, {
      pre: [{ type: 'setScalar', key: 'point', value: { lat: 43.99, lng: -72.15 } }],
      putInId: 'put-2',
    });
    expect(order()).toBe('Starts with the ones nearest your launch');
    // And a spot of their own is one, whatever launch they got on by.
    cleanup();
    forgetOfferedHazards();
    renderPanel(body, {
      pre: [{ type: 'setScalar', key: 'point', value: { lat: 43.95, lng: -72.15 } }],
    });
    expect(order()).toBe('Starts with the ones nearest the spot you marked');
  });

  it('brings in the rest of the lake’s at the end, and puts the keyboard on the first of them', () => {
    const p = renderPanel(bodyWith(lake));
    const before = ids();
    expect(before).toHaveLength(8);
    fireEvent.click(screen.getByRole('button', { name: 'Show the other 2' }));
    expect(ids()).toEqual([...before, 'h8', 'h9']);
    expect(document.activeElement).toHaveAttribute('data-hazard', 'h8');
    expect(screen.queryByRole('button', { name: /^Show the other/ })).toBeNull();
    // They're there already when the launch by them is chosen.
    act(() => p.dispatch({ type: 'setScalar', key: 'point', value: { lat: 43.99, lng: -72.15 } }));
    expect(ids()).toEqual([...before, 'h8', 'h9']);
  });

  it('a second press where that button was answers for none of the rows it brought', () => {
    const p = renderPanel(bodyWith(lake));
    const later = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 5000);
    const at = { clientX: 100, clientY: 400, detail: 1 };
    fireEvent.click(screen.getByRole('button', { name: 'Show the other 2' }), at);
    const last = screen.getAllByRole('button', { name: 'Still there' }).at(-1) as HTMLElement;
    fireEvent.click(last, { ...at, detail: 2 });
    // Nor one a moment after, a little way off: it wasn't there to aim at.
    fireEvent.click(last, { ...at, clientY: 500 });
    expect(p.verdicts()).toEqual({});
    later.mockReturnValue(performance.now() + 500);
    fireEvent.click(last, { ...at, clientY: 500 });
    expect(p.verdicts()).toEqual({ h9: 'still_there' });
    later.mockRestore();
  });

  it('offers their own to go with the report under the rows, where it comes and goes with the time', () => {
    const p = renderPanel(bodyWith(lake));
    expect(screen.queryByText('bundle prompt')).toBeNull();
    act(() =>
      p.dispatch({ type: 'select', field: 'endTime', key: 'at', value: { ms: NOW } } as never),
    );
    const list = document.querySelector('[data-slot="offered-hazards"]') as HTMLElement;
    expect(
      list.compareDocumentPosition(screen.getByText('bundle prompt')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('lights the answer a sighting in this report gave, and theirs over it', () => {
    const at = { type: 'open' as const, where: { sector: 'S' as const } };
    const p = renderPanel(bodyWith([hazard('h1', 'open_water', 43.901)]), {
      pre: [
        { type: 'select', field: 'sightings', key: 'open', value: at },
        { type: 'answerSame', sighting: sheetSightingKey(at) as string, hazardId: 'h1' },
      ],
    });
    const chip = (name: string) => screen.getByRole('button', { name });
    expect(chip('Still there')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(chip('Healing, not safe'));
    expect(chip('Still there')).toHaveAttribute('aria-pressed', 'false');
    expect(p.verdicts()).toEqual({ h1: 'healing_unsafe' });
  });
});
