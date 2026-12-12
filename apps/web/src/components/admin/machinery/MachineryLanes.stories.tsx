import { healthVerdict } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';

import { computedColor, sameColor } from '@/components/kit/measure';
import { must } from '@/components/kit/storyKit';

import { MachineryLanes } from './MachineryLanes';
import {
  NORMAL_PAGE,
  QUIET_PAGE,
  SHUT_PAGE,
  STOPPED_PAGE,
  NOW as WEATHER_NOW,
} from './weather/weatherFixtures';
import { weatherLaneTailFromPage } from './weather/weatherModel';

const NOW = Date.UTC(2026, 9, 12, 18, 12);

/**
 * Machinery's sidebar (board 6.2's lanes): *Pipelines* and only the pages that are built — Corpus,
 * *Local*, with its newest run's tail; Imagery, *Convex*, with its season's or its crons' word; and
 * Weather, *Convex*, with the worst of its seven crons or *off season*.
 * Each tail state, and a lane before its read lands.
 */
const meta = {
  title: 'Admin/Machinery/Lanes',
  component: MachineryLanes,
  globals: { surface: 'admin', mode: 'dark' },
  args: { tails: { corpus: { state: 'stalled', at: NOW } }, selected: 'corpus', now: NOW },
  decorators: [
    (Story) => <div className="flex h-[20rem] w-[14.75rem] flex-col bg-bg">{Story()}</div>,
  ],
} satisfies Meta<typeof MachineryLanes>;

export default meta;
type Story = StoryObj<typeof meta>;

const lane = (root: HTMLElement) => within(root).getByRole('button', { name: /^Corpus/ });

export const Stalled: Story = {
  play: async ({ canvasElement }) => {
    const nav = within(canvasElement).getByRole('navigation', { name: 'Machinery' });
    await expect(within(nav).getByRole('list', { name: 'Pipelines' })).toBeVisible();
    // Health and the Cost ledger under Machinery, then the five pipelines, Notifications, Rollovers,
    // Analytics, Retention.
    await expect(within(nav).getByRole('list', { name: 'Machinery' })).toBeVisible();
    // Health, the Cost ledger, five pipelines, and eight cron families (four since B01-8i).
    await expect(within(nav).getAllByRole('button')).toHaveLength(15);
    await expect(within(nav).getByRole('button', { name: /^Notifications/ })).toHaveTextContent(
      'Convex',
    );
    await expect(within(nav).getByRole('button', { name: /^Rollovers/ })).toHaveTextContent(
      'Convex',
    );
    await expect(within(nav).getByRole('button', { name: /^Analytics/ })).toHaveTextContent(
      'Convex',
    );
    await expect(within(nav).getByRole('button', { name: /^Retention/ })).toHaveTextContent(
      'Convex',
    );
    const corpus = lane(canvasElement);
    await expect(corpus).toHaveTextContent('Local');
    const tail = must(
      [...corpus.querySelectorAll<HTMLElement>('*')].find((el) => el.textContent === 'stalled'),
    );
    await expect(getComputedStyle(tail).color).toEqual(
      sameColor(computedColor(tail, 'var(--bad)')),
    );
  },
};

export const StalledLight: Story = { globals: { surface: 'admin', mode: 'light' } };

export const FourUp: Story = { name: 'Four-up', parameters: { fourUp: true } };

export const Late: Story = {
  args: { tails: { corpus: { state: 'late', at: NOW } } },
  play: async ({ canvasElement }) => {
    await expect(lane(canvasElement)).toHaveTextContent('late');
  },
};

export const Running: Story = {
  args: { tails: { corpus: { state: 'running', at: NOW } } },
  play: async ({ canvasElement }) => {
    await expect(lane(canvasElement)).toHaveTextContent('running');
  },
};

