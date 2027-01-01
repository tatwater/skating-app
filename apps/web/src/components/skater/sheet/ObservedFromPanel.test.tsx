import {
  emptySheet,
  MOVED_SIGHTING_HINT,
  markSpot,
  openPostSheet,
  type SheetAction,
  type SheetReport,
  SIGHTING_FROM_ICE_MESSAGE,
  SIGHTING_NEEDS_VANTAGE_WORDS,
  SIGHTING_PIN_HINT,
  SIGHTING_PIN_REFUSED_HINT,
  SIGHTING_PIN_UNSURE_HINT,
  selectedValues,
  sheetReducer,
  sheetSightingKey,
  TAKEN_BACK_SIGHTING_HINT,
  toReportInput,
  validateReportInput,
  WHOLE_LAKE_PIN_HINT,
  type Where,
} from '@skating/core';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setSheet } from '@/lib/sheetStore';
import { convexReact, fakes, resetFakes } from '../testMocks';
import type { ConsoleMode } from './ConsoleMode';
import { LONG_LAKE, landmarkNamed } from './longLakeStoryData';
import type { SheetBody } from './useSheetBody';

vi.mock('convex/react', () => convexReact);

const { ConsoleModeProvider, useConsoleMode } = await import('./ConsoleMode');
const { HowWasIt, ObservedFromPanel } = await import('./ReportPanels');
const { SAME_HAZARD_WORDS } = await import('./SameHazard');

const NOW = Date.UTC(2026, 0, 10, 20);

/** A pond 3 km long or so, all of whose parts go on the map. */
const POND = {
  waterBodyId: 'wb1',
  name: 'Example Pond',
  polygon: {
    type: 'Polygon',
    coordinates: [
      [
        [-72.17, 43.88],
        [-72.13, 43.88],
        [-72.13, 43.91],
        [-72.17, 43.91],
        [-72.17, 43.88],
      ],
    ],
  },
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
} as unknown as SheetBody;

let mode: ConsoleMode | null = null;

beforeEach(() => {
  resetFakes();
  mode = null;
});

/** Drive the real reducer, so the panel is asserted against the rules and not against a spy. */
function renderPanel(
  pre: SheetAction[] = [],
  {
    body = null,
    editing = false,
    canPin,
  }: { body?: SheetBody | null; editing?: boolean; canPin?: boolean } = {},
) {
  let latest: SheetReport | undefined;
  function Wrapper() {
    const [report, setReport] = useState<SheetReport>(() => ({
      id: 'r1',
      idempotencyKey: 'k1',
      sheet: pre.reduce(sheetReducer, emptySheet(NOW, 'wb1')),
      photos: [],
      keptPhotoIds: [],
      bundleCandidateIds: [],
      unbundledHazardIds: [],
    }));
    latest = report;
    return (
      <ObservedFromPanel
        report={report}
        body={body}
        dispatch={(action) => setReport((r) => ({ ...r, sheet: sheetReducer(r.sheet, action) }))}
        setReport={(update) => setReport(update)}
        gaps={new Set()}
        editing={editing}
        {...(canPin !== undefined ? { canPin } : {})}
        timeZone="America/New_York"
      />
    );
  }
  function ModeProbe() {
    mode = useConsoleMode().mode;
    return null;
  }
  render(
    <ConsoleModeProvider>
      <Wrapper />
      <ModeProbe />
    </ConsoleModeProvider>,
  );
  return () => latest as SheetReport;
}

const post = (report: SheetReport) =>
  validateReportInput(
    { ...toReportInput(report.sheet), skateEndTime: NOW - 3_600_000, skateQuality: 'good' },
    { now: NOW },
  );

const onTheIce: SheetAction = {
  type: 'select',
  field: 'observedFrom',
  key: 'on_ice',
  value: 'on_ice',
};

describe('How did you see it?', () => {
  it('is unanswered until someone answers it, posts that way, and can be unanswered again', () => {
    const get = renderPanel();
    const onIce = screen.getByRole('button', { name: 'On the ice' });
    expect(onIce).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByText('What did you see but not skate?')).not.toBeInTheDocument();
    const unanswered = post(get());
    expect(unanswered.ok && unanswered.normalized).not.toHaveProperty('observedFrom');

    fireEvent.click(onIce);
    expect(onIce).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('What did you see but not skate?')).toBeInTheDocument();
    const answered = post(get());
    expect(answered.ok && answered.normalized.observedFrom).toBe('on_ice');

    fireEvent.click(onIce);
    const again = post(get());
    expect(again.ok && again.normalized).not.toHaveProperty('observedFrom');
  });
});

