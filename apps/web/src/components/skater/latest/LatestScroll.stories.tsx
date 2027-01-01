import type { FeedFilters, PostCardData } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { Sheet, SheetContent, SheetTitle } from '../../kit/sheet';
import {
  expectNoSidewaysScroll,
  fingerPath,
  laptopScreen,
  must,
  phoneScreen,
  realFinger,
  realKeyboard,
  realPair,
  realPointer,
  settled,
} from '../../kit/storyKit';
import { FeedbackDialog } from '../feedback/FeedbackDialog';
import { movePage } from '../pageArea';
import { CARD_PAT, POST_ANA } from '../panels/panelFixtures';
import { PhoneMenuSheetView } from '../phone/PhoneMenuSheetView';
import { LatestFrame } from './LatestFrame';
import { latestSections } from './latestModel';
import { GroupsHarness, NOW, PAT, Page, type PageProps, ReportHarness } from './latestStoryPage';
import { AT_REST_MS } from './useKeptPost';

/**
 * How Latest scrolls, in a window of its own size, by a real wheel and a real keyboard: one scroller at
 * the window's edge, side columns that stay in view, a phone's three columns each where they were left,
 * and a report that slides over all of it. What the page looks like is *Skater/Latest*.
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

const inWindow = (page: React.ReactNode, style?: React.CSSProperties) => (
  <div className="h-dvh" style={style}>
    {page}
  </div>
);
/** The kit's motion, long enough to be caught halfway by a runner that's short of frames. */
const SLOWLY = { '--duration-slow': '1s', '--duration-base': '1s' } as React.CSSProperties;
const scroller = (root: HTMLElement) => within(root).getByRole('main');
const column = async (root: HTMLElement, name: string) =>
  must(
    (await within(root).findByLabelText(name)).querySelector<HTMLElement>(
      '[data-slot="held-column-content"]',
    ),
  );
/** A frame, for the browser to have moved what a script just asked it to. */
const frame = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
/**
 * How long what a wheel or a key moves is waited for. The browser moves a page only as it draws, and on a
 * busy machine the next drawing can be seconds away.
 */
const DRAWN = { timeout: 10_000 };
/** Turns a real wheel over the feed until the page is at `top`, or at its end if that's sooner. */
const wheelTo = async (page: HTMLElement, top: number) => {
  const to = Math.min(top, page.scrollHeight - page.clientHeight);
  await realPointer().wheel({ x: 700, y: 400 }, top - page.scrollTop);
  await waitFor(() => expect(Math.abs(page.scrollTop - to), `${to}`).toBeLessThan(1), DRAWN);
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
      await waitFor(() => expect(page.scrollTop, where).toBe(200), DRAWN);
    }
  },
};