export const Ok: Story = {
  args: { tails: { corpus: { state: 'ok', at: NOW - 2 * 60_000 } } },
  play: async ({ canvasElement }) => {
    await expect(lane(canvasElement)).toHaveTextContent('ok 2 min');
  },
};

/** Enrichment after Corpus, Local too, its own tail (B01-8d-2); no tail until its read answers. */
export const Enrichment: Story = {
  args: {
    tails: {
      corpus: { state: 'ok', at: NOW - 2 * 60_000 },
      enrichment: { state: 'failed', at: NOW },
    },
    selected: 'enrichment',
  },
  play: async ({ canvasElement }) => {
    const nav = within(canvasElement).getByRole('navigation', { name: 'Machinery' });
    const names = within(nav)
      .getAllByRole('button')
      .map((b) => b.textContent ?? '');
    await expect(names[0]).toMatch(/^Health/);
    await expect(names[1]).toMatch(/^Cost ledger/);
    await expect(names[3]).toMatch(/^Enrichment/);
    const enrichment = within(nav).getByRole('button', { name: /^Enrichment/ });
    await expect(enrichment).toHaveAttribute('aria-current', 'true');
    await expect(enrichment).toHaveTextContent('Local');
    await expect(enrichment).toHaveTextContent('failed');
  },
};

const aerialLane = (root: HTMLElement) =>
  within(root).getByRole('button', { name: /^Summer aerial/ });

/**
 * Summer aerial (B05-3) beside Imagery, Local (a build is orchestrated from the laptop): its newest
 * stage row's word by the same stall rule — running lit, late amber, stalled red.
 */
export const SummerAerialRunning: Story = {
  args: { tails: { aerial: { state: 'running', at: NOW } }, selected: 'aerial' },
  play: async ({ canvasElement }) => {
    const nav = within(canvasElement).getByRole('navigation', { name: 'Machinery' });
    const names = within(nav)
      .getAllByRole('button')
      .map((b) => b.textContent ?? '');
    const aerial = names.findIndex((t) => t.startsWith('Summer aerial'));
    await expect(aerial).toBe(names.findIndex((t) => t.startsWith('Imagery')) + 1);
    await expect(aerialLane(canvasElement)).toHaveAttribute('aria-current', 'true');
    await expect(aerialLane(canvasElement)).toHaveTextContent('Local');
    await expect(aerialLane(canvasElement)).toHaveTextContent('running');
  },
};

export const SummerAerialLate: Story = {
  args: { tails: { aerial: { state: 'late', at: NOW } }, selected: 'aerial' },
  play: async ({ canvasElement }) => {
    await expect(aerialLane(canvasElement)).toHaveTextContent('late');
  },
};
export const SummerAerialLateLight: Story = {
  ...SummerAerialLate,
  globals: { surface: 'admin', mode: 'light' },
};

export const SummerAerialStalled: Story = {
  args: { tails: { aerial: { state: 'stalled', at: NOW } }, selected: 'aerial' },
  play: async ({ canvasElement }) => {
    const tail = must(
      [...aerialLane(canvasElement).querySelectorAll<HTMLElement>('*')].find(
        (el) => el.textContent === 'stalled',
      ),
    );
    await expect(getComputedStyle(tail).color).toEqual(
      sameColor(computedColor(tail, 'var(--bad)')),
    );
  },
};
export const SummerAerialStalledLight: Story = {
  ...SummerAerialStalled,
  globals: { surface: 'admin', mode: 'light' },
};
/**
 * **A refused build** (D370): the lane says *refused*, red, as the build page says *Refused* and
 * Health does — never *failed* beside a page that says otherwise.
 */
