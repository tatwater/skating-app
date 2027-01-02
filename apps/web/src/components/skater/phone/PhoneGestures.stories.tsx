import type { Meta, StoryObj } from '@storybook/react-vite';
import { type ReactNode, useState } from 'react';
import { expect, fn, spyOn, userEvent, waitFor, within } from 'storybook/test';

import { useChromeStore } from '@/stores/chromeStore';
import { DOUBLE_PRESS_MS } from '../../kit/double-press';
import { FIVE } from '../../kit/photoFixtures';
import { fingerPath, must, phoneScreen, realFinger, settled, stopped } from '../../kit/storyKit';
import { Dialog, DialogContent, DialogTitle } from '../../ui/dialog';
import { ImagerySheet } from '../actions/ImagerySheet';
import { LakeSidebar, LakeTabs } from '../lake/LakeSidebar';
import type { LakeTab } from '../lake/lakeSearch';
import { PastWeatherChart } from '../lake/weather/PastWeatherChart';
import { timelineDays } from '../lake/weather/weatherFixtures';
import { BountyPanelView } from '../panels/BountyPanelView';
import { CardPhotos } from '../panels/CardPhotos';
import { CommentThreadView } from '../panels/CommentThread';
import { HazardPanelView } from '../panels/HazardPanelView';
import { CardHead, InsetCard, PanelColumn } from '../panels/InsetCard';
import { BOUNTY_NORTH, HAZARD_LEAD, REPORT_PAT } from '../panels/panelFixtures';
import { ReportPanelView } from '../panels/ReportPanelView';
import { StoryRouter } from '../panels/storyRouter';
import { StoryRegion } from '../storySupport';
import { PhoneLakeDrawer } from './PhoneLakeDrawer';

/**
 * What a finger does to a phone's sheet, with a real one: the browser's own touches, not dispatched
 * events, which click nothing and scroll nothing. And what turning the phone leaves alone.
 */
const meta = {
  title: 'Skater/Phone/Gestures',
  tags: ['!dev'],
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const noop = () => {};
const body = within(document.body);
const slot = (name: string) => must(document.querySelector<HTMLElement>(`[data-slot="${name}"]`));
const sheet = () => slot('phone-lake-drawer');
const middle = (el: Element) => {
  const { left, top, width, height } = el.getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2 };
};
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** What a finger would land on there: it has to be `el`, not something over it. */
const reachable = (el: Element) => {
  const { x, y } = middle(el);
  expect(el.contains(document.elementFromPoint(x, y))).toBe(true);
};
const sheetAt = (snap: 'half' | 'full') =>
  waitFor(async () => {
    expect(sheet().dataset.snap).toBe(snap);
    await settled(sheet());
  });

function Page({ children }: { children: ReactNode }) {
  return (
    <StoryRouter>
      <div className="fixed inset-x-0 top-13 bottom-0 overflow-hidden md:max-w-(--size-sidebar)">
        {children}
      </div>
    </StoryRouter>
  );
}

const pressed = fn();
const closed = fn();

function LakeSheet({ onClose = closed }: { onClose?: () => void }) {
  const [tab, setTab] = useState<LakeTab>('reports');
  const [asking, setAsking] = useState(false);
  return (
    <PhoneLakeDrawer label="Mascoma Lake" onClose={onClose}>
      <LakeSidebar
        label="Mascoma Lake"
        header={
          <div data-sheet-first="" className="flex h-60 flex-col gap-(--space-4) p-(--space-9)">
            <button type="button" className="grow" onClick={pressed}>
              Post a bounty
            </button>
          </div>
        }
        body={
          <LakeTabs tab={tab} onTabChange={setTab}>
            <button type="button" className="h-11" onClick={() => setAsking(true)}>
              Ask for this lake back
            </button>
            <textarea aria-label="Your note" className="h-20 w-full" />
            {Array.from({ length: 20 }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: placeholder rows
              <p key={i} className="m-0 h-20 text-body text-fg1">
                {tab} {i + 1}
              </p>
            ))}
            {asking && (
              <Dialog open onOpenChange={setAsking}>
                <DialogContent>
                  <DialogTitle>Ask for this lake back</DialogTitle>
                  <textarea aria-label="Your note to the moderators" />
                  <button type="button" className="h-11" onClick={() => setAsking(false)}>
                    Cancel
                  </button>
                </DialogContent>
              </Dialog>
            )}
          </LakeTabs>
        }
      />
    </PhoneLakeDrawer>
  );
}

// ── A lake ────────────────────────────────────────────────────────────────────────────────────