/** A sheet over the whole window holds the page still while it's open, and lets go as it's closed. */
export const MovesAsASheetLeaves: Story = {
  args: {} as never,
  render: function MovesAsASheetLeaves() {
    const [open, setOpen] = useState(true);
    return inWindow(
      <>
        <Page wanted feed={LONG_FEED} />
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent style={{ '--duration-base': '8s' } as React.CSSProperties}>
            <SheetTitle>A sheet</SheetTitle>
          </SheetContent>
        </Sheet>
      </>,
    );
  },
  play: async ({ canvasElement }) => {
    await laptopScreen(1440, 900);
    const page = must(canvasElement.querySelector<HTMLElement>('[data-slot="skater-page"]'));
    const body = within(document.body);
    const title = await body.findByText('A sheet');
    await realPointer().wheel({ x: 700, y: 20 }, 200);
    await new Promise((done) => setTimeout(done, 300));
    await expect(page.scrollTop).toBe(0);
    await realKeyboard().press('{Escape}');
    await realPointer().wheel({ x: 700, y: 20 }, 200);
    await waitFor(() => expect(page.scrollTop).toBe(200));
    await expect(title).toBeInTheDocument();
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

type Listed = 'fewer' | 'none' | 'loading' | 'more';
const LISTS: Record<Listed, Partial<PageProps>> = {
  fewer: {
    feed: { sections: latestSections(LONG.slice(0, 5), new Set(), [], true, NOW, { lift: false }) },
  },
  none: { state: 'nothing-matches', feed: { sections: [] } },
  loading: { state: 'loading', feed: { sections: [] } },
  more: { feed: LONG_FEED },
};

/** Latest as a filter changes it: nothing but the loading blocks for a moment, then the new list. */
function Filtered({ to, initial = {} }: { to: Listed; initial?: FeedFilters }) {
  const [list, setList] = useState<Listed | null>(null);
  return (
    <Page
      wanted
      initial={initial}
      {...(list === null ? {} : LISTS[list])}
      feed={{ ...LONG_FEED, ...(list === null ? {} : LISTS[list].feed), onOpenReport: opened }}
      onFilters={() => {
        setList('loading');
        setTimeout(() => setList(to), 300);
      }}
    />
  );
}

const opened = fn();

/**
 * A card pressed straight after a figure is typed opens, though leaving the box starts the list over: the
 * figure goes in once the press is done. Pressed anywhere else, it goes in at once.
 */
export const ACardPressedAfterTyping: Story = {
  args: {} as never,
  render: () => inWindow(<Filtered to="more" />),
  play: async ({ canvasElement }) => {
    opened.mockClear();
    await laptopScreen(1280, 800);
    const q = within(canvasElement);
    const box = q.getByLabelText('Thickness at least');
    const loading = () => canvasElement.querySelector('[data-slot="latest-loading"]');
    await userEvent.type(box, '3');
    await realPointer().press(openCard(canvasElement));
    await expect(opened).toHaveBeenCalledExactlyOnceWith(CARD_PAT.reportId);
    await expect(await q.findByRole('heading', { name: 'Filters · 1' })).toBeVisible();
    await expect(box).toHaveValue('3');
    await waitFor(() => expect(loading()).toBeNull());

    await userEvent.clear(box);
    await userEvent.type(box, '4');
    await realPointer().press(q.getByRole('button', { name: 'Clear all' }));
    await expect(await q.findByRole('heading', { name: 'Filters' })).toBeVisible();
    await expect(box).toHaveValue('');
  },
};

/** The weather's own checkbox, near the foot of the filters. */
const noSnow = (root: HTMLElement) => within(root).getByRole('checkbox', { name: 'No snow cover' });

const staysUnderThePointer =
  (...stops: number[][]): NonNullable<Story['play']> =>
  async ({ canvasElement }) => {
    for (const size of [
      [1440, 600],
      [1280, 660],
    ] as const) {
      await laptopScreen(...size);
      const page = scroller(canvasElement);
      const filters = await column(canvasElement, 'Filters');
      for (const way of stops) {
        for (const top of way) {
          // By a wheel: the browser keeps a reader's own place differently from a script's.
          await wheelTo(page, top);
        }
        const filter = noSnow(canvasElement);
        const was = filter.getBoundingClientRect().top;
        const head = filters.getBoundingClientRect().top;
        await expect(head).toBeLessThan(page.getBoundingClientRect().top - 20);
        await realPointer().press(filter);
        const until = performance.now() + 700;
        let [least, most] = [was, was];
        while (performance.now() < until) {
          const at = filter.getBoundingClientRect().top;
          [least, most] = [Math.min(least, at), Math.max(most, at)];
          await new Promise(requestAnimationFrame);
        }
        const where = `${size[0]} wide, from ${way.join(', ')}`;
        await expect(most - least, where).toBeLessThan(1);
        // And the new list is at its top.
        await expect(page.scrollTop, where).toBe(0);
      }
    }
  };

const filtered = (to: Listed): Story => ({
  args: {} as never,
  render: () => inWindow(<Filtered to={to} />),
  // At the filters' end, and part of the way back to their head.
  play: staysUnderThePointer([1600], [1600, 1590]),
});

/** A changed filter starts the list at its top, cleared ones too. More of the same list doesn't. */
export const AFilterStartsTheListOver: Story = {
  args: {} as never,
  render: () => inWindow(<Filtered to="more" initial={{ noSnow: true }} />),
  play: async ({ canvasElement }) => {
    await laptopScreen(1440, 900);
    const q = within(canvasElement);
    const page = scroller(canvasElement);
    const first = () =>
      must(canvasElement.querySelector('[data-slot="feed-card"]')).getBoundingClientRect().top;
    await waitFor(() => expect(first()).toBeLessThan(300));
    const atTop = first();
    for (const press of [
      () => q.getByRole('button', { name: 'Clear all' }),
      noSnow.bind(null, canvasElement),
    ]) {
      await wheelTo(page, 1600);
      await expect(page.scrollTop).toBe(1600);
      await realPointer().press(press());
      await new Promise((done) => setTimeout(done, 600));
      await expect(page.scrollTop).toBe(0);
      await expect(first()).toBe(atTop);
    }
  },
};

/** On a phone the filters are a column of their own: they stay, and the reports are at their top after. */
export const AFilterStartsAPhonesListOver: Story = {
  args: {} as never,
  render: () => inWindow(<Filtered to="fewer" initial={WEATHER} />),
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 560);
    const q = within(canvasElement);
    const page = scroller(canvasElement);
    const show = async (name: string) => {
      await userEvent.click(await q.findByRole('button', { name: new RegExp(`^${name}`) }));
      await frame();
    };
    await waitFor(() => must(canvasElement.querySelector('aside[aria-label="Wanted"]')));
    page.scrollTop = 2000;
    await frame();
    await show('Filters');
    const filter = noSnow(canvasElement);
    filter.scrollIntoView({ block: 'center' });
    await frame();
    const left = page.scrollTop;
    await expect(left).toBeGreaterThan(100);
    const was = filter.getBoundingClientRect().top;
    await realPointer().press(filter);
    await new Promise((done) => setTimeout(done, 600));
    await expect(page.scrollTop).toBe(left);
    await expect(filter.getBoundingClientRect().top).toBe(was);
    await show('Reports');
    await expect(page.scrollTop).toBe(0);
  },
};