export const SummerAerialRefused: Story = {
  args: { tails: { aerial: { state: 'refused', at: NOW - 6 * 60_000 } }, selected: 'aerial' },
  play: async ({ canvasElement }) => {
    await expect(aerialLane(canvasElement)).toHaveTextContent('refused');
    await expect(aerialLane(canvasElement)).not.toHaveTextContent('failed');
    const tail = must(
      [...aerialLane(canvasElement).querySelectorAll<HTMLElement>('*')].find(
        (el) => el.textContent === 'refused',
      ),
    );
    await expect(getComputedStyle(tail).color).toEqual(
      sameColor(computedColor(tail, 'var(--bad)')),
    );
  },
};
export const SummerAerialRefusedLight: Story = {
  ...SummerAerialRefused,
  globals: { surface: 'admin', mode: 'light' },
};
/**
 * **A build whose verify's checks failed** (D370): the lane says *checks failed*, red, as the build
 * page says *Checks failed* and Health does — never a bare *failed*, which is a verify that crashed.
 */
export const SummerAerialChecksFailed: Story = {
  args: { tails: { aerial: { state: 'checksFailed', at: NOW - 6 * 60_000 } }, selected: 'aerial' },
  play: async ({ canvasElement }) => {
    await expect(aerialLane(canvasElement)).toHaveTextContent('checks failed');
    const tail = must(
      [...aerialLane(canvasElement).querySelectorAll<HTMLElement>('*')].find(
        (el) => el.textContent === 'checks failed',
      ),
    );
    await expect(getComputedStyle(tail).color).toEqual(
      sameColor(computedColor(tail, 'var(--bad)')),
    );
    // The lane's tail fits beside its name: one line, not clipped.
    await expect(tail.scrollWidth).toBeLessThanOrEqual(tail.clientWidth + 1);
  },
};
export const SummerAerialChecksFailedLight: Story = {
  ...SummerAerialChecksFailed,
  globals: { surface: 'admin', mode: 'light' },
};

export const SummerAerialFourUp: Story = {
  name: 'Summer aerial stalled · four-up',
  args: { tails: { aerial: { state: 'stalled', at: NOW } }, selected: 'aerial' },
  parameters: { fourUp: true },
};

/**
 * **A long tail gives way by its tag** (the integration's find): *Summer aerial*, its *Local* tag and
 * *ok 20 min* don't fit the sidebar's width together, and the name was cut to *Summer a…*. Now the
 * tag drops out of sight first and the count stays whole, so every lane's name is whole here, every
 * count still at the column's edge.
 */
export const SummerAerialLongTail: Story = {
  name: 'Summer aerial · a long tail',
  args: {
    tails: {
      corpus: { state: 'ok', at: NOW - 20 * 60_000 },
      enrichment: { state: 'ok', at: NOW - 20 * 60_000 },
      aerial: { state: 'ok', at: NOW - 20 * 60_000 },
    },
    selected: 'aerial',
  },
  play: async ({ canvasElement }) => {
    const nav = within(canvasElement).getByRole('navigation', { name: 'Machinery' });
    for (const lane of nav.querySelectorAll<HTMLElement>('[data-slot="lane"]')) {
      const label = must(lane.querySelector<HTMLElement>('[data-slot="lane-label"]'));
      // Never cut: its box holds its text whole.
      await expect(label.scrollWidth, label.textContent ?? '').toBeLessThanOrEqual(
        label.clientWidth,
      );
      const count = lane.querySelector<HTMLElement>('[data-slot="lane-count"]');
      if (count === null) continue;
      const row = lane.getBoundingClientRect();
      const box = count.getBoundingClientRect();
      // The count sits on the row's line, whole, at its end.
      await expect(box.top).toBeGreaterThanOrEqual(row.top - 0.5);
      await expect(box.bottom).toBeLessThanOrEqual(row.bottom + 0.5);
      await expect(count.scrollWidth).toBeLessThanOrEqual(count.clientWidth);
    }
    const aerial = aerialLane(canvasElement);
    await expect(must(aerial.querySelector('[data-slot="lane-label"]')).textContent).toBe(
      'Summer aerial',
    );
    await expect(aerial).toHaveTextContent('ok 20 min');
    // Its tag gave way: wrapped under the row's one line, clipped from sight.
    const tag = must(aerial.querySelector<HTMLElement>('[data-slot="lane-tag"]'));
    await expect(tag.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      aerial.getBoundingClientRect().bottom - 0.5,
    );
    // A shorter name keeps its tag beside its count, as before.
    const corpusTag = must(
      lane(canvasElement).querySelector<HTMLElement>('[data-slot="lane-tag"]'),
    );
    await expect(corpusTag.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      lane(canvasElement).getBoundingClientRect().bottom + 0.5,
    );
  },
};
export const SummerAerialLongTailLight: Story = {
  ...SummerAerialLongTail,
  name: 'Summer aerial · a long tail · light',
  globals: { surface: 'admin', mode: 'light' },
};

