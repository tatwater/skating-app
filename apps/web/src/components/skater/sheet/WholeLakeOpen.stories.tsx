import {
  emptySheet,
  type FeedCardData,
  type SheetAction,
  type SheetReport,
  sheetReducer,
  WHOLE_LAKE_PIN_HINT,
} from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { ConvexProviderWithAuth, ConvexReactClient } from 'convex/react';
import { useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { must, phoneScreen } from '@/components/kit/storyKit';
import { ReportCard } from '../cards/ReportCard';
import { BOARD_NOW, CARD_SARAH } from '../panels/panelFixtures';
import { pairQuads, SkaterPair } from '../storySupport';
import { ConsoleModeProvider } from './ConsoleMode';
import { ObservedFromPanel } from './ReportPanels';
import type { SheetBody } from './useSheetBody';

/**
 * A lake with no ice at all, seen from the shore: *The whole lake* beside the places it could be, and what a
 * reader's card then says, over one that says only that there was open water.
 */
const meta = {
  title: 'Skater/Open water, the whole lake',
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const NOW = Date.UTC(2027, 0, 16, 16, 52);
const offline = new ConvexReactClient('https://example.invalid', {
  skipConvexDeploymentUrlCheck: true,
});
const signedOut = () => ({
  isLoading: false,
  isAuthenticated: false,
  fetchAccessToken: async () => null,
});

const POND: SheetBody = {
  waterBodyId: 'pond',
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
  bays: [{ id: 'mill', name: 'Mill Bay' }],
  landmarks: [],
  putIns: [],
  parking: [],
  hazards: [],
  recentCards: [],
  sunAt: () => null,
  timeZone: 'America/New_York',
};

const SEEN: SheetAction[] = [
  { type: 'select', field: 'observedFrom', key: 'shore', value: 'shore' },
  {
    type: 'select',
    field: 'sightings',
    key: 'open',
    value: { type: 'open', where: { sector: 'N' } },
  },
  {
    type: 'select',
    field: 'sightings',
    key: 'open#2',
    value: { type: 'open', where: { words: 'off the red barn' } },
  },
];

function Seen() {
  const [report, setReport] = useState<SheetReport>(() => ({
    id: 'r1',
    idempotencyKey: 'k1',
    sheet: SEEN.reduce(sheetReducer, emptySheet(NOW, 'pond')),
    photos: [],
    keptPhotoIds: [],
    bundleCandidateIds: [],
    unbundledHazardIds: [],
  }));
  return (
    <ObservedFromPanel
      report={report}
      body={POND}
      dispatch={(action) => setReport((r) => ({ ...r, sheet: sheetReducer(r.sheet, action) }))}
      setReport={(update) => setReport(update)}
      gaps={new Set()}
      editing={false}
      timeZone="America/New_York"
    />
  );
}

/** Two places said, then the whole lake: it's the only one left, and pressed again they're both back. */
async function sayTheWholeLake(root: HTMLElement): Promise<void> {
  const q = within(root);
  await userEvent.click(q.getByRole('button', { name: 'All placed. Change one' }));
  await expect(q.getAllByRole('tab')).toHaveLength(2);
  const whole = q.getByRole('button', { name: 'The whole lake' });
  // A press while the question is still coming into view is nobody's, so it's pressed until it's taken.
  await waitFor(async () => {
    await userEvent.click(whole);
    await expect(whole).toHaveAttribute('aria-pressed', 'true');
  });
  await expect(q.queryByRole('tab')).toBeNull();
  await userEvent.click(whole);
  await expect(q.getAllByRole('tab')).toHaveLength(2);
  await userEvent.click(whole);
  // What it put aside is said on the same line.
  await expect(
    await q.findByText((words) => words.startsWith(WHOLE_LAKE_PIN_HINT)),
  ).toHaveTextContent(/set aside/);
}

export const OnTheForm: Story = {
  render: () => (
    <ConvexProviderWithAuth client={offline} useAuth={signedOut}>
      <SkaterPair height="44rem">
        {() => (
          <ConsoleModeProvider>
            <div className="w-[27rem] p-(--space-6)">
              <Seen />
            </div>
          </ConsoleModeProvider>
        )}
      </SkaterPair>
    </ConvexProviderWithAuth>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) await sayTheWholeLake(quad);
  },
};

export const OnTheFormOnAPhone: Story = {
  tags: ['!dev'],
  render: () => (
    <ConvexProviderWithAuth client={offline} useAuth={signedOut}>
      <ConsoleModeProvider instrument={false}>
        <div data-phone="" className="min-h-svh bg-bg px-(--space-4)">
          <Seen />
        </div>
      </ConsoleModeProvider>
    </ConvexProviderWithAuth>
  ),
  play: async ({ canvasElement }) => {
    await phoneScreen(320, 568);
    await sayTheWholeLake(canvasElement);
    await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
  },
};

const CARDS = [{ extent: 'whole' as const }, undefined].map(
  (where, i): FeedCardData => ({
    ...CARD_SARAH,
    reportId: `open-${i}`,
    observedFrom: 'shore',
    sightings: [{ type: 'open', ...(where && { where }) }],
  }),
);

/** At the sidebar's width and a small phone's. */
export const OnAReadersCard: Story = {
  render: () => (
    <SkaterPair height="30rem" columns="one">
      {() => (
        <div className="flex flex-wrap gap-(--space-6) p-(--space-5)">
          {['w-[27.5rem]', 'w-[20rem]'].map((width) => (
            <div key={width} className={width}>
              {CARDS.map((report) => (
                <ReportCard
                  key={report.reportId}
                  report={report}
                  now={BOARD_NOW}
                  href={`/report/${report.reportId}`}
                  onOpen={fn()}
                  hideBody
                />
              ))}
            </div>
          ))}
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const said = within(quad).getAllByText(/^Open water/);
      await expect(said.map((s) => s.textContent)).toEqual([
        'Open water, the whole lake',
        'Open water',
        'Open water, the whole lake',
        'Open water',
      ]);
      for (const words of said) {
        const card = must(words.closest<HTMLElement>('[data-slot="report-card"]'));
        await expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth);
      }
    }
  },
};