/** The map's label for a lake, under where the sheet's own button will be. */
function FromTheMap() {
  const [open, setOpen] = useState(false);
  return (
    <Page>
      <StoryRegion className="size-full object-cover" />
      <button
        type="button"
        className="absolute inset-0 border-0 bg-transparent"
        onClick={() => setOpen(true)}
      >
        Mascoma Lake
      </button>
      {open && <LakeSheet onClose={() => setOpen(false)} />}
    </Page>
  );
}

/** It comes up from the bottom, once, and stops at half: never at full height on the way. */
export const RisesOnce: Story = {
  render: () => <FromTheMap />,
  play: async () => {
    await phoneScreen(390, 844);
    const tops: number[] = [];
    let watching = true;
    const watch = () => {
      const el = document.querySelector('[data-slot="phone-lake-drawer"]');
      if (el !== null) tops.push(Math.round(el.getBoundingClientRect().top));
      if (watching) requestAnimationFrame(watch);
    };
    watch();
    await realFinger()([{ x: 195, y: 300 }]);
    await sheetAt('half');
    await wait(400);
    watching = false;
    const rest = tops.at(-1) as number;
    await expect(rest).toBeGreaterThan(250);
    await expect(Math.min(...tops)).toBeGreaterThanOrEqual(rest - 1);
    // Only ever up.
    await expect(tops.every((top, i) => i === 0 || top <= (tops[i - 1] as number) + 1)).toBe(true);
  },
};

/** A quick second tap is on a sheet that has only just arrived: it presses nothing in it. */
export const DoubleTap: Story = {
  render: () => <FromTheMap />,
  play: async () => {
    await phoneScreen(390, 844);
    pressed.mockClear();
    const finger = realFinger();
    await finger([{ x: 195, y: 300 }]);
    await sheetAt('half');
    const bounty = () => body.getByRole('button', { name: 'Post a bounty' });
    const there = middle(bounty());
    for (const gap of [50, 150, 300]) {
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(body.queryByRole('button', { name: 'Post a bounty' })).toBeNull());
      // The page's clock moves by the gap and no more: a busy machine can take longer over two taps than
      // the whole half second, and the second would be late.
      const at = performance.now();
      const clock = spyOn(performance, 'now').mockReturnValue(at);
      try {
        await finger([there]);
        await wait(gap);
        clock.mockReturnValue(at + gap);
        await finger([there]);
        await wait(100);
      } finally {
        clock.mockRestore();
      }
      await expect(bounty()).toBeInTheDocument();
      await expect(pressed).not.toHaveBeenCalled();
    }
    // It's only early: a moment later the same press is a press.
    await wait(DOUBLE_PRESS_MS);
    await finger([there]);
    await waitFor(() => expect(pressed).toHaveBeenCalledOnce());
  },
};

/** At full and scrolled, the × and the grab bar stay over the sheet's bar, and work. */
export const CloseStaysInReach: Story = {
  render: () => (
    <Page>
      <LakeSheet />
    </Page>
  ),
  play: async () => {
    await phoneScreen(390, 844);
    closed.mockClear();
    await sheetAt('half');
    await wait(DOUBLE_PRESS_MS);
    await realFinger()([middle(body.getByRole('button', { name: 'Show more of Mascoma Lake' }))]);
    await sheetAt('full');
    const column = slot('lake-sidebar');
    await waitFor(() => expect(getComputedStyle(column).overflowY).toBe('auto'));
    await realFinger()(fingerPath({ x: 195, y: 700 }, { x: 195, y: 300 }), { over: 300 });
    await waitFor(() => expect(column.scrollTop).toBeGreaterThan(100));
    await stopped(column);
    await waitFor(() => slot('phone-sheet-bar'));
    const close = body.getByRole('button', { name: 'Close Mascoma Lake' });
    reachable(close);
    // And where to take hold is drawn over the bar, not under it.
    await expect(Number(getComputedStyle(slot('drawer-grab')).zIndex)).toBeGreaterThan(
      Number(getComputedStyle(slot('phone-sheet-bar')).zIndex),
    );
    await wait(DOUBLE_PRESS_MS);
    await realFinger()([middle(close)]);
    await waitFor(() => expect(closed).toHaveBeenCalledOnce());
  },
};

