import { type FeedCardData, type PostCardData, thicknessForCard, thinIceOf } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { must } from '../../kit/storyKit';
import {
  BOARD_NOW,
  CARD_KATE_BLOCKED,
  CARD_PAT,
  CARD_SARAH,
  CARD_THIN,
  POST_ANA,
} from '../panels/panelFixtures';
import { pairQuads, SkaterPair } from '../storySupport';
import { FeedCard } from './FeedCard';
import { ReportCard } from './ReportCard';

/**
 * The shared report row (boards 1.2, 4.1, 6.1), dark and light: the lake's Reports tab (rows), and
 * Latest's post with its lakes (blocks). Props only — the lists that render it own the data.
 */
const meta = {
  title: 'Skater/Cards/Report card',
  component: ReportCard,
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof ReportCard>;

export default meta;
type Story = StoryObj<typeof meta>;

const opened = fn();

/** 1.2's Reports tab: Pat's, Sarah's "Don't go" from shore, and a blocked author's — dimmed, not hidden. */
export const Rows: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="40rem">
      {() => (
        <div className="w-[27.5rem] px-(--space-7) py-(--space-5)">
          <ReportCard
            report={CARD_PAT}
            now={BOARD_NOW}
            href="/report/r1"
            onOpen={() => opened('r1')}
            hideBody
            excerpt="Black ice from the launch to the islands, a skim of new snow past them. Drilled 5″ off the beach and 4″ near the islands."
            helpfulCount={6}
            commentCount={2}
          />
          <ReportCard
            report={CARD_SARAH}
            now={BOARD_NOW}
            href="/report/r2"
            onOpen={() => opened('r2')}
            hideBody
            excerpt="Open lead running from the bridge into the north basin. Didn't go out."
            helpfulCount={11}
            commentCount={4}
          />
          <ReportCard
            report={CARD_KATE_BLOCKED}
            now={BOARD_NOW}
            href="/report/r3"
            onOpen={() => opened('r3')}
            hideBody
            last
          />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const quad = must(canvasElement.querySelector<HTMLElement>('[data-theme-pair] > section'));
    const cards = within(quad).getAllByRole('link');
    await expect(cards).toHaveLength(3);
    // Square cards; the last row has no rule under it.
    await expect(getComputedStyle(must(cards[0])).borderRadius).toBe('0px');
    await expect(getComputedStyle(must(cards[2])).borderBottomWidth).toBe('0px');
    await expect(getComputedStyle(must(cards[0])).borderBottomWidth).not.toBe('0px');
    // The keyboard: a row is one tab stop, and Enter opens it in-app.
    must(cards[0]).focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(opened).toHaveBeenCalledWith('r1'));
    await userEvent.tab();
    await expect(cards[1]).toHaveFocus();
  },
};

/**
 * On a lake's page a report says what its author called it, over the note about the lake: at the
 * sidebar's width and a phone's, a long one cut on its second line, and none where there's no title.
 * Its badges are under it, and right under the place where there's none.
 */
