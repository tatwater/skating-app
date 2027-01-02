import {
  addSpotWords,
  emptySheet,
  humanizeEnum,
  type LocatedFieldKey,
  NO_PLACE_BY_THAT_NAME,
  type ObservedFrom,
  type ReportSheetState,
  type SheetAction,
  type SheetLandmark,
  type SheetReport,
  SIGHTING_LABELS,
  type Sighting,
  type SilhouetteData,
  SPOT_NAME_HINT,
  sheetReducer,
  silhouetteRings,
  spotUnsaidWords,
  whereCardsFor,
} from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { ConvexProviderWithAuth, ConvexReactClient } from 'convex/react';
import type { Polygon } from 'geojson';
import { type CSSProperties, type ReactNode, useReducer, useRef, useState } from 'react';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { phoneScreen } from '@/components/kit/storyKit';
import { cn } from '@/lib/utils';
import { MASCOMA_INTERIOR, MASCOMA_RINGS } from '../map/mapStoryData';
import { ConsoleModeProvider, useConsoleMode } from './ConsoleMode';
import { flatMap, LakeGround } from './flatMapStory';
import { InstrumentOverlay } from './InstrumentOverlay';
import { pickOnInstrument } from './instrumentPick';
import { mapProjection } from './instrumentProjection';
import { LONG_LAKE } from './longLakeStoryData';
import { ObservedFromPanel } from './ReportPanels';
import { SHEET_COLUMN, SHEET_QUESTIONS } from './sheetFrame';
import { ThicknessPanel } from './ThicknessPanel';
import { useHoldStill } from './useHoldStill';
import type { SheetBody } from './useSheetBody';
import { WhereCards } from './WhereCards';

/**
 * Saying where something was, on a lake short enough to show whole (Mascoma's outline; its bays and landmarks
 * are made up) and on one too long to (Champlain): the same questions, in the same order, beside the lake on a
 * desk and by themselves on a phone.
 */
