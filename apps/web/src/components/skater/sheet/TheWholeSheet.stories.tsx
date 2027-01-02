import {
  OBSERVED_FROM_LABELS,
  openPostSheet,
  PLACED_UNSAID_POST,
  SIGHTING_LABELS,
  SKATE_QUALITY_LABELS,
  SUITABILITY_LABELS,
} from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { ConvexProviderWithAuth, type ConvexReactClient } from 'convex/react';
import { getFunctionName } from 'convex/server';
import { useEffect, useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { Dialog, DialogContent, DialogTitle } from '@/components/kit/dialog';
import { laptopScreen, must, phoneScreen, settled } from '@/components/kit/storyKit';
import { ACCIDENT_WEB_WORDS } from '@/lib/accidentWords';
import { resetSheetStoreForTests, setSheet, useSheet } from '@/lib/sheetStore';
import { cn } from '@/lib/utils';
import { ReportSheet } from './ReportSheet';
import { SHEET_CLIP, SHEET_FRAME } from './sheetFrame';
import { useSheetPhone } from './sheetLayout';
import { SheetContainerProvider } from './sheetSlots';

/**
 * The New report sheet as it opens on a lake, all of it, at a laptop's size and a phone's: what it asks first,
 * in what order, and how the top of it is spaced (D783–D786). The lake has no outline here, so there's no
 * map to wait for.
 */
const NOW = Date.UTC(2027, 0, 16, 16, 52);
const LAKE = {
  available: true,
  body: {
    _id: 'b1',
    name: 'Mascoma Lake',
    states: ['NH'],
    centroid: { lat: 43.65, lng: -72.15 },
  },
};
const ANSWERS: Record<string, unknown> = {
  'profiles:current': { _id: 'me', canPostHazards: true },
  'waterBodies:get': LAKE,
  'waterBodies:timeZone': 'America/New_York',
  'waterBodies:placeOf': { towns: ['Enfield'], counties: ['Grafton'] },
  'subAreas:listForBody': [],
  'accessPoints:accessForBody': { putIns: [], parking: [] },
  'putIns:listForBody': [],
  'landmarks:listForBody': [],
  'hazards:listForBody': [],
  'hazards:listBundleCandidates': [],
  'hazardAnswers:mine': [],
  'reports:recentCardsForBodies': [],
  'googlePhotos:available': false,
};
const CLIENT = {
  setAuth: (_: unknown, onChange: (signedIn: boolean) => void) => onChange(true),
  clearAuth: () => {},
  watchQuery: (query: Parameters<typeof getFunctionName>[0]) => ({
    onUpdate: () => () => {},
    journal: () => undefined,
    localQueryResult: () => ANSWERS[getFunctionName(query)],
  }),
  connectionState: () => ({
    isWebSocketConnected: true,
    hasEverConnected: true,
    hasInflightRequests: false,
    inflightMutations: 0,
    inflightActions: 0,
    connectionCount: 1,
    connectionRetries: 0,
    timeOfOldestInflightRequest: null,
  }),
  subscribeToConnectionState: () => () => {},
  action: async () => null,
  mutation: async () => null,
  query: async () => null,
} as unknown as ConvexReactClient;
const signedIn = () => ({
  isLoading: false,
  isAuthenticated: true,
  fetchAccessToken: async () => 'token',
});
const EXITS = {
  onClose: fn(),
  onSaveForLater: fn(),
  onDiscard: fn(),
  onDone: fn(),
  onAsking: fn(),
};

function Opened() {
  const post = useSheet();
  const phone = useSheetPhone();
  const [container, setContainer] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setSheet(
      openPostSheet('body', { waterBodyId: 'b1', bodyName: 'Mascoma Lake' }, NOW, () =>
        crypto.randomUUID(),
      ),
    );
    return () => {
      setSheet(null);
      resetSheetStoreForTests();
    };
  }, []);
  return (
    <ConvexProviderWithAuth client={CLIENT} useAuth={signedIn}>
      <Dialog open>
        <DialogContent
          ref={setContainer}
          size="viewer"
          data-slot="report-sheet-frame"
          data-phone={phone ? '' : undefined}
          className={cn(SHEET_FRAME, SHEET_CLIP, 'bg-bg data-phone:inset-0')}
        >
          <DialogTitle className="sr-only">New report</DialogTitle>
          <SheetContainerProvider value={container}>
            {post === null ? null : <ReportSheet post={post} exits={EXITS} />}
          </SheetContainerProvider>
        </DialogContent>
      </Dialog>
    </ConvexProviderWithAuth>
  );
}