/** The Cost ledger under Health (B01-8f-2), its tail the words the frame hands it; none until then. */
export const CostLedger: Story = {
  args: { tails: { ledger: { word: '$75.80', tone: 'default' } }, selected: 'ledger' },
  play: async ({ canvasElement }) => {
    const nav = within(canvasElement).getByRole('navigation', { name: 'Machinery' });
    const ledger = within(nav).getByRole('button', { name: /^Cost ledger/ });
    await expect(ledger).toHaveAttribute('aria-current', 'true');
    await expect(ledger).toHaveTextContent('$75.80');
  },
};

export const NeverRun: Story = {
  args: { tails: { corpus: { state: 'never', at: null } } },
  play: async ({ canvasElement }) => {
    await expect(lane(canvasElement)).toHaveTextContent('not run');
  },
};

/** Before the read lands (or after it failed): the lane, and no tail — never a guess. */
export const NoTail: Story = {
  args: { tails: {} },
  play: async ({ canvasElement }) => {
    await expect(lane(canvasElement).textContent).toBe('CorpusLocal');
    await expect(imageryLane(canvasElement).textContent).toBe('ImageryConvex');
  },
};

const imageryLane = (root: HTMLElement) => within(root).getByRole('button', { name: /^Imagery/ });

const HOUR = 3_600_000;
/** An imagery cron as the lane reads it: its schedule, its heartbeat, its last run. */
const cron = (
  every: number,
  hb: { lastTickAt?: number; lastOutcome?: 'ok' | 'worked' | 'failed' | 'killed' },
  lastRun: { startedAt: number; outcome: string } | null = null,
) => ({ schedule: { every }, inputs: hb, lastRun });

/** Imagery waiting, the line not crossed: *not started*, quiet. */
export const ImageryNotStarted: Story = {
  args: { tails: { imagery: { state: 'notStarted', ready: false } }, selected: 'imagery' },
  play: async ({ canvasElement }) => {
    const lane = imageryLane(canvasElement);
    await expect(lane).toHaveTextContent('Convex');
    await expect(lane).toHaveTextContent('not started');
    await expect(lane).toHaveAttribute('aria-current', 'true');
  },
};

/** The line crossed: *not started* in amber — a start waits on a person. */
export const ImageryReady: Story = {
  args: { tails: { imagery: { state: 'notStarted', ready: true } }, selected: 'imagery' },
  play: async ({ canvasElement }) => {
    const tail = must(
      [...imageryLane(canvasElement).querySelectorAll<HTMLElement>('*')].find(
        (el) => el.textContent === 'not started',
      ),
    );
    await expect(getComputedStyle(tail).color).toEqual(
      sameColor(computedColor(tail, 'var(--warn)')),
    );
  },
};

export const ImageryPaused: Story = {
  args: { tails: { imagery: { state: 'paused' } }, selected: 'imagery' },
  play: async ({ canvasElement }) => {
    await expect(imageryLane(canvasElement)).toHaveTextContent('paused');
  },
};

