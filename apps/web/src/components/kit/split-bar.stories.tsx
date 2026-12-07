import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor } from 'storybook/test';
import { ThemePair } from '../../../.storybook/theme';
import { computedColor, sameColor } from './measure';
import { SplitBar, type SplitPart } from './split-bar';
import { must } from './storyKit';

/**
 * The split bar and its key — dark and light, at a page's width and a phone's. A walk over the
 * season's lakes: what kept each one, the few it couldn't decide (amber), and the rest, hatched and
 * keyed at the far end.
 */

const WALK: SplitPart[] = [
  { key: 'use', label: 'Kept by use since 1 Nov', value: 2_211 },
  { key: 'boost', label: 'A boost', value: 186 },
  { key: 'putIn', label: 'A put-in', value: 340 },
  { key: 'failed', label: 'Couldn’t decide', value: 4, tone: 'warn' },
  {
    key: 'rest',
    label: 'Goes dormant',
    value: 21_056,
    tone: 'hatched',
    trailing: true,
    sub: '12 from an earlier try',
  },
];

const meta = {
  title: 'Kit/SplitBar',
  component: SplitBar,
  tags: ['autodocs'],
  parameters: { layout: 'fullscreen' },
  globals: { surface: 'admin' },
  args: { label: 'What kept each lake, and what goes dormant', parts: WALK },
} satisfies Meta<typeof SplitBar>;

export default meta;
type Story = StoryObj<typeof meta>;

const WIDTHS = [
  { key: 'wide', px: 720 },
  { key: 'narrow', px: 328 },
] as const;

const quads = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('[data-theme-scope]')];

const pair = (args: Parameters<typeof SplitBar>[0]) => (
  <ThemePair surface="admin" columns="lg" heading>
    {() => (
      <div className="flex flex-col gap-(--space-8)">
        {WIDTHS.map((w) => (
          <div key={w.key} data-width={w.key} style={{ width: w.px, maxWidth: '100%' }}>
            <SplitBar {...args} />
          </div>
        ))}
      </div>
    )}
  </ThemePair>
);

/** Each segment's width is its share of the whole, less the 2 px gaps, past its 3 px floor. */
async function expectShares(box: HTMLElement, parts: readonly SplitPart[]) {
  const drawn = parts.filter((p) => p.value > 0);
  const sum = drawn.reduce((s, p) => s + p.value, 0);
  const segs = [...box.querySelectorAll<HTMLElement>('[data-slot="split-part"]')];
  await expect(segs).toHaveLength(drawn.length);
  // One retry reads the whole layout at once, never a node held across an await.
  await waitFor(() => {
    const bar = must(segs[0]?.parentElement).getBoundingClientRect().width;
    const room = bar - 2 * (drawn.length - 1);
    const floored = drawn.filter((p) => (room * p.value) / sum < 3);
    const free = room - 3 * floored.length;
    const freeSum = sum - floored.reduce((s, p) => s + p.value, 0);
    drawn.forEach((p, i) => {
      const w = must(segs[i]).getBoundingClientRect().width;
      const want = floored.includes(p) ? 3 : (free * p.value) / freeSum;
      expect(Math.abs(w - want)).toBeLessThanOrEqual(1);
    });
  });
}

/** The walk: five parts, one amber, the dormant hatched and keyed at the far end on a wide page. */
export const Walk: Story = {
  render: (args) => pair(args),
  play: async ({ canvasElement }) => {
    await expect(quads(canvasElement)).toHaveLength(2);
    for (const q of quads(canvasElement)) {
      for (const w of WIDTHS) {
        const box = must(q.querySelector<HTMLElement>(`[data-width="${w.key}"]`));
        await expectShares(box, WALK);
        await expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth);
      }
      const failed = must(
        q.querySelector<HTMLElement>('[data-slot="split-key"][data-key="failed"] dt'),
      );
      await expect(getComputedStyle(failed).color).toEqual(
        sameColor(computedColor(q, 'var(--warn)')),
      );
      // Wide: the dormant key ends flush with the bar's right edge.
      const wide = must(q.querySelector<HTMLElement>('[data-width="wide"]'));
      const restKey = must(
        wide.querySelector<HTMLElement>('[data-slot="split-key"][data-key="rest"]'),
      );
      await waitFor(() =>
        expect(
          Math.abs(restKey.getBoundingClientRect().right - wide.getBoundingClientRect().right),
        ).toBeLessThanOrEqual(1),
      );
    }
  },
};

/** One lake among thousands still shows (its 3 px floor); a part of 0 draws nothing but is keyed. */
const EDGES: SplitPart[] = [
  { key: 'use', label: 'Kept by use', value: 1 },
  { key: 'boost', label: 'A boost', value: 0 },
  { key: 'rest', label: 'Goes dormant', value: 23_611, tone: 'hatched', trailing: true },
];

export const EdgeCounts: Story = {
  args: { parts: EDGES },
  render: (args) => pair(args),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      for (const w of WIDTHS) {
        const box = must(q.querySelector<HTMLElement>(`[data-width="${w.key}"]`));
        await expectShares(box, EDGES);
        await expect(box.querySelectorAll('[data-slot="split-key"]')).toHaveLength(3);
      }
    }
  },
};

/** Nothing counted yet: an empty bar, never a full one, and every part keyed with its 0. */
export const AllZero: Story = {
  args: {
    parts: [
      { key: 'use', label: 'Kept by use', value: 0 },
      { key: 'rest', label: 'Goes dormant', value: 0, tone: 'hatched', trailing: true },
    ],
  },
  render: (args) => pair(args),
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll('[data-slot="split-part"]')).toHaveLength(0);
    await expect(canvasElement.querySelectorAll('[data-slot="split-key"]')).toHaveLength(8);
  },
};

/** Long labels wrap the key onto more lines at a phone's width; nothing runs out sideways. */
export const LongLabels: Story = {
  args: {
    parts: [
      { key: 'a', label: 'Kept by use in the window since the first of November', value: 812 },
      { key: 'b', label: 'Kept by a boost somebody asked for', value: 96 },
      { key: 'c', label: 'Kept only because a put-in is on record', value: 41 },
      {
        key: 'd',
        label: 'Goes dormant until someone uses it again',
        value: 3_420,
        tone: 'hatched',
      },
    ],
  },
  render: (args) => pair(args),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const box = must(q.querySelector<HTMLElement>('[data-width="narrow"]'));
      await waitFor(() => expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth));
    }
  },
};
