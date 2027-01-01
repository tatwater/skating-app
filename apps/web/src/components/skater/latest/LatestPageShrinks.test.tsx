/** Latest when a page of it is too much to read (D705), with the paging it has in the app. */
import {
  type FeedFilters,
  LOAD_MORE_NONE,
  MORE_NOT_LOADED,
  NOT_LOADED_HEADING,
  notLoadedLine,
  POST_NOT_LOADED_WORDS,
  POST_STILL_NOT_LOADED,
} from '@skating/core';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import { pinBoardClock } from '@/test/pinBoardClock';
import {
  panelFakes,
  panelRouter,
  polyfillAnimate,
  resetPanelFakes,
} from '../panels/panelTestMocks';
import { convexReact, fakes, resetFakes } from '../testMocks';

vi.mock('convex/react', () => convexReact);
vi.mock('@tanstack/react-router', () => panelRouter);
vi.mock('@/lib/featureFlags', () => ({
  useFeatureFlag: (_: string, fallback: boolean) => fallback,
}));
vi.mock('@/lib/feedFiltersStore', () => ({
  useFeedFilters: () => ({ value: NO_FILTERS, set: () => {} }),
}));
const toast = vi.hoisted(() => vi.fn());
vi.mock('../../kit/toast', () => ({ toast }));
vi.mock('../panels/ReportPanel', () => ({ ReportPanel: () => null }));

import { LatestPage } from './LatestPage';
import { POST } from './latestFixtures';

const NO_FILTERS: FeedFilters = {};
pinBoardClock();

interface Ask {
  paginationOpts: { numItems: number; cursor: string | null };
  plain?: boolean;
}
const TIMED_OUT = new Error('Function execution timed out (maximum duration: 1s)');
const titled = (i: number, more = {}) => ({
  ...POST,
  postId: `p${i}`,
  title: `Pond day ${i}`,
  ...more,
});
const plain = (i: number) =>
  titled(i, {
    reports: [],
    notLoaded: { reportId: `r${i}`, bodyName: 'Goose Pond', others: true },
  });

/** Six posts; a page of more than `most` can't be read, nor post `broken` but for its name. */
function latestOf(most: number, broken: number | null = null) {
  return ({ paginationOpts: { numItems, cursor }, plain: bare }: Ask) => {
    const from = cursor === null ? 0 : Number(cursor);
    const at = Array.from({ length: Math.min(numItems, 6 - from) }, (_, i) => from + i);
    if (at.length > most || (bare !== true && at.some((i) => i === broken))) return TIMED_OUT;
    const to = from + at.length;
    return {
      page: at.map((i) => (bare === true ? plain(i) : titled(i))),
      isDone: to >= 6,
      continueCursor: String(to),
    };
  };
}

beforeEach(() => {
  resetFakes();
  resetPanelFakes();
  polyfillAnimate();
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: { ready: Promise.resolve() },
  });
  fakes.queries.set('reports:recommended', []);
  fakes.queries.set('weatherDiscovery:status', { available: true, asOfDayMs: Date.now() });
  fakes.queries.set('bounties:listOpen', []);
  fakes.queries.set('posts:listFavoritePosts', []);
  fakes.queries.set('accidents:strip', []);
});

it('shows the posts it could read, and the rest under Load more', () => {
  fakes.queries.set('posts:listFeed', latestOf(2));
  render(<LatestPage search={{}} />);
  expect(screen.getAllByText(/^Pond day/).map((el) => el.textContent)).toEqual([
    'Pond day 0',
    'Pond day 1',
  ]);
  fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
  fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
  expect(screen.getAllByText(/^Pond day/)).toHaveLength(6);
  expect(screen.queryByText(POST_NOT_LOADED_WORDS)).toBeNull();
});

it('gives a post it can’t read its name and its link, says its warnings aren’t showing, and goes on', () => {
  fakes.queries.set('posts:listFeed', latestOf(6, 0));
  render(<LatestPage search={{}} />);
  const card = screen.getByRole('link', { name: /Goose Pond and others/ });
  expect(screen.getByRole('link', { name: 'Pond day 0' })).toHaveAttribute(
    'href',
    '/latest?report=r0',
  );
  expect(card).toHaveTextContent(POST_NOT_LOADED_WORDS);
  expect(card).toHaveAttribute('href', '/latest?report=r0');
  expect(screen.getByText('Pond day 0')).toBeInTheDocument();
  fireEvent.click(card);
  expect(panelFakes.navigate).toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
  expect(screen.getByText('Pond day 1')).toBeInTheDocument();
});

it('says so when the next posts don’t come, and never that there were none', () => {
  const six = latestOf(2);
  fakes.queries.set('posts:listFeed', (ask: Ask) =>
    ask.paginationOpts.cursor === null ? six(ask) : TIMED_OUT,
  );
  render(<LatestPage search={{}} />);
  toast.mockClear();
  fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
  expect(toast.mock.calls).toEqual([[{ title: MORE_NOT_LOADED, tone: 'bad' }]]);
  expect(screen.queryByText(LOAD_MORE_NONE)).toBeNull();
  expect(screen.getByText('Pond day 1')).toBeInTheDocument();
  fakes.queries.set('posts:listFeed', six);
  fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
  expect(screen.getByText('Pond day 2')).toBeInTheDocument();
});

it('asks for that post again when it’s told to, and says so when it’s no better', () => {
  fakes.queries.set('posts:listFeed', latestOf(6, 0));
  render(<LatestPage search={{}} />);
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(toast).toHaveBeenCalledWith({ title: POST_STILL_NOT_LOADED, tone: 'bad' });
  expect(screen.getByText(POST_NOT_LOADED_WORDS)).toBeInTheDocument();
  toast.mockClear();
  fakes.queries.set('posts:listFeed', latestOf(6));
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(screen.queryByText(POST_NOT_LOADED_WORDS)).toBeNull();
  expect(screen.getByText('Pond day 0')).toBeInTheDocument();
  expect(toast).not.toHaveBeenCalled();
});

it('puts it after the last of a filter’s groups, and says over them that its warnings aren’t counted', () => {
  NO_FILTERS.thicknessFloorCm = 7.62;
  fakes.queries.set('posts:listFeed', latestOf(6, 0));
  render(<LatestPage search={{}} />);
  delete NO_FILTERS.thicknessFloorCm;
  expect(screen.getByText(notLoadedLine(1) as string)).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: NOT_LOADED_HEADING })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
});
