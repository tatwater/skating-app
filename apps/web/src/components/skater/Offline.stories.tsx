import type { Meta, StoryObj } from '@storybook/react-vite';
import { type ReactElement, type ReactNode, useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { must, phoneScreen, settled } from '../kit/storyKit';
import { LatestFrame } from './latest/LatestFrame';
import { CommentThreadView } from './panels/CommentThread';
import { FlagDialogView } from './panels/FlagDialogView';
import { CardHead, InsetCard, PanelColumn } from './panels/InsetCard';
import { PanelDrawer } from './panels/PanelDrawer';
import { RatingsRowView } from './panels/RatingsRow';
import { StoryRouter } from './panels/storyRouter';
import { SkaterFrame } from './SkaterFrame';
import { WAITING_FOR_SIGNAL } from './StillWaiting';
import { OfflinePlate } from './SystemScreens';

/**
 * No signal with a report open (boards 8.13/8.17): the notice at the page's head, and what was sent
 * saying what it's waiting on. The notice used to float under whatever was opened.
 */
const meta = {
  title: 'Skater/Offline',
  component: OfflinePlate,
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
  args: {} as never,
  beforeEach: () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    onRetry.mockClear();
    onClose.mockClear();
    return () => void Reflect.deleteProperty(navigator, 'onLine');
  },
} satisfies Meta<typeof OfflinePlate>;

export default meta;
type Story = StoryObj<typeof meta>;

const AT = new Date(2027, 0, 16, 6, 10).getTime();
const onRetry = fn(() => false);
const onClose = fn();
const never = () => new Promise<void>(() => {});

/** The thumbs once pressed: on their way for as long as the story lasts. */
function Thumbs() {
  const [pending, setPending] = useState(false);
  return (
    <>
      <RatingsRowView
        helpful={2}
        mine={null}
        canRate
        pending={pending}
        onRate={() => setPending(true)}
      />
      <span className="ml-auto">
        <FlagDialogView target="report" onSubmit={never} />
      </span>
    </>
  );
}

function Report() {
  return (
    <>
      <CardHead kind="Report" title="Fish Creek Ponds" />
      <p className="m-0">Walked out from the launch and turned back at the second point.</p>
      <CommentThreadView
        nodes={[]}
        now={AT}
        viewer={{ displayName: 'Pat Lacasse' }}
        onCreate={never}
        onEdit={never}
        onRemove={never}
      />
    </>
  );
}

const card = { onClose, returnKey: 'story', label: 'Report', foot: <Thumbs /> };

function Page({ children }: { children: ReactNode }) {
  return (
    <StoryRouter>
      <SkaterFrame
        page="/latest"
        topBar={<div className="h-(--size-top) bg-panel" />}
        phoneChrome={<div className="h-13 bg-panel" />}
        overlay={<OfflinePlate since={AT} onRetry={onRetry} />}
      >
        {children}
      </SkaterFrame>
    </StoryRouter>
  );
}

const OverLatest = () => (
  <Page>
    <LatestFrame
      filters={<p>Filters</p>}
      feed={<p>The feed</p>}
      aside={<p>Wanted</p>}
      report={
        <PanelDrawer backTo="Latest" {...card}>
          <Report />
        </PanelDrawer>
      }
    />
  </Page>
);

const BesideALake = () => (
  <Page>
    <div className="relative grid h-full grid-cols-1 md:grid-cols-[var(--size-sidebar)_minmax(0,1fr)]">
      <div className="h-full min-h-0 min-w-0 max-md:pointer-events-none max-md:relative max-md:z-(--z-raised) max-md:*:pointer-events-auto">
        <PanelColumn behind={<p className="p-(--space-4)">The lake’s sidebar</p>}>
          <InsetCard backTo="Fish Creek Ponds" {...card}>
            <Report />
          </InsetCard>
        </PanelColumn>
      </div>
      <div className="relative h-full min-h-0 bg-raise max-md:absolute max-md:inset-0" />
    </div>
  </Page>
);

/** What a press would land on, at an element's corners and its middle. */
function onTop(el: HTMLElement): boolean {
  const { left, right, top, bottom } = el.getBoundingClientRect();
  const points: [number, number][] = [
    [left + 3, top + 3],
    [right - 3, top + 3],
    [(left + right) / 2, (top + bottom) / 2],
    [left + 3, bottom - 3],
    [right - 3, bottom - 3],
  ];
  return points.every(([x, y]) => el.contains(document.elementFromPoint(x, y)));
}

