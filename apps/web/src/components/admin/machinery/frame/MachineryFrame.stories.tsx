import { healthCounts, healthVerdict } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, within } from 'storybook/test';

import { StatusLamp } from '@/components/kit/status-bar';
import { must } from '@/components/kit/storyKit';

import { ConsoleShell, ConsoleStatus } from '../../shell/ConsoleShell';
import { CONSOLE_MODES } from '../../shell/consoleNav';
import { HEALTH_NOW, healthCron, healthSummaryFixture } from '../health/healthFixtures';
import { MachineryLanes } from '../MachineryLanes';
import type { HealthSummaryView, MachineryLanesView } from '../machineryTypes';
import { healthLaneTail, machineryRailCount } from './healthFrame';
import { lampOf } from './lampModel';
import { MachineryLamp } from './MachineryStatus';

/**
 * **Machinery's frame around Health** (board 6.0): the rail's Machinery badge, the sidebar's
 * *Machinery* group with the Health lane, and the status bar's lamp and *Updated* — all from the
 * console's one summary. The badge and the lane carry one number (the board's 1 and 3 were two).
 * The lamp is drawn at the fixtures' pinned instant, so a story's runs never age past the action
 * limit on today's clock.
 */
const meta = {
  title: 'Admin/Machinery/Frame',
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const MIN = 60_000;

/** A summary whose callouts are its crons' own (`healthCounts`), as the server answers. */
function summaryWith(
  verdicts: Record<string, Parameters<typeof healthVerdict>[0]>,
  over: Partial<HealthSummaryView> = {},
): HealthSummaryView {
  const base = healthSummaryFixture();
  const crons = base.crons.map((c) =>
    healthCron(c.job, {
      verdict: healthVerdict(verdicts[c.job] ?? 'ok'),
      title: c.title,
    }),
  );
  return { ...base, crons, counts: healthCounts(crons.map((c) => c.verdict)), ...over };
}

/** Board 6.0's day: three need a hand (a laptop stall among them), two retrying, two running. */
const BUSY = summaryWith(
  {
    'sweep orphan photos': 'failed',
    'compute body geometry facts': 'parked',
    'append daily weather archive': 'late',
    'prune forecast cache': 'retried',
    'pump live satellite imagery': 'running',
    'retry parked body geometry': 'running',
  },
  {
    answeredAt: HEALTH_NOW - 2 * MIN,
    running: [
      { job: 'pump live satellite imagery', since: HEALTH_NOW - 3 * MIN },
      { job: 'retry parked body geometry', since: HEALTH_NOW - MIN },
    ],
    corpus: {
      runId: 'k1' as never,
      label: 'a07a-20261012',
      verdict: healthVerdict('stalled'),
      at: HEALTH_NOW - 41 * MIN,
    },
  },
);
/** None needs a hand; one retrying on its own; the pump running. */
const RETRYING = summaryWith(
  { 'refresh hazard weather': 'retrying', 'pump live satellite imagery': 'running' },
  {
    answeredAt: HEALTH_NOW - 2 * MIN,
    running: [{ job: 'pump live satellite imagery', since: HEALTH_NOW - MIN }],
  },
);
/** Every cron on time, nothing running. */
const QUIET = summaryWith({}, { answeredAt: HEALTH_NOW - 2 * MIN });

/** A summer aerial build stalled at tiles (B05-3): its newest stage row, and nothing else amiss. */
const STALLED_BUILD = summaryWith(
  {},
  {
    answeredAt: HEALTH_NOW - 2 * MIN,
    aerial: {
      runId: 'a1' as never,
      label: 'tiles naip-20261201',
      verdict: healthVerdict('stalled'),
      at: HEALTH_NOW - 125 * MIN,
    },
  },
);

/** The lanes the frame holds: Corpus stalled on the busy day, else on time; a build's own tail. */
const lanesFor = (summary: HealthSummaryView) =>
  ({
    corpus: {
      state: summary.corpus?.verdict.word === 'stalled' ? 'stalled' : 'ok',
      at: HEALTH_NOW - 41 * MIN,
    },
    ...(summary.aerial != null && {
      aerial: { state: summary.aerial.verdict.word, at: summary.aerial.at },
    }),
  }) as unknown as MachineryLanesView;

/**
 * The console on a Machinery page as `ConsoleLayout` and `MachineryRoute` draw it: the rail (an
 * admin's, Machinery current, its badge), the sidebar, and the lamp in the status bar.
 */
function Frame({
  summary,
  admin = true,
}: {
  summary: HealthSummaryView | undefined;
  admin?: boolean;
}) {
  const lanes = summary === undefined ? undefined : lanesFor(summary);
  const lamp = lampOf(summary, lanes, HEALTH_NOW);
  const health = healthLaneTail(summary);
  return (
    <ConsoleShell
      className="h-[30rem] w-[60rem]"
      modes={CONSOLE_MODES.filter((m) => admin || m.capability !== 'machinery.read').map((m) => ({
        ...m,
        current: m.id === (admin ? 'machinery' : 'overview'),
        ...(m.id === 'machinery' && machineryRailCount(summary)),
      }))}
      legacy={[]}
      onLegacy={fn()}
      linkFor={(to) => (
        // biome-ignore lint/a11y/useAnchorContent: the rail item renders its icon and name into it
        <a href={`#${to}`} onClick={(e) => e.preventDefault()} />
      )}
      viewer={{ name: 'Teagan Atwater' }}
      onSearch={fn()}
      lamp={<StatusLamp>Convex live</StatusLamp>}
    >
      {admin && (
        <>
          <ConsoleStatus groups={lamp === null ? [] : [<MachineryLamp key="lamp" lamp={lamp} />]} />
          <div className="flex h-full w-[14.75rem] flex-col border-0 border-r border-solid border-line">
            <MachineryLanes
              tails={{
                ...(health !== undefined && { health }),
                ...(lanes !== undefined && { corpus: lanes.corpus }),
                ...(lanes?.aerial !== undefined && { aerial: lanes.aerial }),
              }}
              selected="health"
              now={HEALTH_NOW}
            />
          </div>
        </>
      )}
    </ConsoleShell>
  );
}

const railBadge = (root: HTMLElement) => {
  const rail = within(root).getByRole('navigation', { name: 'Modes' });
  const name = must(
    [...rail.querySelectorAll<HTMLElement>('[data-slot="rail-name"]')].find(
      (el) => el.textContent === 'Machinery',
    ),
  );
  return must(name.parentElement).querySelector<HTMLElement>('[data-slot="rail-count"]');
};
const laneCount = (root: HTMLElement) => {
  const nav = within(root).getByRole('navigation', { name: 'Machinery' });
  const lane = within(nav).getByRole('button', { name: /^Health/ });
  return lane.querySelector<HTMLElement>('[data-slot="lane-count"]');
};
const lampOn = (root: HTMLElement) =>
  must(root.querySelector<HTMLElement>('[data-slot="machinery-lamp"]'));

/**
 * Board 6.0's day: 3 on the rail and 3 on the Health lane, both red; *Running · Pump live satellite
 * imagery* **+1**, lit; *Updated* the look's time.
 */
export const Busy: Story = {
  render: () => <Frame summary={BUSY} />,
  play: async ({ canvasElement }) => {
    await expect(railBadge(canvasElement)).toHaveTextContent(/^3$/);
    await expect(railBadge(canvasElement)).toHaveAttribute('data-tone', 'bad');
    await expect(laneCount(canvasElement)).toHaveTextContent(/^3$/);
    await expect(laneCount(canvasElement)).toHaveAttribute('data-tone', 'bad');
    const lamp = lampOn(canvasElement);
    await expect(lamp).toHaveTextContent('Running · Pump live satellite imagery+1');
    await expect(within(lamp).getByRole('status')).toHaveAttribute('data-state', 'live');
  },
};
export const BusyLight: Story = { ...Busy, globals: { surface: 'admin', mode: 'light' } };

/** Retrying only: no rail badge (nothing waits on a person), 1 on the lane in amber; one running. */
export const Retrying: Story = {
  render: () => <Frame summary={RETRYING} />,
  play: async ({ canvasElement }) => {
    await expect(railBadge(canvasElement)).toBeNull();
    await expect(laneCount(canvasElement)).toHaveTextContent(/^1$/);
    await expect(laneCount(canvasElement)).toHaveAttribute('data-tone', 'warn');
    await expect(lampOn(canvasElement)).toHaveTextContent(
      /^Running · Pump live satellite imagery$/,
    );
  },
};
export const RetryingLight: Story = { ...Retrying, globals: { surface: 'admin', mode: 'light' } };

/** All quiet: no badge, a quiet *ok* on the lane, *Nothing running*, still and dim. */
export const Quiet: Story = {
  render: () => <Frame summary={QUIET} />,
  play: async ({ canvasElement }) => {
    await expect(railBadge(canvasElement)).toBeNull();
    await expect(laneCount(canvasElement)).toHaveTextContent(/^ok$/);
    const lamp = lampOn(canvasElement);
    await expect(lamp).toHaveTextContent(/^Nothing running$/);
    await expect(within(lamp).getByRole('status')).toHaveAttribute('data-state', 'idle');
  },
};
export const QuietLight: Story = { ...Quiet, globals: { surface: 'admin', mode: 'light' } };

/**
 * A summer aerial build stalled (B05-3): the rail rises as for a stalled campaign — 1 on the badge
 * and the Health lane, red — and the Summer aerial lane says *stalled*.
 */
export const StalledBuild: Story = {
  render: () => <Frame summary={STALLED_BUILD} />,
  play: async ({ canvasElement }) => {
    await expect(railBadge(canvasElement)).toHaveTextContent(/^1$/);
    await expect(railBadge(canvasElement)).toHaveAttribute('data-tone', 'bad');
    await expect(laneCount(canvasElement)).toHaveTextContent(/^1$/);
    const nav = within(canvasElement).getByRole('navigation', { name: 'Machinery' });
    await expect(within(nav).getByRole('button', { name: /^Summer aerial/ })).toHaveTextContent(
      'stalled',
    );
  },
};
export const StalledBuildLight: Story = {
  ...StalledBuild,
  globals: { surface: 'admin', mode: 'light' },
};

/** The summary not read yet: no badge, no lane count, no lamp — never a guess. */
export const Unread: Story = {
  render: () => <Frame summary={undefined} />,
  play: async ({ canvasElement }) => {
    await expect(railBadge(canvasElement)).toBeNull();
    await expect(laneCount(canvasElement)).toBeNull();
    await expect(canvasElement.querySelector('[data-slot="machinery-lamp"]')).toBeNull();
  },
};
export const UnreadLight: Story = { ...Unread, globals: { surface: 'admin', mode: 'light' } };

/** A moderator: no Machinery on the rail at all (the badge and the read are withheld with it). */
export const Withheld: Story = {
  render: () => <Frame summary={undefined} admin={false} />,
  play: async ({ canvasElement }) => {
    const rail = within(canvasElement).getByRole('navigation', { name: 'Modes' });
    await expect(rail).not.toHaveTextContent('Machinery');
  },
};
export const WithheldLight: Story = { ...Withheld, globals: { surface: 'admin', mode: 'light' } };