/** Its head, out of view with the page at its top, comes back to a reader who goes on scrolling up. */
export const HeadComesBackAtTheTop: Story = {
  args: {} as never,
  render: () => inWindow(<Page wanted initial={WEATHER} feed={LONG_FEED} />),
  play: async ({ canvasElement }) => {
    await laptopScreen(1280, 600);
    const page = scroller(canvasElement);
    const filters = await column(canvasElement, 'Filters');
    const top = page.getBoundingClientRect().top;
    const head = () => Math.round(filters.getBoundingClientRect().top - top);
    const filter = noSnow(canvasElement);
    /** The page at its top, put there by a list that started over, and the filters at their end. */
    const startOver = async () => {
      await wheelTo(page, 1600);
      movePage(page, 0);
      await frame();
      await expect(page.scrollTop).toBe(0);
      await expect(head()).toBeLessThan(-100);
      return head();
    };
    let was = await startOver();
    await realPointer().wheel({ x: 700, y: 400 }, -60);
    await waitFor(() => expect(head()).toBe(was + 60), DRAWN);
    await realPointer().wheel({ x: 100, y: 300 }, -2000);
    await waitFor(() => expect(head()).toBe(0), DRAWN);
    // It goes down and comes back with the page as ever, from wherever it was left.
    was = await startOver();
    await realPointer().wheel({ x: 700, y: 400 }, -100);
    await waitFor(() => expect(head()).toBe(was + 100), DRAWN);
    await realPointer().wheel({ x: 700, y: 400 }, 40);
    await waitFor(() => expect(head()).toBe(was + 60), DRAWN);
    // Over the top bar, a wheel that takes the page to its top moves the filters no further than it.
    await startOver();
    page.scrollTop = 50;
    await frame();
    await frame();
    was = head();
    await realPointer().wheel({ x: 700, y: 20 }, -100);
    await waitFor(() => expect(page.scrollTop).toBe(0), DRAWN);
    await frame();
    await expect(head()).toBe(was + 50);
    // The page's own keys, and what the keyboard's focus reaches over the top.
    await startOver();
    await realPointer().press(within(canvasElement).getByText(/^A report that leaves one/));
    await realKeyboard().press('{Home}');
    await waitFor(() => expect(head()).toBe(0), DRAWN);
    await startOver();
    filter.focus({ preventScroll: true });
    within(canvasElement).getByRole('button', { name: 'Clear all' }).focus();
    await waitFor(() => expect(head()).toBeGreaterThanOrEqual(-40), DRAWN);
  },
};

/** The same by a finger, on a tablet. */
export const HeadComesBackToAFinger: Story = {
  args: {} as never,
  render: HeadComesBackAtTheTop.render,
  play: async ({ canvasElement }) => {
    await phoneScreen(1024, 600);
    const page = scroller(canvasElement);
    const filters = await column(canvasElement, 'Filters');
    const top = page.getBoundingClientRect().top;
    const head = () => Math.round(filters.getBoundingClientRect().top - top);
    page.scrollTop = 1600;
    await frame();
    await frame();
    movePage(page, 0);
    const was = head();
    await expect(was).toBeLessThan(-100);
    await realFinger()(fingerPath({ x: 600, y: 200 }, { x: 600, y: 290 }), { over: 300 });
    await waitFor(() => expect(head()).toBeGreaterThan(was + 40), DRAWN);
    await realFinger()(fingerPath({ x: 600, y: 100 }, { x: 600, y: 580 }), { over: 300 });
    await realFinger()(fingerPath({ x: 600, y: 100 }, { x: 600, y: 580 }), { over: 300 });
    await waitFor(() => expect(head()).toBe(0), DRAWN);
  },
};

/** A filter pressed far down the page is still under the pointer, whatever the list does because of it. */
export const FilterStaysWithFewer: Story = filtered('fewer');
export const FilterStaysWithNone: Story = filtered('none');
export const FilterStaysWhileLoading: Story = filtered('loading');
export const FilterStaysWithMore: Story = filtered('more');