const meta = {
  title: 'Skater/Saying where',
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const NOW = Date.UTC(2027, 0, 16, 16, 52);

const OUTLINE: Polygon = {
  type: 'Polygon',
  coordinates: MASCOMA_RINGS.map((r) => r.map(([lng, lat]) => [lng, lat])),
};
const SILHOUETTE: SilhouetteData = { ...silhouetteRings(OUTLINE), origin: MASCOMA_INTERIOR };

const box = (west: number, south: number, east: number, north: number): Polygon => ({
  type: 'Polygon',
  coordinates: [
    [
      [west, south],
      [east, south],
      [east, north],
      [west, north],
      [west, south],
    ],
  ],
});

const landmark = (
  name: string,
  kind: SheetLandmark['kind'],
  lng: number,
  lat: number,
  prominence: number,
): SheetLandmark => ({ _id: name, name, kind, point: { lat, lng }, aliases: [], prominence });

const ORDINARY: SheetBody = {
  waterBodyId: 'mascoma',
  name: 'Mascoma Lake',
  polygon: OUTLINE,
  silhouette: SILHOUETTE,
  frame: null,
  bays: [
    { id: 'hogback', name: 'Hogback Bay', polygon: box(-72.1835, 43.6385, -72.162, 43.651) },
    { id: 'mill', name: 'Mill Cove', polygon: box(-72.1315, 43.6055, -72.1195, 43.6165) },
  ],
  landmarks: [
    landmark('Loon Island', 'island', -72.1426, 43.6302, 9),
    landmark('Shaker Point', 'point', -72.1475, 43.6232, 8),
    landmark('Enfield', 'settlement', -72.1505, 43.6385, 7),
    landmark('Lakeside Beach', 'beach', -72.1543, 43.6351, 6),
    landmark('Birch Point', 'point', -72.1378, 43.6158, 5),
    landmark('Gull Rock', 'island', -72.1598, 43.6352, 4),
    landmark('Cedar Point', 'point', -72.1668, 43.6412, 3),
    landmark('Mill Dam', 'point', -72.1222, 43.6077, 2),
    landmark('Smith Pond Brook', 'point', -72.1352, 43.6237, 1),
    landmark('Otter Ledge', 'point', -72.1706, 43.6459, 1),
  ],
  putIns: [],
  parking: [],
  hazards: [],
  recentCards: [],
  sunAt: () => null,
  timeZone: 'America/New_York',
};

const W = 920;
const H = 780;

/** The lake, standing in for the instrument: it takes the press the real one does. */
function Lake({ body }: { body: SheetBody }) {
  const { mode } = useConsoleMode();
  const silhouette = body.silhouette as SilhouetteData;
  const [map] = useState(() => flatMap(silhouette, W, H));
  return (
    <button
      type="button"
      aria-label="The lake"
      data-slot="story-lake"
      className="relative shrink-0 cursor-crosshair overflow-hidden border-0 bg-bg p-0"
      style={{ width: W, height: H, '--map-ground': 'var(--bg)' } as CSSProperties}
      onClick={(e) => {
        const at = e.currentTarget.getBoundingClientRect();
        const { lat, lng } = map.unproject([e.clientX - at.left, e.clientY - at.top]);
        pickOnInstrument(
          mode,
          { lat, lng },
          {
            projection: mapProjection(map),
            silhouette,
            pins: [],
            landmarks: body.landmarks,
            bays: body.bays,
            outline: body.polygon,
            onRefuse: () => {},
          },
        );
      }}
    >
      <LakeGround map={map} silhouette={silhouette} />
      <InstrumentOverlay
        map={map}
        mode={mode}
        silhouette={silhouette}
        lake={body}
        marks={{ pins: [], hazards: [], photos: [] }}
      />
    </button>
  );
}

/** The cards over one of the sheet's fields, as its panel has them. */
function Cards({
  body,
  field,
  said,
}: {
  body: SheetBody;
  field: LocatedFieldKey;
  said: readonly SheetAction[];
}) {
  const [sheet, dispatch] = useReducer(
    sheetReducer,
    said.reduce(sheetReducer, emptySheet(NOW, body.waterBodyId)),
  );
  const [active, setActive] = useState<string | null>(null);
  const [open, setOpen] = useState(true);
  const cards = whereCardsFor(
    sheet,
    field,
    dispatch,
    { label: field === 'sightings' ? (t) => SIGHTING_LABELS[t as Sighting] : humanizeEnum },
    body,
  );
  return (
    <WhereCards
      cards={cards}
      body={body}
      open={open}
      onClose={() => setOpen(false)}
      activeId={active}
      onActivate={setActive}
    />
  );
}

function Thickness({ body, said }: { body: SheetBody; said: readonly SheetAction[] }) {
  const [report, setReport] = useState<SheetReport>(() => ({
    id: 'r1',
    idempotencyKey: 'k1',
    sheet: said.reduce(sheetReducer, emptySheet(NOW, body.waterBodyId)) as ReportSheetState,
    photos: [],
    keptPhotoIds: [],
    bundleCandidateIds: [],
    unbundledHazardIds: [],
  }));
  return (
    <ThicknessPanel
      report={report}
      body={body}
      dispatch={(action) => setReport((r) => ({ ...r, sheet: sheetReducer(r.sheet, action) }))}
      setReport={(update) => setReport(update)}
      gaps={new Set()}
      editing={false}
      timeZone="America/New_York"
    />
  );
}

/** How they saw it, by itself over the thickness that goes by it. */
function FromAndThickness() {
  const [sheet, dispatch] = useReducer(sheetReducer, emptySheet(NOW, 'mascoma'));
  const report: SheetReport = {
    id: 'r1',
    idempotencyKey: 'k1',
    sheet,
    photos: [],
    keptPhotoIds: [],
    bundleCandidateIds: [],
    unbundledHazardIds: [],
  };
  const saw = (value: ObservedFrom, words: string) => (
    <button
      type="button"
      onClick={() => dispatch({ type: 'select', field: 'observedFrom', key: value, value })}
    >
      {words}
    </button>
  );
  return (
    <>
      <ThicknessPanel
        report={report}
        body={ORDINARY}
        dispatch={dispatch}
        setReport={() => {}}
        gaps={new Set()}
        editing={false}
        timeZone="America/New_York"
      />
      {saw('shore', 'From shore')}
      {saw('on_ice', 'On the ice')}
    </>
  );
}

const offline = new ConvexReactClient('https://example.invalid', {
  skipConvexDeploymentUrlCheck: true,
});
const signedOut = () => ({
  isLoading: false,
  isAuthenticated: false,
  fetchAccessToken: async () => null,
});

interface Scene {
  body?: SheetBody;
  /** The field the cards are over; `thickness` is its panel. */
  field?: LocatedFieldKey | 'thickness';
  said: readonly SheetAction[];
  /** Something other than a field's question. */
  panel?: ReactNode;
}

const Ask = ({ body = ORDINARY, field = 'iceTypes', said, panel }: Scene) =>
  panel !== undefined ? (
    panel
  ) : field === 'thickness' ? (
    <Thickness body={body} said={said} />
  ) : (
    <Cards body={body} field={field} said={said} />
  );

const desk = (scene: Scene, play?: Story['play']): Story => ({
  render: () => (
    <ConvexProviderWithAuth client={offline} useAuth={signedOut}>
      <ConsoleModeProvider>
        <div className="flex min-h-svh gap-(--space-6) bg-bg p-(--space-6)">
          <Lake body={scene.body ?? ORDINARY} />
          <div className="w-[25rem]">
            <Ask {...scene} />
          </div>
        </div>
      </ConsoleModeProvider>
    </ConvexProviderWithAuth>
  ),
  ...(play ? { play } : {}),
});

const phone = (scene: Scene, play?: Story['play']): Story => ({
  tags: ['!dev'],
  render: () => (
    <ConvexProviderWithAuth client={offline} useAuth={signedOut}>
      <ConsoleModeProvider instrument={false}>
        <div data-phone="" className="min-h-svh bg-bg p-(--space-4)">
          <Ask {...scene} />
        </div>
      </ConsoleModeProvider>
    </ConvexProviderWithAuth>
  ),
  ...(play ? { play } : {}),
});

const ICE: SheetAction[] = [
  { type: 'select', field: 'iceTypes', key: 'black_ice', value: { type: 'black_ice' } },
];
const DRILLED: SheetAction[] = [
  {
    type: 'select',
    field: 'thickness',
    key: 'reading:1',
    value: { method: 'measured', valueCm: 10.16 },
  },
];

const TWO: SheetAction[] = [
  {
    type: 'select',
    field: 'iceTypes',
    key: 'black_ice',
    value: { type: 'black_ice', where: { subAreaId: 'mill', extent: 'patches' } },
  },
  { type: 'select', field: 'iceTypes', key: 'snow_ice', value: { type: 'snow_ice' } },
];
const NORTH: SheetAction[] = [
  {
    type: 'select',
    field: 'iceTypes',
    key: 'black_ice',
    value: { type: 'black_ice', where: { sector: 'N' } },
  },
];
const MARKED: SheetAction[] = [
  {
    type: 'select',
    field: 'iceTypes',
    key: 'black_ice',
    value: {
      type: 'black_ice',
      where: { point: { coord: { lat: 43.6272, lng: -72.1462 }, radiusMeters: 75 } },
    },
  },
];

/** A press while the question is still coming into view is nobody's, so it's pressed until it's taken. */
const press = (root: HTMLElement, name: string, taken: () => unknown) =>
  waitFor(async () => {
    await userEvent.click(within(root).getByRole('button', { name }));
    await expect(taken()).toBeTruthy();
  });
const answer = (root: HTMLElement) =>
  root.querySelector<HTMLElement>('[data-slot="where-answer"]')?.textContent ?? '';
/** Nothing runs off the side of the screen it's on. */
const fits = () =>
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);

