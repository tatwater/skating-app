import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor } from 'storybook/test';
import { ThemePair } from '../../../.storybook/theme';
import { computedColor, sameColor } from './measure';
import { RunBar, type RunBarState } from './run-bar';
import { must } from './storyKit';

/**
 * The run bar — dark and light, each state on a row of its own under the words a page would put
 * beside it: at rest, never measured, live and filling, live with no count, stopped part way, and
 * the same two in trouble.
 */

const meta = {
  title: 'Kit/RunBar',
  component: RunBar,
  tags: ['autodocs'],
  parameters: { layout: 'fullscreen' },
  globals: { surface: 'admin' },
  args: { bar: { kind: 'full' } },
} satisfies Meta<typeof RunBar>;

export default meta;
type Story = StoryObj<typeof meta>;

const STATES: readonly {
  key: string;
  words: string;
  bar: RunBarState;
  warn?: boolean;
  /** The fill's share of the bar, when there is one. */
  share?: number;
}[] = [
  { key: 'full', words: 'Expected · about 66 minutes', bar: { kind: 'full' }, share: 1 },
  { key: 'none', words: 'Expected · not measured yet', bar: { kind: 'none' } },
  {
    key: 'live',
    words: 'Running · page 2,814 of 8,338',
    bar: { kind: 'live', fill: 0.3375 },
    share: 0.3375,
  },
  {
    key: 'computing',
    words: 'Running · getting ready',
    bar: { kind: 'live', fill: null },
    share: 1,
  },
  {
    key: 'part',
    words: 'Stopped · page 4,100 of 8,338',
    bar: { kind: 'part', fill: 0.4917 },
    share: 0.4917,
  },
  {
    key: 'part-warn',
    words: 'Stopped · page 4,100 of 8,338',
    bar: { kind: 'part', fill: 0.4917 },
    warn: true,
    share: 0.4917,
  },
  {
    key: 'live-warn',
    words: 'Running late · page 7,900 of 8,338',
    bar: { kind: 'live', fill: 0.9475 },
    warn: true,
    share: 0.9475,
  },
];

/** A job row's bar cell on a wide page, and a phone's whole width. */
const WIDTHS = [
  { key: 'wide', px: 448 },
  { key: 'narrow', px: 328 },
] as const;

const quads = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('[data-theme-scope]')];

export const States: Story = {
  render: () => (
    <ThemePair surface="admin" columns="lg" heading>
      {() => (
        <div className="flex flex-col gap-(--space-8)">
          {WIDTHS.map((w) => (
            <div
              key={w.key}
              data-width={w.key}
              className="flex flex-col gap-(--space-5)"
              style={{ width: w.px, maxWidth: '100%' }}
            >
              {STATES.map((s) => (
                <div key={s.key} data-state={s.key} className="flex flex-col gap-(--space-2)">
                  <span className="font-(family-name:--family-mono) text-mono-sm text-fg2">
                    {s.words}
                  </span>
                  <RunBar bar={s.bar} {...(s.warn !== undefined && { warn: s.warn })} />
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </ThemePair>
  ),
  play: async ({ canvasElement }) => {
    await expect(quads(canvasElement)).toHaveLength(2);
    for (const q of quads(canvasElement)) {
      for (const [w, s] of WIDTHS.flatMap((w) => STATES.map((s) => [w, s] as const))) {
        const row = must(
          q.querySelector<HTMLElement>(`[data-width="${w.key}"] [data-state="${s.key}"]`),
        );
        const bar = must(row.querySelector<HTMLElement>('[data-slot="run-bar"]'));
        const fill = row.querySelector<HTMLElement>('[data-slot="run-bar-fill"]');
        if (s.share === undefined) {
          await expect(fill).toBeNull();
          continue;
        }
        const share = s.share;
        // The fill reads its share in one retry, once laid out.
        await waitFor(() =>
          expect(
            must(fill).getBoundingClientRect().width / bar.getBoundingClientRect().width,
          ).toBeCloseTo(share, 2),
        );
      }
      const warn = must(
        q.querySelector<HTMLElement>('[data-state="part-warn"] [data-slot="run-bar-fill"]'),
      );
      await expect(getComputedStyle(warn).backgroundColor).toEqual(
        sameColor(computedColor(q, 'var(--warn)')),
      );
      // The live tick sits on the fill's edge.
      const live = must(q.querySelector<HTMLElement>('[data-state="live"]'));
      await waitFor(() => {
        const fill = must(live.querySelector('[data-slot="run-bar-fill"]')).getBoundingClientRect();
        const edge = must(live.querySelector('[data-slot="run-bar-edge"]')).getBoundingClientRect();
        expect(Math.abs(edge.left - fill.right)).toBeLessThanOrEqual(1);
      });
    }
  },
};