const inGroups = (screen: () => Promise<void>): Story => ({
  args: {} as never,
  render: () => inWindow(<GroupsHarness homeUnset />),
  play: async ({ canvasElement }) => {
    await screen();
    const q = within(canvasElement);
    const page = scroller(canvasElement);
    const view = page.getBoundingClientRect();
    await expectNoSidewaysScroll(page, { except: ['post-thumbs'] });
    const cards = () => [...page.querySelectorAll<HTMLElement>('[data-slot="feed-card"]')];
    const more = (label: string) => q.getByRole('button', { name: new RegExp(`: ${label}$`) });
    const [every, some, none] = [
      'Every thickness given is 3 in or more',
      'Some readings are, or may be, under 3 in',
      'No thickness given',
    ] as const;
    // Each heading is there to its last word, which is the figure: on a narrow phone it takes two lines.
    for (const name of [every, some, none]) {
      const heading = q.getByRole('heading', { name });
      await expect(heading.scrollWidth, name).toBeLessThanOrEqual(heading.clientWidth);
    }

    // The warning further down says so at the top, and its button lands on it, clear of the bars.
    await realPointer().press(await q.findByRole('button', { name: 'Show it' }));
    const warned = must(page.querySelector('[data-panel-trigger="report:grouped-7"]'));
    await expect(warned).toHaveFocus();
    await waitFor(() => {
      expect(warned.getBoundingClientRect().top).toBeGreaterThan(view.top);
      expect(warned.getBoundingClientRect().bottom).toBeLessThan(view.bottom);
    }, DRAWN);

    // More of the last group: everything read stays exactly where it was, those above it too.
    more(none).scrollIntoView({ block: 'center' });
    await frame();
    const before = cards().map((card) => card.offsetTop);
    const at = page.scrollTop;
    await realPointer().press(more(none));
    await expect(more(none)).toHaveAttribute('aria-busy', 'true');
    await waitFor(() => expect(cards()).toHaveLength(18));
    await frame();
    await expect(page.scrollTop).toBe(at);
    await expect(
      cards()
        .slice(0, before.length)
        .map((card) => card.offsetTop),
    ).toEqual(before);
    await expect(q.queryByRole('button', { name: new RegExp(`: ${none}$`) })).toBeNull();

    // What came for the others waits at their own feet, counted, and goes in under what's there.
    await expect(more(some)).toHaveTextContent('Show 3 more');
    more(every).scrollIntoView({ block: 'center' });
    await frame();
    const foot = more(every).getBoundingClientRect().top;
    await realPointer().press(more(every));
    await waitFor(() => expect(cards()).toHaveLength(21));
    const fourth = must(page.querySelector('[data-panel-trigger="report:grouped-12"]'));
    await expect(fourth.getBoundingClientRect().top).toBeGreaterThan(foot - 40);
    await expectNoSidewaysScroll(page, { except: ['post-thumbs'] });
  },
});

/** In groups, under "at least 3 in": a page that comes puts nothing over what was read, in any of them. */
export const Groups: Story = inGroups(() => laptopScreen(1280, 800));
export const GroupsOnAPhone: Story = inGroups(() => phoneScreen(360, 700));

/**
 * *Show it* brings a warning into view with whose post it's in, clear of the bar that sticks over a phone's
 * reports. Where there isn't room for both, it's the report that's shown.
 */
export const ShowsWhoseItIs: Story = {
  args: {} as never,
  render: () => inWindow(<GroupsHarness />),
  play: async ({ canvasElement }) => {
    const q = within(canvasElement);
    const page = scroller(canvasElement);
    for (const [height, both] of [
      [560, true],
      [480, true],
      [420, true],
      [300, false],
    ] as const) {
      await phoneScreen(360, height);
      page.scrollTop = 0;
      await frame();
      await realPointer().press(await q.findByRole('button', { name: 'Show it' }));
      const warned = must(
        page.querySelector<HTMLElement>('[data-panel-trigger="report:grouped-7"]'),
      );
      await frame();
      const whose = must(warned.closest('[data-slot="feed-card"]')?.querySelector('header'));
      const { left, top } = whose.getBoundingClientRect();
      const drawn = whose.contains(document.elementFromPoint(left + 4, top + 1));
      const { y } = middleOf(warned);
      await expect(drawn, `${height} tall`).toBe(both);
      await expect(y, `${height} tall`).toBeLessThan(page.getBoundingClientRect().bottom);
    }
  },
};

/**
 * The last page is all for the last group. The other groups have nothing more to load, and the line at the
 * top has a warning to give: both are over what's being read, and neither moves it.
 */