/** What's asked, top to bottom, by the first of each. */
const inOrder = async (root: HTMLElement, names: readonly string[]) => {
  const q = within(root);
  const tops = names.map(
    (name) =>
      (name === 'search'
        ? q.getByRole('searchbox')
        : q.getByRole('button', { name })
      ).getBoundingClientRect().top,
  );
  await expect(tops).toEqual([...tops].sort((a, b) => a - b));
};

const ORDER = ['search', 'Mill Cove', 'Loon Island', 'A point on the lake', 'North end', 'Mostly'];
const LONG_ORDER = ['search', 'Burlington', 'A point on the lake', 'Near shore', 'Mostly'];
const MEASURED_ORDER = ['A point on the lake', 'North end', 'search', 'Mill Cove'];

/** Find it, or point at it; then its part; and last how much of it. */
export const AnOrdinaryLake = desk({ said: ICE }, ({ canvasElement }) =>
  inOrder(canvasElement, ORDER),
);
export const AnOrdinaryLakeOnAPhone = phone({ said: ICE }, async ({ canvasElement }) => {
  await phoneScreen(390, 844);
  await inOrder(canvasElement, ORDER);
  await fits();
});
export const ALongLake = desk({ body: LONG_LAKE, said: ICE }, ({ canvasElement }) =>
  inOrder(canvasElement, LONG_ORDER),
);
export const ALongLakeOnAPhone = phone(
  { body: LONG_LAKE, said: ICE },
  async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    await inOrder(canvasElement, LONG_ORDER);
    await fits();
  },
);

/** One place, and nothing about how much of the lake. */
const measured: Story['play'] = async ({ canvasElement }) => {
  await userEvent.click(within(canvasElement).getByRole('button', { name: 'Choose on the lake' }));
  await inOrder(canvasElement, MEASURED_ORDER);
  await expect(within(canvasElement).queryByRole('button', { name: 'Mostly' })).toBeNull();
};
export const AMeasurement = desk({ field: 'thickness', said: DRILLED }, measured);
export const AMeasurementOnAPhone = phone(
  { field: 'thickness', said: DRILLED },
  async (context) => {
    await phoneScreen(390, 844);
    await measured(context);
    await fits();
  },
);

