import type { Meta, StoryObj } from '@storybook/react-vite';
import { ConvexProvider, ConvexReactClient } from 'convex/react';
import type { ReactNode } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { must, phoneScreen } from '../../kit/storyKit';
import { ThinIceBanner } from '../thinIce/ThinIceBanner';
import { CancelBounty } from './BountyPanel';
import { DeleteComment } from './CommentThread';
import { FlagDialogView } from './FlagDialogView';
import { CardHead, InsetCard, PanelColumn } from './InsetCard';
import { OwnActions } from './OwnActions';
import { StoryRouter } from './storyRouter';
import { TakeBackHazardView } from './TakeBackHazard';

/**
 * Every question a card asks — flag, delete, cancel, "Why it matters" — with the map beside it. The
 * map is the next column and paints over the card's; a question centered on the page once opened
 * behind it, a slice showing and nothing to press.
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
const pressMap = fn();

/** The page as `MapFrame` lays it: the card's column, then the map, a positioned pane painted after. */
function Page({ foot, children }: { foot?: ReactNode; children?: ReactNode }) {
  return (
    <ConvexProvider client={client}>
      <StoryRouter>
        <div className="relative grid h-dvh grid-cols-1 md:grid-cols-[var(--size-sidebar)_minmax(0,1fr)]">
          <div className="h-full min-h-0 min-w-0 max-md:pointer-events-none max-md:relative max-md:z-(--z-raised) max-md:*:pointer-events-auto">
            <PanelColumn behind={<p className="p-(--space-4)">The lake’s sidebar</p>}>
              <InsetCard
                backTo="Mascoma Lake"
                onClose={() => {}}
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
            <button
              type="button"
              className="absolute inset-0 border-0 bg-raise"
              onClick={() => pressMap()}
            >
              The map
            </button>
          </div>
        </div>
      </StoryRouter>
    </ConvexProvider>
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
  deleteComment: { press: 'Delete', body: <DeleteComment onDelete={async () => {}} /> },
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

/** Wholly drawn, on the page's top layer, and dimming the rest: at its corners, middle and foot. */
async function expectOnTop(dialog: HTMLElement) {
  await waitFor(() => expect(getComputedStyle(dialog).opacity).toBe('1'));
  const box = dialog.getBoundingClientRect();
  await expect(box.left).toBeGreaterThanOrEqual(0);
  await expect(box.top).toBeGreaterThanOrEqual(0);
  await expect(box.right).toBeLessThanOrEqual(window.innerWidth);
  await expect(box.bottom).toBeLessThanOrEqual(window.innerHeight);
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

/** Nothing behind takes a press while it's up: wherever the dialog isn't, its scrim is. */
async function expectCovered(dialog: HTMLElement) {
  const reached = new Set<string>();
  for (let x = 4; x < window.innerWidth; x += 24)
    for (let y = 4; y < window.innerHeight; y += 24) {
      const at = document.elementFromPoint(x, y);
      if (at === null || dialog.contains(at)) continue;
      if (!at.matches('[data-slot$="-scrim"], [data-base-ui-inert], [role="presentation"]'))
        reached.add(`${at.tagName.toLowerCase()} ${at.getAttribute('data-slot') ?? ''}`.trim());
    }
  await expect([...reached]).toEqual([]);
}

const question = (key: keyof typeof QUESTIONS, phone?: [number, number]): Story => {
  const { press, ...parts } = QUESTIONS[key] as (typeof QUESTIONS)['flag'] & { body?: ReactNode };
  return {
    args: {} as never,
    // The screen's size and touch come from the browser, which only the story tests hold.
    ...(phone ? { tags: ['!dev'] } : {}),
    render: () => <Page foot={parts.foot}>{parts.body}</Page>,
    play: async ({ canvasElement }) => {
      pressMap.mockClear();
      if (phone) await phoneScreen(...phone);
      const card = await waitFor(() =>
        must(
          canvasElement.ownerDocument.querySelector<HTMLElement>(
            phone ? '[data-slot="phone-lake-drawer"]' : '[data-slot="inset-card"]',
          ),
        ),
      );
      await userEvent.click(await within(card).findByRole('button', { name: press }));
      const dialog = await waitFor(() =>
        must(
          document.querySelector<HTMLElement>(
            '[data-slot="dialog-content"], [data-slot="alert-dialog-content"]',
          ),
        ),
      );
      await expectOnTop(dialog);
      if (phone) {
        // The title starts where the buttons under it do.
        const left = (selector: string) => {
          const node = dialog.querySelector<HTMLElement>(selector);
          return node === null ? null : Math.round(node.getBoundingClientRect().left);
        };
        const title = left('[data-slot="alert-dialog-title"]');
        if (title !== null) await expect(title).toBe(left('[data-slot="dialog-footer"] button'));
        await expectCovered(dialog);
        return;
      }
      // The map is under the scrim: a press there is the question's, not the map's.
      const beside = must(document.elementFromPoint(window.innerWidth - 8, 8));
      await expect(beside).not.toHaveTextContent('The map');
      const scrim = getComputedStyle(
        must(document.querySelector('[data-slot="panel-column"]')),
        '::before',
      );
      await expect(scrim.position).toBe('fixed');
      await expect(scrim.backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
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
export const FlagOnASmallPhone: Story = question('flag', [320, 568]);
export const DeleteOnAPhone: Story = question('deleteReport', [390, 844]);
export const DeleteThatLeavesThingsOnAPhone: Story = question('deleteThatLeavesThings', [360, 640]);
export const CancelOnAPhone: Story = question('cancelBounty', [390, 844]);
export const DeleteCommentOnAPhone: Story = question('deleteComment', [390, 844]);
export const ThinIceOnAPhone: Story = question('thinIce', [390, 844]);
export const TakeBackARidgeOnAPhone: Story = question('takeBack', [390, 844]);
