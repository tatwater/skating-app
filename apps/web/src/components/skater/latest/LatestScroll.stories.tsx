import type { FeedFilters, PostCardData } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import {
  expectNoSidewaysScroll,
  laptopScreen,
  must,
  phoneScreen,
  realKeyboard,
  realPointer,
} from '../../kit/storyKit';
import { CARD_PAT, POST_ANA } from '../panels/panelFixtures';
import { LatestFrame } from './LatestFrame';
import { latestSections } from './latestModel';
import { NOW, PAT, Page } from './latestStoryPage';

/**
 * How Latest scrolls, in a window of its own size, by a real wheel and a real keyboard: one scroller at
 * the window's edge, side columns that stay in view, and a phone's three columns each where they were
 * left. What the page looks like is *Skater/Latest*.
 */
const meta = {
  title: 'Skater/Latest scrolling',
  component: LatestFrame,
  tags: ['!dev'],
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof LatestFrame>;

export default meta;
type Story = StoryObj<typeof meta>;

const PICTURE = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

/** More than a window of posts, the second with a row of photos to run past its card's edge. */
const LONG: PostCardData[] = [
  PAT,
  {
    ...POST_ANA,
    postId: 'photos',
    latestSkateEndTime: PAT.latestSkateEndTime,
    reports: [{ ...CARD_PAT, reportId: 'photos', photoThumbUrls: Array(9).fill(PICTURE) }],
  } as PostCardData,
  ...Array.from(
    { length: 10 },
    (_, i) =>
      ({
        ...POST_ANA,
        postId: `post-${i}`,
        latestSkateEndTime: PAT.latestSkateEndTime - (i + 1) * 60_000,
        reports: [{ ...CARD_PAT, reportId: `report-${i}` }],
      }) as PostCardData,
  ),
];
const LONG_FEED = { sections: latestSections(LONG, new Set(), [], true, NOW, { lift: false }) };

/** Every filter open and words in the search: the tallest and widest the filters get. */
const WEATHER: FeedFilters = { weather: { thresholdF: 20, minNights: 3, noSnowSince: true } };

const inWindow = (page: React.ReactNode) => <div className="h-dvh">{page}</div>;
const scroller = (root: HTMLElement) => within(root).getByRole('main');
const column = async (root: HTMLElement, name: string) =>
  must(
    (await within(root).findByLabelText(name)).querySelector<HTMLElement>(
      '[data-slot="held-column-content"]',
    ),
  );
/** A frame, for the browser to have moved what a script just asked it to. */
const frame = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
const still = async (page: HTMLElement) => {
  let was = Number.NaN;
  while (page.scrollTop !== was) {
    was = page.scrollTop;
    await new Promise((done) => setTimeout(done, 80));
  }
  return was;
};

/** Nothing moves sideways: not the page, not a column, whatever the filters and the cards hold. */
export const NothingSideways: Story = {
  args: {} as never,
  render: () =>
    inWindow(
      <Page
        wanted
        initial={WEATHER}
        search="the narrows, and the whole way round the point"
        feed={LONG_FEED}
      />,
    ),
  play: async ({ canvasElement }) => {
    const page = scroller(canvasElement);
    for (const [width, height] of [
      [1440, 900],
      [1280, 700],
      [1024, 768],
    ] as const) {
      await laptopScreen(width, height);
      await expectNoSidewaysScroll(page, { except: ['post-thumbs'] });
      page.scrollLeft = 40;
      await expect(page.scrollLeft).toBe(0);
    }
    // Every control is whole inside the page, its focus ring too.
    const clear = within(canvasElement).getByRole('button', { name: 'Clear all' });
    await expect(clear.getBoundingClientRect().right).toBeLessThan(page.clientWidth);
  },
};

/** The same on a phone, in each of its columns. The photos still go sideways, in their own row. */
export const NothingSidewaysOnAPhone: Story = {
  args: {} as never,
  render: NothingSideways.render,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    const page = scroller(canvasElement);
    for (const name of ['Filters', 'Wanted', 'Reports']) {
      const tab = await within(canvasElement).findByRole('button', {
        name: new RegExp(`^${name}`),
      });
      await userEvent.click(tab);
      await expectNoSidewaysScroll(page, { except: ['post-thumbs'] });
      page.scrollLeft = 40;
      await expect(page.scrollLeft).toBe(0);
    }
  },
};

/** One scroller, as wide as the window, moved by a wheel wherever it's turned. */
export const OneScroller: Story = {
  args: {} as never,
  render: () => inWindow(<Page wanted initial={WEATHER} feed={LONG_FEED} />),
  play: async ({ canvasElement }) => {
    await laptopScreen(1440, 900);
    const page = scroller(canvasElement);
    await expect(page.getBoundingClientRect().left).toBe(0);
    await expect(page.getBoundingClientRect().right).toBe(window.innerWidth);
    // No column has a bar: nothing under the page scrolls up and down.
    for (const el of page.querySelectorAll<HTMLElement>('*')) {
      const { overflowY } = getComputedStyle(el);
      if (overflowY !== 'auto' && overflowY !== 'scroll') continue;
      await expect(el.scrollHeight, el.dataset.slot).toBeLessThanOrEqual(el.clientHeight + 1);
    }
    const middle = async (name: string) => {
      const box = (await within(canvasElement).findByLabelText(name)).getBoundingClientRect();
      return box.left + box.width / 2;
    };
    for (const [where, x, y] of [
      ['the left margin', 10, 500],
      ['the filters', await middle('Filters'), 500],
      [
        'the gap',
        within(canvasElement).getByLabelText('Latest').getBoundingClientRect().left - 20,
        500,
      ],
      ['the feed', await middle('Latest'), 500],
      ['the right column', await middle('Recommended and wanted'), 300],
      ['the right margin', 1410, 500],
      ['the top bar', 700, 20],
    ] as const) {
      page.scrollTop = 0;
      await frame();
      await realPointer().wheel({ x, y }, 200);
      await waitFor(() => expect(page.scrollTop, where).toBe(200));
    }
  },
};