/** It was taken in one place: put in another it says it moved, and there's no having both. */
const moved: Story['play'] = async ({ canvasElement }) => {
  const q = within(canvasElement);
  await userEvent.click(q.getByRole('button', { name: 'Choose on the lake' }));
  await press(canvasElement, 'East side', () => answer(canvasElement).startsWith('East side'));
  await press(canvasElement, 'South end', () => answer(canvasElement).startsWith('South end'));
  await expect(q.getByText('Moved from the east side.')).toBeVisible();
  await expect(q.queryByRole('button', { name: 'Keep both' })).toBeNull();
};
export const AMeasurementMoved = desk({ field: 'thickness', said: DRILLED }, moved);
export const AMeasurementMovedOnAPhone = phone(
  { field: 'thickness', said: DRILLED },
  async (context) => {
    await phoneScreen(390, 844);
    await moved(context);
    await fits();
  },
);

/** From off the ice nobody is asked whether it held them, and a number somebody gave them wasn't theirs to measure. */
const offIce = (from: ObservedFrom): SheetAction[] => [
  ...DRILLED,
  { type: 'select', field: 'observedFrom', key: from, value: from },
];
export const AMeasurementFromShoreOnAPhone = phone(
  { field: 'thickness', said: offIce('shore') },
  async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    await expect(within(canvasElement).queryByText(/Did it hold/)).toBeNull();
    await expect(
      within(canvasElement).queryByRole('button', { name: 'Everywhere I tested' }),
    ).toBeNull();
    await fits();
  },
);
export const AMeasurementToldOnAPhone = phone(
  { field: 'thickness', said: offIce('secondhand') },
  async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    await expect(within(canvasElement).getByText('Where was that?')).toBeVisible();
    await expect(
      within(canvasElement).getByRole('button', { name: "Didn't hold them" }),
    ).toBeVisible();
    await expect(within(canvasElement).queryByRole('button', { name: 'Held them' })).toBeNull();
    await fits();
  },
);

/** The bay comes into view, and the whole lake comes back when it's let go. */
export const ABayComesIntoView = desk({ said: ICE }, async ({ canvasElement }) => {
  const ring = () => canvasElement.querySelector('[data-slot="instrument-ring"]');
  await expect(ring()).not.toBeNull();
  await press(canvasElement, 'Mill Cove', () => answer(canvasElement).startsWith('Mill Cove'));
  await waitFor(() => expect(ring()).toBeNull());
  await userEvent.click(within(canvasElement).getByRole('button', { name: 'Mill Cove' }));
  await waitFor(() => expect(ring()).not.toBeNull());
  await userEvent.click(within(canvasElement).getByRole('button', { name: 'Mill Cove' }));
});

/** The card before it has a place, so this one takes it in a press: the bay, and not how much of it. */
const same: Story['play'] = async ({ canvasElement }) => {
  const tab = within(canvasElement).getByRole('tab', { name: /Snow ice/ });
  await waitFor(async () => {
    await userEvent.click(tab);
    await expect(tab).toHaveAttribute('aria-selected', 'true');
  });
  await expect(
    within(canvasElement).getByRole('button', { name: 'Same place as the black ice' }),
  ).toBeVisible();
};
export const TheSamePlace = desk({ said: TWO }, same);
export const TheSamePlaceOnAPhone = phone({ said: TWO }, async (context) => {
  await phoneScreen(390, 844);
  await same(context);
  await fits();
});

/** One place put where another was: it says so, and both are one press. */
const swap: Story['play'] = async ({ canvasElement }) => {
  await press(canvasElement, 'South end', () => answer(canvasElement).startsWith('South end'));
  await expect(
    within(canvasElement).getByText('Moved from the north end. Want both?'),
  ).toBeVisible();
  await expect(within(canvasElement).getByRole('button', { name: 'Keep both' })).toBeVisible();
};
export const OnePlaceForAnother = desk({ said: NORTH }, swap);
export const OnePlaceForAnotherOnAPhone = phone({ said: NORTH }, async (context) => {
  await phoneScreen(390, 844);
  await swap(context);
  await fits();
});
/** The narrowest screen there is, with the longest things the line can say. */
export const TwoPlacesOnASmallPhone = phone({ said: NORTH }, async (context) => {
  await phoneScreen(320, 568);
  await swap(context);
  await userEvent.click(within(context.canvasElement).getByRole('button', { name: 'Keep both' }));
  await expect(within(context.canvasElement).getAllByRole('tab')).toHaveLength(2);
  await fits();
});

/** What's asked, *Skip* and *Done* are on the screen, under whatever of the sheet is over them. */
const headShows = (root: HTMLElement) => {
  const head = root.querySelector<HTMLElement>('[data-slot="question-head"]');
  const { top, bottom } = (head as HTMLElement).getBoundingClientRect();
  return (
    top >= -0.5 &&
    bottom <= window.innerHeight &&
    ['Skip', 'Done'].every((name) => {
      const at = within(head as HTMLElement)
        .getByRole('button', { name })
        .getBoundingClientRect();
      const there = document.elementFromPoint(at.x + at.width / 2, at.y + at.height / 2);
      return there !== null && (head as HTMLElement).contains(there);
    })
  );
};
/**
 * One more place, not given yet: its question from the start of it, with *Skip* and *Done* in reach however far
 * down it they go, and the count still of the places that are there.
 */