it('says what it took off Who is it for?, where it was answered, and takes the words back with it', () => {
  const get = renderPanel([
    {
      type: 'select',
      field: 'suitability',
      key: 'not_for_beginners',
      value: 'not_for_beginners',
    },
  ]);
  const words =
    'Who is it for? no longer says Not for beginners, since you weren’t out on the ice.';
  expect(screen.queryByText(words)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'From shore' }));
  expect(screen.getByText(words)).toBeVisible();
  const looked = post(get());
  expect(looked.ok && looked.normalized).not.toHaveProperty('suitability');
  fireEvent.click(screen.getByRole('button', { name: 'On the ice' }));
  expect(screen.queryByText(words)).toBeNull();
  const skated = post(get());
  expect(skated.ok && skated.normalized.suitability).toBe('not_for_beginners');
});

it('says what it took off How was it? with it, and that row offers Poor alone', () => {
  const get = renderPanel([
    { type: 'select', field: 'quality', key: 'great', value: 'great' },
    {
      type: 'select',
      field: 'suitability',
      key: 'beginner_friendly',
      value: 'beginner_friendly',
    },
  ]);
  fireEvent.click(screen.getByRole('button', { name: 'From shore' }));
  expect(
    screen.getByText(
      'How was it? no longer says Great, and Who is it for? no longer says Beginner-friendly, since you weren’t out on the ice.',
    ),
  ).toBeVisible();
  const row = render(
    <HowWasIt
      report={get()}
      body={null}
      dispatch={vi.fn()}
      setReport={vi.fn()}
      gaps={new Set()}
      editing={false}
      timeZone="America/New_York"
    />,
  );
  const inRow = within(row.container);
  for (const name of ['Great', 'Good', 'Fair'])
    expect(inRow.queryByRole('button', { name })).toBeNull();
  expect(inRow.getByRole('button', { name: 'Poor' })).toHaveAttribute('aria-pressed', 'false');
  expect(
    inRow.getByText(
      'We’ve taken off Great, since you weren’t out on the ice. You can pick Poor, or leave it blank.',
    ),
  ).toBeVisible();
  row.unmount();
  fireEvent.click(screen.getByRole('button', { name: 'On the ice' }));
  expect(toReportInput(get().sheet).skateQuality).toBe('great');
});

it('how it was seen taken back leaves what was seen in view, and says what’s wanted', () => {
  const get = renderPanel([
    { type: 'select', field: 'observedFrom', key: 'shore', value: 'shore' },
    { type: 'select', field: 'sightings', key: 'open', value: { type: 'open' } },
  ]);
  expect(screen.queryByText(SIGHTING_NEEDS_VANTAGE_WORDS)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'From shore' }));
  expect(screen.getByRole('button', { name: /Open water/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(screen.getByText(SIGHTING_NEEDS_VANTAGE_WORDS)).toBeInTheDocument();
  // *Post* leads to the answer that's missing.
  expect(document.querySelector('[data-to-fix] button')).toHaveTextContent('On the ice');
  expect(post(get()).ok).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'From shore' }));
  expect(document.querySelector('[data-to-fix]')).toBeNull();
  expect(post(get()).ok).toBe(true);
});

