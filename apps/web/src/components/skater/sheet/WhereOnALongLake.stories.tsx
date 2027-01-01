import {
  emptySheet,
  markSpot,
  type SheetAction,
  type SheetReport,
  type Sighting,
  sheetReducer,
  type Where,
} from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { ConvexProviderWithAuth, ConvexReactClient } from 'convex/react';
import { type CSSProperties, useState } from 'react';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { must, phoneScreen } from '@/components/kit/storyKit';
import { pairQuads, SkaterPair } from '../storySupport';
import { ConsoleModeProvider, useConsoleMode } from './ConsoleMode';
import { flatMap, LakeGround } from './flatMapStory';
import { InstrumentOverlay } from './InstrumentOverlay';
import { pickOnInstrument } from './instrumentPick';
import { mapProjection } from './instrumentProjection';
import { LONG_LAKE, LONG_LAKE_SILHOUETTE, landmarkNamed } from './longLakeStoryData';
import { ObservedFromPanel } from './ReportPanels';

/**
 * *Where was it?* on a lake too long for an end or a side of it to be a place, Champlain: find a bay or a
 * landmark, mark the water, say how much of it, or put it in words. With what the sheet then says of the map,
 * beside the lake on a desk and by itself on a phone.
 */
const meta = {
  title: 'Skater/Where on a long lake',
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const NOW = Date.UTC(2027, 0, 16, 16, 52);
const W = 420;
const H = 560;
const offline = new ConvexReactClient('https://example.invalid', {
  skipConvexDeploymentUrlCheck: true,
});

const signedOut = () => ({
  isLoading: false,
  isAuthenticated: false,
  fetchAccessToken: async () => null,
});

const burlington = landmarkNamed('Burlington');
const BY_NAME: Where = {
  point: {
    coord: burlington.point,
    radiusMeters: 75,
    name: burlington.name,
    landmarkId: burlington._id,
    byName: true,
  },
};
const savage = landmarkNamed('Savage Island');
/** A landmark in a bay: they've likely named it to say where in there. */
const IN_A_BAY: Where = {
  subAreaId: 'inland',
  point: {
    coord: savage.point,
    radiusMeters: 75,
    name: savage.name,
    landmarkId: savage._id,
    byName: true,
  },
};
const IN_A_BAY_MARKED = markSpot(
  IN_A_BAY,
  { lat: savage.point.lat - 0.008, lng: savage.point.lng },
  LONG_LAKE,
);
const MARKED = markSpot(BY_NAME, { lat: 44.476, lng: -73.235 }, LONG_LAKE);

/** The lake, standing in for the instrument: it takes the press the real one does. */
function Lake() {
  const { mode } = useConsoleMode();
  const [map] = useState(() => flatMap(LONG_LAKE_SILHOUETTE, W, H));
  return (
    <button
      type="button"
      aria-label="The lake"
      data-slot="story-lake"
      className="relative shrink-0 cursor-crosshair overflow-hidden border-0 bg-bg p-0"
      style={{ width: W, height: H, '--map-ground': 'var(--bg)' } as CSSProperties}
      onClick={(e) => {
        const box = e.currentTarget.getBoundingClientRect();
        const at = map.unproject([e.clientX - box.left, e.clientY - box.top]);
        pickOnInstrument(
          mode,
          { lat: at.lat, lng: at.lng },
          {
            projection: mapProjection(map),
            silhouette: LONG_LAKE_SILHOUETTE,
            pins: [],
            landmarks: LONG_LAKE.landmarks,
            outline: LONG_LAKE.polygon,
            onRefuse: () => {},
          },
        );
      }}
    >
      <LakeGround map={map} silhouette={LONG_LAKE_SILHOUETTE} />
      <InstrumentOverlay
        map={map}
        mode={mode}
        silhouette={LONG_LAKE_SILHOUETTE}
        lake={LONG_LAKE}
        marks={{ pins: [], hazards: [], photos: [] }}
      />
    </button>
  );
}

function Seen({
  where,
  type = 'open',
  editing = false,
}: {
  where?: Where;
  type?: Sighting;
  editing?: boolean;
}) {
  const [report, setReport] = useState<SheetReport>(() => {
    const first: SheetAction[] = [
      { type: 'select', field: 'observedFrom', key: 'on_ice', value: 'on_ice' },
      {
        type: 'select',
        field: 'sightings',
        key: type,
        value: { type, ...(where !== undefined ? { where } : {}) },
      },
    ];
    return {
      id: 'r1',
      idempotencyKey: 'k1',
      sheet: first.reduce(sheetReducer, emptySheet(NOW, 'champlain')),
      photos: [],
      keptPhotoIds: [],
      bundleCandidateIds: [],
      unbundledHazardIds: [],
    };
  });
  return (
    <ObservedFromPanel
      report={report}
      body={LONG_LAKE}
      dispatch={(action) => setReport((r) => ({ ...r, sheet: sheetReducer(r.sheet, action) }))}
      setReport={(update) => setReport(update)}
      gaps={new Set()}
      editing={editing}
      timeZone="America/New_York"
    />
  );
}

interface State {
  where?: Where;
  type?: Sighting;
  editing?: boolean;
}

const desk = (state: State, check?: (quad: HTMLElement) => Promise<void>): Story => ({
  render: () => (
    <ConvexProviderWithAuth client={offline} useAuth={signedOut}>
      <SkaterPair height="62rem">
        {() => (
          <ConsoleModeProvider>
            <div className="flex gap-(--space-6) p-(--space-6)">
              <Lake />
              <div className="w-[25rem]">
                <Seen {...state} />
              </div>
            </div>
          </ConsoleModeProvider>
        )}
      </SkaterPair>
    </ConvexProviderWithAuth>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      await userEvent.click(within(quad).getByRole('button', { name: /to answer|All placed/ }));
      await check?.(quad);
    }
  },
});