const second =
  (width: number, height: number): Story['play'] =>
  async ({ canvasElement }) => {
    await phoneScreen(width, height);
    await press(canvasElement, '+ Another place', () =>
      within(canvasElement).queryByText('Where else was the black ice?'),
    );
    await waitFor(() => expect(headShows(canvasElement)).toBe(true));
    await expect(within(canvasElement).queryByText(/of 2/)).toBeNull();
    window.scrollTo(0, document.documentElement.scrollHeight);
    await waitFor(() => expect(headShows(canvasElement)).toBe(true));
    await press(canvasElement, 'South end', () => answer(canvasElement).startsWith('South end'));
    await waitFor(() => expect(headShows(canvasElement)).toBe(true));
    const count = within(canvasElement).getByText('2 of 2');
    await expect(count.getClientRects()).toHaveLength(1);
    await fits();
  };
export const ASecondPlaceOnAPhone = phone({ said: NORTH }, second(390, 844));
export const ASecondPlaceOnASmallPhone = phone({ said: NORTH }, second(320, 568));

/** The question part way down the sheet, in the box that scrolls there, with its rows held as the sheet holds them. */
function InTheSheet({ beside, scene }: { beside: boolean; scene: Scene }) {
  const sections = useRef<HTMLDivElement>(null);
  useHoldStill(sections);
  const rows = (from: number) =>
    Array.from({ length: 14 }, (_, i) => (
      <button
        // biome-ignore lint/suspicious/noArrayIndexKey: they only stand in for the rest of the sheet.
        key={i}
        type="button"
        className="h-11 shrink-0 border-0 border-b border-line border-solid bg-transparent text-left text-fg"
      >
        Another of its questions, {from + i}
      </button>
    ));
  return (
    <div
      {...(beside ? {} : { 'data-phone': '' })}
      className={cn('flex h-svh bg-bg', !beside && 'flex-col')}
    >
      {beside ? <Lake body={ORDINARY} /> : <div className="h-14 shrink-0 bg-bg2" />}
      <div data-slot="sheet-column" className={cn(SHEET_COLUMN, beside && 'w-[29.25rem]')}>
        <div data-slot="sheet-questions" className={SHEET_QUESTIONS}>
          <div ref={sections} className="flex shrink-0 flex-col">
            {rows(1)}
            <Ask {...scene} />
            {rows(15)}
          </div>
        </div>
      </div>
    </div>
  );
}
const inTheSheet = (
  beside: boolean,
  play: Story['play'],
  scene: Scene = { said: [...NORTH, ...TWO.slice(1)] },
): Story => ({
  tags: ['!dev'],
  render: () => (
    <ConvexProviderWithAuth client={offline} useAuth={signedOut}>
      <ConsoleModeProvider instrument={beside}>
        <InTheSheet beside={beside} scene={scene} />
      </ConsoleModeProvider>
    </ConvexProviderWithAuth>
  ),
  play,
});

/** What can be pressed in the question and is part under its head, by name. */
const underTheHead = (root: HTMLElement) => {
  const head = root.querySelector('[data-slot="question-head"]') as HTMLElement;
  const over = head.getBoundingClientRect();
  return [...(head.parentElement as HTMLElement).querySelectorAll('button, input')]
    .filter((at) => !head.contains(at))
    .filter((at) => {
      const { top, bottom } = at.getBoundingClientRect();
      return bottom > over.top + 0.5 && top < over.bottom - 0.5;
    })
    .map((at) => at.textContent || at.getAttribute('aria-label'));
};
/** How much of the sheet shows over the head, of what scrolls. */
const overTheHead = (root: HTMLElement) => {
  const scrolls = [...root.querySelectorAll<HTMLElement>('[data-slot^="sheet-"]')].find(
    (at) => getComputedStyle(at).overflowY === 'auto' && at.scrollHeight > at.clientHeight,
  ) as HTMLElement;
  const head = root.querySelector('[data-slot="question-head"]') as HTMLElement;
  return head.getBoundingClientRect().top - scrolls.getBoundingClientRect().top;
};
/** Its head up against the top of what scrolls, its tabs and answers clear of it, and still so once one has moved. */
const clearOfTheHead =
  (width: number, height: number): Story['play'] =>
  async ({ canvasElement }) => {
    await phoneScreen(width, height);
    const head = canvasElement.querySelector('[data-slot="question-head"]') as HTMLElement;
    const settle = () =>
      waitFor(async () => {
        head.parentElement?.scrollIntoView({ block: 'start' });
        await expect(Math.abs(overTheHead(canvasElement))).toBeLessThan(1.5);
      });
    await settle();
    await expect(underTheHead(canvasElement)).toEqual([]);
    const south = within(canvasElement).getByRole('button', { name: 'South end' });
    const was = south.getBoundingClientRect().top;
    // Not by the keyboard, whose focus brings what it's on into view.
    south.click();
    await expect(
      await within(canvasElement).findByText(/^Moved from the north end/),
    ).toBeInTheDocument();
    await new Promise((done) => setTimeout(done, 700));
    await expect(underTheHead(canvasElement)).toEqual([]);
    await expect(Math.abs(south.getBoundingClientRect().top - was)).toBeLessThan(1);
    // Further down, whatever goes by goes under it and never over it.
    canvasElement
      .querySelector('[data-slot="where-answer"]')
      ?.scrollIntoView({ block: 'start', behavior: 'instant' });
    await waitFor(() => expect(headShows(canvasElement)).toBe(true));
    await expect(Math.abs(overTheHead(canvasElement))).toBeLessThan(1.5);
    await settle();
    await fits();
  };