/** Running, its three crons on time: *ok* and the newest tick's age. */
export const ImageryOk: Story = {
  args: {
    tails: {
      imagery: {
        state: 'running',
        crons: [
          cron(6 * HOUR, { lastTickAt: NOW - 2 * HOUR, lastOutcome: 'ok' }),
          cron(3 * 60_000, { lastTickAt: NOW - 2 * 60_000, lastOutcome: 'ok' }),
          cron(10 * 60_000, { lastTickAt: NOW - 5 * 60_000, lastOutcome: 'ok' }),
        ],
        health: null,
      },
    },
    selected: 'imagery',
  },
  play: async ({ canvasElement }) => {
    await expect(imageryLane(canvasElement)).toHaveTextContent('ok 2 min');
  },
};

/** Running on time, but the server's verdict saw a failure the lane's crons don't show: it stands. */
export const ImageryServerVerdict: Story = {
  args: {
    tails: {
      imagery: {
        state: 'running',
        crons: [
          cron(6 * HOUR, { lastTickAt: NOW - 2 * HOUR, lastOutcome: 'ok' }),
          cron(3 * 60_000, { lastTickAt: NOW - 2 * 60_000, lastOutcome: 'ok' }),
          cron(10 * 60_000, { lastTickAt: NOW - 5 * 60_000, lastOutcome: 'ok' }),
        ],
        health: healthVerdict('retrying'),
      },
    },
    selected: 'imagery',
  },
  play: async ({ canvasElement }) => {
    await expect(imageryLane(canvasElement)).toHaveTextContent('retrying');
  },
};

/** Running, the pump quiet past ten periods: the worst of the three, *stalled* in red. */
export const ImageryStalled: Story = {
  args: {
    tails: {
      imagery: {
        state: 'running',
        crons: [
          cron(6 * HOUR, { lastTickAt: NOW - 2 * HOUR, lastOutcome: 'ok' }),
          cron(3 * 60_000, { lastTickAt: NOW - 40 * 60_000, lastOutcome: 'ok' }),
          cron(10 * 60_000, { lastTickAt: NOW - 5 * 60_000, lastOutcome: 'ok' }),
        ],
        health: null,
      },
    },
    selected: 'imagery',
  },
  play: async ({ canvasElement }) => {
    await expect(imageryLane(canvasElement)).toHaveTextContent('stalled');
  },
};

/** No cron has a recorded tick yet: *not recorded yet* (Ma28). */
export const ImageryNotRecorded: Story = {
  args: {
    tails: {
      imagery: {
        state: 'running',
        crons: [cron(6 * HOUR, {}), cron(3 * 60_000, {})],
        health: null,
      },
    },
    selected: 'imagery',
  },
  play: async ({ canvasElement }) => {
    await expect(imageryLane(canvasElement)).toHaveTextContent('not recorded yet');
  },
};

const weatherLane = (root: HTMLElement) => within(root).getByRole('button', { name: /^Weather/ });

/** Weather on a normal day: *ok* and the newest tick's age. */
export const WeatherOk: Story = {
  args: {
    tails: { weather: weatherLaneTailFromPage(NORMAL_PAGE) },
    selected: 'weather',
    now: WEATHER_NOW,
  },
  play: async ({ canvasElement }) => {
    await expect(weatherLane(canvasElement)).toHaveTextContent('Convex');
    await expect(weatherLane(canvasElement)).toHaveTextContent('ok 11 min');
  },
};

/** A chain gone quiet reads late, amber. */
export const WeatherQuiet: Story = {
  args: {
    tails: { weather: weatherLaneTailFromPage(QUIET_PAGE) },
    selected: 'weather',
    now: WEATHER_NOW,
  },
  play: async ({ canvasElement }) => {
    await expect(weatherLane(canvasElement)).toHaveTextContent('late');
  },
};

/** A chain that stopped is a run cut off: retrying, amber (the one state rule, Ma93). */
export const WeatherCutOff: Story = {
  args: {
    tails: { weather: weatherLaneTailFromPage(STOPPED_PAGE) },
    selected: 'weather',
    now: WEATHER_NOW,
  },
  play: async ({ canvasElement }) => {
    await expect(weatherLane(canvasElement)).toHaveTextContent('retrying');
  },
};