export const Titled: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="52rem" columns="one">
      {() => (
        <div className="flex flex-wrap gap-(--space-6) p-(--space-5)">
          {['w-[27.5rem]', 'w-[20rem]'].map((width) => (
            <div key={width} className={width}>
              {(
                [
                  [CARD_PAT, 'Two lakes before lunch', 'Black ice from the launch to the islands.'],
                  [
                    CARD_SARAH,
                    'Went to look at the narrows with the club, and then the long way around by the bridge, the islands and the old mill before the snow came in',
                    undefined,
                  ],
                  [CARD_PAT, undefined, 'A skim of new snow past the islands.'],
                ] as const
              ).map(([report, title, excerpt], i) => (
                <ReportCard
                  // biome-ignore lint/suspicious/noArrayIndexKey: three fixed rows.
                  key={i}
                  report={report}
                  now={BOARD_NOW}
                  href={`/report/${report.reportId}`}
                  onOpen={fn()}
                  hideBody
                  last={i === 2}
                  {...(title !== undefined ? { title } : {})}
                  {...(excerpt !== undefined ? { excerpt } : {})}
                />
              ))}
            </div>
          ))}
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const titles = [...canvasElement.querySelectorAll<HTMLElement>('[data-slot="report-title"]')];
    await expect(titles.length % 4).toBe(0);
    for (const title of titles) {
      const line = Number.parseFloat(getComputedStyle(title).lineHeight);
      await expect(title.getBoundingClientRect().height).toBeLessThanOrEqual(line * 2 + 1);
      await expect(title.scrollWidth).toBeLessThanOrEqual(title.clientWidth);
    }
    // The badges are as far under the title as under the place, and nothing's kept for a title that isn't there.
    const cards = [...canvasElement.querySelectorAll<HTMLElement>('[data-slot="report-card"]')];
    for (const card of cards) {
      const badges = must(card.querySelector<HTMLElement>('[data-slot="claim-badges"]'));
      const over = must(badges.previousElementSibling);
      await expect(over.matches('[data-slot="report-title"]')).toBe(
        card.querySelector('[data-slot="report-title"]') !== null,
      );
      const gap = badges.getBoundingClientRect().top - over.getBoundingClientRect().bottom;
      await expect(gap).toBeCloseTo(Number.parseFloat(getComputedStyle(card).rowGap), 0);
    }
    // On a phone the long one is more than its two lines hold.
    const long = must(titles[3]);
    await expect(long.scrollHeight).toBeGreaterThan(long.clientHeight);
    const [card] = within(canvasElement).getAllByRole('link', { name: /Two lakes before lunch$/ });
    await expect(card).toHaveAttribute('href', `/report/${CARD_PAT.reportId}`);
  },
};

/** 4.1: Ana's two stops on the way home — a post over two lakes, its itinerary down the left. */
export const Post: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="38rem">
      {() => (
        <div className="w-[40rem] px-(--space-7) py-(--space-5)">
          <FeedCard
            post={POST_ANA}
            now={BOARD_NOW}
            reportHref={(id) => `/latest?report=${id}`}
            onOpenReport={(id) => opened(id)}
            helpfulCount={9}
            commentCount={1}
            last
          />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const quad = must(canvasElement.querySelector<HTMLElement>('[data-theme-pair] > section'));
    const post = within(quad).getByRole('article');
    await expect(
      within(post).getByRole('heading', { name: 'Two stops on the way home' }),
    ).toBeVisible();
    const blocks = [...post.querySelectorAll<HTMLElement>('[data-slot="report-card"]')];
    await expect(blocks).toHaveLength(2);
    for (const block of blocks) await expect(getComputedStyle(block).borderRadius).toBe('0px');
    await expect(within(post).getByText('Hike-in')).toBeVisible();
  },
};

const told = fn();

/** A post's title and its words open its first report; *Read more* only unfolds them. */
export const WordsOpenIt: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="32rem">
      {() => (
        <div className="w-[30rem] px-(--space-7) py-(--space-5)">
          <FeedCard
            post={{
              ...POST_ANA,
              body: 'Crystal first, for an hour before the sun got to it. Smooth from the beach to the point, and a skin of snow past that. Then over the hill to the other one, where the walk in took longer than the skate did and we had the whole of it to ourselves until dark. Bring the wider blades if it snows again.',
            }}
            now={BOARD_NOW}
            reportHref={(id) => `/latest?report=${id}`}
            onOpenReport={(id) => told(id)}
            last
          />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    told.mockClear();
    const quad = must(canvasElement.querySelector<HTMLElement>('[data-theme-pair] > section'));
    const title = within(quad).getByRole('link', { name: 'Two stops on the way home' });
    await expect(title).toHaveAttribute('href', '/latest?report=r4');
    await userEvent.click(title);
    await expect(told).toHaveBeenLastCalledWith('r4');
    await userEvent.click(within(quad).getByRole('button', { name: 'Read more' }));
    await expect(told).toHaveBeenCalledTimes(1);
    // No link is in another, and a keyboard goes from the title to *Read more* to the second lake.
    await expect(quad.querySelector('a a, a button')).toBeNull();
    title.focus();
    await userEvent.tab();
    await expect(within(quad).getByRole('button', { name: 'Show less' })).toHaveFocus();
    await userEvent.tab();
    await expect(document.activeElement).toHaveAttribute('href', '/latest?report=r5');
  },
};