/** A fast flick down from full is a flick to half; only the next one closes the lake. */
export const FlickFromFull: Story = {
  render: () => (
    <Page>
      <LakeSheet />
    </Page>
  ),
  play: async () => {
    await phoneScreen(390, 844);
    closed.mockClear();
    await sheetAt('half');
    for (const over of [30, 60, 90]) {
      useChromeStore.setState({ phoneDrawerSnap: 'full' });
      await sheetAt('full');
      await realFinger()(fingerPath({ x: 195, y: 100 }, { x: 195, y: 500 }, 5), { over });
      await sheetAt('half');
      await expect(closed).not.toHaveBeenCalled();
    }
    await realFinger()(fingerPath({ x: 195, y: 460 }, { x: 195, y: 800 }, 5), { over: 60 });
    await waitFor(() => expect(closed).toHaveBeenCalled());
  },
};

/**
 * A page busy for the whole of a flick hears it as one move, however far the finger went. It's the same
 * flick: to half, to full, and off the page.
 */
export const FlickOnABusyPage: Story = {
  render: () => (
    <Page>
      <LakeSheet />
    </Page>
  ),
  play: async () => {
    await phoneScreen(390, 844);
    closed.mockClear();
    await sheetAt('half');
    const flick = (from: number, to: number) =>
      realFinger()(fingerPath({ x: 195, y: from }, { x: 195, y: to }, 1), { hold: 90, over: 5 });
    await flick(600, 450);
    await sheetAt('full');
    await flick(100, 250);
    await sheetAt('half');
    await expect(closed).not.toHaveBeenCalled();
    await flick(460, 610);
    await waitFor(() => expect(closed).toHaveBeenCalled());
  },
};

/** A dialog asked from the lake takes a finger, over everything: none falls through to the sheet. */
export const DialogTakesATouch: Story = {
  render: () => (
    <Page>
      <LakeSheet />
    </Page>
  ),
  play: async () => {
    await phoneScreen(390, 844);
    await sheetAt('half');
    await userEvent.click(body.getByRole('button', { name: 'Show more of Mascoma Lake' }));
    await sheetAt('full');
    await wait(DOUBLE_PRESS_MS);
    await realFinger()([middle(body.getByRole('button', { name: 'Ask for this lake back' }))]);
    const dialog = await body.findByRole('dialog', { name: 'Ask for this lake back' });
    await settled(dialog);
    await expect(sheet().contains(dialog)).toBe(false);
    const note = within(dialog).getByRole('textbox');
    reachable(note);
    await wait(DOUBLE_PRESS_MS);
    await realFinger()([middle(note)]);
    await waitFor(() => expect(note).toHaveFocus());
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    reachable(cancel);
    await realFinger()([middle(cancel)]);
    await waitFor(() =>
      expect(body.queryByRole('dialog', { name: 'Ask for this lake back' })).toBeNull(),
    );
    // Only the dialog went.
    await expect(sheet()).toBeVisible();
  },
};

// ── A sheet with a way back ────────────────────────────────────────────────────────────────────

const back = fn();

function CardSheet({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Page>
      <PanelColumn>
        <InsetCard backTo="Mascoma Lake" onClose={back} returnKey="story" label={label}>
          {children}
        </InsetCard>
      </PanelColumn>
    </Page>
  );
}

/**
 * "Back to the lake" takes a tap anywhere on its row, and the × anywhere on it, at half and at full;
 * the bar over them still takes a tap and a drag. A tap on the row used to raise the sheet.
 */