const lastPage = (screen: () => Promise<void>): Story => ({
  args: {} as never,
  render: () => inWindow(<GroupsHarness lastOnly />),
  play: async ({ canvasElement }) => {
    await screen();
    const q = within(canvasElement);
    const page = scroller(canvasElement);
    // As in Safari, which has no hold of its own on a page's place.
    page.style.setProperty('overflow-anchor', 'none');
    const more = q.getByRole('button', { name: /: No thickness given$/ });
    more.scrollIntoView({ block: 'center' });
    await frame();
    const read = must(page.querySelector('[data-panel-trigger="report:grouped-11"]'));
    const at = read.getBoundingClientRect().top;
    await realPointer().press(more);
    await waitFor(() => expect(page.querySelectorAll('[data-slot="feed-card"]')).toHaveLength(24));
    await frame();
    await expect(Math.abs(read.getBoundingClientRect().top - at)).toBeLessThan(1);
    page.scrollTop = 0;
    await expect(await q.findByText(/further down has a warning/)).toBeVisible();
  },
});
export const LastPage: Story = lastPage(() => laptopScreen(1280, 800));
export const LastPageOnAPhone: Story = lastPage(() => phoneScreen(390, 700));

/**
 * A page whose every report the filters left out: the button that asked says so in its own place, on one line
 * of a small phone, and nothing under it moves.
 */