const meta = {
  title: 'Skater/The whole New report sheet',
  tags: ['!dev'],
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
  render: () => <Opened />,
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const inside = (root: ParentNode, selector: string) =>
  must(root.querySelector<HTMLElement>(selector));
const slot = (name: string) => inside(document, `[data-slot="${name}"]`);
const box = (el: Element) => el.getBoundingClientRect();
const SIZES = { laptop: [1440, 900], phone: [390, 844], narrow: [320, 568] } as const;
type Size = keyof typeof SIZES;
async function openAt(size: Size) {
  const [width, height] = SIZES[size];
  await (size === 'laptop' ? laptopScreen : phoneScreen)(width, height);
  await waitFor(() => slot('sheet-top-questions'));
  await document.fonts.ready;
  await settled(slot('report-sheet-frame'));
}
const sheet = () => within(slot('report-sheet-frame'));
const question = (name: string) => sheet().getByRole('group', { name: new RegExp(`^${name}`) });
const THREE = ['How did you see it\\?', 'How was it\\?', 'Who is it for\\?'];

const spaced = (size: Size): Story => ({
  play: async () => {
    await openAt(size);
    const story = sheet().getByRole('textbox', { name: 'How was it?' });
    await expect(box(story).height).toBe(128);
    const words = box(slot('sheet-words'));
    const photos = box(slot('photo-strip'));
    const over = photos.top - box(story).bottom;
    const under = words.bottom - 1 - photos.bottom;
    await expect(Math.abs(over - under)).toBeLessThan(1);
    // The line, then the first question's heading: the same group of things, so close under it.
    const gap = box(must(sheet().getByText('How did you see it?'))).top - words.bottom;
    await expect(gap).toBeGreaterThanOrEqual(16);
    await expect(gap).toBeLessThanOrEqual(18);
  },
});
export const SpacedAtADesk = spaced('laptop');
export const SpacedOnAPhone = spaced('phone');

const ordered = (size: Size): Story => ({
  play: async () => {
    await openAt(size);
    const asked = [
      ...slot('sheet-sections').querySelectorAll(
        '[data-slot="sheet-question"], [data-slot="accident-row"], [data-slot="sheet-section"]',
      ),
    ];
    const titles = asked.map((el) => inside(el, 'span.text-fg, span.text-row').textContent);
    await expect(titles).toEqual([
      'How did you see it?',
      'How was it?',
      'Who is it for?',
      'When',
      'Thickness',
      ACCIDENT_WEB_WORDS.row,
      'Hazards',
      'Ice and surface',
      'Snow',
      'Access',
      'Anything else',
    ]);
    // As they're laid out, too, so Tab goes down the page.
    const tops = asked.map((el) => box(el).top);
    await expect(tops).toEqual([...tops].sort((a, b) => a - b));
    for (const name of THREE) {
      const head = question(name);
      await expect(within(head).getByText('Needed to post')).toBeVisible();
      await expect(within(head).getAllByRole('button')[0]).toBeVisible();
      await expect(box(head).right).toBeLessThanOrEqual(window.innerWidth);
    }
    await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
  },
});
export const InOrderAtADesk = ordered('laptop');
export const InOrderOnANarrowPhone = ordered('narrow');

/** *Post* from the foot with none of them answered: up to the first, then to the next as each is. */
const refused = (size: Size): Story => ({
  play: async () => {
    await openAt(size);
    const press = () => userEvent.click(sheet().getByRole('button', { name: 'Post' }));
    const goesTo = async (name: string) => {
      await press();
      await waitFor(() => expect(question(name).contains(document.activeElement)).toBe(true));
      await waitFor(async () => {
        const { top, bottom } = box(question(name));
        await expect(top).toBeGreaterThanOrEqual(0);
        await expect(bottom).toBeLessThanOrEqual(box(slot('sheet-foot')).top + 1);
      });
      await expect(within(question(name)).getByText('Needed')).toBeVisible();
    };
    const answer = async (name: string, chip: string) => {
      await userEvent.click(within(question(name)).getByRole('button', { name: chip }));
      await waitFor(() => expect(within(question(name)).queryByText(/^Needed/)).toBeNull());
    };
    await goesTo(THREE[0] as string);
    await answer(THREE[0] as string, OBSERVED_FROM_LABELS.on_ice);
    await goesTo(THREE[1] as string);
    await answer(THREE[1] as string, SKATE_QUALITY_LABELS.good);
    await goesTo(THREE[2] as string);
    await answer(THREE[2] as string, SUITABILITY_LABELS.not_for_beginners);
  },
});
export const RefusedAtADesk = refused('laptop');
export const RefusedOnAPhone = refused('phone');

/**
 * *Where was the open water?*, asked in the first of the three, and its *Done* pressed from far down it: they're
 * back at *How did you see it?*, whole, and not among the questions after it (D766).
 */
const doneFarDown = (size: Size): Story => ({
  play: async () => {
    await openAt(size);
    const first = () => question(THREE[0] as string);
    const press = async (name: string | RegExp) =>
      userEvent.click(await within(first()).findByRole('button', { name }));
    await press(OBSERVED_FROM_LABELS.on_ice);
    await press(new RegExp(`^${SIGHTING_LABELS.open}`));
    const head = await waitFor(() => inside(first(), '[data-slot="question-head"]'));
    const asked = must(head.parentElement);
    // Whatever comes into view as it opens has, and a press isn't somebody's second one anymore.
    await new Promise((done) => setTimeout(done, 1200));
    const column = must(
      size === 'laptop'
        ? slot('sheet-sections').closest<HTMLElement>('.overflow-y-auto')
        : slot('sheet-column'),
    );
    await waitFor(async () => {
      column.scrollTop += box(asked).bottom - box(column).top - box(head).height - 40;
      await expect(box(asked).top).toBeLessThan(box(column).top - 1);
      await expect(Math.abs(box(head).top - box(column).top)).toBeLessThan(2);
    });
    await userEvent.click(within(head).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(asked).not.toBeInTheDocument());
    await waitFor(async () => {
      const { top, bottom } = box(first());
      await expect(top).toBeGreaterThanOrEqual(box(column).top - 1);
      await expect(bottom).toBeLessThanOrEqual(box(slot('sheet-foot')).top + 1);
    });
  },
});
export const DoneFarDownAtADesk = doneFarDown('laptop');
export const DoneFarDownOnAPhone = doneFarDown('phone');

/** A measurement begun in *Thickness*, with its place asked for and no number in it. */
async function measurementsPlace(inches?: string) {
  await userEvent.click(sheet().getByRole('button', { name: /^Thickness/ }));
  await userEvent.click(await sheet().findByRole('button', { name: '+ A measurement' }));
  const card = await waitFor(() => slot('reading-new'));
  if (inches !== undefined) await userEvent.type(within(card).getByRole('textbox'), inches);
  await userEvent.click(within(card).getByRole('button', { name: 'Choose on the lake' }));
  await waitFor(() => inside(card, '[data-slot="question-head"]'));
  await new Promise((done) => setTimeout(done, 1200));
  return card;
}
const thickness = () => must(sheet().getByRole('button', { name: /^Thickness/ }));
const columnOf = (size: Size) =>
  must(
    size === 'laptop'
      ? slot('sheet-sections').closest<HTMLElement>('.overflow-y-auto')
      : slot('sheet-column'),
  );

/** Taken off the sheet with its place still being asked for: they're at *Thickness*, and not at what comes next. */
const removedWhileAsked = (size: Size, inches?: string): Story => ({
  play: async () => {
    await openAt(size);
    const card = await measurementsPlace(inches);
    const remove = within(card).getByRole('button', { name: 'Remove' });
    const column = columnOf(size);
    // Its own row at the top of the column, and the section's off it.
    await waitFor(async () => {
      column.scrollTop += box(remove).top - box(column).top - 4;
      await expect(Math.abs(box(remove).top - box(column).top - 4)).toBeLessThan(2);
    });
    await userEvent.click(remove);
    if (inches !== undefined)
      await userEvent.click(
        await within(document.body).findByRole('button', { name: 'Remove reading' }),
      );
    await waitFor(() => expect(card).not.toBeInTheDocument());
    await new Promise((done) => setTimeout(done, 700));
    const add = sheet().getByRole('button', { name: '+ A measurement' });
    await expect(box(thickness()).top).toBeGreaterThanOrEqual(box(column).top - 1);
    await expect(box(add).bottom).toBeLessThanOrEqual(box(slot('sheet-foot')).top + 1);
  },
});
export const RemovedWhileAskedAtADesk = removedWhileAsked('laptop', '4');
export const RemovedWhileAskedOnAPhone = removedWhileAsked('phone', '4');
export const RemovedBlankWhileAskedOnAPhone = removedWhileAsked('phone');

/** The accident's row: its button whole and on one line, whatever the question has to do to leave it room. */
const accidentRow = (size: Size): Story => ({
  play: async () => {
    await openAt(size);
    const row = slot('accident-row');
    const button = within(row).getByRole('button', {
      name: `${ACCIDENT_WEB_WORDS.add}: ${ACCIDENT_WEB_WORDS.row}`,
    });
    await expect(button).toHaveTextContent(ACCIDENT_WEB_WORDS.add);
    await expect(button.scrollWidth).toBeLessThanOrEqual(button.clientWidth + 1);
    const words = document.createRange();
    words.selectNodeContents(button);
    // One line of them.
    await expect(words.getBoundingClientRect().height).toBeLessThan(
      2 * Number.parseFloat(getComputedStyle(button).fontSize),
    );
    const asked = within(row).getByText(ACCIDENT_WEB_WORDS.row);
    await expect(box(asked).right).toBeLessThanOrEqual(box(button).left);
    await expect(box(button).right).toBeLessThanOrEqual(box(row).right);
    const lines = box(asked).height / Number.parseFloat(getComputedStyle(asked).lineHeight);
    await expect(Math.round(lines)).toBeLessThanOrEqual(2);
  },
});
export const AccidentRowAtADesk = accidentRow('laptop');
export const AccidentRowOnAPhone = accidentRow('phone');
export const AccidentRowOnANarrowPhone = accidentRow('narrow');

/** A measurement with its place and no number holds *Post*: up to it in *Thickness*, and a line over the buttons. */
const halfMeasured = (size: Size): Story => ({
  play: async () => {
    await openAt(size);
    const card = await measurementsPlace();
    await userEvent.click(within(card).getByRole('button', { name: 'North end' }));
    await userEvent.click(within(card).getByRole('button', { name: 'Done' }));
    const column = columnOf(size);
    column.scrollTop = column.scrollHeight;
    await userEvent.click(sheet().getByRole('button', { name: 'Post' }));
    await expect(await sheet().findByRole('alert')).toHaveTextContent(PLACED_UNSAID_POST);
    await expect(slot('sheet-foot')).toContainElement(sheet().getByRole('alert'));
    await waitFor(async () => {
      await expect(card.contains(document.activeElement)).toBe(true);
      const at = box(must(document.activeElement));
      await expect(at.top).toBeGreaterThanOrEqual(box(column).top - 1);
      await expect(at.bottom).toBeLessThanOrEqual(box(slot('sheet-foot')).top + 1);
    });
    await expect(must(card.closest('[data-slot="sheet-section"]'))).toContainElement(thickness());
  },
});
export const HalfMeasuredAtADesk = halfMeasured('laptop');
export const HalfMeasuredOnAPhone = halfMeasured('phone');