const backRow: Story['play'] = async () => {
  await phoneScreen(390, 844);
  back.mockClear();
  await sheetAt('half');
  await wait(DOUBLE_PRESS_MS);
  const finger = realFinger();
  const row = () => must(document.querySelector<HTMLElement>('[data-sheet-back]'));
  const close = () => must(document.querySelector<HTMLElement>('[data-attr="phone-lake-close"]'));
  const bar = () => must(document.querySelector<HTMLElement>('[data-attr="phone-lake-snap"]'));
  /** The middle, and a hair inside each edge: every one of them has to be the control's. */
  const spots = (el: HTMLElement) => {
    const { left, right, top, bottom, width, height } = el.getBoundingClientRect();
    const mid = middle(el);
    return [
      mid,
      { x: mid.x, y: top + 1 },
      { x: mid.x, y: bottom - 1 },
      { x: left + Math.min(4, width / 4), y: mid.y },
      { x: right - Math.min(4, width / 4), y: top + height / 4 },
      { x: right - Math.min(4, width / 4), y: bottom - 1 },
    ];
  };
  // The row is the way back for its whole width, up to the ×.
  await expect(row().getBoundingClientRect().left).toBeLessThanOrEqual(20);
  await expect(row().getBoundingClientRect().right).toBeGreaterThanOrEqual(
    close().getBoundingClientRect().left - 1,
  );
  let went = 0;
  for (const snap of ['half', 'full'] as const) {
    if (snap === 'full') {
      await finger([middle(bar())]);
      await sheetAt('full');
      await wait(DOUBLE_PRESS_MS);
    }
    for (const control of [row, close]) {
      await expect(control().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      for (const at of spots(control())) {
        await finger([at]);
        went += 1;
        await waitFor(() => expect(back).toHaveBeenCalledTimes(went));
        await expect(sheet().dataset.snap).toBe(snap);
      }
    }
    await expect(bar().getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
  }
  // The bar: a tap puts it back to half, and a drag from it, or from the row, still moves the sheet.
  await finger([middle(bar())]);
  await sheetAt('half');
  for (const from of [bar, row]) {
    await finger(fingerPath(middle(from()), { x: 195, y: 90 }));
    await sheetAt('full');
    await finger(fingerPath(middle(from()), { x: 195, y: 480 }));
    await sheetAt('half');
  }
  await expect(back).toHaveBeenCalledTimes(went);
};

export const BackFromAReport: Story = {
  render: () => (
    <CardSheet label="Report">
      <ReportPanelView data={REPORT_PAT} />
    </CardSheet>
  ),
  play: backRow,
};

export const BackFromAHazard: Story = {
  render: () => (
    <CardSheet label="Hazard">
      <HazardPanelView data={HAZARD_LEAD} />
    </CardSheet>
  ),
  play: backRow,
};

export const BackFromABounty: Story = {
  render: () => (
    <CardSheet label="Bounty">
      <BountyPanelView data={BOUNTY_NORTH} />
    </CardSheet>
  ),
  play: backRow,
};

export const BackFromImagery: Story = {
  render: () => (
    <Page>
      <PhoneLakeDrawer label="Latest imagery" onClose={back}>
        <ImagerySheet backTo="Mascoma Lake" onBack={back}>
          <div className="h-[60rem] text-body text-fg1">The timeline</div>
        </ImagerySheet>
      </PhoneLakeDrawer>
    </Page>
  ),
  play: backRow,
};

/** On the lake's own sheet the bar's button reaches down to the first control, at either height. */
export const BarOverALake: Story = {
  render: () => (
    <Page>
      <LakeSheet />
    </Page>
  ),
  play: async () => {
    await phoneScreen(390, 844);
    await sheetAt('half');
    await wait(DOUBLE_PRESS_MS);
    const bar = () => must(document.querySelector<HTMLElement>('[data-attr="phone-lake-snap"]'));
    await expect(bar().getBoundingClientRect().height).toBeCloseTo(38, 0);
    await realFinger()([{ x: 195, y: bar().getBoundingClientRect().bottom - 2 }]);
    await sheetAt('full');
    await expect(bar().getBoundingClientRect().height).toBeCloseTo(26, 0);
    await realFinger()([middle(bar())]);
    await sheetAt('half');
    await realFinger()(fingerPath(middle(bar()), { x: 195, y: 90 }));
    await sheetAt('full');
  },
};

// ── Turning the phone ─────────────────────────────────────────────────────────────────────────

/** A lake's tab, a note half written in it, and the place it was read to. */
export const TurnALake: Story = {
  render: () => (
    <Page>
      <LakeSheet />
    </Page>
  ),
  play: async () => {
    await phoneScreen(390, 844);
    await sheetAt('half');
    await userEvent.click(body.getByRole('button', { name: 'Show more of Mascoma Lake' }));
    await sheetAt('full');
    await userEvent.click(body.getByRole('tab', { name: 'Getting there' }));
    const note = body.getByRole('textbox', { name: 'Your note' });
    await userEvent.type(note, 'half wri');
    slot('lake-sidebar').scrollTop = 500;
    for (const [width, height] of [
      [844, 390],
      [390, 844],
    ] as const) {
      await wait(100);
      await phoneScreen(width, height);
      await waitFor(() =>
        expect(document.querySelector('[data-slot="phone-lake-drawer"]') !== null).toBe(
          width < 768,
        ),
      );
      await expect(body.getByRole('textbox', { name: 'Your note' })).toBe(note);
      await expect(note).toHaveValue('half wri');
      await waitFor(() => expect(note).toHaveFocus());
      await expect(body.getByRole('tab', { name: 'Getting there' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await waitFor(() => expect(slot('lake-sidebar').scrollTop).toBeGreaterThan(200));
    }
  },
};

const PHOTOS = FIVE.map((photo) => ({
  photoId: photo.id,
  url: photo.src ?? photo.thumb,
  thumbUrl: photo.thumb,
}));

function Report() {
  return (
    <StoryRouter>
      <div className="relative h-dvh w-full overflow-hidden bg-raise">
        <PanelColumn>
          <InsetCard backTo="Mascoma Lake" onClose={closed} returnKey="story" label="Report">
            <CardHead kind="Report" title="Mascoma South" where="Today" />
            <CardPhotos photos={PHOTOS} />
            <CommentThreadView
              nodes={[]}
              now={0}
              viewer={{ displayName: 'Kate Donovan' }}
              onCreate={async () => {}}
              onEdit={async () => {}}
              onRemove={async () => {}}
            />
          </InsetCard>
        </PanelColumn>
      </div>
    </StoryRouter>
  );
}

/** A report's card: a comment half typed, then a photo open, both there after the turn and back. */
export const TurnAReport: Story = {
  render: () => <Report />,
  play: async () => {
    await phoneScreen(390, 844);
    await sheetAt('half');
    await userEvent.click(must(document.querySelector('[data-attr="phone-lake-snap"]')));
    await sheetAt('full');
    const comment = body.getByRole('textbox');
    await userEvent.type(comment, 'Did the lead');
    const turn = async (width: number, height: number) => {
      await phoneScreen(width, height);
      await waitFor(() =>
        expect(document.querySelector('[data-slot="phone-lake-drawer"]') !== null).toBe(
          width < 768,
        ),
      );
    };
    // More than once: what loses the focus on the way back does it about every other time.
    for (const [width, height] of [
      [844, 390],
      [390, 844],
      [844, 390],
      [390, 844],
      [844, 390],
      [390, 844],
    ] as const) {
      await turn(width, height);
      await expect(body.getByRole('textbox')).toBe(comment);
      await expect(comment).toHaveValue('Did the lead');
      await waitFor(() => expect(comment).toHaveFocus());
    }
    await userEvent.click(body.getByRole('button', { name: /^Open photo 3 of 5/ }));
    const viewer = await waitFor(() => slot('photo-viewer'));
    for (const [width, height] of [
      [844, 390],
      [390, 844],
    ] as const) {
      await turn(width, height);
      await expect(slot('photo-viewer')).toBe(viewer);
      await expect(viewer).toHaveAccessibleName('Photo 3 of 5');
    }
    await expect(closed).not.toHaveBeenCalled();
  },
  beforeEach: () => {
    closed.mockClear();
  },
};

// ── Past weather ──────────────────────────────────────────────────────────────────────────────

/** A tap reads the hour under it, a press held and dragged reads along, and a quick drag pans. */
export const PastWeather: Story = {
  render: () => (
    <StoryRouter>
      <div className="p-(--space-5) pt-32">
        <PastWeatherChart days={timelineDays()} />
        <p onPointerDown={noop}>Past weather: Open-Meteo</p>
      </div>
    </StoryRouter>
  ),
  play: async () => {
    await phoneScreen(320, 568);
    const chart = await waitFor(() => slot('past-weather-chart').firstElementChild as HTMLElement);
    await waitFor(() => expect(chart.querySelector('svg')).not.toBeNull());
    const { left, right, top } = chart.getBoundingClientRect();
    const y = top + 60;
    const mid = (left + right) / 2;
    const said = () => document.querySelector('[data-slot="weather-readout"]')?.textContent ?? null;
    const back = () => body.getByRole('slider').getAttribute('aria-valuetext');

    // Wherever it's tapped the plate is whole on the narrowest phone, and it stays.
    for (const x of [left + 50, mid - 10, mid + 30, right - 10]) {
      await realFinger()([{ x, y }]);
      await waitFor(() => expect(said()).toMatch(/^\w{3} \d+ · .*°F/));
      const plate = slot('weather-readout').getBoundingClientRect();
      await expect(plate.left).toBeGreaterThanOrEqual(0);
      await expect(plate.right).toBeLessThanOrEqual(320);
    }
    await expect(back()).toBe('Showing the most recent days');

    const first = said();
    await realFinger()(fingerPath({ x: mid, y }, { x: mid - 70, y }), { hold: 400 });
    await expect(said()).not.toBe(first);
    await expect(said()).toMatch(/°F/);
    await expect(back()).toBe('Showing the most recent days');

    await realFinger()(fingerPath({ x: mid, y }, { x: mid + 70, y }));
    await waitFor(() => expect(back()).toMatch(/days back/));
    await expect(said()).toBeNull();

    await realFinger()([{ x: mid, y }]);
    await waitFor(() => expect(said()).not.toBeNull());
    await realFinger()([middle(body.getByText(/Open-Meteo/))]);
    await waitFor(() => expect(said()).toBeNull());
  },
};
