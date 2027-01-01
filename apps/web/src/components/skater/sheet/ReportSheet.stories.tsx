import {
  dayStartOf,
  FUTURE_REPORT_MESSAGE,
  lakePlace,
  openPostSheet,
  type PostSheet,
  reportsInTimeOrder,
  type SheetReport,
  silhouetteRings,
} from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { ConvexProvider, type ConvexReactClient } from 'convex/react';
import { getFunctionName } from 'convex/server';
import type { Polygon } from 'geojson';
import { type ReactNode, type Ref, useEffect, useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { Dialog, DialogContent, DialogTitle } from '@/components/kit/dialog';
import { MapKey } from '@/components/kit/map-key';
import { must } from '@/components/kit/storyKit';
import { createToastManager, Toaster, type ToastOptions, toast } from '@/components/kit/toast';
import { FeatureFlagsProvider } from '@/lib/featureFlags';
import { cn } from '@/lib/utils';
import { MASCOMA_RINGS } from '../map/mapStoryData';
import { PhoneInstrumentStrip } from '../phone/PhoneInstrumentStrip';
import { SkaterTopBarView } from '../SkaterTopBarView';
import { pairQuads, SkaterPair, undimmed } from '../storySupport';
import { AddTrack, INSTRUMENT_ADD_TRACK, INSTRUMENT_TRACK_ROOM } from './AddTrack';
import { AnotherReport } from './AnotherReport';
import { DayCalendar } from './DayCalendar';
import { GpxImportView, seedFromTrack } from './GpxImport';
import { KeepDraftDialog } from './KeepDraftDialog';
import { LakeNameSearch } from './LakeNameSearch';
import { LAKE_IS_FILE_TRACKS, LAKE_IS_TRACKS } from './LakePlaceLine';
import { LeaveDialog, SheetFoot, SheetTop } from './ReportSheet';
import { SectionMeter } from './SectionMeter';
import { SheetPanel } from './SheetPanel';
import { SHEET_CLIP, SHEET_FRAME } from './sheetFrame';
import { useSheetPhone } from './sheetLayout';
import { SheetContainerProvider, SheetSlotsProvider, type TakesFiles } from './sheetSlots';
import { ownReportWords, reportForTrack, type TrackToPlace } from './trackReport';
import type { SheetBody } from './useSheetBody';
import { WatchConnect, WatchSoon } from './WatchConnect';
import { WatchSkatesLinkView } from './WatchSkates';
import { SkateShape, type WatchSkateListing, WatchSkatesList } from './WatchSkatesList';
import { WhichLakeCards } from './WhichLakeCards';

/** A browser that would have to ask, and says yes: its answer, not this machine's. */
function browserLocation() {
  const stand = (name: 'geolocation' | 'permissions', value: unknown) =>
    Object.defineProperty(navigator, name, { configurable: true, value });
  stand('permissions', { query: async () => ({ state: 'prompt' }) });
  stand('geolocation', {
    getCurrentPosition: (ok: PositionCallback) =>
      ok({ coords: { latitude: 43.65, longitude: -72.15 } } as GeolocationPosition),
  });
  // The browser's own are its prototype's, under these.
  return () => {
    Reflect.deleteProperty(navigator, 'permissions');
    Reflect.deleteProperty(navigator, 'geolocation');
  };
}

/**
 * The New report sheet's parts (row 5): Which lake? (5.2/5.3), a question folded and open (5.1),
 * the section meter refused (5.23), the day's calendar (5.6/5.7), and Leave without posting (5.31).
 * The sheet itself is connected (Convex, the store); its states are `ReportSheet.test.tsx`'s.
 */
const meta = {
  title: 'Skater/New report',
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
  beforeEach: () => browserLocation(),
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

// Saturday 16 January 2027, 11:52 AM in New Hampshire — the boards' "today".
const NOW = Date.UTC(2027, 0, 16, 16, 52);
const NH = 'America/New_York';

/** Seven lakes to find, one more than the search lists: each with its towns and its acres. */
const LAKES = [
  ['Mascoma Lake', 'NH', ['Enfield', 'Lebanon'], 1143],
  ['Mascot Pond', 'NH', ['Gorham'], 4],
  ['Mascuppic Lake', 'MA', ['Dracut', 'Tyngsborough'], 209],
  ['Massabesic Lake', 'NH', ['Auburn', 'Manchester'], 2561],
  ['Massapoag Lake', 'MA', ['Sharon'], 353],
  ['Massasecum Lake', 'NH', ['Bradford'], 402],
  // Its town isn't on file.
  ['Massawepie Lake', 'NY', [], 472],
] as const;
/** Three ponds of one name: one on the active map, and two that aren't (D575). */
const ROUND_PONDS = [
  ['Barrington', 'NH', 30, false],
  ['Lyman', 'NH', 12, true],
  ['Rome', 'ME', 64, true],
] as const;
const SQ_M_PER_ACRE = 4046.8564224;
/** One river behind three dams, and one name on file for each. */
const KENNEBECS = [
  ['Norridgewock', 'Skowhegan', 432],
  ['Clinton', 'Fairfield', 359],
  ['Embden', 'Solon', 280],
] as const;
/** Six bays with names too long for a phone's row, in a lake with a long name. */
const LONG_BAYS = [
  'North',
  'Northeast',
  'Northwest',
  'Far north',
  'Upper north',
  'Lower north',
].map((which) => `${which} shore meadows inlet and landing`);
const hitsFor = (query: string) => {
  const has = (name: string) => name.toLowerCase().includes(query.toLowerCase());
  return [
    ...LAKES.filter(([name]) => has(name)).map(([name, state, towns, acres]) => ({
      kind: 'body',
      _id: name,
      waterBodyId: name,
      name,
      type: 'reservoir',
      states: [state],
      towns,
      surfaceAreaSqM: acres * SQ_M_PER_ACRE,
    })),
    // The server's order: by match, then size, the inactive among the active.
    ...ROUND_PONDS.filter(() => has('Round Pond')).map(([town, state, acres, inactive]) => ({
      kind: 'body',
      _id: `round-${town}`,
      waterBodyId: `round-${town}`,
      name: 'Round Pond',
      type: 'lakePond',
      states: [state],
      towns: [town],
      surfaceAreaSqM: acres * SQ_M_PER_ACRE,
      ...(inactive ? { inactive: true } : {}),
    })),
    ...KENNEBECS.filter(() => has('Kennebec River Reservoir')).map(([first, second, acres]) => ({
      kind: 'body',
      _id: `kennebec-${first}`,
      waterBodyId: `kennebec-${first}`,
      name: 'Kennebec River Reservoir',
      type: 'reservoir',
      states: ['ME'],
      towns: [first, second],
      surfaceAreaSqM: acres * SQ_M_PER_ACRE,
    })),
    // The whole of the lake's name, so the lists above of everything in "mas" stay as they are.
    ...['Mascoma South', 'Mascoma North']
      .filter((name) => query.length >= 'mascoma'.length && has(name))
      .map((name) => ({
        kind: 'subArea',
        _id: name,
        waterBodyId: 'Mascoma Lake',
        name,
        parentName: 'Mascoma Lake',
        type: 'bay',
        states: ['NH'],
        towns: ['Enfield', 'Lebanon'],
      })),
    ...LONG_BAYS.filter(has).map((name) => ({
      kind: 'subArea',
      _id: name,
      waterBodyId: 'long',
      name,
      parentName: 'Upper Kezar and Massabesic Reservoir',
      type: 'bay',
      states: ['ME', 'NH'],
      towns: ['Lovell', 'Stoneham', 'Stow'],
      counties: ['Oxford County', 'Carroll County'],
    })),
  ];
};
const foundLakes = new Map<string, unknown>();
/** Answers the name search from `LAKES`: the one query the page's own parts ask here. */
const LAKES_CLIENT = {
  watchQuery: (_query: unknown, { query }: { query: string }) => ({
    onUpdate: () => () => {},
    journal: () => undefined,
    localQueryResult: () => {
      if (!foundLakes.has(query)) foundLakes.set(query, hitsFor(query));
      return foundLakes.get(query);
    },
  }),
} as unknown as ConvexReactClient;

/** The search with a lake where they are, and with none. */
const hereClient = (lake: { waterBodyId: string; name: string } | null) =>
  ({ ...LAKES_CLIENT, query: async () => lake }) as unknown as ConvexReactClient;

/** The search itself, on made-up lakes. */
function Search() {
  return (
    <ConvexProvider client={LAKES_CLIENT}>
      <LakeNameSearch onPick={fn()} />
    </ConvexProvider>
  );
}

/** The GPX import as the first card's foot draws it: its words, then the button. */
const gpxRow = (lead: ReactNode, takesFiles: Ref<TakesFiles>) => (
  <GpxImportView lead={lead} takesFiles={takesFiles} busy={false} onFiles={fn()} />
);

/** 5.2 / 5.3: three cards, the search's under the other two at their full width, all in view. */
export const WhichLake: Story = {
  render: () => (
    <SkaterPair height="42rem">
      {() => (
        <div className="flex h-full">
          <WhichLakeCards
            ordinal={1}
            gpxEnabled={false}
            photosBusy={false}
            onPhotos={fn()}
            search={<Search />}
          />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const quad = canvasElement.querySelector<HTMLElement>('[data-mode="dark"]');
    await expect(quad).not.toBeNull();
    const q = within(quad as HTMLElement);
    await expect(q.getByRole('heading', { name: 'Quick start' })).toBeVisible();
    // The GPX import waits on its flag, in the first card's foot.
    await expect(q.getAllByText('Coming soon')).toHaveLength(1);
    await expect(q.getByText('Record on a different device?')).toBeVisible();
    // Square cards (only pressables round), and the search directly under them.
    const card = q.getByRole('region', { name: 'From your photos' });
    await expect(getComputedStyle(card).borderRadius).toBe('0px');
    const grid = card.parentElement as HTMLElement;
    const pane = grid.parentElement as HTMLElement;
    // The two cards take what the heading and the search's card leave, up to two thirds.
    const { paddingTop, paddingBottom } = getComputedStyle(pane);
    const room = pane.clientHeight - parseFloat(paddingTop) - parseFloat(paddingBottom);
    await expect(grid.getBoundingClientRect().height).toBeCloseTo(
      Math.min((room * 2) / 3, room - 288),
      0,
    );
    const search = q.getByRole('region', { name: 'From a search' });
    await expect(within(search).getByText('Find any lake we track by name')).toBeVisible();
    await expect(
      within(search).getByRole('searchbox', { name: 'Find a lake by name' }),
    ).toHaveAttribute('placeholder', 'Search by lake or town…');
    const [under, over] = [search.getBoundingClientRect(), grid.getBoundingClientRect()];
    await expect([under.left, under.right]).toEqual([over.left, over.right]);
    await expect(under.top).toBeGreaterThan(over.bottom);
    await expect(under.bottom).toBeLessThan(pane.getBoundingClientRect().bottom);
    // The same card as the other two.
    for (const rule of ['borderTopColor', 'borderTopStyle', 'padding'] as const) {
      await expect(getComputedStyle(search)[rule]).toBe(getComputedStyle(card)[rule]);
    }
    // The keyboard path: Photos is reachable by Tab.
    await userEvent.tab();
    await expect(document.activeElement?.getAttribute('data-attr')).toBe('which-lake-photos');
  },
};

/**
 * For someone who can't connect a watch yet: the prompt's own box without its button, saying it's
 * coming soon, the maker's tile undimmed, and the GPX import at the foot. On a second Report, whose page says which one it is over the
 * same heading.
 */
export const WhichLakeComingSoon: Story = {
  render: () => (
    <SkaterPair height="42rem">
      {() => (
        <div className="flex h-full">
          <WhichLakeCards
            ordinal={2}
            gpxEnabled
            gpx={gpxRow}
            photosBusy={false}
            onPhotos={fn()}
            search={<Search />}
            watch={<WatchSoon provider="garmin" />}
          />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const q = within(quad);
      await expect(q.getByText('Report 2')).toBeVisible();
      await expect(q.getByRole('heading', { level: 2, name: 'Quick start' })).toBeVisible();
      const card = within(q.getByRole('region', { name: 'From your devices' }));
      await expect(card.getByText('Garmin import coming soon')).toBeVisible();
      await expect(card.getByText('Garmin Connect™')).toBeVisible();
      await tileAsItsOwnerDrawsIt(
        card.getByRole<HTMLImageElement>('img', { name: 'Garmin Connect' }),
      );
      await expect(card.getByText('Record on a different device?')).toBeVisible();
      // The GPX import is the only thing to press.
      await expect(card.getAllByRole('button')).toEqual([
        card.getByRole('button', { name: 'Choose a file' }),
      ]);
    }
  },
};

/**
 * The sheet's window over a skater page: as far from the top of the screen as from the bottom, so it
 * covers the top bar, with what's left of the bar behind the scrim.
 */
export const OverTheTopBar: Story = {
  globals: { mode: 'dark' },
  render: () => (
    <div className="h-screen bg-bg">
      <SkaterTopBarView
        active="latest"
        onNavigate={fn()}
        onNewReport={fn()}
        search={null}
        notifications={null}
        avatar={null}
      />
      <Dialog open>
        <DialogContent size="viewer" className={cn(SHEET_FRAME, 'flex overflow-hidden bg-bg')}>
          <DialogTitle className="sr-only">New report</DialogTitle>
          <ConnectPage onContinue={fn()} />
        </DialogContent>
      </Dialog>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const page = canvasElement.ownerDocument;
    const sheet = await within(page.body).findByRole('dialog', { name: 'New report' });
    const box = sheet.getBoundingClientRect();
    const below = page.documentElement.clientHeight - box.bottom;
    await expect(box.top).toBeCloseTo(below, 0);
    const bar = must(canvasElement.querySelector('[data-slot="skater-top-bar"]'));
    const barBox = bar.getBoundingClientRect();
    await expect(box.top).toBeLessThan(barBox.bottom);
    // Over the bar it is the sheet, and in the gap above, the scrim: never the bar.
    const at = (y: number) => page.elementFromPoint(box.left + box.width / 2, y);
    await expect(sheet.contains(at(box.top + 4))).toBe(true);
    await expect(at(box.top / 2)?.closest('[data-slot="skater-top-bar"]') ?? null).toBeNull();
  },
};

/** The maker's tile whole: its file, at 44 px, nothing over it or around it changing its colors. */
async function tileAsItsOwnerDrawsIt(tile: HTMLImageElement) {
  await waitFor(() => expect(tile.naturalWidth).toBe(480));
  await expect(tile.getBoundingClientRect().width).toBe(44);
  await expect(tile.getBoundingClientRect().height).toBe(44);
  await expect(undimmed(tile)).toBe(true);
}

/**
 * The search with something typed: what it finds is inside its card. The card grows once and brings
 * itself into view, then keeps its height however many lakes match, and the two over it never change
 * size.
 */
export const WhichLakeSearching: Story = {
  render: () => (
    <SkaterPair height="46rem" columns="one">
      {() => <ConnectPage onContinue={fn()} />}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const q = within(quad);
      const card = q.getByRole('region', { name: 'From a search' });
      const pane = must(card.closest<HTMLElement>('[data-slot="which-lake"]'));
      const devices = q.getByRole('region', { name: 'From your devices' });
      const height = (el: Element) => el.getBoundingClientRect().height;
      const [resting, over] = [height(card), height(devices)];
      const field = q.getByRole('searchbox', { name: 'Find a lake by name' });
      await userEvent.type(field, 'mas');
      await waitFor(() => expect(within(card).getAllByRole('listitem')).toHaveLength(6));
      // A lake's row says the search plate's words: where, how big, and on a desk what it is.
      const [mascoma] = within(card).getAllByRole('button', { name: /Mascoma Lake/ });
      await expect(mascoma).toHaveTextContent(
        'Mascoma LakeEnfield and Lebanon, NH · 1,143 acres · Reservoir',
      );
      for (const slot of ['lake-name-where', 'lake-name-keep', 'lake-name-kind']) {
        const part = must(mascoma?.querySelector<HTMLElement>(`[data-slot="${slot}"]`));
        await expect(part).toBeVisible();
        await expect(part.scrollWidth).toBeLessThanOrEqual(part.clientWidth);
      }
      const open = height(card);
      await expect(open).toBeGreaterThan(resting);
      await expect(height(devices)).toBe(over);
      // All of it in view, field and last row, and none of it cut by the card.
      const last = must(within(card).getAllByRole('listitem').at(-1));
      await waitFor(() =>
        expect(card.getBoundingClientRect().bottom).toBeLessThanOrEqual(
          pane.getBoundingClientRect().bottom,
        ),
      );
      await expect(last.getBoundingClientRect().bottom).toBeLessThan(
        card.getBoundingClientRect().bottom,
      );
      await expect(field.getBoundingClientRect().top).toBeGreaterThan(
        pane.getBoundingClientRect().top,
      );
      await expect(card.scrollHeight).toBeLessThanOrEqual(card.clientHeight);
      // Fewer, then none, then more again: nothing moves.
      await userEvent.type(field, 'c');
      await waitFor(() => expect(within(card).getAllByRole('listitem')).toHaveLength(3));
      await expect(height(card)).toBe(open);
      await userEvent.type(field, 'zz');
      await waitFor(() => expect(within(card).getByText(/No lake by that name/)).toBeVisible());
      await expect(height(card)).toBe(open);
      await userEvent.clear(field);
      await waitFor(() => expect(height(card)).toBe(resting));
      await userEvent.type(field, 'mass');
      await waitFor(() => expect(within(card).getAllByRole('listitem')).toHaveLength(4));
    }
  },
};

/**
 * *Use the lake I'm at*, under the field before anything is typed. Pressed, it looks once and offers
 * the lake as a row to pick, or says there's none.
 */
export const WhichLakeHere: Story = {
  render: () => (
    <SkaterPair height="21rem">
      {() => (
        <div className="flex flex-col gap-(--space-6) p-(--space-6)">
          {[{ waterBodyId: 'Mascoma Lake', name: 'Mascoma Lake' }, null].map((lake) => (
            <ConvexProvider key={lake?.name ?? 'none'} client={hereClient(lake)}>
              <LakeNameSearch onPick={fn()} />
            </ConvexProvider>
          ))}
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const rows = await within(quad).findAllByRole('button', { name: 'Use the lake I’m at' });
      await expect(rows).toHaveLength(2);
      await expect(within(quad).queryByText('Mascoma Lake')).toBeNull();
      for (const row of rows) await userEvent.click(row);
      await expect(
        await within(quad).findByRole('button', { name: /Mascoma Lake Right by you/ }),
      ).toBeVisible();
      await expect(
        await within(quad).findByText(/We couldn’t find a lake where you are/),
      ).toBeVisible();
    }
  },
};

/** Answers nothing: a search still on its way. */
const SILENT_CLIENT = {
  watchQuery: () => ({
    onUpdate: () => () => {},
    journal: () => undefined,
    localQueryResult: () => undefined,
  }),
} as unknown as ConvexReactClient;

/**
 * A search that hasn't answered: once it has taken a moment the field says so at its end, and the
 * card is as tall as it will be with the lakes in it.
 */
export const WhichLakeSearchPending: Story = {
  render: () => (
    <SkaterPair height="42rem" columns="one">
      {() => (
        <div className="flex h-full">
          <WhichLakeCards
            ordinal={1}
            gpxEnabled={false}
            photosBusy={false}
            onPhotos={fn()}
            search={
              <ConvexProvider client={SILENT_CLIENT}>
                <LakeNameSearch onPick={fn()} />
              </ConvexProvider>
            }
          />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const card = within(quad).getByRole('region', { name: 'From a search' });
      const field = within(card).getByRole('searchbox', { name: 'Find a lake by name' });
      const spinner = must(card.querySelector<HTMLElement>('[data-slot="search-spinner"]'));
      await expect(getComputedStyle(spinner).visibility).toBe('hidden');
      await userEvent.type(field, 'mascoma');
      await waitFor(() => expect(getComputedStyle(spinner).opacity).toBe('1'));
      await expect(within(card).getByRole('status')).toHaveTextContent(/^Searching$/);
      const width = field.getBoundingClientRect().width;
      const open = card.getBoundingClientRect().height;
      await userEvent.type(field, ' l');
      await expect(getComputedStyle(spinner).visibility).toBe('visible');
      await expect(card.getBoundingClientRect().height).toBe(open);
      // At the end of the field, before the key hint, inside its rule.
      const group = must(field.closest<HTMLElement>('[data-slot="input-group"]'));
      await expect(spinner.getBoundingClientRect().left).toBeGreaterThanOrEqual(
        field.getBoundingClientRect().right,
      );
      await expect(spinner.getBoundingClientRect().right).toBeLessThanOrEqual(
        group.getBoundingClientRect().right,
      );
      await userEvent.clear(field);
      await waitFor(() => expect(getComputedStyle(spinner).visibility).toBe('hidden'));
      // Gone, it leaves its room: the words in the field have as much as they had.
      await expect(field.getBoundingClientRect().width).toBe(width);
      await userEvent.type(field, 'mascoma');
      await waitFor(() => expect(getComputedStyle(spinner).opacity).toBe('1'));
    }
  },
};

/**
 * The search on a phone, finding bays with names longer than it's wide: each name stays on its one line
 * and what it's in on the one under it, the states whole, so the card keeps its height there too.
 */
export const WhichLakeSearchingLongNames: Story = {
  globals: { mode: 'dark' },
  render: () => (
    <div data-phone="" className="flex h-[52rem] w-[22rem] bg-bg">
      <ConnectPage onContinue={fn()} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const q = within(canvasElement);
    const card = q.getByRole('region', { name: 'From a search' });
    const height = () => card.getBoundingClientRect().height;
    const field = q.getByRole('searchbox', { name: 'Find a lake by name' });
    await userEvent.type(field, 'north');
    await waitFor(() => expect(within(card).getAllByRole('listitem')).toHaveLength(6));
    const open = height();
    for (const row of within(card).getAllByRole('button')) {
      await expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
      const lake = within(row).getByText('Upper Kezar and Massabesic Reservoir');
      await expect(lake.clientWidth).toBeGreaterThan(160);
      const name = must(row.querySelector<HTMLElement>('[data-slot="lake-name-name"]'));
      await expect(lake.getBoundingClientRect().top).toBeGreaterThanOrEqual(
        name.getBoundingClientRect().bottom,
      );
      const states = within(row).getByText(/ME, NH/);
      await expect(states.scrollWidth).toBeLessThanOrEqual(states.clientWidth);
    }
    await userEvent.type(field, 'e');
    await waitFor(() => expect(within(card).getAllByRole('listitem')).toHaveLength(1));
    await expect(height()).toBe(open);
  },
};

/**
 * The search on a phone, finding lakes: the name on a line of its own, and under it the towns, the state
 * and the size. What the lake is isn't said.
 */
export const WhichLakeSearchingOnAPhone: Story = {
  globals: { mode: 'dark' },
  render: () => (
    <div data-phone="" className="flex h-[52rem] w-[24.375rem] bg-bg">
      <ConnectPage onContinue={fn()} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const q = within(canvasElement);
    const card = q.getByRole('region', { name: 'From a search' });
    const field = q.getByRole('searchbox', { name: 'Find a lake by name' });
    await userEvent.type(field, 'mas');
    await waitFor(() => expect(within(card).getAllByRole('listitem')).toHaveLength(6));
    const rows = within(card).getAllByRole('button', { name: /^Mas/ });
    await expect(rows).toHaveLength(6);
    const whole = (el: HTMLElement) => expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth);
    for (const row of rows) {
      await whole(row);
      const name = must(row.querySelector<HTMLElement>('[data-slot="lake-name-name"]'));
      await whole(name);
      const about = must(row.querySelector<HTMLElement>('[data-slot="lake-name-about"]'));
      await expect(about.getBoundingClientRect().top).toBeGreaterThanOrEqual(
        name.getBoundingClientRect().bottom,
      );
      await expect(about.getBoundingClientRect().left).toBe(name.getBoundingClientRect().left);
      const keep = must(row.querySelector<HTMLElement>('[data-slot="lake-name-keep"]'));
      await expect(keep).toHaveTextContent(/, (NH|MA) · [\d,]+ acres$/);
      await whole(keep);
      const kind = must(row.querySelector<HTMLElement>('[data-slot="lake-name-kind"]'));
      await expect(getComputedStyle(kind).display).toBe('none');
    }
    const towns = must(rows[0]?.querySelector<HTMLElement>('[data-slot="lake-name-where"]'));
    await expect(towns).toHaveTextContent('Enfield and Lebanon');
    await whole(towns);
  },
};

/**
 * Names that are hard to tell apart, on phones 390, 360 and 320 px wide: two bays of one lake are told by
 * their own names, and three lakes of one name by their towns.
 */
const searchedOnPhones = (query: string, rows: number): Story => ({
  globals: { mode: 'dark' },
  render: () => (
    <div className="flex items-start gap-6 bg-bg">
      {[390, 360, 320].map((width) => (
        <div key={width} data-phone="" className="flex h-[52rem]" style={{ width }}>
          <ConnectPage onContinue={fn()} />
        </div>
      ))}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const phones = [...canvasElement.querySelectorAll<HTMLElement>('[data-phone]')];
    await expect(phones).toHaveLength(3);
    for (const phone of phones) {
      const field = within(phone).getByRole('searchbox', { name: 'Find a lake by name' });
      await userEvent.type(field, query);
      await waitFor(() => expect(within(phone).getAllByRole('listitem')).toHaveLength(rows));
      const said = within(phone)
        .getAllByRole('listitem')
        .map((item) => {
          const row = within(item).getByRole('button');
          expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
          const name = must(row.querySelector<HTMLElement>('[data-slot="lake-name-name"]'));
          expect(name.scrollWidth).toBeLessThanOrEqual(name.clientWidth);
          const keep = must(row.querySelector<HTMLElement>('[data-slot="lake-name-keep"]'));
          expect(keep.scrollWidth).toBeLessThanOrEqual(keep.clientWidth);
          // Room for the first of its towns, at least.
          const towns = must(row.querySelector<HTMLElement>('[data-slot="lake-name-where"]'));
          expect(towns.clientWidth).toBeGreaterThan(64);
          const lake = row.querySelector<HTMLElement>('[data-slot="lake-name-lake"]');
          if (lake !== null) expect(lake.scrollWidth).toBeLessThanOrEqual(lake.clientWidth);
          return row.textContent;
        });
      await expect(new Set(said).size).toBe(rows);
    }
  },
});
export const WhichLakeSearchingTwoBays = searchedOnPhones('mascoma', 3);
export const WhichLakeSearchingOneNameThrice = searchedOnPhones('kennebec', 3);

/** The lakes that aren't on the active map are a list of their own, under the ones that are. */
export const WhichLakeSearchingInactive: Story = {
  render: () => (
    <SkaterPair height="46rem" columns="one">
      {() => <ConnectPage onContinue={fn()} />}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const q = within(quad);
      const card = q.getByRole('region', { name: 'From a search' });
      await userEvent.type(q.getByRole('searchbox', { name: 'Find a lake by name' }), 'round');
      const inactive = await within(card).findByRole('list', { name: 'Inactive lakes' });
      const active = within(card).getByRole('list', { name: 'Lakes' });
      await expect(
        within(active)
          .getAllByRole('button')
          .map((b) => b.textContent),
      ).toEqual(['Round PondBarrington, NH · 30 acres · Lake or pond']);
      // Its label says it for each row, so a row says where the pond is and no more.
      await expect(
        within(inactive)
          .getAllByRole('button')
          .map((b) => b.textContent),
      ).toEqual([
        'Round PondLyman, NH · 12 acres · Lake or pond',
        'Round PondRome, ME · 64 acres · Lake or pond',
      ]);
      const label = within(card).getByText('Inactive lakes');
      await expect(label).toBeVisible();
      await expect(getComputedStyle(label).borderTopWidth).toBe('1px');
      const [above, below] = [active, inactive].map((el) => el.getBoundingClientRect());
      const line = label.getBoundingClientRect();
      await expect(line.top).toBeGreaterThanOrEqual(must(above).bottom);
      await expect(line.bottom).toBeLessThanOrEqual(must(below).top);
    }
  },
};

// Times on the viewer's own clock, as the list says them: today and earlier this week.
const localAt = (daysAgo: number, h: number, m = 0) => {
  const d = new Date(NOW);
  d.setDate(d.getDate() - daysAgo);
  d.setHours(h, m, 0, 0);
  return d.getTime();
};
const MASCOMA_SHAPE = silhouetteRings({
  type: 'Polygon',
  coordinates: MASCOMA_RINGS.map((r) => r.map(([lng, lat]) => [lng, lat])),
});
/** Made-up outlines for the list's other two lakes: a long narrow lake and a round pond. */
const CRYSTAL_RING: [number, number][] = [
  [-72.081, 43.612],
  [-72.074, 43.611],
  [-72.071, 43.604],
  [-72.073, 43.596],
  [-72.077, 43.589],
  [-72.083, 43.588],
  [-72.086, 43.594],
  [-72.084, 43.602],
  [-72.081, 43.612],
];
const SMITH_RING: [number, number][] = [
  [-72.212, 43.701],
  [-72.204, 43.703],
  [-72.197, 43.699],
  [-72.195, 43.693],
  [-72.2, 43.688],
  [-72.208, 43.687],
  [-72.214, 43.691],
  [-72.215, 43.697],
  [-72.212, 43.701],
];
const SHAPES: Record<string, ReturnType<typeof silhouetteRings>> = {
  mascoma: MASCOMA_SHAPE,
  crystal: silhouetteRings({ type: 'Polygon', coordinates: [CRYSTAL_RING] }),
  smith: silhouetteRings({ type: 'Polygon', coordinates: [SMITH_RING] }),
};
const SKATES: WatchSkateListing[] = [
  {
    activityId: 'a1',
    credit: 'Garmin fēnix 8',
    startTime: localAt(0, 9, 30),
    endTime: localAt(0, 11, 30),
    waterBodyId: 'mascoma',
    waterBodyName: 'Mascoma Lake',
    path: {
      type: 'LineString',
      coordinates: [
        [-72.1575, 43.6312],
        [-72.15, 43.6262],
        [-72.142, 43.621],
        [-72.136, 43.6174],
        [-72.144, 43.6235],
        [-72.156, 43.63],
      ],
    },
    dismissed: false,
  },
  {
    activityId: 'a2',
    credit: 'Garmin fēnix 8',
    startTime: localAt(2, 7, 50),
    endTime: localAt(2, 8, 40),
    waterBodyId: 'crystal',
    waterBodyName: 'Crystal Lake',
    path: {
      type: 'LineString',
      coordinates: [
        [-72.079, 43.607],
        [-72.077, 43.6],
        [-72.079, 43.593],
        [-72.081, 43.6],
        [-72.079, 43.607],
      ],
    },
    dismissed: false,
  },
  {
    activityId: 'a3',
    credit: 'Garmin Forerunner 965',
    startTime: localAt(7, 14, 15),
    endTime: localAt(7, 15, 5),
    waterBodyId: 'smith',
    waterBodyName: 'Smith Pond',
    path: {
      type: 'LineString',
      coordinates: [
        [-72.206, 43.697],
        [-72.2, 43.695],
        [-72.201, 43.69],
        [-72.208, 43.691],
        [-72.206, 43.697],
      ],
    },
    dismissed: false,
  },
];

/**
 * Which lake? for someone whose watch is connected (board 3): *From your devices* leads, the skates
 * not reported yet newest first, each its lake, its device, then when, and no delete; the GPX import
 * at its foot for a skate from another device.
 */
export const WhichLakeFromYourWatch: Story = {
  globals: { mode: 'dark' },
  render: () => (
    // Stacked, at the width the sheet's left side has on a laptop, so the cards are as wide as a
    // skater sees them.
    <SkaterPair height="46rem" columns="one">
      {() => (
        <div className="flex h-full w-[56.5rem] max-w-full">
          <WhichLakeCards
            ordinal={1}
            gpxEnabled
            gpx={gpxRow}
            photosBusy={false}
            onPhotos={fn()}
            search={<Search />}
            watch={
              <WatchSkatesList
                skates={SKATES}
                now={NOW}
                busyId={null}
                onStart={fn()}
                shapeOf={(skate) => (
                  <SkateShape outline={SHAPES[skate.waterBodyId ?? ''] ?? null} path={skate.path} />
                )}
              />
            }
          />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of canvasElement.querySelectorAll<HTMLElement>('[data-theme-pair] > section')) {
      const q = within(quad);
      const card = q.getByRole('region', { name: 'From your devices' });
      const rows = within(card).getAllByRole('listitem');
      await expect(rows).toHaveLength(3);
      await expect(rows[0]).toHaveAttribute('data-lead');
      await expect(within(card).getAllByRole('button', { name: 'Start' })).toHaveLength(3);
      await expect(q.getByRole('heading', { level: 2, name: 'Quick start' })).toBeVisible();
      // The first row has the solid Start and no ground of its own.
      const ground = (el: Element) => getComputedStyle(el).backgroundColor;
      await expect(ground(rows[0] as HTMLElement)).toBe(ground(rows[1] as HTMLElement));
      const credit = within(rows[0] as HTMLElement).getByText('Garmin fēnix 8');
      await expect(getComputedStyle(credit).textTransform).toBe('none');
      await expect(getComputedStyle(credit).fontSize).toBe('12px');
      await expect(getComputedStyle(credit).fontWeight).toBe('500');
      // At the card's usual width each row reads whole: nothing clipped sideways, the day, times
      // and length on one line, and no row cut off by the list unless the list says it scrolls.
      const list = card.querySelector<HTMLElement>('[data-slot="watch-skates"]') as HTMLElement;
      for (const row of rows) {
        for (const slot of ['watch-skate-lake', 'device-credit', 'watch-skate-when']) {
          const el = row.querySelector<HTMLElement>(`[data-slot="${slot}"]`) as HTMLElement;
          await expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth);
        }
        const when = row.querySelector<HTMLElement>(
          '[data-slot="watch-skate-when"]',
        ) as HTMLElement;
        const line = Number.parseFloat(getComputedStyle(when).lineHeight);
        await expect(when.getBoundingClientRect().height).toBeLessThan(line * 1.5);
        const cut = row.getBoundingClientRect().bottom > list.getBoundingClientRect().bottom + 0.5;
        if (cut) await expect(list).toHaveAttribute('data-more-below');
      }
      await expect(within(card).getByText('Record on a different device?')).toBeVisible();
      await expect(within(card).getByText('Drop a GPX file')).toBeVisible();
      await expect(within(card).getByRole('button', { name: 'Choose a file' })).toBeVisible();
      await waitFor(() =>
        expect(card.querySelector('[data-slot="skate-shape-track"]')).not.toBeNull(),
      );
      // Every row draws its lake, with the skate on it.
      await expect(card.querySelectorAll('[data-slot="skate-shape"]')).toHaveLength(3);
      await expect(card.querySelectorAll('[data-slot="skate-shape-track"]')).toHaveLength(3);
    }
  },
};

/** The page with the prompt in its first card, on a frame the explainer opens over. */
function ConnectPage({ onContinue }: { onContinue: () => void }) {
  const [frame, setFrame] = useState<HTMLElement | null>(null);
  return (
    <div ref={setFrame} className="relative flex h-full w-[56.5rem] max-w-full">
      <WhichLakeCards
        ordinal={1}
        gpxEnabled
        gpx={gpxRow}
        photosBusy={false}
        onPhotos={fn()}
        search={<Search />}
        watch={
          <WatchConnect
            provider="garmin"
            busy={false}
            onContinue={onContinue}
            onCancel={fn()}
            container={frame}
          />
        }
      />
    </div>
  );
}

/**
 * Which lake? for someone who may connect their watch and hasn't: the prompt fills the first card,
 * the GPX import still at its foot. The maker's tile is whole, at the size Settings draws it.
 */
export const WhichLakeConnectYourWatch: Story = {
  globals: { mode: 'dark' },
  render: () => (
    <SkaterPair height="46rem" columns="one">
      {() => <ConnectPage onContinue={fn()} />}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const q = within(quad);
      await expect(q.getByRole('heading', { level: 2, name: 'Quick start' })).toBeVisible();
      const card = q.getByRole('region', { name: 'From your devices' });
      const c = within(card);
      await expect(
        c.getByText('Connect your Garmin watch to automatically import your activities'),
      ).toBeVisible();
      const name = c.getByText('Garmin Connect™');
      await expect(getComputedStyle(name).textTransform).toBe('none');
      const tile = c.getByRole<HTMLImageElement>('img', { name: 'Garmin Connect' });
      await tileAsItsOwnerDrawsIt(tile);
      // The whole prompt is in view at this size, and the GPX line stays under it.
      const prompt = card.querySelector<HTMLElement>('[data-slot="watch-connect"]') as HTMLElement;
      await expect(prompt.scrollHeight).toBeLessThanOrEqual(prompt.clientHeight);
      await expect(c.getByText('Record on a different device?')).toBeVisible();
      await expect(c.getByRole('button', { name: 'Choose a file' })).toBeVisible();
      await expect(card.scrollHeight).toBeLessThanOrEqual(card.clientHeight);
    }
  },
};

/**
 * The prompt on the smaller panes a skater has: beside the photos on a laptop's short window its
 * gaps close up, and on a tablet all three cards stack and the pane scrolls. *Connect* is in view on both.
 */
export const WhichLakeConnectSmallPanes: Story = {
  globals: { mode: 'dark' },
  render: () => (
    <div className="flex flex-col items-start gap-(--space-6) bg-bg">
      <div data-pane="laptop" className="flex h-[36rem] w-[46.5rem]">
        <ConnectPage onContinue={fn()} />
      </div>
      <div data-pane="tablet" className="flex h-[36rem] w-[30rem]">
        <ConnectPage onContinue={fn()} />
      </div>
    </div>
  ),
  play: async ({ canvasElement }) => {
    for (const [name, sideBySide] of [
      ['laptop', true],
      ['tablet', false],
    ] as const) {
      const pane = must(canvasElement.querySelector<HTMLElement>(`[data-pane="${name}"]`));
      const q = within(pane);
      const box = (el: Element) => el.getBoundingClientRect();
      const devices = box(q.getByRole('region', { name: 'From your devices' }));
      const photos = box(q.getByRole('region', { name: 'From your photos' }));
      await expect(photos.top === devices.top).toBe(sideBySide);
      // The whole prompt fits its box, the tile whole at its own size.
      const prompt = must(pane.querySelector<HTMLElement>('[data-slot="watch-connect"]'));
      await expect(prompt.scrollHeight).toBeLessThanOrEqual(prompt.clientHeight);
      await expect(prompt.scrollWidth).toBeLessThanOrEqual(prompt.clientWidth);
      const tile = box(q.getByRole('img', { name: 'Garmin Connect' }));
      await expect(tile.width).toBe(44);
      const connect = box(q.getByRole('button', { name: 'Connect' }));
      // One layout on both: the app's name beside its tile, *Connect* under them.
      const app = box(q.getByText('Garmin Connect™'));
      await expect(app.left).toBeGreaterThan(tile.right);
      await expect(connect.top).toBeGreaterThan(tile.bottom);
      // The search's card is under both, as wide as the page's column.
      const search = box(q.getByRole('region', { name: 'From a search' }));
      await expect(search.top).toBeGreaterThan(Math.max(devices.bottom, photos.bottom));
      await expect(search.left).toBe(devices.left);
      await expect(search.right).toBe(photos.right);
      await expect(connect.bottom).toBeLessThan(box(pane).bottom);
    }
  },
};

const continued = fn();

/**
 * *Connect* opens the explainer Settings opens, over the page; *Continue* starts the connect. Over a
 * sheet too short for all of it, what it says scrolls and its foot stays in view.
 */
export const WhichLakeConnectExplainer: Story = {
  globals: { mode: 'dark' },
  render: () => (
    <div className="h-[42rem] bg-bg">
      <ConnectPage onContinue={continued} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    continued.mockClear();
    const q = within(canvasElement);
    await userEvent.click(q.getByRole('button', { name: 'Connect' }));
    const dialog = await q.findByRole('dialog', { name: 'Bring your watch’s skates into Gli' });
    await waitFor(() => expect(dialog).toBeVisible());
    await userEvent.click(within(dialog).getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(q.queryByRole('dialog')).toBeNull());
    await userEvent.click(q.getByRole('button', { name: 'Connect' }));
    const again = await q.findByRole('dialog');
    const said = again.querySelector<HTMLElement>('[data-slot="watch-explainer-body"]');
    await expect(said?.scrollHeight).toBeGreaterThan(said?.clientHeight ?? 0);
    const go = within(again).getByRole('button', { name: 'Continue' });
    await expect(go.getBoundingClientRect().bottom).toBeLessThan(
      again.getBoundingClientRect().bottom,
    );
    await userEvent.click(go);
    await expect(continued).toHaveBeenCalledTimes(1);
  },
};

/** A week of skates, more than the card holds: the last row in view fades, so the list plainly scrolls. */
const MANY_SKATES: WatchSkateListing[] = [
  ...SKATES.slice(0, 2),
  ...[3, 4, 5, 6].map((daysAgo) => ({
    ...(SKATES[1] as WatchSkateListing),
    activityId: `b${daysAgo}`,
    startTime: localAt(daysAgo, 7, 50),
    endTime: localAt(daysAgo, 8, 40),
  })),
  ...SKATES.slice(2),
];

export const WhichLakeFromYourWatchLongList: Story = {
  globals: { mode: 'dark' },
  render: () => (
    <SkaterPair height="46rem" columns="one">
      {() => (
        <div className="flex h-full w-[56.5rem] max-w-full">
          <WhichLakeCards
            ordinal={1}
            gpxEnabled
            gpx={gpxRow}
            photosBusy={false}
            onPhotos={fn()}
            search={<Search />}
            watch={
              <WatchSkatesList
                skates={MANY_SKATES}
                now={NOW}
                busyId={null}
                onStart={fn()}
                shapeOf={(skate) => (
                  <SkateShape outline={SHAPES[skate.waterBodyId ?? ''] ?? null} path={skate.path} />
                )}
              />
            }
          />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const list = quad.querySelector<HTMLElement>('[data-slot="watch-skates"]') as HTMLElement;
      await waitFor(() => expect(list).toHaveAttribute('data-more-below'));
      await expect(getComputedStyle(list).maskImage).toMatch(/linear-gradient/);
      // Scrolled to its end, the list has nothing more below and stops fading.
      list.scrollTop = list.scrollHeight;
      await waitFor(() => expect(list).not.toHaveAttribute('data-more-below'));
      // And back at the top it fades again, which is where the story rests.
      list.scrollTop = 0;
      await waitFor(() => expect(list).toHaveAttribute('data-more-below'));
    }
  },
};

/**
 * From your devices on a narrow card (a small window, or the sheet's two cards side by side on a
 * laptop): each row still names its lake, its device and its times in full, wrapping where one runs
 * long.
 */
export const WhichLakeFromYourWatchNarrow: Story = {
  globals: { mode: 'dark' },
  render: () => (
    <SkaterPair>
      {() => (
        <div className="w-[17.25rem]">
          <WatchSkatesList
            skates={SKATES}
            now={NOW}
            busyId={null}
            onStart={fn()}
            shapeOf={(skate) => (
              <SkateShape outline={SHAPES[skate.waterBodyId ?? ''] ?? null} path={skate.path} />
            )}
          />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const rows = within(quad).getAllByRole('listitem');
      for (const [row, lake] of [
        [rows[0], 'Mascoma Lake'],
        [rows[1], 'Crystal Lake'],
        [rows[2], 'Smith Pond'],
      ] as const) {
        const name = within(row as HTMLElement).getByText(lake);
        await expect(name.scrollWidth).toBeLessThanOrEqual(name.clientWidth);
        const device = (row as HTMLElement).querySelector<HTMLElement>(
          '[data-slot="device-credit"]',
        );
        await expect(device?.scrollWidth).toBeLessThanOrEqual(device?.clientWidth ?? 0);
        const when = (row as HTMLElement).querySelector<HTMLElement>(
          '[data-slot="watch-skate-when"]',
        );
        await expect(when?.scrollWidth).toBeLessThanOrEqual(when?.clientWidth ?? 0);
      }
    }
  },
};

// ── A track for a report that has its lake (5.1's map key, 9.8's strip) ─────────────────────────

/** Nothing to read but the flag the GPX link sits behind. */
const FLAGS = { 'gpx-import': true };
const FLAGS_CLIENT = {
  watchQuery: (query: Parameters<typeof getFunctionName>[0]) => ({
    onUpdate: () => () => {},
    journal: () => undefined,
    localQueryResult: () => (getFunctionName(query) === 'featureFlags:current' ? FLAGS : undefined),
  }),
} as unknown as ConvexReactClient;
const ON_MASCOMA = openPostSheet(
  'body',
  { waterBodyId: 'mascoma', bodyName: 'Mascoma Lake' },
  NOW,
  () => 'on-mascoma',
).reports[0] as SheetReport;
const startedSkate = fn();

/** The sheet's own two links, the list opening over `frame` as it does over the sheet. */
function TrackLinks({ children }: { children: ReactNode }) {
  const [frame, setFrame] = useState<HTMLElement | null>(null);
  return (
    <ConvexProvider client={FLAGS_CLIENT}>
      <FeatureFlagsProvider>
        <SheetContainerProvider value={frame}>
          <SheetSlotsProvider
            value={{
              gpxImport: () => <GpxImportView variant="link" busy={false} onFiles={fn()} />,
              watchSkates: () => (
                <WatchSkatesLinkView
                  provider="garmin"
                  container={frame}
                  list={(close) => (
                    <WatchSkatesList
                      skates={SKATES}
                      now={NOW}
                      busyId={null}
                      onStart={(skate) => {
                        startedSkate(skate.activityId);
                        close();
                      }}
                      shapeOf={(skate) => (
                        <SkateShape
                          outline={SHAPES[skate.waterBodyId ?? ''] ?? null}
                          path={skate.path}
                        />
                      )}
                    />
                  )}
                />
              ),
            }}
          >
            <div ref={setFrame} className="relative h-full w-full">
              {children}
            </div>
          </SheetSlotsProvider>
        </SheetContainerProvider>
      </FeatureFlagsProvider>
    </ConvexProvider>
  );
}

/** Opens the list from its link, checks it's *Quick start*'s own under the maker's own tile, and starts one. */
async function addASkate(quad: HTMLElement) {
  startedSkate.mockClear();
  const q = within(quad);
  await expect(q.getByRole('button', { name: 'Add your GPS track' })).toBeVisible();
  const link = q.getByRole('button', { name: 'Add from Garmin Connect™' });
  // The kit's caps, and the maker's name in its own case.
  await expect(getComputedStyle(q.getByText('Garmin Connect™')).textTransform).toBe('none');
  await userEvent.click(link);
  const list = await q.findByRole('dialog', { name: 'Garmin Connect™' });
  const tile = within(list).getByRole('img', { name: 'Garmin Connect' });
  await waitFor(() => expect(tile.getBoundingClientRect().width).toBe(44));
  await expect(tile.getBoundingClientRect().height).toBe(44);
  await expect(within(list).getAllByRole('listitem')).toHaveLength(3);
  for (const slot of ['watch-skate-lake', 'device-credit', 'watch-skate-when']) {
    for (const el of list.querySelectorAll<HTMLElement>(`[data-slot="${slot}"]`))
      await expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth);
  }
  await userEvent.click(must(within(list).getAllByRole('button', { name: 'Start' })[1]));
  await expect(startedSkate).toHaveBeenCalledWith('a2');
  await waitFor(() => expect(q.queryByRole('dialog')).toBeNull());
}

/** At the map key's end: the GPX link, and beside it the skates a connected watch sent. */
export const AddATrack: Story = {
  render: () => (
    <SkaterPair height="32rem" columns="one">
      {() => (
        <TrackLinks>
          <AddTrack
            report={ON_MASCOMA}
            timeZone="America/New_York"
            className={INSTRUMENT_ADD_TRACK}
          />
          <MapKey kinds={['putIn', 'photo']} />
        </TrackLinks>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) await addASkate(quad);
  },
};

/** On a lake with no launch or lot there's no key along the foot, and the map's credits still stand clear. */
export const AddATrackOverTheCredits: Story = {
  render: () => (
    <SkaterPair height="20rem" columns="one">
      {() => (
        <TrackLinks>
          <div className={cn('relative h-60', INSTRUMENT_TRACK_ROOM)}>
            <div className="maplibregl-map absolute inset-0 bg-panel">
              <div data-testid="credits" className="maplibregl-ctrl-bottom-right absolute right-0">
                <span className="block size-6 rounded-full border border-line border-solid" />
              </div>
            </div>
            <AddTrack
              report={ON_MASCOMA}
              timeZone="America/New_York"
              className={INSTRUMENT_ADD_TRACK}
            />
          </div>
        </TrackLinks>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const link = within(quad).getByRole('button', { name: 'Add your GPS track' });
      const credits = within(quad).getByTestId('credits');
      await expect(credits.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        link.getBoundingClientRect().top + 1,
      );
    }
  },
};

/** The same two under the day on a phone's strip, one over the other where they don't fit. */
export const AddATrackOnAPhone: Story = {
  render: () => (
    <SkaterPair height="34rem" columns="one">
      {() => (
        <div data-phone="" className="h-full w-[24.375rem] max-w-full">
          <TrackLinks>
            <PhoneInstrumentStrip report={ON_MASCOMA} body={null} inert={false} now={NOW} />
          </TrackLinks>
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) await addASkate(quad);
  },
};

/**
 * The chosen lake on the narrowest phone: where it is under its name, and *Change lake* beside
 * it; or, for the lake a GPS track is on, no way to change it and why, with *Remove track* for a file's.
 * One found by its bay says the bay first.
 */
const LAKE_BODY = {
  name: 'Upper Kezar and Massabesic Reservoir',
  place: lakePlace(
    ['Lovell', 'Stoneham', 'Stow'],
    ['ME', 'NH'],
    ['Oxford County', 'Carroll County'],
  ),
  silhouette: null,
  timeZone: NH,
  sunAt: () => null,
} as unknown as SheetBody;
const IN_A_BAY = {
  ...LAKE_BODY,
  bayId: 'inlet',
  bays: [{ id: 'inlet', name: 'Northeast inlet' }],
} as unknown as SheetBody;
const stripStory = (
  report: SheetReport,
  onChange?: () => void,
  { body, says } = { body: LAKE_BODY, says: 'Oxford and Carroll counties, ME, NH' },
): Story => ({
  render: () => (
    <SkaterPair height="16rem" columns="one">
      {() => (
        <div data-phone="" className="h-full w-[20rem] max-w-full">
          <ConvexProvider client={FLAGS_CLIENT}>
            <PhoneInstrumentStrip
              report={report}
              body={body}
              inert={false}
              now={NOW}
              {...(onChange ? { onChange } : {})}
            />
          </ConvexProvider>
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const q = within(quad);
      await expect(q.getByText(says)).toBeVisible();
      await expect(q.queryAllByRole('button', { name: 'Change lake' })).toHaveLength(
        onChange ? 1 : 0,
      );
      const file = report.fileTrack !== undefined;
      await expect(q.queryAllByText(LAKE_IS_TRACKS)).toHaveLength(onChange || file ? 0 : 1);
      await expect(q.queryAllByText(LAKE_IS_FILE_TRACKS)).toHaveLength(file ? 1 : 0);
      const remove = q.queryAllByRole('button', { name: 'Remove track' });
      await expect(remove).toHaveLength(file ? 1 : 0);
      // On the line's own left edge.
      const when = must(quad.querySelector('[data-slot="phone-instrument-when"]'));
      for (const button of remove)
        await expect(button.getBoundingClientRect().left).toBe(when.getBoundingClientRect().left);
      const strip = must(quad.querySelector<HTMLElement>('[data-slot="phone-instrument"]'));
      await expect(strip.scrollWidth).toBeLessThanOrEqual(strip.clientWidth);
    }
  },
});
const ON_LONG_NAME = { ...ON_MASCOMA, bodyName: 'Upper Kezar and Massabesic Reservoir' };
export const LakeOnAPhone = stripStory(ON_LONG_NAME, fn());
export const LakeFoundByABayOnAPhone = stripStory(ON_LONG_NAME, fn(), {
  body: IN_A_BAY,
  says: 'Northeast inlet · Oxford and Carroll counties, ME, NH',
});
export const LakeFromATrackOnAPhone = stripStory({
  ...ON_LONG_NAME,
  activityId: 'a1',
  trackBodyId: 'mascoma',
});
export const LakeFromAFileOnAPhone = stripStory({
  ...ON_LONG_NAME,
  activityId: 'a1',
  trackBodyId: 'mascoma',
  fileTrack: {},
});

/** The lake's little outline where they came to the lake by one of its bays: on that bay. Under it, by the lake. */
const MASCOMA_BODY = (() => {
  const polygon = { type: 'Polygon', coordinates: MASCOMA_RINGS } as unknown as Polygon;
  const { rings, bbox } = silhouetteRings(polygon);
  const tall = bbox.maxLat - bbox.minLat;
  const wide = bbox.maxLng - bbox.minLng;
  const north = {
    ...bbox,
    minLat: bbox.maxLat - tall * 0.3,
    maxLng: bbox.minLng + wide * 0.45,
  };
  return {
    ...LAKE_BODY,
    name: 'Mascoma Lake',
    place: { where: 'Enfield and Lebanon', states: 'NH' },
    polygon,
    silhouette: { rings, bbox, origin: { lat: bbox.minLat, lng: bbox.minLng } },
    bays: [{ id: 'north', name: 'North Bay', bbox: north }],
  } as unknown as SheetBody;
})();
export const OnItsBayOnAPhone: Story = {
  render: () => (
    <SkaterPair height="18rem" columns="one">
      {() => (
        <div data-phone="" className="w-[24.375rem] max-w-full">
          <ConvexProvider client={FLAGS_CLIENT}>
            {[{ ...MASCOMA_BODY, bayId: 'north' }, MASCOMA_BODY].map((body) => (
              <PhoneInstrumentStrip
                key={body.bayId ?? 'lake'}
                report={ON_MASCOMA}
                body={body}
                inert={false}
                now={NOW}
              />
            ))}
          </ConvexProvider>
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const [onBay, onLake] = [
      ...canvasElement.querySelectorAll<SVGPathElement>('svg[aria-label="Where on the lake"] path'),
    ]
      .filter((path) => path.getAttribute('stroke') !== null)
      .map((path) => path.getBBox());
    // The lake fills its picture; on the bay, its shore goes on past the edges, which cut it off.
    await expect(must(onLake).height).toBeLessThanOrEqual(82);
    await expect(Math.max(must(onBay).height, must(onBay).width)).toBeGreaterThan(82);
    // And the line beside it says which bay that is, as the one of the whole lake doesn't: once in each theme.
    const lines = [...canvasElement.querySelectorAll('[data-slot="lake-place"]')];
    await expect(lines.map((line) => line.textContent)).toEqual([
      'North Bay · Enfield and Lebanon, NH',
      'Enfield and Lebanon, NH',
      'North Bay · Enfield and Lebanon, NH',
      'Enfield and Lebanon, NH',
    ]);
  },
};

// ── GPX files (5.2) ──────────────────────────────────────────────────────────────────────────────

const GPX_POST = openPostSheet('page', {}, NOW, () => 'first');
const gpxTrack = (activityId: string, hoursAgo: number, name: string) => ({
  activityId,
  plan: { startTime: NOW - (hoursAgo + 1.5) * 3_600_000, endTime: NOW - hoursAgo * 3_600_000 },
  lake: { waterBodyId: name, name },
});
const landed = (post: PostSheet, track: TrackToPlace) => {
  const mint = () => `for-${track.activityId}`;
  const on = reportForTrack(post, 'first', track, { timeZone: NH, now: NOW, mint });
  if (typeof on === 'string') throw new Error(on);
  return seedFromTrack(on.post, on.reportId, track.activityId, track.plan, track.lake);
};
/** The Post two files make: the first on the Report they were given to, the second on its own. */
const TWO_FILES = landed(
  landed(GPX_POST, gpxTrack('a1', 5, 'Mascoma Lake')),
  gpxTrack('a2', 1, 'Lake Sunapee'),
);
/** A report on Mascoma, and a track for Sunapee dropped on it. */
const ON_SUNAPEE = gpxTrack('a2', 1, 'Lake Sunapee');
const OTHER_LAKE = landed(
  openPostSheet(
    'body',
    { waterBodyId: 'Mascoma Lake', bodyName: 'Mascoma Lake' },
    NOW,
    () => 'first',
  ),
  ON_SUNAPEE,
);
const OTHER_LAKE_WORDS = ownReportWords({ misfit: 'lake', ...ON_SUNAPEE }, NH);

/** The sheet's top over what's under it, with the app's dock at its foot. */
function GpxSheet({
  post,
  toasts = [],
  children,
}: {
  post: PostSheet;
  toasts?: ToastOptions[];
  children: ReactNode;
}) {
  const [active, setActive] = useState(post.reports[0]?.id ?? '');
  const [manager] = useState(createToastManager);
  const [frame, setFrame] = useState<HTMLElement | null>(null);
  const [said] = useState(toasts);
  useEffect(() => {
    if (frame !== null) for (const what of said) toast(what, manager);
  }, [frame, manager, said]);
  return (
    <SheetSlotsProvider value={{ anotherReport: (p) => <AnotherReport {...p} /> }}>
      <div ref={setFrame} className="relative flex h-full flex-col">
        <SheetTop
          phone={false}
          ordered={reportsInTimeOrder(post)}
          activeId={active}
          refusals={[]}
          editing={false}
          inert={false}
          saved={{ tone: 'solid', text: 'Saved on this device · just now', short: 'Saved' }}
          onSelect={setActive}
          onRemove={fn()}
          onClose={fn()}
        />
        {children}
        {frame !== null && (
          <Toaster placement="edge" manager={manager} contained container={frame} />
        )}
      </div>
    </SheetSlotsProvider>
  );
}

const gpxCards = (
  <WhichLakeCards
    ordinal={1}
    gpxEnabled
    gpx={gpxRow}
    photosBusy={false}
    onPhotos={fn()}
    search={<Search />}
    watch={<WatchSoon provider="garmin" />}
  />
);

/** A file refused: a toast in the app's dock, and nothing on the card. */
export const GpxRefused: Story = {
  render: () => (
    <SkaterPair height="46rem" columns="one">
      {() => (
        <GpxSheet post={GPX_POST} toasts={[{ title: FUTURE_REPORT_MESSAGE, tone: 'bad' }]}>
          {gpxCards}
        </GpxSheet>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      await waitFor(() =>
        expect(quad.querySelector('[data-slot="toast"]')).toHaveTextContent(FUTURE_REPORT_MESSAGE),
      );
      const card = within(quad).getByRole('region', { name: 'From your devices' });
      await expect(card).not.toHaveTextContent(FUTURE_REPORT_MESSAGE);
    }
  },
};

const LONG_NAME = `activity_${'20270116'.repeat(8)}.gpx`;

/** Two refused of several: each says its file, however long the name, and the next waits its turn. */
export const GpxRefusedNamed: Story = {
  render: () => (
    <SkaterPair height="46rem" columns="one">
      {() => (
        <GpxSheet
          post={GPX_POST}
          toasts={['morning.gpx', LONG_NAME].map((name) => ({
            title: `${name}: ${FUTURE_REPORT_MESSAGE}`,
            tone: 'bad',
            timeout: 0,
          }))}
        >
          {gpxCards}
        </GpxSheet>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const quad = must(pairQuads(canvasElement)[0]);
    const shown = () => quad.querySelector<HTMLElement>('[data-slot="toast"]:not([data-limited])');
    await waitFor(() => expect(shown()).toHaveTextContent(LONG_NAME));
    const title = must(quad.querySelector<HTMLElement>('[data-slot="toast-title"]'));
    await expect(title.scrollWidth).toBeLessThanOrEqual(title.clientWidth);
    await userEvent.click(must(shown()?.querySelector('[data-slot="toast-dismiss"]')));
    await waitFor(() => expect(shown()).toHaveTextContent('morning.gpx'));
  },
};

/** Two files given at once: two Reports in the Post, a tab each, in the order they were skated. */
export const TwoGpxFiles: Story = {
  render: () => (
    <SkaterPair height="18rem" columns="one">
      {() => (
        <GpxSheet post={TWO_FILES}>
          <Question />
        </GpxSheet>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const tabs = within(quad).getAllByRole('tab');
      await expect(tabs).toHaveLength(2);
      await expect(tabs[0]).toHaveTextContent('Mascoma Lake');
      await expect(tabs[1]).toHaveTextContent('Lake Sunapee');
    }
  },
};

/** A track for another lake than the report's: a report of its own, and a toast that says so. */
export const GpxForAnotherLake: Story = {
  render: () => (
    <SkaterPair height="18rem" columns="one">
      {() => (
        <GpxSheet post={OTHER_LAKE} toasts={[{ title: OTHER_LAKE_WORDS }]}>
          <Question />
        </GpxSheet>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const tab = (name: RegExp) => within(quad).getByRole('tab', { name });
      await expect(tab(/Mascoma Lake/)).toHaveAttribute('aria-selected', 'true');
      await expect(tab(/Lake Sunapee/)).toHaveAttribute('aria-selected', 'false');
      await waitFor(() =>
        expect(quad.querySelector('[data-slot="toast"]')).toHaveTextContent(OTHER_LAKE_WORDS),
      );
    }
  },
};

/** *Post* while a file given to the Post is on its way: busy, its name kept, and *Cancel* as it was. */
export const PostWaitsForFiles: Story = {
  render: () => (
    <SkaterPair height="18rem" columns="one">
      {() => (
        <GpxSheet post={TWO_FILES}>
          <div className="min-h-0 flex-1 overflow-hidden">
            <Question />
          </div>
          <SheetFoot
            editing={false}
            sharing={false}
            sent={false}
            posting={false}
            waiting
            offline={false}
            message={null}
            onCancel={fn()}
            onPost={postedEarly}
          />
        </GpxSheet>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    postedEarly.mockClear();
    for (const quad of pairQuads(canvasElement)) {
      const post = within(quad).getByRole('button', { name: 'Post' });
      await expect(post).toHaveAttribute('aria-busy', 'true');
      await expect(post.querySelector('[data-slot="spinner"]')).toBeVisible();
      await userEvent.click(post, { pointerEventsCheck: 0 });
      await expect(within(quad).getByRole('button', { name: 'Cancel' })).toBeEnabled();
    }
    await expect(postedEarly).not.toHaveBeenCalled();
  },
};
const postedEarly = fn();

/** What a long line says at the foot of a desk's form: over the buttons, which stay where they were. */
export const TheFootSaysItAcrossTheForm: Story = {
  render: () => (
    <SkaterPair height="14rem" columns="one">
      {() => (
        // As wide as the form is at 1,440.
        <div className="flex h-full w-117 flex-col justify-end border border-solid border-line">
          {[null, NINE_NEED_SOMETHING].map((message) => (
            <SheetFoot
              key={message ?? 'nothing'}
              editing={false}
              sharing={false}
              sent={false}
              posting={false}
              offline={false}
              message={message}
              onMessage={fn()}
              onCancel={fn()}
              onPost={fn()}
            />
          ))}
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const [quiet, said] = quad.querySelectorAll<HTMLElement>('[data-slot="sheet-foot"]');
      if (!quiet || !said) throw new Error('two feet');
      const box = (foot: HTMLElement, name: string) =>
        within(foot).getByRole('button', { name }).getBoundingClientRect();
      for (const name of ['Cancel', 'Post']) {
        await expect(box(said, name).left).toBe(box(quiet, name).left);
        await expect(box(said, name).width).toBe(box(quiet, name).width);
      }
      const line = within(said).getByRole('alert');
      await expect(line.getBoundingClientRect().bottom).toBeLessThanOrEqual(box(said, 'Post').top);
      const lines =
        line.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(line).lineHeight);
      await expect(Math.round(lines)).toBeLessThanOrEqual(3);
    }
  },
};
const NINE_NEED_SOMETHING =
  '9 reports still need something. Crystal Lake: Before this can post, add when you looked and one thing you saw — an ice or surface chip, a thickness, or a hazard of your own.';

function Question() {
  const [collapsed, setCollapsed] = useState(true);
  return (
    <div className="w-[29.25rem] px-(--space-6) pt-(--space-5)">
      <SheetPanel
        id="section-snow"
        label="Snow"
        summary="Patches · slowed me"
        collapsed={collapsed}
        onToggle={() => setCollapsed((c) => !c)}
      >
        <p className="m-0 text-row text-fg1">None · Patches · Lanes through it · Mostly</p>
      </SheetPanel>
      <SheetPanel label="How was it?" summary="" collapsed={false} onToggle={fn()} gap>
        <p className="m-0 text-row text-fg1">Great · Good · Fair · Poor</p>
      </SheetPanel>
    </div>
  );
}

/** 5.1 / 5.23: a folded question shows its answer on one line; a refused one says Needed. */
export const Questions: Story = {
  render: () => <SkaterPair height="16rem">{() => <Question />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    const q = within(canvasElement.querySelector('[data-mode="dark"]') as HTMLElement);
    const snow = q.getByRole('button', { name: /^Snow/ });
    await expect(snow).toHaveAttribute('aria-expanded', 'false');
    await expect(snow).toHaveTextContent('Patches · slowed me');
    await expect(q.getByText('Needed')).toBeVisible();
    // The keyboard path: fold and unfold from the row.
    snow.focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(snow).toHaveAttribute('aria-expanded', 'true'));
    await userEvent.keyboard(' ');
    await waitFor(() => expect(snow).toHaveAttribute('aria-expanded', 'false'));
  },
};

/** 5.23: the meter counts what is answered and, refused, what it still needs — never "ready". */
export const MeterRefused: Story = {
  render: () => (
    <SkaterPair height="6rem">
      {() => (
        <div className="flex items-center gap-(--space-6) p-(--space-6)">
          <SectionMeter answered={6} needed={0} />
          <SectionMeter answered={3} needed={2} />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const q = within(canvasElement.querySelector('[data-mode="dark"]') as HTMLElement);
    await expect(q.getByRole('img', { name: '3 of 10 questions answered' })).toBeVisible();
    await expect(canvasElement.textContent ?? '').not.toMatch(/ready/i);
  },
};

function CalendarInSheet({ onClose }: { onClose: () => void }) {
  const [day, setDay] = useState(dayStartOf(NOW, NH));
  const [el, setEl] = useState<HTMLElement | null>(null);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent ref={setEl} size="viewer">
        <DialogTitle>New report</DialogTitle>
        <SheetContainerProvider value={el}>
          <div className="p-(--space-6)">
            <DayCalendar
              dayStartMs={day}
              nowMs={NOW}
              timeZone={NH}
              onPick={(d) => setDay(d.startMs)}
            />
          </div>
        </SheetContainerProvider>
      </DialogContent>
    </Dialog>
  );
}

/**
 * 5.6 / 5.7: the day's calendar, two rows with the last 7 days live — and one Esc per screen: the
 * open calendar takes the first Esc, the sheet the next.
 */
const sheetClosed = fn();
const leaveKept = fn();
const leaveLeft = fn();

export const DayCalendarEscOrder: Story = {
  render: () => <CalendarInSheet onClose={sheetClosed} />,
  play: async ({ canvasElement }) => {
    sheetClosed.mockClear();
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(body.getByRole('button', { name: /Today · Sat, Jan 16/ }));
    const days = await body.findByRole('group', { name: 'Which day was it?' });
    const cells = within(days).getAllByRole('button');
    await expect(cells).toHaveLength(14);
    await expect(cells.filter((c) => !(c as HTMLButtonElement).disabled)).toHaveLength(8);
    await userEvent.keyboard('{Escape}');
    await waitFor(() =>
      expect(body.queryByRole('group', { name: 'Which day was it?' })).not.toBeInTheDocument(),
    );
    await expect(sheetClosed).not.toHaveBeenCalled();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(sheetClosed).toHaveBeenCalled());
  },
};

/** 5.31: Leave without posting? — Keep writing is the default; Esc keeps writing. */
export const LeaveWithoutPosting: Story = {
  render: () => <LeaveDialog open sent={false} onKeep={leaveKept} onLeave={leaveLeft} />,
  play: async ({ canvasElement }) => {
    leaveKept.mockClear();
    leaveLeft.mockClear();
    const body = within(canvasElement.ownerDocument.body);
    // The dialog mounts at its starting style (transparent), then fades in: wait for it to arrive.
    const title = await body.findByText('Leave without posting?');
    await waitFor(() => expect(title).toBeVisible());
    await expect(body.getByText('What you wrote here will be gone.')).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(leaveKept).toHaveBeenCalled());
    await expect(leaveLeft).not.toHaveBeenCalled();
  },
};

const sheetEscaped = fn();
const overKept = fn();

/**
 * As Cancel and the host's blocker both open it: inside the sheet's frame, a child of its dialog.
 * The corner control stands in for the instrument's raised ones (Add your GPS track, the map's
 * zoom), which sit above the frame's own ground.
 */
function LeaveOverSheet() {
  const [el, setEl] = useState<HTMLElement | null>(null);
  return (
    <Dialog open onOpenChange={(open) => !open && sheetEscaped()}>
      <DialogContent ref={setEl} size="viewer" className="bg-bg">
        <DialogTitle>New report</DialogTitle>
        <button
          type="button"
          data-attr="raised-control"
          className="absolute right-0 bottom-0 z-[calc(var(--z-map-control)+1)] h-10 w-24"
        >
          Add your GPS track
        </button>
        <LeaveDialog open sent={false} container={el} onKeep={overKept} onLeave={leaveLeft} />
      </DialogContent>
    </Dialog>
  );
}

/**
 * 5.31 over the sheet: the sheet is a viewer, a layer above an ordinary dialog, so the question
 * opens inside it — on the page's own layer it opened unseen behind the sheet and Cancel looked
 * dead. It is the topmost thing where it's drawn, its scrim dims the sheet and takes the presses
 * meant for the sheet's raised controls, and its Esc keeps writing without closing the sheet under
 * it.
 */
export const LeaveOverTheSheet: Story = {
  render: () => <LeaveOverSheet />,
  play: async ({ canvasElement }) => {
    leaveLeft.mockClear();
    overKept.mockClear();
    sheetEscaped.mockClear();
    const doc = canvasElement.ownerDocument;
    const body = within(doc.body);
    const leave = await body.findByRole('button', { name: 'Leave without posting' });
    await waitFor(() => expect(leave).toBeVisible());
    const at = (el: Element) => {
      const box = el.getBoundingClientRect();
      return doc.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    };
    await expect(leave.contains(at(leave))).toBe(true);
    // A nested dialog draws no backdrop of its own unless forced: this one has to, inside the frame.
    const frame = must(doc.querySelector<HTMLElement>('[data-slot="dialog-content"]'));
    const scrim = must(frame.querySelector<HTMLElement>('[data-slot="alert-dialog-scrim"]'));
    await waitFor(() => expect(scrim).toBeVisible());
    const raised = must(frame.querySelector<HTMLElement>('[data-attr="raised-control"]'));
    await expect(at(raised)).toBe(scrim);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(overKept).toHaveBeenCalled());
    await expect(sheetEscaped).not.toHaveBeenCalled();
    await userEvent.click(leave);
    await waitFor(() => expect(leaveLeft).toHaveBeenCalled());
  },
};

const draftAnswer = fn();

/** The whole screen: a new report with a lake and a skate on it, closed. */
function KeepDraftOverSheet() {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const phone = useSheetPhone();
  return (
    <Dialog open onOpenChange={(open) => !open && sheetEscaped()}>
      <DialogContent
        ref={setEl}
        size="viewer"
        data-phone={phone ? '' : undefined}
        className={cn(SHEET_FRAME, SHEET_CLIP, 'bg-bg data-phone:inset-0')}
      >
        <DialogTitle className="sr-only">New report</DialogTitle>
        <SheetSlotsProvider value={{ anotherReport: (p) => <AnotherReport {...p} /> }}>
          <div className="flex size-full flex-col">
            <SheetTop
              phone={phone}
              ordered={reportsInTimeOrder(TWO_FILES)}
              activeId="first"
              refusals={[]}
              editing={false}
              inert={false}
              saved={{ tone: 'solid', text: 'Saved on this device · just now', short: 'Saved' }}
              onSelect={fn()}
              onRemove={fn()}
              onClose={fn()}
            />
            <div className="min-h-0 flex-1" />
            <SheetFoot
              meter={<SectionMeter answered={3} needed={0} />}
              editing={false}
              sharing={false}
              sent={false}
              posting={false}
              offline={false}
              message={null}
              onCancel={fn()}
              onPost={fn()}
            />
          </div>
        </SheetSlotsProvider>
        <KeepDraftDialog
          open
          sent={false}
          pinsOut={false}
          photosNotKept={false}
          container={el}
          onWrite={() => draftAnswer('write')}
          onKeep={() => draftAnswer('keep')}
          onDiscard={() => draftAnswer('discard')}
        />
      </DialogContent>
    </Dialog>
  );
}

/**
 * Closing a new report with something in it: over the sheet, with each answer its own, and Esc is
 * *Keep writing* without closing the sheet under it.
 */
export const KeepDraftOverTheSheet: Story = {
  render: () => <KeepDraftOverSheet />,
  play: async ({ canvasElement }) => {
    sheetEscaped.mockClear();
    draftAnswer.mockClear();
    const doc = canvasElement.ownerDocument;
    const body = within(doc.body);
    const keep = await body.findByRole('button', { name: 'Keep draft' });
    await waitFor(() => expect(keep).toBeVisible());
    const box = keep.getBoundingClientRect();
    const hit = doc.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    await expect(keep.contains(hit)).toBe(true);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(draftAnswer).toHaveBeenCalledWith('write'));
    await expect(sheetEscaped).not.toHaveBeenCalled();
    for (const [name, answer] of [
      ['Discard', 'discard'],
      ['Keep draft', 'keep'],
    ] as const) {
      draftAnswer.mockClear();
      await userEvent.click(body.getByRole('button', { name }));
      await expect(draftAnswer).toHaveBeenCalledWith(answer);
    }
  },
};

const hazardEscaped = fn();

/**
 * The host's blocker asking while a hazard is stacked on the sheet (Back from the hazard flow): the
 * hazard is a viewer inside the sheet's frame, so the question takes the top layer to clear it.
 */
function LeaveOverStackedHazard() {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [asked, setAsked] = useState(false);
  // Asked once the hazard is up, as Back arrives after it opened.
  useEffect(() => {
    if (el === null) return;
    const t = setTimeout(() => setAsked(true), 50);
    return () => clearTimeout(t);
  }, [el]);
  return (
    <Dialog open onOpenChange={(open) => !open && sheetEscaped()}>
      <DialogContent ref={setEl} size="viewer" className="bg-bg">
        <DialogTitle>New report</DialogTitle>
        {el !== null ? (
          <Dialog open onOpenChange={(open) => !open && hazardEscaped()}>
            <DialogContent
              container={el}
              size="viewer"
              data-attr="stacked-hazard"
              className="inset-3.5 bg-bg"
            >
              <DialogTitle>Report a hazard</DialogTitle>
            </DialogContent>
          </Dialog>
        ) : null}
        <LeaveDialog
          open={asked}
          sent={false}
          container={el}
          onKeep={overKept}
          onLeave={leaveLeft}
        />
      </DialogContent>
    </Dialog>
  );
}

/** 5.31 over a stacked hazard: drawn over it, and its Esc keeps writing with the hazard still up. */
export const LeaveOverAStackedHazard: Story = {
  render: () => <LeaveOverStackedHazard />,
  play: async ({ canvasElement }) => {
    overKept.mockClear();
    sheetEscaped.mockClear();
    hazardEscaped.mockClear();
    const doc = canvasElement.ownerDocument;
    const body = within(doc.body);
    const leave = await body.findByRole('button', { name: 'Leave without posting' });
    await waitFor(() => expect(leave).toBeVisible());
    const box = leave.getBoundingClientRect();
    const hit = doc.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    await expect(leave.contains(hit)).toBe(true);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(overKept).toHaveBeenCalled());
    await expect(hazardEscaped).not.toHaveBeenCalled();
    await expect(sheetEscaped).not.toHaveBeenCalled();
    await expect(body.getByText('Report a hazard')).toBeInTheDocument();
  },
};