/** A post that couldn't be read whole: its words, and in place of its lakes the way to them. At a phone's width. */
export const NotLoaded: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="22rem">
      {() => (
        <div className="w-[22.5rem] px-(--space-4) py-(--space-5)">
          <FeedCard
            post={{
              ...POST_ANA,
              reports: [],
              notLoaded: { reportId: 'r9', bodyName: 'Goose Pond', others: true },
            }}
            now={BOARD_NOW}
            reportHref={(id) => `/latest?report=${id}`}
            onOpenReport={(id) => opened(id)}
            onTryAgain={(id) => told(id)}
            last
          />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    told.mockClear();
    const quad = must(canvasElement.querySelector<HTMLElement>('[data-theme-pair] > section'));
    const link = within(quad).getByRole('link', { name: /Goose Pond/ });
    await expect(link).toHaveAttribute('href', '/latest?report=r9');
    await expect(link).toHaveTextContent('Goose Pond and others');
    await expect(link).toHaveTextContent('any warnings in it aren’t showing');
    const box = must(link.closest<HTMLElement>('[data-slot="post-not-loaded"]'));
    await expect(getComputedStyle(box).borderRadius).toBe('0px');
    await userEvent.click(within(quad).getByRole('button', { name: 'Try again' }));
    await expect(told).toHaveBeenCalledWith(POST_ANA.postId);
  },
};

/**
 * Reports posted with no title or story, at a phone's width: each says its own day, since nothing
 * over it does. A morning, one across noon, one past midnight, one with only when it ended, and last
 * winter's, which says its year.
 */
const at = (day: number, h: number, m = 0) => new Date(2027, 0, day, h, m).getTime();
const LAST_NYE = new Date(2025, 11, 31, 22, 30).getTime();
const { skateStartTime: _start, ...PAT_ENDED } = CARD_PAT;
const WORDLESS: FeedCardData[] = [
  CARD_PAT,
  { ...CARD_PAT, reportId: 'r11', skateStartTime: at(14, 11), skateEndTime: at(14, 13, 15) },
  { ...CARD_PAT, reportId: 'r12', skateStartTime: at(12, 22, 30), skateEndTime: at(13, 0, 45) },
  { ...PAT_ENDED, reportId: 'r13', skateEndTime: at(4, 8, 5) },
  {
    ...CARD_PAT,
    reportId: 'r14',
    skateStartTime: LAST_NYE,
    skateEndTime: LAST_NYE + 3 * 3_600_000,
  },
];

const OLD: FeedCardData = { ...PAT_ENDED, reportId: 'r15', skateEndTime: LAST_NYE, edited: true };

export const NoWords: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="120rem">
      {() => (
        <div className="flex w-[22.5rem] flex-col gap-(--space-5) px-(--space-4) py-(--space-5)">
          {WORDLESS.map((report) => (
            <FeedCard
              key={report.reportId}
              post={{
                postId: report.reportId,
                latestSkateEndTime: report.skateEndTime,
                author: report.author,
                blocked: false,
                isFavorite: false,
                omittedCount: 0,
                reports: [report],
              }}
              now={BOARD_NOW}
              reportHref={(id) => `/latest?report=${id}`}
              onOpenReport={(id) => opened(id)}
            />
          ))}
          {/* Its longest corner, in a post's head and on a lake's row: it gives way to the name. */}
          <FeedCard
            post={{ ...POST_ANA, latestSkateEndTime: LAST_NYE, edited: true, reports: [OLD] }}
            now={BOARD_NOW}
            reportHref={(id) => `/latest?report=${id}`}
            onOpenReport={(id) => opened(id)}
          />
          <ReportCard
            report={OLD}
            now={BOARD_NOW}
            href="/report/r15"
            onOpen={() => opened('r15')}
            last
          />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const quad = must(canvasElement.querySelector<HTMLElement>('[data-theme-pair] > section'));
    const whens = [...quad.querySelectorAll<HTMLElement>('[data-slot="report-when"]')];
    await expect(whens.map((w) => [...w.children].map((line) => line.textContent))).toEqual([
      ['Today', '9:40–11:40 AM'],
      ['Thu', '11:00 AM–1:15 PM'],
      ['Tue–Wed', '10:30 PM–12:45 AM'],
      ['Jan 4', '8:05 AM'],
      ['Dec 31, 2025–Jan 1, 2026', '10:30 PM–1:30 AM'],
      ['10:30 PM'],
    ]);
    // The old date wraps between its parts, and the name beside it is whole.
    for (const corner of quad.querySelectorAll<HTMLElement>('[data-slot="report-corner"]')) {
      await expect(corner).toHaveTextContent('Dec 31, 2025 · 10:30 PM · edited');
      const name = must(corner.parentElement?.querySelector<HTMLElement>('.truncate'));
      // To the fraction: a hundredth of a pixel short is already an ellipsis.
      const text = document.createRange();
      text.selectNodeContents(name);
      await expect(text.getBoundingClientRect().width).toBeLessThanOrEqual(
        name.getBoundingClientRect().width,
      );
    }
    for (const when of whens) {
      const card = must(when.closest('a')).getBoundingClientRect();
      const { left, right } = when.getBoundingClientRect();
      await expect(right).toBeLessThanOrEqual(card.right);
      await expect(left).toBeGreaterThan(card.left);
    }
  },
};