export const NothingMoreFound: Story = {
  args: {} as never,
  render: () => inWindow(<GroupsHarness nothingMore />),
  play: async ({ canvasElement }) => {
    await phoneScreen(360, 700);
    const q = within(canvasElement);
    const more = () => q.getByRole('button', { name: /: Every thickness given/ });
    const next = () =>
      q.getByRole('heading', { name: /^Some readings are/ }).getBoundingClientRect().top;
    more().scrollIntoView({ block: 'center' });
    await frame();
    await expect(more()).toHaveTextContent(/^Load more:/);
    const under = next();
    await realPointer().press(more());
    await waitFor(() => expect(more()).toHaveTextContent(/^No more found/));
    await expect(Math.abs(next() - under)).toBeLessThan(1);
    await expectNoSidewaysScroll(scroller(canvasElement), { except: ['post-thumbs'] });
    await expect(q.getByRole('status')).toHaveTextContent('No more found.');
    await expect(q.getAllByRole('button', { name: /^Load more ?:/ })).toHaveLength(2);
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
    /** Presses it, and waits for where it takes the page: a press that's lost leaves it where it was. */
    const press = async (key: string, there: () => boolean) => {
      await expect(there(), `before ${key}`).toBe(false);
      await realKeyboard().press(key);
      await waitFor(() => expect(there(), `${key}, at ${page.scrollTop}`).toBe(true), DRAWN);
    };
    const end = () => page.scrollHeight - page.clientHeight;
    await press('{PageDown}', () => page.scrollTop > 300);
    // Further than the one before it goes: that's less than a window.
    await press(' ', () => page.scrollTop > page.clientHeight);
    await press('{End}', () => end() - page.scrollTop < 2);
    await press('{Home}', () => page.scrollTop === 0);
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

/** A phone turned on its side halfway through a filter: what was typed is still there, and so is the caret. */
export const TurnedWhileTyping: Story = {
  args: {} as never,
  render: PhoneColumns.render,
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    const q = within(canvasElement);
    await userEvent.click(await q.findByRole('button', { name: /^Filters/ }));
    const box = await q.findByRole<HTMLInputElement>('textbox', { name: 'Thickness at least' });
    box.focus();
    await realKeyboard().press('4');
    // Something reads the layout before the page has heard which way up it is, as anything may.
    const turned = new AbortController();
    window.addEventListener('resize', () => box.getBoundingClientRect(), turned);
    for (const [width, height] of [
      [844, 390],
      [390, 844],
    ] as const) {
      await phoneScreen(width, height);
      await waitFor(() => expect(window.innerWidth).toBe(width));
      await frame();
      await expect(box, `${width}`).toHaveFocus();
      await expect(box.value).toBe('4');
      // As tall as what's in it either way, and never under the phone's bar.
      const column = must(box.closest<HTMLElement>('[data-slot="held-column-content"]'));
      const held = getComputedStyle(column).position === 'sticky';
      await expect(held).toBe(width === 844);
      await expect(must(column.closest('aside')).offsetHeight).toBeGreaterThanOrEqual(
        column.offsetHeight,
      );
    }
    turned.abort();
  },
};

/** The window made wider or narrower: the post at the top of the view stays there, whatever steps in over it. */
export const KeepsItsPostThroughAResize: Story = {
  args: {} as never,
  render: () => inWindow(<Page wanted initial={WEATHER} feed={LONG_FEED} />),
  play: async ({ canvasElement }) => {
    const page = scroller(canvasElement);
    // How far a post's head is under the top of the view, which on a phone is under its bar.
    const under = (post: HTMLElement) =>
      post.getBoundingClientRect().top -
      page.getBoundingClientRect().top -
      (Number.parseFloat(getComputedStyle(page).scrollPaddingTop) || 0);
    const atTop = () =>
      must(
        [...page.querySelectorAll<HTMLElement>('[data-slot="feed-card"]')].find(
          (post) => under(post) + post.offsetHeight > 1,
        ),
      );
    const rest = () => new Promise((done) => setTimeout(done, AT_REST_MS * 2));
    for (const from of [1500, 2600]) {
      await laptopScreen(700, 800);
      await rest();
      page.scrollTop = from;
      await rest();
      const post = atTop();
      const was = under(post);
      // Read partway down, it's kept as far into the post, which is as tall as its new width makes it.
      const into = was < 0 ? was / post.offsetHeight : null;
      const kept = () => (into === null ? was : into * post.offsetHeight);
      for (const width of [1440, 700, 1000, 1440, 1000, 700]) {
        await laptopScreen(width, 800);
        await waitFor(() => expect(Math.abs(page.clientWidth - width)).toBeLessThan(20));
        await rest();
        await expect(atTop(), `${from}, ${width} wide`).toBe(post);
        await expect(Math.abs(under(post) - kept()), `${from}, ${width} wide`).toBeLessThan(4);
      }
    }
    // At the top of the page it stays at the top, with what steps in over the posts in view.
    page.scrollTop = 0;
    await rest();
    await laptopScreen(1000, 800);
    await rest();
    await expect(page.scrollTop).toBe(0);
  },
};

/** The places a sheet was seen at, a frame at a time, until `done`. */
async function track(read: () => HTMLElement | null, done: () => boolean): Promise<number[]> {
  const seen: number[] = [];
  const since = performance.now();
  while (!done() && performance.now() - since < 5000) {
    const el = read();
    if (el) seen.push(el.getBoundingClientRect().left);
    await new Promise(requestAnimationFrame);
  }
  return seen;
}

/** The card whose report the harness opens. */
const openCard = (root: HTMLElement) =>
  must(root.querySelector<HTMLElement>(`[data-panel-trigger="report:${CARD_PAT.reportId}"]`));

const sheet = (root: HTMLElement) => root.querySelector<HTMLElement>('[data-slot="panel-drawer"]');

const slides =
  (screen: () => Promise<void>): NonNullable<Story['play']> =>
  async ({ canvasElement }) => {
    await screen();
    const page = scroller(canvasElement);
    page.scrollTop = 120;
    await frame();
    const card = openCard(canvasElement);
    const landed = () => {
      const el = sheet(canvasElement);
      return (
        el !== null && el.getAnimations().length === 0 && !el.hasAttribute('data-starting-style')
      );
    };
    // In, from past the window's edge.
    card.click();
    const coming = await track(() => sheet(canvasElement), landed);
    const up = must(sheet(canvasElement));
    await settled(up);
    const rest = up.getBoundingClientRect();
    await expect(Math.abs(rest.right - page.getBoundingClientRect().right)).toBeLessThan(1);
    await expect(Math.max(...coming)).toBeGreaterThan(rest.left + rest.width / 2);
    // A wheel over the scrim, or over the lit bar, moves nothing under it.
    for (const y of [20, 400]) await realPointer().wheel({ x: 5, y }, 300);
    await frame();
    await expect(page.scrollTop).toBe(120);
    // Out: the card has the focus and the page is live while the sheet is still on its way.
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(card).toHaveFocus());
    const leaving = must(sheet(canvasElement));
    await expect(leaving).toHaveAttribute('inert');
    await expect(leaving).toHaveTextContent('Mascoma South');
    await expect(within(canvasElement).getByLabelText('Latest')).not.toHaveAttribute('inert');
    const going = await track(
      () => sheet(canvasElement),
      () => sheet(canvasElement) === null,
    );
    await expect(Math.max(...going)).toBeGreaterThan(rest.left + rest.width / 2);
    await expect(page.scrollTop).toBe(120);
  };

/** A report slides in over the page from the right, and out again, with nothing waiting on it. */
export const ReportSlides: Story = {
  args: {} as never,
  render: () => inWindow(<ReportHarness feed={LONG_FEED} />, SLOWLY),
  play: slides(() => laptopScreen(1440, 900)),
};
export const ReportSlidesOnAPhone: Story = {
  args: {} as never,
  render: ReportSlides.render,
  play: slides(() => phoneScreen(390, 844)),
};

/** Where a press lands on a card's own words, clear of its links and its buttons. */
const onCard = (card: HTMLElement) => {
  const box = card.getBoundingClientRect();
  return { x: box.left + 24, y: box.top + 24 };
};

