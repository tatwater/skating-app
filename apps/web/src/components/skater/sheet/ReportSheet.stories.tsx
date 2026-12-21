import { silhouetteRings } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useEffect, useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { Dialog, DialogContent, DialogTitle } from '@/components/kit/dialog';
import { must } from '@/components/kit/storyKit';
import { MASCOMA_RINGS } from '../map/mapStoryData';
import { pairQuads, SkaterPair } from '../storySupport';
import { DayCalendar } from './DayCalendar';
import { GpxImportView } from './GpxImport';
import { LeaveDialog, SectionMeter } from './ReportSheet';
import { dayStartOf } from './reportCalendar';
import { SheetPanel } from './SheetPanel';
import { SheetContainerProvider } from './sheetSlots';
import { SkateShape, type WatchSkateListing, WatchSkatesCard } from './WatchSkatesCard';
import { WhichLakeCards } from './WhichLakeCards';

/**
 * The New report sheet's parts (row 5): Which lake? (5.2/5.3), a question folded and open (5.1),
 * the section meter refused (5.23), the day's calendar (5.6/5.7), and Leave without posting (5.31).
 * The sheet itself is connected (Convex, the store); its states are `ReportSheet.test.tsx`'s.
 */
const meta = {
  title: 'Skater/New report',
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

// Saturday 16 January 2027, 11:52 AM in New Hampshire — the boards' "today".
const NOW = Date.UTC(2027, 0, 16, 16, 52);
const NH = 'America/New_York';

function Search() {
  return (
    <div className="border-0 border-b border-solid border-line2 py-(--space-2) text-row text-fg3">
      Or find a lake by name
    </div>
  );
}

/** 5.2 / 5.3: the cards take about two thirds of the pane, the search right under them. */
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
    await expect(q.getByRole('heading', { name: 'Which lake?' })).toBeVisible();
    await expect(q.getAllByText('Coming soon')).toHaveLength(2);
    // Square cards (only pressables round), and the search directly under them.
    const card = q.getByRole('region', { name: 'From your photos' });
    await expect(getComputedStyle(card).borderRadius).toBe('0px');
    const grid = card.parentElement as HTMLElement;
    const pane = grid.parentElement as HTMLElement;
    const share = grid.getBoundingClientRect().height / pane.getBoundingClientRect().height;
    await expect(share).toBeGreaterThan(0.55);
    await expect(share).toBeLessThan(0.75);
    // The keyboard path: Photos is reachable by Tab.
    await userEvent.tab();
    await expect(document.activeElement?.getAttribute('data-attr')).toBe('which-lake-photos');
  },
};

/** The GPX card with its flag on: the flow mounts in the drop zone (the second half's). */
export const WhichLakeGpxOn: Story = {
  render: () => (
    <SkaterPair height="42rem">
      {() => (
        <div className="flex h-full">
          <WhichLakeCards
            ordinal={2}
            gpxEnabled
            photosBusy={false}
            onPhotos={fn()}
            search={<Search />}
          />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const q = within(canvasElement.querySelector('[data-mode="light"]') as HTMLElement);
    await expect(q.getByText('Report 2')).toBeVisible();
    await expect(q.getAllByText('Coming soon')).toHaveLength(1);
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
    state: 'postable',
    dismissed: false,
  },
  {
    activityId: 'a2',
    credit: 'Garmin fēnix 8',
    startTime: localAt(2, 7, 50),
    endTime: localAt(2, 8, 40),
    waterBodyId: 'crystal',
    waterBodyName: 'Crystal Lake',
    path: null,
    state: 'postable',
    dismissed: false,
  },
  {
    activityId: 'a3',
    credit: 'Garmin Forerunner 965',
    startTime: localAt(7, 14, 15),
    endTime: localAt(7, 15, 5),
    waterBodyId: 'smith',
    waterBodyName: 'Smith Pond',
    path: null,
    state: 'reported',
    dismissed: false,
  },
];

/**
 * Which lake? for someone whose watch is connected (board 3): *From your watch* leads, the skates
 * that can start a report newest first, one already reported marked, no delete; the GPX import at
 * its foot for a skate from another device.
 */
export const WhichLakeFromYourWatch: Story = {
  globals: { mode: 'dark' },
  render: () => (
    <SkaterPair height="46rem">
      {() => (
        <div className="flex h-full">
          <WhichLakeCards
            ordinal={1}
            gpxEnabled
            gpx={<GpxImportView busy={false} error={null} onFile={fn()} />}
            photosBusy={false}
            onPhotos={fn()}
            search={<Search />}
            watch={({ gpxFoot }) => (
              <WatchSkatesCard
                skates={SKATES}
                now={NOW}
                busyId={null}
                onStart={fn()}
                shapeOf={(skate) => (
                  <SkateShape
                    outline={skate.waterBodyId === 'mascoma' ? MASCOMA_SHAPE : null}
                    path={skate.path}
                  />
                )}
                foot={gpxFoot}
              />
            )}
          />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of canvasElement.querySelectorAll<HTMLElement>('[data-theme-pair] > section')) {
      const q = within(quad);
      const card = q.getByRole('region', { name: 'From your watch' });
      await expect(q.queryByRole('region', { name: 'From a GPX file' })).toBeNull();
      const rows = within(card).getAllByRole('listitem');
      await expect(rows).toHaveLength(3);
      await expect(rows[0]).toHaveAttribute('data-lead');
      await expect(within(card).getAllByRole('button', { name: 'Start' })).toHaveLength(2);
      await expect(within(rows[2] as HTMLElement).getByText('Reported')).toBeVisible();
      const credit = within(rows[0] as HTMLElement).getByText('Garmin fēnix 8');
      await expect(getComputedStyle(credit).textTransform).toBe('none');
      await expect(within(card).getByText('Record on a different device?')).toBeVisible();
      await expect(within(card).getByText('Drop a GPX file')).toBeVisible();
      await expect(within(card).getByRole('button', { name: 'Choose a file' })).toBeVisible();
      await waitFor(() =>
        expect(card.querySelector('[data-slot="skate-shape-track"]')).not.toBeNull(),
      );
    }
  },
};

/**
 * From your watch on a narrow card (a small window, or the sheet's two cards side by side on a
 * laptop): each row still names its lake and device in full, the device dropping beneath the lake
 * rather than squeezing it out, and the GPX button dropping beneath its words.
 */
export const WhichLakeFromYourWatchNarrow: Story = {
  globals: { mode: 'dark' },
  render: () => (
    <SkaterPair>
      {() => (
        <div className="w-[20rem]">
          <WatchSkatesCard
            skates={SKATES}
            now={NOW}
            busyId={null}
            onStart={fn()}
            shapeOf={(skate) => (
              <SkateShape
                outline={skate.waterBodyId === 'mascoma' ? MASCOMA_SHAPE : null}
                path={skate.path}
              />
            )}
            foot={null}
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