/** A watch's skate: its silhouette carries the device the track came from. */
const fromWatch = (card: FeedCardData, credit: string): FeedCardData => ({
  ...card,
  silhouette: { ...must(CARD_PAT.silhouette), pathCredit: credit },
});

const [ANA_FIRST, ANA_SECOND] = POST_ANA.reports as [FeedCardData, FeedCardData];

/** Kate's morning on Mascoma, from her watch: one lake, her words over it. */
const POST_KATE_WATCH: PostCardData = {
  postId: 'post-kate',
  title: 'Glass out to the islands',
  body: 'Glass from the Shaker Bridge launch to the islands, a skim of new snow past them. Drilled 5″ off the beach and 4″ near the islands.',
  latestSkateEndTime: must(CARD_PAT.skateEndTime),
  author: { displayName: 'Kate Donovan', username: 'kdonovan' },
  blocked: false,
  isFavorite: false,
  omittedCount: 0,
  reports: [
    fromWatch(
      {
        ...CARD_PAT,
        reportId: 'r6',
        author: { displayName: 'Kate Donovan', username: 'kdonovan' },
      },
      'Garmin fēnix 8',
    ),
  ],
};

/** Ana's two stops, each from a different watch: the head names the first's, the second block its own. */
const POST_ANA_WATCHES: PostCardData = {
  ...POST_ANA,
  reports: [fromWatch(ANA_FIRST, 'Garmin Forerunner 965'), fromWatch(ANA_SECOND, 'Garmin')],
};

/**
 * Skates a watch recorded (6a): the device after the author's name — *via Garmin fēnix 8* — in a
 * post's head, a lake's row and a block whose head names another device; *Recorded on* where the
 * card goes without its author (a profile's list).
 */
export const FromAWatch: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="78rem">
      {() => (
        <div className="flex w-[40rem] flex-col gap-(--space-5) px-(--space-7) py-(--space-5)">
          <FeedCard
            post={POST_KATE_WATCH}
            now={BOARD_NOW}
            reportHref={(id) => `/latest?report=${id}`}
            onOpenReport={(id) => opened(id)}
            helpfulCount={3}
            commentCount={1}
          />
          <FeedCard
            post={POST_ANA_WATCHES}
            now={BOARD_NOW}
            reportHref={(id) => `/latest?report=${id}`}
            onOpenReport={(id) => opened(id)}
            helpfulCount={5}
            commentCount={2}
          />
          {/* A lake's Reports tab is narrower than Latest's column. */}
          <div data-story-part="rows" className="w-[27.5rem]">
            <ReportCard
              report={fromWatch(CARD_PAT, 'Garmin fēnix 8')}
              now={BOARD_NOW}
              href="/report/r1"
              onOpen={() => opened('r1')}
              hideBody
              helpfulCount={6}
            />
            <ReportCard
              report={fromWatch(CARD_PAT, 'Garmin Forerunner 965')}
              now={BOARD_NOW}
              href="/report/r7"
              onOpen={() => opened('r7')}
              showAuthor={false}
              last
            />
          </div>
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const quad = must(canvasElement.querySelector<HTMLElement>('[data-theme-pair] > section'));
    const [kate, ana] = within(quad).getAllByRole('article') as [HTMLElement, HTMLElement];
    const credits = (root: HTMLElement) =>
      [...root.querySelectorAll<HTMLElement>('[data-slot="device-credit"]')].map((c) =>
        c.parentElement?.textContent?.replace(/\s+/g, ' ').trim(),
      );
    // The head names the device once; the block under it doesn't repeat it.
    await expect(within(kate).getByText('Garmin fēnix 8')).toBeVisible();
    await expect(credits(kate)).toHaveLength(1);
    // Two watches: the head names the first's, the second block its own.
    await expect(within(ana).getByText('Garmin Forerunner 965')).toBeVisible();
    await expect(within(ana).getByText('Garmin')).toBeVisible();
    await expect(credits(ana)).toHaveLength(2);
    // A post over two lakes counts once, under its last block.
    await expect(within(ana).getByText(/5 helpful/)).toBeVisible();
    await expect(within(ana).getByText(/2 comments/)).toBeVisible();
    const rows = must(quad.querySelector<HTMLElement>('[data-story-part="rows"]'));
    await expect(within(rows).getByText('Garmin fēnix 8')).toBeVisible();
    await expect(within(rows).getByText(/Recorded on/)).toBeVisible();
    // At the sidebar's width the place line wraps as words, the credit whole inside the column.
    const own = must(
      rows.querySelector<HTMLElement>('[data-slot="report-where"] [data-slot="device-credit"]'),
    );
    const column = rows.getBoundingClientRect();
    for (const box of own.getClientRects()) {
      await expect(box.right).toBeLessThanOrEqual(column.right + 0.5);
    }
  },
};