const middleOf = (el: Element) => {
  const box = el.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
};

const pressedTwice =
  (screen: () => Promise<void>, by: 'finger' | 'mouse'): NonNullable<Story['play']> =>
  async ({ canvasElement }) => {
    await screen();
    const page = scroller(canvasElement);
    for (const apart of [60, 120, 200, 320]) {
      const at = onCard(openCard(canvasElement));
      await realPair()(at, { by, apart });
      await waitFor(() => expect(sheet(canvasElement), `${apart} ms`).not.toBeNull());
      await settled(must(sheet(canvasElement)));
      // Long enough for a close to have shown itself.
      await new Promise((done) => setTimeout(done, 600));
      const up = must(sheet(canvasElement));
      await expect(up, `${apart} ms`).not.toHaveAttribute('inert');
      // Once it's there, a press on the scrim closes it, or on its way back where it fills the screen.
      const scrim = up.getBoundingClientRect().left > 20;
      const out = scrim
        ? { x: 8, y: page.clientHeight - 20 }
        : middleOf(within(up).getByRole('button', { name: /^Back to/ }));
      if (by === 'finger') await realFinger()([out]);
      else await realPointer().press(must(document.elementFromPoint(out.x, out.y)));
      await waitFor(() => expect(sheet(canvasElement), `${apart} ms`).toBeNull());
    }
    // A key needs no wait: it can't have been the press that opened it.
    openCard(canvasElement).click();
    await waitFor(() => expect(sheet(canvasElement)).not.toBeNull());
    await realKeyboard().press('{Escape}');
    await waitFor(() => expect(sheet(canvasElement)).toBeNull());
  };

/** A double tap opens the report and leaves it open: its second tap lands on the scrim, and is nothing. */
export const DoubleTapOpens: Story = {
  args: {} as never,
  render: () => inWindow(<ReportHarness feed={LONG_FEED} />),
  play: pressedTwice(() => phoneScreen(390, 844), 'finger'),
};
export const DoubleTapOpensOnATablet: Story = {
  args: {} as never,
  render: DoubleTapOpens.render,
  play: pressedTwice(() => phoneScreen(820, 1100), 'finger'),
};
export const DoubleClickOpens: Story = {
  args: {} as never,
  render: DoubleTapOpens.render,
  play: pressedTwice(() => laptopScreen(1280, 700), 'mouse'),
};

const pressedAsItSlides =
  (screen: () => Promise<void>, by: 'finger' | 'mouse'): NonNullable<Story['play']> =>
  async ({ canvasElement }) => {
    await screen();
    const press = async (at: { x: number; y: number }) => {
      if (by === 'finger') await realFinger()([at]);
      else await realPair()(at, { by, apart: 60 });
    };
    const wayOut = () =>
      within(must(sheet(canvasElement))).getByRole('button', { name: /^Back to/ });
    const sliding = () =>
      must(sheet(canvasElement))
        .getAnimations()
        .some((each) => (each as CSSTransition).transitionProperty === 'translate');
    // What a press was made on while the report was on its way, and whether the page heard it click.
    let on: 'scrim' | 'bar' | 'button' | null = null;
    let clicked = false;
    const made = (event: Event) => {
      const target = event.target as Element;
      if (sheet(canvasElement) === null || !sliding()) return;
      if (target.closest('[data-slot="sheet-scrim"]')) on = 'scrim';
      else if (target.closest('[data-slot="panel-drawer"] button')) on = 'button';
      // Over the bars round the page there's no scrim, only what Base UI hears an outside press with.
      else if (target.matches('[data-base-ui-inert]')) on = 'bar';
    };
    const heard = () => {
      clicked = true;
    };
    const area = must(canvasElement.querySelector<HTMLElement>('.h-dvh'));
    document.addEventListener('pointerdown', made, true);
    area.addEventListener('click', heard, true);
    try {
      for (const aim of ['scrim', 'bar', 'button'] as const) {
        let caught = 0;
        // A slow machine can miss the slide, or the button on its way past.
        for (let tries = 0; tries < 12 && caught < 2; tries += 1) {
          const from = onCard(openCard(canvasElement));
          await press(from);
          await waitFor(() => expect(sheet(canvasElement)).not.toBeNull());
          await waitFor(() => expect(sliding()).toBe(true));
          await new Promise((done) => setTimeout(done, aim === 'button' ? 300 : 60));
          const button = wayOut().getBoundingClientRect();
          // It's moving left, so its left end is where the rest of it will be.
          const at =
            aim !== 'button'
              ? { x: 8, y: aim === 'bar' ? 8 : window.innerHeight / 2 }
              : { x: Math.min(button.left + 8, window.innerWidth - 4), y: middleOf(wayOut()).y };
          await expect(Math.hypot(at.x - from.x, at.y - from.y)).toBeGreaterThan(30);
          on = null;
          clicked = false;
          await press(at);
          if (on === aim) {
            caught += 1;
            await expect(clicked, `on the ${aim}`).toBe(false);
            await settled(must(sheet(canvasElement)));
            await expect(sheet(canvasElement), `on the ${aim}`).not.toHaveAttribute('inert');
          }
          await realKeyboard().press('{Escape}');
          await waitFor(() => expect(sheet(canvasElement)).toBeNull());
        }
        await expect(caught, `on the ${aim}`).toBeGreaterThan(0);
      }
    } finally {
      document.removeEventListener('pointerdown', made, true);
      area.removeEventListener('click', heard, true);
    }
    // Stopped, it's pressed like anything else.
    await press(onCard(openCard(canvasElement)));
    await waitFor(() => expect(sheet(canvasElement)).not.toBeNull());
    await settled(must(sheet(canvasElement)));
    await press(middleOf(wayOut()));
    await waitFor(() => expect(sheet(canvasElement)).toBeNull());
  };

