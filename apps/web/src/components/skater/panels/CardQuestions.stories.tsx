import type { Meta, StoryObj } from '@storybook/react-vite';
import { ConvexProvider, ConvexReactClient } from 'convex/react';
import type { ReactNode } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { cn } from '@/lib/utils';

import { laptopScreen, must, phoneScreen, realFinger, realPair } from '../../kit/storyKit';
import { LatestFrame } from '../latest/LatestFrame';
import { SkaterFrame } from '../SkaterFrame';
import { ThinIceBanner } from '../thinIce/ThinIceBanner';
import { CancelBounty } from './BountyPanel';
import { DeleteComment } from './CommentThread';
import { FlagDialogView } from './FlagDialogView';
import { CardHead, InsetCard, PanelColumn } from './InsetCard';
import { OwnActions } from './OwnActions';
import { PanelDrawer } from './PanelDrawer';
import { StoryRouter } from './storyRouter';
import { TakeBackHazardView } from './TakeBackHazard';

/**
 * Every question a card asks — flag, delete, cancel, "Why it matters" — beside its lake and over
 * Latest. Beside a lake the map is the next column and paints over the card's; a question centered on
 * the page once opened behind it, a slice showing and nothing to press. Over Latest the report's sheet
 * leaves the top bar lit; a question once ran up over the bar, and only a press on part of the page
 * closed it.
 */