/** Few, and then more than a card has room for: both with everything else a card can warn of. */
const MARKED: FeedCardData[] = [
  {
    ...CARD_PAT,
    reportId: 'r21',
    hazardTypes: ['pressure_ridge', 'open_water'],
    thicknessFound: thicknessForCard({
      readings: [
        { valueCm: 7.62, method: 'measured' },
        { valueCm: 4.445, method: 'measured' },
      ],
    }),
    filterFit: {
      group: 'someUnder',
      thickest: { valueCm: 7.62, method: 'measured' },
      thinnest: { valueCm: 4.445, method: 'measured', place: 'by “the old boathouse inlet”' },
    },
  },
  {
    ...CARD_THIN,
    reportId: 'r22',
    suitability: 'dont_go',
    hazardTypes: ['wet_crack', 'spring_current', 'ice_heave', 'open_water', 'wet_crack'],
  },
];

/**
 * The hazards its author marked, at a small phone's width, in a list and inside a post: the worst named,
 * the rest counted, each whole and on the card's own row of marks.
 */
export const Hazards: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="58rem">
      {() => (
        <div className="w-[22.5rem] px-(--space-4) py-(--space-5)">
          {(['row', 'block'] as const).map((variant) => (
            <div key={variant} className="flex flex-col gap-(--space-3)">
              {MARKED.map((report) => (
                <ReportCard
                  key={report.reportId}
                  report={report}
                  now={BOARD_NOW}
                  href={`/report/${report.reportId}`}
                  onOpen={() => opened(report.reportId)}
                  variant={variant}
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
      const cards = within(quad).getAllByRole('link');
      await expect(cards).toHaveLength(4);
      for (const [i, card] of cards.entries()) {
        const marks = [...card.querySelectorAll<HTMLElement>('[data-attr="hazard-mark"]')];
        await expect(marks.map((mark) => mark.textContent)).toEqual(
          i % 2 === 0
            ? ['Open water / lead', 'Pressure ridge']
            : ['Open water / lead', 'Spring / inlet-outlet current', '3 more hazards'],
        );
        const edge = card.getBoundingClientRect().right;
        for (const mark of marks) {
          await expect(mark.getBoundingClientRect().right).toBeLessThanOrEqual(edge);
          await expect(mark.scrollWidth).toBeLessThanOrEqual(mark.clientWidth + 1);
        }
      }
    }
  },
};

/** A day's look at a few lakes, each with its thickness told its own way. */
const found = (
  reportId: string,
  bodyName: string,
  readings: NonNullable<Parameters<typeof thicknessForCard>[0]>['readings'],
  over: Partial<FeedCardData> = {},
): FeedCardData => {
  const thinIce = thinIceOf({ readings });
  return {
    ...CARD_PAT,
    reportId,
    bodyName,
    subAreaName: undefined,
    thicknessFound: thicknessForCard({ readings }),
    ...(thinIce ? { thinIce } : {}),
    ...over,
  } as FeedCardData;
};
const IN = 2.54;
const THICKNESSES: readonly (readonly [FeedCardData, string | RegExp])[] = [
  [found('t1', 'Goose Pond', [{ method: 'measured', valueCm: 3 * IN }]), '3″ · measured once'],
  [
    found('t2', 'Canaan Street Lake', [
      { method: 'measured', valueCm: 3 * IN },
      { method: 'measured', valueCm: 3.5 * IN },
      { method: 'measured', valueCm: 4 * IN },
    ]),
    '3–4″ · 3 measurements',
  ],
  [
    found('t3', 'Grafton Pond', [{ method: 'estimated', valueCm: 3 * IN }], {
      observedFrom: 'shore',
      suitability: undefined,
      skateQuality: undefined,
      skateStartTime: undefined,
    } as Partial<FeedCardData>),
    'about 3″ · estimated',
  ],
  [
    found('t4', 'Post Pond', [
      { method: 'measured', valueCm: 4 * IN },
      { method: 'estimated', minCm: 5 * IN, maxCm: 6 * IN },
    ]),
    /^4″ · measured once$|^about 5–6″ · estimated$/,
  ],
  // The warning says all there is.
  [found('t5', 'Halfmoon Pond', [{ method: 'measured', valueCm: 1.5 * IN }]), 'Thin ice: 1.5″'],
  // And where there's more, it's first and the rest is right after it.
  [
    found('t6', 'Spectacle Pond', [
      { method: 'measured', valueCm: 4 * IN },
      { method: 'measured', valueCm: 1.5 * IN },
      { method: 'measured', valueCm: 3 * IN },
    ]),
    '1.5–4″ · 3 measurements',
  ],
];
const WARNED_ALONE = 't5';

/**
 * How thick its author found it, on the card (D628): their number, how it was found and how few times, in
 * plain gray. On a lake's list and in a post on Latest, at a desk's width and a phone's.
 */
const thickness = (variant: 'row' | 'block', width: string): Story => ({
  args: {} as never,
  render: () => (
    <SkaterPair height="62rem" columns="one">
      {() => (
        <div data-shot className={`${width} flex flex-col p-(--space-5)`}>
          {THICKNESSES.map(([report], i) => (
            <ReportCard
              key={report.reportId}
              report={report}
              now={BOARD_NOW}
              href={`/report/${report.reportId}`}
              onOpen={fn()}
              variant={variant}
              last={i === THICKNESSES.length - 1}
            />
          ))}
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const gray = new Set<string>();
    for (const [report, says] of THICKNESSES) {
      for (const link of canvasElement.querySelectorAll<HTMLElement>(
        `a[href="/report/${report.reportId}"]`,
      )) {
        const card = within(link);
        await expect(card.getAllByText(says).length).toBeGreaterThan(0);
        const marks = [...link.querySelectorAll<HTMLElement>('[data-attr="thickness-mark"]')];
        await expect(marks.length > 0).toBe(report.reportId !== WARNED_ALONE);
        const warning = link.querySelector('[data-attr="thin-ice-mark"]');
        await expect(warning !== null).toBe(report.thinIce !== undefined);
        if (warning !== null && marks.length > 0)
          await expect(warning.nextElementSibling).toBe(marks[0]);
        for (const mark of marks) {
          gray.add(getComputedStyle(mark).backgroundColor);
          await expect(mark.getBoundingClientRect().right).toBeLessThanOrEqual(
            link.getBoundingClientRect().right,
          );
          await expect(link).toHaveAccessibleName(new RegExp(must(mark.textContent)));
        }
      }
    }
    // No fill at all, whatever the figure: a color would say what to make of it.
    await expect([...gray]).toEqual(['rgba(0, 0, 0, 0)']);
  },
});
export const ThicknessOnALakesList = thickness('row', 'w-[27.5rem]');
export const ThicknessOnALakesListOnAPhone = thickness('row', 'w-[20rem]');
export const ThicknessOnLatest = thickness('block', 'w-[42rem]');
export const ThicknessOnLatestOnAPhone = thickness('block', 'w-[22.5rem]');