describe('a hazard one of these put on the map, moved there since', () => {
  const open = { type: 'open', where: { sector: 'N' } } as const;
  const key = sheetSightingKey(open);
  const edited = (report: object) => {
    fakes.queries.set('reports:get', report);
    const post = openPostSheet('body', { waterBodyId: 'wb1' }, NOW, () => 'id');
    setSheet({ ...post, mode: { kind: 'edit', reportId: 'r1' } });
    renderPanel(
      [
        { type: 'select', field: 'observedFrom', key: 'shore', value: 'shore' },
        { type: 'select', field: 'sightings', key: 'open', value: open },
      ],
      { editing: true },
    );
  };
  afterEach(() => setSheet(null));

  it('is where it is now', () => {
    edited({ movedSightings: [key] });
    expect(screen.getByText(MOVED_SIGHTING_HINT)).toBeInTheDocument();
    expect(screen.queryByText(TAKEN_BACK_SIGHTING_HINT)).toBeNull();
    // What's said here puts nothing on the map: it's been moved off it.
    expect(screen.queryByText(SIGHTING_PIN_HINT)).toBeNull();
  });

  it('or nowhere, once it’s been taken off the map', () => {
    edited({ movedSightings: [key], movedThenTakenBack: [key] });
    expect(screen.getByText(TAKEN_BACK_SIGHTING_HINT)).toBeInTheDocument();
    expect(screen.queryByText(MOVED_SIGHTING_HINT)).toBeNull();
    // Nothing over it says that it's placed, and it can still be given another.
    expect(screen.queryByText(/All placed/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Change one' }));
    expect(screen.getByText('Where was the open water?')).toBeInTheDocument();
  });
});

describe('What did you see? — located sightings (D210)', () => {
  it('from the ice: asks for the part not skated, opens the where at once, and posts once it has one', () => {
    const get = renderPanel([onTheIce]);
    expect(screen.getByText('What did you see but not skate?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Open water/ }));
    // The one chip tap that opens the where question: from the ice a sighting needs a place.
    expect(screen.getByText('Where was the open water?')).toBeInTheDocument();
    expect(screen.getByText(`Say where — ${SIGHTING_FROM_ICE_MESSAGE}.`)).toBeInTheDocument();
    expect(post(get()).ok).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'South end' }));
    expect(selectedValues(get().sheet, 'sightings')).toEqual([
      { type: 'open', where: { sector: 'S' } },
    ]);
    expect(screen.queryByText(`Say where — ${SIGHTING_FROM_ICE_MESSAGE}.`)).not.toBeInTheDocument();
    const result = post(get());
    expect(result.ok).toBe(true);
    if (result.ok)
      expect(result.normalized.sightings).toEqual([{ type: 'open', where: { sector: 'S' } }]);
  });

  it('the last sighting gone closes the where, so a later one from shore is not asked', () => {
    renderPanel([onTheIce]);
    fireEvent.click(screen.getByRole('button', { name: /Open water/ }));
    expect(screen.getByText('Where was the open water?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Open water/ }));
    fireEvent.click(screen.getByRole('button', { name: /From shore/ }));
    fireEvent.click(screen.getByRole('button', { name: /Frozen over/ }));
    expect(screen.queryByText('Where was it frozen over?')).not.toBeInTheDocument();
  });

  it('a second place for the same sighting, and the pin it makes said aloud (Greptile P1/P2 on #82)', () => {
    const get = renderPanel([onTheIce], { body: POND });
    fireEvent.click(screen.getByRole('button', { name: /Open water/ }));
    fireEvent.click(screen.getByRole('button', { name: 'South end' }));
    // Under the question, so its coming up doesn't move the *Done* they're about to press.
    const hint = screen.getByText(SIGHTING_PIN_HINT);
    const done = screen.getByRole('button', { name: 'Done' });
    expect(done.compareDocumentPosition(hint)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    fireEvent.click(screen.getByRole('button', { name: '+ Another place' }));
    expect(screen.getByRole('tab', { name: /Open water \(2\)/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'North end' }));
    expect(selectedValues(get().sheet, 'sightings')).toEqual([
      { type: 'open', where: { sector: 'S' } },
      { type: 'open', where: { sector: 'N' } },
    ]);
    // Deselecting the chip takes every place it was said of.
    fireEvent.click(screen.getByRole('button', { name: /Open water/ }));
    expect(selectedValues(get().sheet, 'sightings')).toEqual([]);
  });

  it('secondhand: asks what was seen, by whoever it was', () => {
    renderPanel([
      { type: 'select', field: 'observedFrom', key: 'secondhand', value: 'secondhand' },
    ]);
    expect(screen.getByText('What was seen?')).toBeInTheDocument();
    expect(screen.queryByText('What did you see?')).not.toBeInTheDocument();
  });

  it('from shore: any sighting, no where asked for', () => {
    const get = renderPanel([
      { type: 'select', field: 'observedFrom', key: 'shore', value: 'shore' },
    ]);
    expect(screen.getByText('What did you see?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Frozen over/ }));
    expect(screen.queryByText('Where was it frozen over?')).not.toBeInTheDocument();
    expect(post(get()).ok).toBe(true);
  });
});

describe('open water on the whole lake (D695)', () => {
  const ASIDE =
    'Your other answers are set aside. Press “The whole lake” again to bring them back.';
  const ashore: SheetAction = {
    type: 'select',
    field: 'observedFrom',
    key: 'shore',
    value: 'shore',
  };
  const open = (key: string, where?: Where): SheetAction => ({
    type: 'select',
    field: 'sightings',
    key,
    value: { type: 'open', ...(where !== undefined ? { where } : {}) },
  });
  const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
  const whole = () => screen.queryByRole('button', { name: 'The whole lake' });

  it('is the one answer once it’s pressed, is said back, posts, and isn’t promised to the map', () => {
    const get = renderPanel([ashore, open('open', { sector: 'N' }), open('open#2')], {
      body: POND,
    });
    press('1 of 2 to answer');
    press('The whole lake');
    expect(whole()).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.queryByRole('button', { name: '+ Another place' })).toBeNull();
    expect(screen.getByText(`${WHOLE_LAKE_PIN_HINT} ${ASIDE}`)).toBeInTheDocument();
    expect(screen.queryByText(/Mark the water/)).toBeNull();
    press('Done');
    expect(screen.getByRole('button', { name: 'The whole lake. Change it' })).toBeInTheDocument();
    // Said on the second card, and the kind of thing seen is still the one that's pressed: and heard.
    const kind = () => screen.getByRole('button', { name: 'Open water, the whole lake' });
    expect(kind()).toHaveAttribute('aria-pressed', 'true');
    expect(kind()).toHaveTextContent('◆ whole lake');
    const sent = post(get());
    expect(sent.ok && sent.normalized.sightings).toEqual([
      { type: 'open', where: { extent: 'whole' } },
    ]);
  });

  it('a place pressed after it takes its place, and the others are back', () => {
    const get = renderPanel(
      [ashore, open('open', { sector: 'N' }), open('open#2', { words: 'off the red barn' })],
      { body: POND },
    );
    press('All placed. Change one');
    press('The whole lake');
    press('South end');
    expect(whole()).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('tab', { name: 'Open water (2)' })).toBeInTheDocument();
    expect(selectedValues(get().sheet, 'sightings')).toEqual([
      { type: 'open', where: { sector: 'S' } },
      { type: 'open', where: { words: 'off the red barn' } },
    ]);
  });

  it('with nothing else said, has nothing to say of what’s aside', () => {
    renderPanel([ashore, open('open')], { body: POND });
    press('1 of 1 to answer');
    press('The whole lake');
    expect(screen.getByText(WHOLE_LAKE_PIN_HINT)).toBeInTheDocument();
  });

  it('puts the rest of what they saw aside, and comes off when any of it is said after', () => {
    const get = renderPanel([ashore, open('open')], { body: POND });
    const lit = () =>
      screen
        .getAllByRole('button', { name: /^(Open water|Skim ice|Frozen over|Snow-covered)/ })
        .filter((b) => b.getAttribute('aria-pressed') === 'true')
        .map((b) => b.getAttribute('aria-label'));
    press('Snow-covered');
    press('2 of 2 to answer');
    press('The whole lake');
    expect(lit()).toEqual(['Open water, the whole lake']);
    press('The whole lake');
    expect(lit()).toEqual(['Open water', 'Snow-covered']);
    press('The whole lake');
    press('Frozen over');
    expect(lit()).toEqual(['Open water', 'Frozen over', 'Snow-covered']);
    expect(whole()).toHaveAttribute('aria-pressed', 'false');
    expect(post(get()).ok).toBe(true);
  });

  it('isn’t asked of skim ice, or of somebody on the ice', () => {
    renderPanel([
      ashore,
      { type: 'select', field: 'sightings', key: 'skim', value: { type: 'skim' } },
    ]);
    press('1 of 1 to answer');
    expect(screen.getByRole('button', { name: 'Mostly' })).toBeInTheDocument();
    expect(whole()).toBeNull();
    press(/Skim ice/);
    press(/On the ice|On ice/);
    press(/Open water/);
    expect(screen.getByRole('button', { name: 'Mostly' })).toBeInTheDocument();
    expect(whole()).toBeNull();
  });

  it('said, and then they were on the ice: the place is asked for again, and it doesn’t look chosen', () => {
    const get = renderPanel([ashore, open('open', { extent: 'whole' })], { body: POND });
    press(/On the ice|On ice/);
    expect(screen.getByText(`Say where — ${SIGHTING_FROM_ICE_MESSAGE}.`)).toBeInTheDocument();
    expect(post(get()).ok).toBe(false);
    press('1 of 1 to answer');
    expect(whole()).toBeNull();
    expect(screen.queryByText(/the whole lake/i)).toBeNull();
    expect(screen.getByRole('button', { name: 'Open water' })).toBeInTheDocument();
    press('South end');
    expect(post(get()).ok).toBe(true);
  });
});

/** Whatever was said, they're told before they post whether anyone will see it on the map (D3). */
describe('will it be on the map?', () => {
  const open = (where?: Where): SheetAction => ({
    type: 'select',
    field: 'sightings',
    key: 'open',
    value: { type: 'open', ...(where !== undefined ? { where } : {}) },
  });
  const NOT_YET = '“Open water” won’t be on the map yet. Mark the water to put it there.';
  const landmark = landmarkNamed('Burlington');
  const burlington: Where = {
    point: {
      coord: landmark.point,
      radiusMeters: 75,
      name: landmark.name,
      landmarkId: landmark._id,
      byName: true,
    },
  };

  it('a landmark by name is somewhere to look: still to answer, and not on the map till the water’s marked', () => {
    renderPanel([onTheIce, open(burlington)], { body: LONG_LAKE });
    expect(screen.getByText(NOT_YET)).toBeInTheDocument();
    expect(screen.queryByText(SIGHTING_PIN_HINT)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '1 of 1 to answer' }));
    expect(screen.getByText(/Now click the water you mean by Burlington/)).toBeInTheDocument();
    // The instrument takes the press, off the town and on the lake.
    act(() => {
      if (mode?.kind !== 'where') throw new Error('no question');
      expect(mode.marksWater).toBe(true);
      mode.onChange(markSpot(mode.where, { lat: 44.4759, lng: -73.235 }, LONG_LAKE));
    });
    expect(screen.getByText(SIGHTING_PIN_HINT)).toBeInTheDocument();
    expect(screen.queryByText(NOT_YET)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('button', { name: 'All placed. Change one' })).toBeInTheDocument();
  });

  it('a click too far off is told so, and the next one nearer in is by the landmark again', () => {
    renderPanel([onTheIce, open(burlington)], { body: LONG_LAKE });
    fireEvent.click(screen.getByRole('button', { name: '1 of 1 to answer' }));
    const click = (lat: number, lng: number) =>
      act(() => {
        if (mode?.kind !== 'where') throw new Error('no question');
        mode.onChange(markSpot(mode.where, { lat, lng }, LONG_LAKE, mode.letGo));
      });
    click(44.3, -73.33);
    expect(screen.getByText(/too far from Burlington/)).toBeInTheDocument();
    click(44.4759, -73.235);
    expect(screen.queryByText(/too far from Burlington/)).toBeNull();
    // Called something else on purpose, it was never too far.
    fireEvent.click(screen.getByRole('button', { name: /^Not Burlington/ }));
    expect(screen.queryByText(/too far from Burlington/)).toBeNull();
  });

  it('a landmark inside a bay: all of the bay is on the map, and the water by the landmark is asked for', () => {
    const island = landmarkNamed('Savage Island');
    const where: Where = {
      subAreaId: 'inland',
      point: {
        coord: island.point,
        radiusMeters: 75,
        name: island.name,
        landmarkId: island._id,
        byName: true,
      },
    };
    const get = renderPanel([onTheIce, open(where)], { body: LONG_LAKE });
    const ALL =
      'All of Inland Sea goes on the map for now. Mark the water to show just the part you mean.';
    expect(screen.getByText(ALL)).toBeInTheDocument();
    // It's answered: nobody has to narrow it.
    expect(post(get()).ok).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'All placed. Change one' }));
    expect(screen.getByText(/Now click the water you mean by Savage Island/)).toBeInTheDocument();
    const near = { lat: island.point.lat - 0.008, lng: island.point.lng };
    act(() => {
      if (mode?.kind !== 'where') throw new Error('no question');
      mode.onChange(markSpot(mode.where, near, LONG_LAKE, mode.letGo));
    });
    expect(screen.queryByText(ALL)).toBeNull();
    expect(screen.queryByText(/Now click the water/)).toBeNull();
    expect(screen.getByText('Inland Sea near Savage Island')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'How much water' })).toBeInTheDocument();
  });

  it('a bay too long to mean all of is asked for the water too, and only asked', () => {
    renderPanel([onTheIce, open({ subAreaId: 'inland' })], { body: LONG_LAKE });
    expect(screen.getByText(/^All of Inland Sea goes on the map for now/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'All placed. Change one' }));
    expect(screen.getByText('Now click the water you mean in Inland Sea.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Malletts Bay' }));
    expect(screen.queryByText(/Now click the water/)).toBeNull();
  });

  it('only in words is an answer, and one that isn’t on the map', () => {
    const get = renderPanel([onTheIce, open({ words: 'off the red barn' })], { body: LONG_LAKE });
    expect(screen.getByText(NOT_YET)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'All placed. Change one' })).toBeInTheDocument();
    expect(post(get()).ok).toBe(true);
  });

  it('a side of a long lake said before it stopped being offered stays, is sent as it was, and is told', () => {
    const get = renderPanel([onTheIce, open({ sector: 'E' })], { body: LONG_LAKE, editing: true });
    // Cut from ten thousand points its east side fits no hazard; these few hundred do.
    expect(screen.getByText(SIGHTING_PIN_HINT)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'All placed. Change one' }));
    expect(screen.getByRole('button', { name: 'East side' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.queryByRole('button', { name: 'West side' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    const sent = post(get());
    expect(sent.ok && sent.normalized.sightings).toEqual([
      { type: 'open', where: { sector: 'E' } },
    ]);
  });

  it('says it can’t tell while the lake’s shape is missing, and never that it will', () => {
    renderPanel([onTheIce, open({ sector: 'N' })], { body: { ...POND, polygon: null } });
    expect(screen.getByText(SIGHTING_PIN_UNSURE_HINT)).toBeInTheDocument();
    expect(screen.queryByText(SIGHTING_PIN_HINT)).toBeNull();
  });

  it('tells someone who can’t post hazards that theirs is only in the report', () => {
    renderPanel([onTheIce, open({ sector: 'N' })], { body: POND, canPin: false });
    expect(screen.getByText(SIGHTING_PIN_REFUSED_HINT)).toBeInTheDocument();
    expect(screen.queryByText(SIGHTING_PIN_HINT)).toBeNull();
  });

  it('from the ice with no place yet, only the place is asked for', () => {
    renderPanel([onTheIce, open()], { body: POND });
    expect(screen.getByText(`Say where — ${SIGHTING_FROM_ICE_MESSAGE}.`)).toBeInTheDocument();
    expect(screen.queryByText(NOT_YET)).toBeNull();
  });
});

/**
 * A sighting in a report is never taken as word of somebody else's hazard unless they say so: this is
 * where they're asked.
 */
describe('is that the one you mean?', () => {
  const DAY = 86_400_000;
  const point = { coord: { lat: 43.9, lng: -72.15 }, radiusMeters: 75 };
  const cove = { type: 'open' as const, where: { point } };
  const KEY = sheetSightingKey(cove) as string;
  const seen = (value: unknown = cove, key = 'open'): SheetAction =>
    ({ type: 'select', field: 'sightings', key, value }) as SheetAction;
  const body = {
    ...POND,
    hazards: [{ id: 'h1', type: 'open_water', seen: { firstReportedAt: Date.now() - DAY } }],
  } as unknown as SheetBody;
  const asks = (...rows: { sighting: string; hazardId: string }[]) =>
    fakes.queries.set('sightingMatches:toAskAbout', rows);
  const chip = (name: string | RegExp) => screen.getByRole('button', { name });

  it('says which one it is and when it was reported, and what no answer does', () => {
    asks({ sighting: KEY, hazardId: 'h1' });
    const get = renderPanel([seen()], { body });
    const question = screen.getByRole('group', { name: /Is that the one you mean/ });
    expect(question).toHaveTextContent(
      /open water .*reported yesterday\. Is that the one you mean\?/,
    );
    expect(question).toHaveTextContent(SAME_HAZARD_WORDS.unanswered);
    expect(toReportInput(get().sheet)).not.toHaveProperty('sameAs');
  });

  it('two places marked alike: each question says which of them, and which hazard, it’s about', () => {
    const south = {
      type: 'open' as const,
      where: { point: { coord: { lat: 43.89, lng: -72.15 }, radiusMeters: 75 } },
    };
    const lead = (id: string, lat: number) => ({
      id,
      type: 'open_water',
      seen: { firstReportedAt: Date.now() - DAY },
      subAreaName: 'North Cove',
      bbox: { minLat: lat, maxLat: lat, minLng: -72.15, maxLng: -72.15 },
    });
    asks(
      { sighting: KEY, hazardId: 'h1' },
      { sighting: sheetSightingKey(south) as string, hazardId: 'h2' },
    );
    renderPanel([seen(), seen(south, 'open:2')], {
      body: { ...body, hazards: [lead('h1', 43.9), lead('h2', 43.89)] } as unknown as SheetBody,
    });
    const questions = screen.getAllByRole('group', { name: /Is that the one you mean/ });
    expect(questions).toHaveLength(2);
    expect(questions[0]).toHaveTextContent(/^Open water, part of the lake, the north one\./);
    expect(questions[0]).toHaveTextContent('The one on the map: North Cove, the north one');
    expect(questions[1]).toHaveTextContent(/^Open water, part of the lake, the south one\./);
    expect(questions[1]).toHaveTextContent('The one on the map: North Cove, the south one');
  });

  it('takes either answer, says what it does, and never holds the post', () => {
    asks({ sighting: KEY, hazardId: 'h1' });
    const get = renderPanel([onTheIce, seen()], { body });
    fireEvent.click(chip(SAME_HAZARD_WORDS.yes));
    expect(chip(SAME_HAZARD_WORDS.yes)).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(SAME_HAZARD_WORDS.same)).toBeInTheDocument();
    expect(toReportInput(get().sheet).sameAs).toEqual([{ sighting: KEY, hazardId: 'h1' }]);
    fireEvent.click(chip(SAME_HAZARD_WORDS.no));
    expect(chip(SAME_HAZARD_WORDS.yes)).toHaveAttribute('aria-pressed', 'false');
    expect(chip(SAME_HAZARD_WORDS.no)).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(SAME_HAZARD_WORDS.different)).toBeInTheDocument();
    expect(toReportInput(get().sheet)).not.toHaveProperty('sameAs');
    expect(post(get()).ok).toBe(true);
  });

  it('shows the one it means on the map, whatever the map was asking', () => {
    asks({ sighting: KEY, hazardId: 'h1' });
    renderPanel([seen()], { body });
    fireEvent.click(screen.getByRole('button', { name: /See on map/ }));
    expect(mode).toMatchObject({ kind: 'look', hazardId: 'h1' });
  });

  it('goes on asking about the one they said it was, though a closer one has gone up since', () => {
    const closer = { id: 'h2', type: 'open_water', seen: { firstReportedAt: Date.now() } };
    asks({ sighting: KEY, hazardId: 'h1' });
    const get = renderPanel([seen()], {
      body: { ...body, hazards: [...body.hazards, closer] } as SheetBody,
    });
    fireEvent.click(chip(SAME_HAZARD_WORDS.yes));
    asks({ sighting: KEY, hazardId: 'h2' });
    fireEvent.click(chip(/Skim ice/));
    expect(chip(SAME_HAZARD_WORDS.yes)).toHaveAttribute('aria-pressed', 'true');
    expect(toReportInput(get().sheet).sameAs).toEqual([{ sighting: KEY, hazardId: 'h1' }]);
    // A different one, then, and the closer is the one to ask about.
    fireEvent.click(chip(SAME_HAZARD_WORDS.no));
    fireEvent.click(chip(SAME_HAZARD_WORDS.yes));
    expect(toReportInput(get().sheet).sameAs).toEqual([{ sighting: KEY, hazardId: 'h2' }]);
  });

  it('either answer is taken back by the press that gave it, and says so', () => {
    asks({ sighting: KEY, hazardId: 'h1' });
    const get = renderPanel([seen()], { body });
    for (const [answer, says] of [
      [SAME_HAZARD_WORDS.yes, SAME_HAZARD_WORDS.same],
      [SAME_HAZARD_WORDS.no, SAME_HAZARD_WORDS.different],
    ] as const) {
      fireEvent.click(chip(answer));
      expect(chip(answer)).toHaveAttribute('aria-pressed', 'true');
      expect(says).toContain('Press it again to take it back.');
      const shown = [...document.querySelectorAll('[aria-hidden="false"]')];
      expect(shown.some((node) => node.textContent === says)).toBe(true);
      fireEvent.click(chip(answer));
      expect(chip(answer)).toHaveAttribute('aria-pressed', 'false');
      expect(toReportInput(get().sheet)).not.toHaveProperty('sameAs');
    }
  });

  it('waits for the lake’s own list to have the hazard, to say what it is', () => {
    asks({ sighting: KEY, hazardId: 'h9' });
    renderPanel([seen()], { body });
    expect(screen.queryByRole('group', { name: /Is that the one you mean/ })).toBeNull();
  });

  it('stays up while another sighting is asked about', () => {
    asks({ sighting: KEY, hazardId: 'h1' });
    renderPanel([seen()], { body });
    fakes.queries.delete('sightingMatches:toAskAbout');
    fireEvent.click(screen.getByRole('button', { name: /Skim ice/ }));
    expect(screen.getByRole('group', { name: /Is that the one you mean/ })).toBeInTheDocument();
  });

  it('one that couldn’t be asked leaves the report as it was, and the sighting a hazard of its own', () => {
    fakes.queries.set('sightingMatches:toAskAbout', new Error('Function execution timed out'));
    const get = renderPanel([seen()], { body });
    expect(screen.queryByRole('group', { name: /Is that the one you mean/ })).toBeNull();
    expect(screen.getByText(SIGHTING_PIN_HINT)).toBeInTheDocument();
    expect(toReportInput(get().sheet)).not.toHaveProperty('sameAs');
  });

  it('says a new hazard goes on the map only while one will', () => {
    asks({ sighting: KEY, hazardId: 'h1' });
    renderPanel([seen()], { body });
    expect(screen.getByText(SIGHTING_PIN_HINT)).toBeInTheDocument();
    fireEvent.click(chip(SAME_HAZARD_WORDS.yes));
    expect(screen.queryByText(SIGHTING_PIN_HINT)).toBeNull();
    fireEvent.click(chip(SAME_HAZARD_WORDS.no));
    expect(screen.getByText(SIGHTING_PIN_HINT)).toBeInTheDocument();
  });

  it('read out when it comes up, and not again for a draft that’s opened with it', () => {
    asks({ sighting: KEY, hazardId: 'h1' });
    renderPanel([seen()], { body });
    const said = () => document.querySelector('[data-slot="same-hazard-asked"]');
    expect(said()).toHaveAttribute('role', 'status');
    expect(said()).toBeEmptyDOMElement();
    const skim = { type: 'skim' as const };
    asks(
      { sighting: KEY, hazardId: 'h1' },
      { sighting: sheetSightingKey(skim) as string, hazardId: 'h1' },
    );
    fireEvent.click(chip('Skim ice'));
    expect(said()).toHaveTextContent(/^Skim ice\. .*Is that the one you mean\?$/);
    // Answered, there's nothing left to say.
    fireEvent.click(
      screen.getAllByRole('button', { name: SAME_HAZARD_WORDS.no }).at(-1) as Element,
    );
    expect(said()).toBeEmptyDOMElement();
  });

  it('two at once each say what was seen', () => {
    const other = { type: 'skim' as const, where: { point } };
    asks(
      { sighting: KEY, hazardId: 'h1' },
      { sighting: sheetSightingKey(other) as string, hazardId: 'h1' },
    );
    renderPanel([seen(), seen(other, 'skim')], { body });
    const groups = screen.getAllByRole('group', { name: /Is that the one you mean/ });
    expect(groups).toHaveLength(2);
    expect(groups[0]?.querySelector('strong')).toBeInTheDocument();
  });

  it('calls a part of the lake what the sheet does: the long north shore is a side', () => {
    const north = { type: 'open' as const, where: { sector: 'N' as const } };
    const ring = [
      [-72.3, 43.9],
      [-72.1, 43.9],
      [-72.1, 43.93],
      [-72.3, 43.93],
      [-72.3, 43.9],
    ];
    asks({ sighting: sheetSightingKey(north) as string, hazardId: 'h1' });
    renderPanel([seen(north)], {
      body: { ...body, silhouette: { rings: [ring] } } as unknown as SheetBody,
    });
    expect(screen.getByRole('group', { name: /north side/ })).toBeInTheDocument();
  });

  it('asks only of one with a spot on this lake, naming the spot or not, and which report it’s in', () => {
    renderPanel([seen({ type: 'open' })], { body });
    renderPanel([seen({ type: 'frozen', where: { point } }, 'frozen')], { body });
    expect(fakes.calls.filter((c) => c.name === 'sightingMatches:toAskAbout')).toEqual([]);
    renderPanel(
      [
        seen({
          type: 'open',
          where: { point: { ...point, name: 'Mill Cove' }, words: 'by the culvert' },
        }),
      ],
      {
        body,
        editing: true,
      },
    );
    expect(fakes.calls.filter((c) => c.name === 'sightingMatches:toAskAbout').at(-1)?.args).toEqual(
      {
        waterBodyId: 'wb1',
        sightings: [cove],
        own: [],
        posted: 'r1',
      },
    );
    expect(fakes.unstableQueries).toBe(0);
  });
});