const meta = {
  title: 'Skater/Panels/Card questions',
  component: InsetCard,
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof InsetCard>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Never called: each story opens a question and stops there. */
const client = new ConvexReactClient('https://story.invalid');
/** Everything under a question that would do something if a press reached it. */
const pressed = fn();

const Under = ({ children, className }: { children: string; className?: string }) => (
  <button type="button" className={cn('border-0 bg-raise', className)} onClick={() => pressed()}>
    {children}
  </button>
);

/** The app's frame with a card open in it, and something to press in every part of it. */
function InFrame({ children }: { children: ReactNode }) {
  return (
    <ConvexProvider client={client}>
      <StoryRouter>
        <SkaterFrame
          page="/latest"
          topBar={<Under className="block h-(--size-top) w-full">The top bar</Under>}
          phoneChrome={<Under className="block h-13 w-full">The top bar</Under>}
        >
          {children}
        </SkaterFrame>
      </StoryRouter>
    </ConvexProvider>
  );
}

interface Parts {
  foot?: ReactNode;
  children?: ReactNode;
}

/** The page as `MapFrame` lays it: the card's column, then the map, a positioned pane painted after. */
function BesideALake({ foot, children }: Parts) {
  return (
    <InFrame>
      <div className="relative grid h-full grid-cols-1 md:grid-cols-[var(--size-sidebar)_minmax(0,1fr)]">
        <div className="h-full min-h-0 min-w-0 max-md:pointer-events-none max-md:relative max-md:z-(--z-raised) max-md:*:pointer-events-auto">
          <PanelColumn behind={<p className="p-(--space-4)">The lake’s sidebar</p>}>
            <InsetCard
              backTo="Mascoma Lake"
              onClose={pressed}
              returnKey="story"
              label="Report"
              foot={foot}
            >
              <CardHead kind="Report" title="Mascoma South" />
              {children}
            </InsetCard>
          </PanelColumn>
        </div>
        <div className="relative h-full min-h-0 max-md:absolute max-md:inset-0">
          <Under className="absolute inset-0">The map</Under>
        </div>
      </div>
    </InFrame>
  );
}

/** Latest with the report open over it, in its sheet. */
function OverLatest({ foot, children }: Parts) {
  return (
    <InFrame>
      <LatestFrame
        filters={<Under>Filters</Under>}
        feed={<Under>The feed</Under>}
        aside={<Under>Wanted</Under>}
        report={
          <PanelDrawer
            backTo="Latest"
            onClose={pressed}
            returnKey="story"
            label="Report"
            foot={foot}
          >
            <CardHead kind="Report" title="Mascoma South" />
            {children}
          </PanelDrawer>
        }
      />
    </InFrame>
  );
}

const QUESTIONS = {
  flag: {
    press: /^Flag/,
    foot: <FlagDialogView target="report" onSubmit={async () => {}} />,
  },
  deleteReport: {
    press: 'Delete',
    foot: (
      <OwnActions
        reportId="r1"
        leaves={{ access: { count: 0, kept: 0 }, hazards: [], answers: [] }}
      />
    ),
  },
  deleteThatLeavesThings: {
    press: 'Delete',
    foot: (
      <OwnActions
        reportId="r1"
        leaves={{
          access: { count: 2, kept: 1 },
          hazards: [{ mayTakeBack: true }, { mayTakeBack: true }],
          answers: [{ type: 'open_water', verdict: 'still_there' }],
        }}
      />
    ),
  },
  cancelBounty: { press: 'Cancel bounty', foot: <CancelBounty bountyId="b1" /> },
  deleteComment: {
    press: 'Delete',
    body: <DeleteComment commentId="c1" onDelete={async () => {}} />,
  },
  takeBack: {
    press: 'Take this hazard back',
    body: (
      <TakeBackHazardView
        which={{
          label: 'Pressure ridge',
          detail: 'By Shaker Bridge, the north one · Reported today · A line about 1,200 ft long',
          called: 'Pressure ridge · By Shaker Bridge, the north one',
        }}
        crossings={1}
        onTakeBack={async () => 'answered'}
      />
    ),
  },
  thinIce: {
    press: 'Why it matters',
    body: <ThinIceBanner thin={{ underTwo: true, throughout: true, found: '1.5″' }} />,
  },
} satisfies Record<string, { press: string | RegExp; foot?: ReactNode; body?: ReactNode }>;

/** Wholly drawn between the top bar and the window's foot, with room around it, and nothing over it. */
async function expectOnTop(dialog: HTMLElement) {
  await waitFor(() => expect(getComputedStyle(dialog).opacity).toBe('1'));
  const box = dialog.getBoundingClientRect();
  const bar = must(document.querySelector('[data-slot="skater-chrome"]')).getBoundingClientRect();
  await expect(box.left).toBeGreaterThanOrEqual(8);
  await expect(box.top).toBeGreaterThanOrEqual(bar.bottom + 8);
  await expect(box.right).toBeLessThanOrEqual(window.innerWidth - 8);
  await expect(box.bottom).toBeLessThanOrEqual(window.innerHeight - 8);
  // In the middle of that room, not of the window.
  const above = box.top - bar.bottom;
  await expect(Math.abs(above - (window.innerHeight - box.bottom))).toBeLessThan(2);
  const points: [string, number, number][] = [
    ['top left', box.left + 6, box.top + 6],
    ['top right', box.right - 6, box.top + 6],
    ['middle', box.left + box.width / 2, box.top + box.height / 2],
    ['bottom left', box.left + 6, box.bottom - 6],
    ['bottom right', box.right - 6, box.bottom - 6],
  ];
  const covered = points
    .filter(([, x, y]) => !dialog.contains(document.elementFromPoint(x, y)))
    .map(([name]) => name);
  await expect(covered).toEqual([]);
}

const SCRIM = '[data-slot$="-scrim"]';

/** One scrim over the whole window: wherever the question isn't, a press is on it. */
async function expectDimmedOnce(dialog: HTMLElement) {
  const dimming = () =>
    [...document.querySelectorAll<HTMLElement>(SCRIM)].filter(
      (el) => getComputedStyle(el).opacity !== '0',
    );
  await waitFor(() => expect(dimming()).toHaveLength(1));
  const scrim = must(dimming()[0]);
  await waitFor(() => expect(getComputedStyle(scrim).opacity).toBe('1'));
  await expect(getComputedStyle(scrim).backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
  const reached = new Set<string>();
  for (let x = 4; x < window.innerWidth; x += 24)
    for (let y = 4; y < window.innerHeight; y += 24) {
      const at = document.elementFromPoint(x, y);
      if (at === null || dialog.contains(at) || at === scrim) continue;
      reached.add(`${at.tagName.toLowerCase()} ${at.getAttribute('data-slot') ?? ''}`.trim());
    }
  await expect([...reached]).toEqual([]);
}

const asked = () =>
  document.querySelector<HTMLElement>(
    '[data-slot="dialog-content"], [data-slot="alert-dialog-content"]',
  );

interface Where {
  /** What the card is over: the map beside its lake, or Latest. */
  over?: 'lake' | 'latest';
  phone?: [number, number];
  laptop?: [number, number];
}

const question = (
  key: keyof typeof QUESTIONS,
  { over = 'lake', phone, laptop }: Where = {},
): Story => {
  const { press, ...parts } = QUESTIONS[key] as (typeof QUESTIONS)['flag'] & { body?: ReactNode };
  const Page = over === 'lake' ? BesideALake : OverLatest;
  return {
    args: {} as never,
    // The screen's size and touch come from the browser, which only the story tests hold.
    ...(phone || laptop ? { tags: ['!dev'] } : {}),
    render: () => <Page foot={parts.foot}>{parts.body}</Page>,
    play: async () => {
      if (phone) await phoneScreen(...phone);
      if (laptop) await laptopScreen(...laptop);
      const shell = over === 'latest' ? 'panel-drawer' : phone ? 'phone-lake-drawer' : 'inset-card';
      const card = () => document.querySelector<HTMLElement>(`[data-slot="${shell}"]`);
      await waitFor(() => must(card()));
      const ask = async () => {
        await userEvent.click(await within(must(card())).findByRole('button', { name: press }));
        return waitFor(() => must(asked()));
      };
      const dialog = await ask();
      await expectOnTop(dialog);
      await expectDimmedOnce(dialog);
      if (phone) {
        // The title starts where the buttons under it do.
        const left = (selector: string) => {
          const node = dialog.querySelector<HTMLElement>(selector);
          return node === null ? null : Math.round(node.getBoundingClientRect().left);
        };
        const title = left('[data-slot="alert-dialog-title"]');
        if (title !== null) await expect(title).toBe(left('[data-slot="dialog-footer"] button'));
      }
      // A press outside, wherever it lands, closes the question, unless it's one that takes something
      // away. It closes nothing else, and presses nothing it was over.
      pressed.mockClear();
      const stays = dialog.dataset.slot === 'alert-dialog-content';
      const inCard = must(card()).getBoundingClientRect();
      const spots: [string, number, number][] = [
        ['the top bar', window.innerWidth / 2, 10],
        [
          'the card',
          inCard.left + inCard.width / 2,
          Math.min(inCard.bottom, window.innerHeight) - 12,
        ],
        ['the page', over === 'latest' ? 8 : window.innerWidth - 8, window.innerHeight - 8],
      ];
      for (const [where, x, y] of spots) {
        const open = asked() ?? (await ask());
        await waitFor(() => expect(getComputedStyle(open).opacity).toBe('1'));
        const spot = must(document.elementFromPoint(x, y));
        if (open.contains(spot)) continue;
        await userEvent.click(spot);
        if (stays) await expect(open, where).toBeVisible();
        else await waitFor(() => expect(asked(), where).toBeNull());
        await expect(card(), where).toBeVisible();
      }
      await expect(pressed).not.toHaveBeenCalled();
    },
  };
};

export const FlagReport: Story = question('flag');
export const DeleteReport: Story = question('deleteReport');
/** What it put on the lake's page and the map stays there, and the question says so. */
export const DeleteReportThatLeavesThings: Story = question('deleteThatLeavesThings');

export const CancelABounty: Story = question('cancelBounty');
export const DeleteAComment: Story = question('deleteComment');
export const TakeBackARidge: Story = question('takeBack');
export const ThinIceWhy: Story = question('thinIce');
export const FlagOnASmallPhone: Story = question('flag', { phone: [320, 568] });
export const DeleteOnAPhone: Story = question('deleteReport', { phone: [390, 844] });
export const DeleteThatLeavesThingsOnAPhone: Story = question('deleteThatLeavesThings', {
  phone: [360, 640],
});
export const CancelOnAPhone: Story = question('cancelBounty', { phone: [390, 844] });
export const DeleteCommentOnAPhone: Story = question('deleteComment', { phone: [390, 844] });
export const ThinIceOnAPhone: Story = question('thinIce', { phone: [390, 844] });
export const TakeBackARidgeOnAPhone: Story = question('takeBack', { phone: [390, 844] });

/** The same questions over Latest's open report, which leaves the top bar lit until one is asked. */
export const FlagOverLatest: Story = question('flag', { over: 'latest' });
export const DeleteOverLatest: Story = question('deleteThatLeavesThings', { over: 'latest' });
export const FlagOverLatestOnAPhone: Story = question('flag', {
  over: 'latest',
  phone: [390, 664],
});
export const DeleteOverLatestOnAPhone: Story = question('deleteReport', {
  over: 'latest',
  phone: [390, 844],
});

/** The longest one, where it can't be drawn whole: it stays inside its room, and its words scroll. */
const long = (where: Where): Story => {
  const story = question('thinIce', where);
  return {
    ...story,
    play: async (context) => {
      await story.play?.(context);
      await userEvent.click(
        must(document.querySelector<HTMLElement>('[data-attr="thin-ice-more"]')),
      );
      const body = await waitFor(() =>
        must(document.querySelector<HTMLElement>('[data-slot="dialog-body"]')),
      );
      await expect(body.scrollHeight).toBeGreaterThan(body.clientHeight);
      const close = within(must(asked())).getByRole('button', { name: 'Close' });
      await waitFor(() => expect(close).toBeVisible());
    },
  };
};
export const ThinIceInAShortWindow: Story = long({ laptop: [1280, 620] });
export const ThinIceOverLatest: Story = question('thinIce', { over: 'latest' });
export const ThinIceOverLatestInAShortWindow: Story = long({ over: 'latest', laptop: [1280, 620] });
export const ThinIceOverLatestOnAPhone: Story = long({ over: 'latest', phone: [390, 664] });

/** A question asked by a double tap is still there to answer: the second tap answers nothing. */
const askedTwice = (key: keyof typeof QUESTIONS, by: 'finger' | 'mouse', where: Where): Story => {
  const story = question(key, where);
  return {
    ...story,
    play: async () => {
      if (where.phone) await phoneScreen(...where.phone);
      if (where.laptop) await laptopScreen(...where.laptop);
      const card = await waitFor(() =>
        must(document.querySelector<HTMLElement>('[data-slot="panel-drawer"]')),
      );
      const ask = await within(card).findByRole('button', { name: QUESTIONS[key].press });
      // The card has to have been there a moment itself, before a finger can press in it.
      await new Promise((done) => setTimeout(done, 700));
      for (const apart of [80, 200]) {
        const at = ask.getBoundingClientRect();
        await realPair()({ x: at.left + at.width / 2, y: at.top + at.height / 2 }, { by, apart });
        await waitFor(() => must(asked()));
        await new Promise((done) => setTimeout(done, 700));
        await expect(asked(), `${apart} ms`).toBeVisible();
        // The same press a moment later is a person's own, and closes it.
        const out = { x: 8, y: window.innerHeight - 8 };
        if (by === 'finger') await realFinger()([out]);
        else await userEvent.click(must(document.elementFromPoint(out.x, out.y)));
        await waitFor(() => expect(asked(), `${apart} ms`).toBeNull());
        await expect(card).toBeVisible();
      }
    },
  };
};
export const DoubleTapAsksOnAPhone: Story = askedTwice('thinIce', 'finger', {
  over: 'latest',
  phone: [390, 844],
});
export const DoubleTapFlagsOnAPhone: Story = askedTwice('flag', 'finger', {
  over: 'latest',
  phone: [390, 844],
});
export const DoubleClickAsks: Story = askedTwice('thinIce', 'mouse', {
  over: 'latest',
  laptop: [1280, 700],
});