/** A column taller than the window goes with the page to its end, holds, and comes back from there. */
export const TallColumnHolds: Story = {
  args: {} as never,
  render: OneScroller.render,
  play: async ({ canvasElement }) => {
    await laptopScreen(1280, 500);
    const page = scroller(canvasElement);
    const filters = await column(canvasElement, 'Filters');
    const view = page.getBoundingClientRect();
    const to = async (top: number) => {
      page.scrollTop = top;
      await frame();
      await frame();
      return filters.getBoundingClientRect();
    };
    const tall = filters.offsetHeight - page.clientHeight;
    await expect(tall).toBeGreaterThan(60);
    const at = async (top: number, offset: number) => {
      const box = await to(top);
      await expect(Math.abs(box.top - view.top - offset), `at ${top}`).toBeLessThan(1.5);
    };
    await at(0, 0);
    await at(30, -30);
    await at(tall + 300, -tall);
    await at(tall + 900, -tall);
    // Back the other way from where it is, not from the top of the page.
    await at(tall + 870, -tall + 30);
    await at(tall + 890, -tall + 10);
    await at(tall + 300, 0);
    await at(tall + 320, -20);
    await at(0, 0);
    // It never makes the page longer, and never hangs past its end.
    const end = await to(page.scrollHeight);
    await expect(end.bottom).toBeLessThanOrEqual(view.bottom + 1);
    // A short one just stays.
    await laptopScreen(1280, 900);
    const right = await column(canvasElement, 'Recommended and wanted');
    if (right.offsetHeight <= page.clientHeight) {
      await to(700);
      await expect(Math.abs(right.getBoundingClientRect().top - view.top)).toBeLessThan(1.5);
    }
  },
};

/** The keys that scroll a page scroll this one once it's been pressed, and never while you type. */
export const Keys: Story = {
  args: {} as never,
  render: () => inWindow(<Page wanted search="narrows" feed={LONG_FEED} />),
  play: async ({ canvasElement }) => {
    await laptopScreen(1440, 900);
    const page = scroller(canvasElement);
    await realPointer().press(within(canvasElement).getByText(/^3 reports mention/));
    /** Presses it, and says where the page comes to rest once it has moved. */
    const press = async (key: string) => {
      const was = page.scrollTop;
      await realKeyboard().press(key);
      await waitFor(() => expect(page.scrollTop, key).not.toBe(was));
      return still(page);
    };
    const first = await press('{PageDown}');
    await expect(first).toBeGreaterThan(300);
    await expect(await press(' ')).toBeGreaterThan(first);
    const end = await press('{End}');
    await expect(Math.abs(end - (page.scrollHeight - page.clientHeight))).toBeLessThan(2);
    await expect(await press('{Home}')).toBe(0);
    const box = within(canvasElement).getByRole('searchbox', { name: 'Search reports' });
    box.focus();
    for (const key of [' ', '{PageDown}', '{End}', '{Home}']) {
      await realKeyboard().press(key);
      await new Promise((done) => setTimeout(done, 300));
      await expect(page.scrollTop, key).toBe(0);
    }
  },
};

/** A phone's three columns share the page, and each comes back where it was left, under its bar. */
export const PhoneColumns: Story = {
  args: {} as never,
  render: () => inWindow(<Page wanted initial={WEATHER} feed={LONG_FEED} />),
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 560);
    const q = within(canvasElement);
    const page = scroller(canvasElement);
    const show = async (name: string) => {
      await userEvent.click(await q.findByRole('button', { name: new RegExp(`^${name}`) }));
      await frame();
      return page.scrollTop;
    };
    // A phone's layout whole, with nothing left to step out from over the posts.
    await waitFor(() => must(canvasElement.querySelector('aside[aria-label="Wanted"]')));
    await new Promise((done) => setTimeout(done, 200));
    page.scrollTop = 900;
    await frame();
    await expect(await show('Filters')).toBe(0);
    page.scrollTop = 120;
    await frame();
    await expect(await show('Wanted')).toBe(0);
    await expect(await show('Reports')).toBe(900);
    await expect(await show('Filters')).toBe(120);
    // The bar stays at the top as the page moves under it.
    const bar = must(canvasElement.querySelector('[data-slot="latest-phone-bar"]'));
    await expect(bar.getBoundingClientRect().top).toBe(page.getBoundingClientRect().top);
    // A card brought into view by the keyboard stops clear of it.
    await expect(Number.parseFloat(getComputedStyle(page).scrollPaddingTop)).toBeGreaterThanOrEqual(
      bar.getBoundingClientRect().height,
    );
  },
};