/** Parked work the server counted (its `health`) reads parked, red, though every cron ticked on time. */
export const WeatherParked: Story = {
  args: {
    tails: {
      weather: { ...weatherLaneTailFromPage(NORMAL_PAGE), health: healthVerdict('parked') },
    },
    selected: 'weather',
    now: WEATHER_NOW,
  },
  play: async ({ canvasElement }) => {
    await expect(weatherLane(canvasElement)).toHaveTextContent('parked');
  },
};

/** The archive's season shut: *off season*, quiet, never amber. */
export const WeatherOffSeason: Story = {
  args: {
    tails: { weather: weatherLaneTailFromPage(SHUT_PAGE) },
    selected: 'weather',
    now: WEATHER_NOW,
  },
  play: async ({ canvasElement }) => {
    await expect(weatherLane(canvasElement)).toHaveTextContent('off season');
  },
};

// ── The Health lane (B01-8e-2) ────────────────────────────────────────────────────────────────

const healthLane = (root: HTMLElement) => within(root).getByRole('button', { name: /^Health/ });
/** The Health lane's count element and its ink. */
const healthCount = (root: HTMLElement) =>
  must(healthLane(root).querySelector<HTMLElement>('[data-slot="lane-count"]'));

/** Three need a hand: the figure in red, the rail badge's number (board 6.0's lane). */
export const HealthNeedsAHand: Story = {
  args: { tails: { health: { needsHand: 3, retrying: 2 } }, selected: 'health' },
  play: async ({ canvasElement }) => {
    const count = healthCount(canvasElement);
    await expect(count).toHaveTextContent(/^3$/);
    await expect(getComputedStyle(count).color).toEqual(
      sameColor(computedColor(count, 'var(--bad)')),
    );
    await expect(healthLane(canvasElement)).toHaveAttribute('aria-current', 'true');
  },
};
export const HealthNeedsAHandLight: Story = {
  ...HealthNeedsAHand,
  globals: { surface: 'admin', mode: 'light' },
};

/** None needs a hand, two retrying on their own: the figure in amber. */
export const HealthRetrying: Story = {
  args: { tails: { health: { needsHand: 0, retrying: 2 } }, selected: 'health' },
  play: async ({ canvasElement }) => {
    const count = healthCount(canvasElement);
    await expect(count).toHaveTextContent(/^2$/);
    await expect(getComputedStyle(count).color).toEqual(
      sameColor(computedColor(count, 'var(--warn)')),
    );
  },
};
export const HealthRetryingLight: Story = {
  ...HealthRetrying,
  globals: { surface: 'admin', mode: 'light' },
};

/** Nothing red or amber: a quiet *ok*, never a 0. */
export const HealthQuiet: Story = {
  args: { tails: { health: { needsHand: 0, retrying: 0 } }, selected: 'corpus' },
  play: async ({ canvasElement }) => {
    await expect(healthCount(canvasElement)).toHaveTextContent(/^ok$/);
    await expect(healthCount(canvasElement)).toHaveAttribute('data-tone', 'default');
  },
};
export const HealthQuietLight: Story = {
  ...HealthQuiet,
  globals: { surface: 'admin', mode: 'light' },
};

/** The summary not read (loading, failed, or withheld from the viewer): the lane, and no count. */
export const HealthWithheld: Story = {
  args: { tails: { corpus: { state: 'ok', at: NOW - 2 * 60_000 } }, selected: 'corpus' },
  play: async ({ canvasElement }) => {
    await expect(healthLane(canvasElement).textContent).toBe('Health');
  },
};
export const HealthWithheldLight: Story = {
  ...HealthWithheld,
  globals: { surface: 'admin', mode: 'light' },
};