/** A quick press somewhere else while the report's still sliding in is nothing, beside it or on a button in it. */
export const PressedAsItSlides: Story = {
  args: {} as never,
  render: ReportSlides.render,
  play: pressedAsItSlides(() => phoneScreen(390, 844), 'finger'),
};
export const PressedAsItSlidesByAMouse: Story = {
  args: {} as never,
  render: ReportSlides.render,
  play: pressedAsItSlides(() => laptopScreen(1280, 700), 'mouse'),
};

/** Opened again while it's still leaving: it turns round and comes back. */
export const ReopenedAsItLeaves: Story = {
  args: {} as never,
  render: ReportSlides.render,
  play: async ({ canvasElement }) => {
    await laptopScreen(1280, 700);
    const card = openCard(canvasElement);
    card.click();
    const landed = () =>
      expect(getComputedStyle(must(sheet(canvasElement))).translate).toBe('none');
    await waitFor(landed);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(sheet(canvasElement)).toHaveAttribute('inert'));
    card.click();
    await waitFor(() => expect(sheet(canvasElement)).not.toHaveAttribute('inert'));
    await waitFor(landed);
    await waitFor(() =>
      expect(must(sheet(canvasElement)).contains(document.activeElement)).toBe(true),
    );
    await expect(canvasElement.querySelectorAll('[data-slot="panel-drawer"]')).toHaveLength(1);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(sheet(canvasElement)).toBeNull());
    await expect(card).toHaveFocus();
  },
};

/** A page loaded at a report's address has it there already. */
export const LoadedWithAReport: Story = {
  args: {} as never,
  render: () => inWindow(<ReportHarness opened feed={LONG_FEED} />),
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(sheet(canvasElement)).not.toBeNull());
    await expect(getComputedStyle(must(sheet(canvasElement))).translate).toBe('none');
  },
};

const nothing = () => {};

/** The report's own *Back to Latest*, and what the browser finds there. */
const onTheReport = (root: HTMLElement) => {
  const back = within(must(sheet(root))).getByRole('button', { name: /^Back to/, hidden: true });
  const { x, y } = middleOf(back);
  return must(document.elementFromPoint(x, y)).getAttribute('data-slot');
};

/** What opens from the bar over an open report is over it: dimmed with the page, and out of reach. */
export const TheAccountMenuCoversAReport: Story = {
  args: {} as never,
  render: () =>
    inWindow(
      <>
        <ReportHarness feed={LONG_FEED} opened />
        <PhoneMenuSheetView
          open
          onOpenChange={nothing}
          person={{ name: 'Kate Wren', username: 'kwren' }}
          isModerator={false}
          theme="light"
          onThemeChange={nothing}
          onNavigate={nothing}
          onSignOut={nothing}
          onFeedback={nothing}
        />
      </>,
    ),
  play: async ({ canvasElement }) => {
    await phoneScreen(390, 844);
    await waitFor(() => expect(onTheReport(canvasElement)).toBe('drawer-scrim'));
  },
};
export const AQuestionFromTheBarCoversAReport: Story = {
  args: {} as never,
  render: () =>
    inWindow(
      <>
        <ReportHarness feed={LONG_FEED} opened />
        <FeedbackDialog
          open
          onOpenChange={nothing}
          text=""
          onTextChange={nothing}
          sending={false}
          onSend={nothing}
          hazardHref={null}
          onHazard={nothing}
        />
      </>,
    ),
  play: async ({ canvasElement }) => {
    await laptopScreen(1280, 800);
    await waitFor(() => expect(onTheReport(canvasElement)).toBe('dialog-scrim'));
  },
};