export const ClearOfItsHead = inTheSheet(true, clearOfTheHead(1440, 900));
export const ClearOfItsHeadOnAPhone = inTheSheet(false, clearOfTheHead(390, 844));
export const ClearOfItsHeadOnASmallPhone = inTheSheet(false, clearOfTheHead(320, 568));

/** What scrolls the sheet. */
const columnOf = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>('[data-slot^="sheet-"]')].find(
    (at) => getComputedStyle(at).overflowY === 'auto' && at.scrollHeight > at.clientHeight,
  ) as HTMLElement;
/** Is the start of it on the screen, clear of what's over the column and of an open question's head? */
const startShows = (root: HTMLElement, at: Element | null) => {
  if (at === null) return false;
  const view = columnOf(root).getBoundingClientRect();
  const head = root.querySelector('[data-slot="question-head"]');
  const over = head !== null && !head.parentElement?.contains(at) ? null : head;
  const from = over === null ? view.top : Math.max(view.top, over.getBoundingClientRect().bottom);
  const { top } = at.getBoundingClientRect();
  return top >= from - 0.5 && top + 20 <= view.bottom;
};

/** *Done*, from down past the end of the question: what it was about is there to see after. */
const doneFromTheEnd =
  (width: number, height: number): Story['play'] =>
  async ({ canvasElement }) => {
    await phoneScreen(width, height);
    const q = within(canvasElement);
    await userEvent.click(q.getByRole('button', { name: 'Choose on the lake' }));
    await press(canvasElement, 'East side', () => answer(canvasElement).startsWith('East side'));
    const head = canvasElement.querySelector('[data-slot="question-head"]') as HTMLElement;
    const question = head.parentElement as HTMLElement;
    await waitFor(async () => {
      columnOf(canvasElement).scrollTop +=
        question.getBoundingClientRect().bottom - head.getBoundingClientRect().height - 70;
      await expect(Math.abs(overTheHead(canvasElement))).toBeLessThan(1.5);
    });
    const { left, top } = within(head)
      .getByRole('button', { name: 'Done' })
      .getBoundingClientRect();
    const tap = () => {
      const at = { bubbles: true, clientX: left + 8, clientY: top + 8 };
      const under = document.elementFromPoint(at.clientX, at.clientY);
      under?.dispatchEvent(new PointerEvent('pointerdown', at));
      under?.dispatchEvent(new PointerEvent('pointerup', at));
      under?.dispatchEvent(new MouseEvent('click', { ...at, cancelable: true, detail: 1 }));
    };
    // Once whatever came into view has settled, as a press before that is nobody's.
    await new Promise((done) => setTimeout(done, 600));
    tap();
    await waitFor(() => expect(question).not.toBeInTheDocument());
    // Pressed twice, the second is nobody's: the section it was in is there now, and would fold.
    await new Promise((done) => setTimeout(done, 100));
    tap();
    await new Promise((done) => setTimeout(done, 700));
    await expect(
      startShows(canvasElement, canvasElement.querySelector('[data-slot="reading"]')),
    ).toBe(true);
    await expect(q.getByRole('button', { name: /^Thickness/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  };
export const DoneFromTheEnd = inTheSheet(true, doneFromTheEnd(1440, 700), {
  field: 'thickness',
  said: DRILLED,
});
export const DoneFromTheEndOnAPhone = inTheSheet(false, doneFromTheEnd(390, 700), {
  field: 'thickness',
  said: DRILLED,
});

/** *Skip*, too, where its section is longer than the column: what was over the question and under it. */
export const SkipFromTheEndOnAPhone = inTheSheet(
  false,
  async ({ canvasElement }) => {
    await phoneScreen(390, 700);
    const head = canvasElement.querySelector('[data-slot="question-head"]') as HTMLElement;
    const question = head.parentElement as HTMLElement;
    await waitFor(async () => {
      columnOf(canvasElement).scrollTop += question.getBoundingClientRect().bottom - 200;
      await expect(Math.abs(overTheHead(canvasElement))).toBeLessThan(1.5);
    });
    await press(canvasElement, 'Skip', () => !question.isConnected);
    await new Promise((done) => setTimeout(done, 700));
    for (const nth of [14, 15])
      await expect(
        startShows(
          canvasElement,
          within(canvasElement).getByRole('button', { name: `Another of its questions, ${nth}` }),
        ),
      ).toBe(true);
  },
  { said: NORTH },
);

/** The place a press took is said at the start of the question, which they may have gone down past. */
export const WhatItMovedFromShows = inTheSheet(false, async ({ canvasElement }) => {
  await phoneScreen(390, 560);
  const q = within(canvasElement);
  const head = canvasElement.querySelector('[data-slot="question-head"]') as HTMLElement;
  const south = q.getByRole('button', { name: 'South end' });
  await waitFor(async () => {
    columnOf(canvasElement).scrollTop += south.getBoundingClientRect().top - 300;
    await expect(Math.abs(overTheHead(canvasElement))).toBeLessThan(1.5);
  });
  await expect(startShows(canvasElement, q.getByRole('tablist'))).toBe(false);
  south.click();
  await q.findByText(/^Moved from the north end/);
  const line = canvasElement.querySelector('[data-slot="where-took"]');
  await waitFor(() => expect(startShows(canvasElement, line)).toBe(true));
  await expect(headShows(canvasElement)).toBe(true);
  await expect(within(line as HTMLElement).getByRole('button')).toHaveTextContent('Keep both');
  await expect(head).toBeInTheDocument();
});

/** What the button at the end of the section opens comes up over it: its start is what shows. */
const newCard =
  (name: string, beside: boolean): Story['play'] =>
  async ({ canvasElement }) => {
    await phoneScreen(...((beside ? [1440, 700] : [390, 560]) as [number, number]));
    const q = within(canvasElement);
    const add = q.getByRole('button', { name });
    await waitFor(async () => {
      columnOf(canvasElement).scrollTop += add.getBoundingClientRect().top - 200;
      await expect(Math.abs(add.getBoundingClientRect().top - 200)).toBeLessThan(2);
    });
    await userEvent.click(add);
    const card = canvasElement.querySelector('[data-slot="reading-new"]');
    await waitFor(() => expect(startShows(canvasElement, card)).toBe(true));
    await expect(within(card as HTMLElement).getByRole('button', { name: 'Remove' })).toBeVisible();
    await expect(startShows(canvasElement, q.getByRole('button', { name: 'A number' }))).toBe(true);
  };
/** Kept back while they weren't out there and shown again, it isn't new, and the column stays where they are. */
export const ACardThatIsBackStaysPut = inTheSheet(
  false,
  async ({ canvasElement }) => {
    await phoneScreen(390, 560);
    const q = within(canvasElement);
    await userEvent.click(q.getByRole('button', { name: addSpotWords('on_ice') as string }));
    await press(canvasElement, 'Held me', () =>
      q.getByRole('button', { name: 'Held me' }).matches('[aria-pressed="true"]'),
    );
    for (const name of ['From shore', 'On the ice']) {
      await userEvent.click(q.getByRole('button', { name }));
      columnOf(canvasElement).scrollTop = 0;
      await new Promise((done) => setTimeout(done, 800));
      await expect(columnOf(canvasElement).scrollTop).toBe(0);
    }
    await expect(q.getByRole('button', { name: 'Held me' })).toBeInTheDocument();
  },
  { said: [], panel: <FromAndThickness /> },
);

const SPOT = addSpotWords('on_ice') as string;
const OUT_THERE: Scene = {
  field: 'thickness',
  said: [{ type: 'select', field: 'observedFrom', key: 'on_ice', value: 'on_ice' }],
};
export const ANewSpotShowsItsStart = inTheSheet(true, newCard(SPOT, true), OUT_THERE);
export const ANewSpotShowsItsStartOnAPhone = inTheSheet(false, newCard(SPOT, false), OUT_THERE);
export const ANewMeasurementShowsItsStartOnAPhone = inTheSheet(
  false,
  newCard('+ A measurement', false),
  OUT_THERE,
);

/** What has just been opened in the thickness question, on a phone. */
const begun = (from: ObservedFrom): SheetAction[] => [
  { type: 'select', field: 'observedFrom', key: from, value: from },
];
const addSpot = (root: HTMLElement, from: ObservedFrom) =>
  userEvent.click(within(root).getByRole('button', { name: addSpotWords(from) as string }));
/** Told of it, the button has said that it didn't hold, and the card opens with that said. */
const toldSpot: Story['play'] = async ({ canvasElement }) => {
  await addSpot(canvasElement, 'secondhand');
  await expect(
    within(canvasElement).getByRole('button', { name: "Didn't hold them" }),
  ).toHaveAttribute('aria-pressed', 'true');
  // What's asked of thin ice is asked of whoever was out there.
  await expect(within(canvasElement).getByText('What did they have with them?')).toBeVisible();
};
export const ASpotTheyWereToldOf = desk(
  { field: 'thickness', said: begun('secondhand') },
  toldSpot,
);
export const ASpotTheyWereToldOfOnAPhone = phone(
  { field: 'thickness', said: begun('secondhand') },
  async (context) => {
    await phoneScreen(390, 844);
    await toldSpot(context);
    await fits();
  },
);
/** On the ice it's theirs to say which, and a spot with its place says that's still to come. */
const placedSpot: Story['play'] = async ({ canvasElement }) => {
  await addSpot(canvasElement, 'on_ice');
  await userEvent.click(within(canvasElement).getByRole('button', { name: 'Choose on the lake' }));
  await press(canvasElement, 'East side', () => answer(canvasElement).startsWith('East side'));
  await expect(within(canvasElement).getByText(spotUnsaidWords('on_ice'))).toBeVisible();
};
export const ASpotStillToAnswer = desk({ field: 'thickness', said: begun('on_ice') }, placedSpot);
export const ASpotStillToAnswerOnAPhone = phone(
  { field: 'thickness', said: begun('on_ice') },
  async (context) => {
    await phoneScreen(390, 844);
    await placedSpot(context);
    await fits();
  },
);

/** They were on the ice and it held; then they only heard of it. What came off is said as they pressed it. */
function TookOff() {
  const [sheet, dispatch] = useReducer(sheetReducer, emptySheet(NOW, 'mascoma'), (start) =>
    [
      ...begun('on_ice'),
      {
        type: 'select',
        field: 'thickness',
        key: 'reading:1',
        value: { method: 'measured', valueCm: 10.16, supportable: true },
      } satisfies SheetAction,
      {
        type: 'setScalar',
        key: 'thicknessScope',
        value: 'everywhere_tested',
      } satisfies SheetAction,
    ].reduce(sheetReducer, start),
  );
  return (
    <ObservedFromPanel
      report={{
        id: 'r1',
        idempotencyKey: 'k1',
        sheet,
        photos: [],
        keptPhotoIds: [],
        bundleCandidateIds: [],
        unbundledHazardIds: [],
      }}
      body={ORDINARY}
      dispatch={dispatch}
      setReport={() => {}}
      gaps={new Set()}
      editing={false}
      timeZone="America/New_York"
    />
  );
}
const tookOff: Story['play'] = async ({ canvasElement }) => {
  const q = within(canvasElement);
  await userEvent.click(q.getByRole('button', { name: /^Secondhand/ }));
  await expect(
    await q.findByText(
      'Did it hold you? no longer says Held me, and your thickness no longer says Everywhere I tested, since you weren’t out on the ice.',
    ),
  ).toBeVisible();
};
export const WhatCameOff = desk({ said: [], panel: <TookOff /> }, tookOff);
export const WhatCameOffOnAPhone = phone({ said: [], panel: <TookOff /> }, async (context) => {
  await phoneScreen(390, 844);
  await tookOff(context);
  await fits();
});

/** A search that finds nothing says so, over the other ways to say it. */
const nothing: Story['play'] = async ({ canvasElement }) => {
  await userEvent.type(within(canvasElement).getByRole('searchbox'), 'Livermore');
  await expect(within(canvasElement).getByText(NO_PLACE_BY_THAT_NAME)).toBeVisible();
  await inOrder(canvasElement, ['search', 'A point on the lake']);
};
export const NoPlaceByThatName = desk({ said: ICE }, nothing);
export const NoPlaceByThatNameOnAPhone = phone({ said: ICE }, async (context) => {
  await phoneScreen(390, 844);
  await nothing(context);
});

/** Who sees a spot's name, said before one is typed. */
const naming: Story['play'] = async ({ canvasElement }) => {
  await expect(within(canvasElement).getByText(SPOT_NAME_HINT)).toBeVisible();
  await expect(answer(canvasElement)).toMatch(/^At one spot/);
};
export const ASpotToName = desk({ said: MARKED }, naming);
export const ASpotToNameOnAPhone = phone({ said: MARKED }, async (context) => {
  await phoneScreen(390, 844);
  await naming(context);
  await fits();
});