const phone = (state: State, check?: (root: HTMLElement) => Promise<void>): Story => ({
  tags: ['!dev'],
  render: () => (
    <ConvexProviderWithAuth client={offline} useAuth={signedOut}>
      <ConsoleModeProvider instrument={false}>
        <div data-phone="" className="min-h-svh bg-bg px-(--space-4)">
          <Seen {...state} />
        </div>
      </ConsoleModeProvider>
    </ConvexProviderWithAuth>
  ),
  play: async ({ canvasElement }) => {
    await phoneScreen(320, 568);
    await userEvent.click(
      within(canvasElement).getByRole('button', { name: /to answer|All placed/ }),
    );
    await check?.(canvasElement);
    await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
  },
});

/** Nothing said yet: the search leads, and no end, side or middle of the lake is offered. */
export const FindingThePlace = desk({}, async (quad) => {
  const q = within(quad);
  await expect(q.getByRole('searchbox', { name: 'Find a place on the lake' })).toBeVisible();
  await expect(q.queryByRole('button', { name: 'East side' })).toBeNull();
  await expect(quad.querySelector('[data-slot="instrument-ring"]')).toBeNull();
});

/** By the keyboard alone: type, Tab to what's found, Enter. */
export const FoundByTyping = desk({}, async (quad) => {
  const q = within(quad);
  q.getByRole('searchbox').focus();
  await userEvent.keyboard('stave');
  await expect(q.getByText('1 place found')).toBeInTheDocument();
  await userEvent.tab();
  await expect(q.getByRole('button', { name: 'Stave Island' })).toHaveFocus();
  await userEvent.keyboard('{Enter}');
  await expect(q.getByText(/Now click the water you mean by Stave Island/)).toBeVisible();
});

/** A landmark's own point stands on land: the map has gone to it, and the water off it is asked for. */
export const ALandmarkNotYetMarked = desk({ where: BY_NAME }, async (quad) => {
  const q = within(quad);
  await expect(q.getByText(/Now click the water you mean by Burlington/)).toBeVisible();
  await expect(q.getByText(/won’t be on the map yet/)).toBeVisible();
  // The press is where the lake is off the town, in the middle of what's now shown.
  const lake = must(quad.querySelector<HTMLElement>('[data-slot="story-lake"]'));
  await waitFor(() => expect(lake.querySelector('[data-slot="instrument-point"]')).not.toBeNull());
});

/** The water off Burlington, marked, with how much of it. */
export const TheWaterMarked = desk({ where: MARKED }, async (quad) => {
  const q = within(quad);
  await expect(q.getByRole('group', { name: 'How much water' })).toBeVisible();
  // A press while the question is still coming into view is nobody's, so it's pressed until it's taken.
  await waitFor(async () => {
    await userEvent.click(q.getByRole('button', { name: 'Bigger' }));
    await expect(q.queryByText('About 490 ft across')).toBeNull();
  });
  await expect(q.getByText(/goes on the map as a hazard/)).toBeVisible();
});

/** Nobody can find it: it's said in words, and told it isn't on the map. */
export const OnlyInWords = desk({ where: { words: 'off the red barn' } }, async (quad) => {
  await expect(within(quad).getByText(/won’t be on the map yet/)).toBeVisible();
});

/** An old report of its east side: the one part that's still offered, for as long as it's the answer. */
export const AnOldReportsSide = desk({ where: { sector: 'E' }, editing: true }, async (quad) => {
  const q = within(quad);
  await expect(q.getByRole('button', { name: 'East side' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(q.queryByRole('button', { name: 'West side' })).toBeNull();
});

/** A bay short enough to have ends and sides of its own. */
export const ABayOfIt = desk({ where: { subAreaId: 'malletts' } }, async (quad) => {
  await expect(within(quad).getByRole('button', { name: 'North end' })).toBeVisible();
});

/** All of the bay is on the map till the water's marked, which is asked for and never needed. */
export const ALandmarkInABay = desk({ where: IN_A_BAY }, async (quad) => {
  const q = within(quad);
  await expect(q.getByText(/Now click the water you mean by Savage Island/)).toBeVisible();
  await expect(q.getByText(/All of Inland Sea goes on the map for now/)).toBeVisible();
});

/** The same, marked: the spot is what's on the map, and the bay and the landmark are still said. */
export const ALandmarkInABayMarked = desk({ where: IN_A_BAY_MARKED }, async (quad) => {
  const q = within(quad);
  await expect(q.getByText('Inland Sea near Savage Island')).toBeVisible();
  await expect(q.queryByText(/for now/)).toBeNull();
});

export const FindingThePlaceOnAPhone = phone({});
/** The map is one press from the landmark, as the next thing to do. */
export const ALandmarkOnAPhone = phone({ where: BY_NAME }, async (root) => {
  const mark = within(root).getByRole('button', { name: 'Mark the water' });
  await expect(mark.getBoundingClientRect().height).toBeGreaterThanOrEqual(36);
});
export const TheWaterMarkedOnAPhone = phone({ where: MARKED }, async (root) => {
  for (const name of ['Smaller', 'Bigger'])
    await expect(
      within(root).getByRole('button', { name }).getBoundingClientRect().height,
    ).toBeGreaterThanOrEqual(36);
});
export const ALandmarkInABayOnAPhone = phone({ where: IN_A_BAY }, async (root) => {
  await expect(within(root).getByRole('button', { name: 'Mark the water' })).toBeInTheDocument();
});
export const ALandmarkInABayMarkedOnAPhone = phone({ where: IN_A_BAY_MARKED });