/** The whole notice shows, its button works, and the report is neither under it nor closed by it. */
async function seen(sheet: HTMLElement) {
  const plate = must(document.querySelector<HTMLElement>('[data-slot="offline-plate"]'));
  await settled(sheet);
  await waitFor(() => expect(onTop(plate)).toBe(true));
  await expect(plate.scrollWidth).toBeLessThanOrEqual(plate.clientWidth);
  await expect(sheet.getBoundingClientRect().top).toBeGreaterThanOrEqual(
    plate.getBoundingClientRect().bottom - 1,
  );
  // Still there for a screen reader, with the sheet open.
  await expect(plate.closest('[aria-hidden="true"]')).toBeNull();
  await userEvent.click(within(plate).getByRole('button', { name: 'Try again' }));
  await expect(onRetry).toHaveBeenCalledOnce();
  await expect(within(plate).getByText('Still no signal')).toBeVisible();
  await expect(onClose).not.toHaveBeenCalled();
}

const story = (
  render: () => ReactElement,
  sheet: string,
  phoneSheet: string,
  phone?: [number, number],
): Story => ({
  render,
  ...(phone ? { tags: ['!dev'] } : {}),
  play: async () => {
    if (phone) await phoneScreen(...phone);
    const open = await waitFor(() =>
      must(document.querySelector<HTMLElement>(`[data-slot="${phone ? phoneSheet : sheet}"]`)),
    );
    await seen(open);
    const q = within(open);

    await expect(q.queryByText(WAITING_FOR_SIGNAL)).toBeNull();
    const thumb = q.getByRole('button', { name: 'Helpful, 2' });
    const was = thumb.getBoundingClientRect();
    await userEvent.click(thumb);
    await expect(q.getAllByText(WAITING_FOR_SIGNAL)).toHaveLength(1);
    // The line comes in over the thumbs: what was pressed is still under the finger.
    const at = document.elementFromPoint(was.left + was.width / 2, was.top + was.height / 2);
    await expect(thumb.contains(at)).toBe(true);

    await userEvent.type(q.getByRole('textbox', { name: 'Add a comment' }), 'Thanks for going.');
    await userEvent.click(q.getByRole('button', { name: 'Post' }));
    await expect(q.getAllByText(WAITING_FOR_SIGNAL)).toHaveLength(2);

    await userEvent.click(q.getByRole('button', { name: /^Flag/ }));
    const dialog = await within(document.body).findByRole('dialog', { name: 'Flag this report' });
    const flag = within(dialog);
    await userEvent.click(flag.getByRole('radio', { name: 'Other' }));
    await userEvent.click(flag.getByRole('button', { name: 'Send' }));
    const words = flag.getByText(WAITING_FOR_SIGNAL);
    await settled(dialog);
    await expect(onTop(words)).toBe(true);
    await expect(onTop(flag.getByRole('button', { name: 'Close' }))).toBe(true);
    await expect(flag.queryByRole('button', { name: 'Cancel' })).toBeNull();
  },
});

export const ReportOverLatest = story(OverLatest, 'panel-drawer', 'panel-drawer');
export const ReportOverLatestOnAPhone = story(
  OverLatest,
  'panel-drawer',
  'panel-drawer',
  [390, 844],
);
export const ReportOverLatestOnASmallPhone = story(
  OverLatest,
  'panel-drawer',
  'panel-drawer',
  [320, 568],
);
export const ReportBesideALake = story(BesideALake, 'inset-card', 'phone-lake-drawer');
export const ReportBesideALakeOnAPhone = story(
  BesideALake,
  'inset-card',
  'phone-lake-drawer',
  [390, 844],
);

function Comes() {
  const [offline, setOffline] = useState(false);
  return (
    <StoryRouter>
      <button type="button" onClick={() => setOffline(!offline)}>
        Signal
      </button>
      <div className="h-96">
        <SkaterFrame
          page="/latest"
          topBar={null}
          overlay={offline ? <OfflinePlate since={AT} onRetry={onRetry} /> : null}
        >
          <div className="h-[200rem] pt-[60rem]">
            <p>What was being read</p>
          </div>
        </SkaterFrame>
      </div>
    </StoryRouter>
  );
}

/** What somebody was reading part-way down a page stays where it was, as the notice comes and goes. */
export const PartWayDownAPage: Story = {
  render: () => <Comes />,
  tags: ['!dev'],
  play: async ({ canvasElement }) => {
    const q = within(canvasElement);
    const page = must(canvasElement.querySelector('[data-slot="skater-page"]'));
    page.scrollTop = 900;
    const reading = q.getByText('What was being read');
    const plate = () => canvasElement.querySelector<HTMLElement>('[data-slot="offline-plate"]');
    const press = () => userEvent.click(q.getByRole('button', { name: 'Signal' }));
    const top = () => reading.getBoundingClientRect().top;
    const was = top();
    await press();
    await expect(plate()).not.toBeNull();
    await expect(Math.abs(top() - was)).toBeLessThan(1);
    // A phone turned on its side meanwhile: the notice has another height as it goes.
    must(plate()).style.paddingBottom = '60px';
    const turned = top();
    await press();
    await expect(plate()).toBeNull();
    await expect(Math.abs(top() - turned)).toBeLessThan(1);
  },
};
