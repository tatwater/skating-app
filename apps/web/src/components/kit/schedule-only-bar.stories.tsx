import type { Meta, StoryObj } from '@storybook/react-vite';
import { type ReactNode, type RefObject, useRef } from 'react';
import { expect, within } from 'storybook/test';

import { cn } from '@/lib/utils';
import { ScheduleOnlyBar } from './schedule-only-bar';
import { must } from './storyKit';

/**
 * A cron nobody runs by hand: one plain line where *Run now* would float — Weather's walk and watch,
 * every Retention cron. Words, not a control: no button, no key, no Tab stop.
 */
const meta = {
  title: 'Kit/ScheduleOnlyBar',
  component: ScheduleOnlyBar,
  globals: { surface: 'admin', mode: 'dark' },
  args: {
    label: 'This sweep',
    text: 'Runs on schedule only · It deletes photos nobody attached, for good. It runs every night, so nothing waits more than a day.',
  },
} satisfies Meta<typeof ScheduleOnlyBar>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A detail pane at the board's width, its scroller under the bar. */
function Pane({
  bar,
  width = 'w-[53rem]',
}: {
  bar: (pane: RefObject<HTMLElement | null>) => ReactNode;
  width?: string;
}) {
  const pane = useRef<HTMLElement>(null);
  return (
    <section
      ref={pane}
      data-pane=""
      tabIndex={-1}
      aria-label="The cron"
      className={cn(
        'relative h-[12rem] shrink-0 overflow-hidden border border-solid border-line bg-bg',
        width,
      )}
    >
      <div className="p-gutter pb-(--space-20) text-row text-fg2">Sweep orphan photos</div>
      {bar(pane)}
    </section>
  );
}

const lineOf = (root: HTMLElement) =>
  must(root.querySelector<HTMLElement>('[data-slot="schedule-only"]'));

/** At the board's width: the kicker, then the line, and nothing to press. */
export const Wide: Story = {
  render: (args) => <Pane bar={() => <ScheduleOnlyBar {...args} />} />,
  play: async ({ canvasElement }) => {
    const bar = within(canvasElement).getByRole('toolbar', { name: 'This sweep' });
    await expect(lineOf(canvasElement)).toHaveTextContent(/^Runs on schedule only · It deletes/);
    await expect(lineOf(canvasElement)).toBeVisible();
    await expect(within(bar).queryByRole('button')).toBeNull();
  },
};

/** At 360 px: the line wraps under its kicker, inside the pane; nothing runs sideways. */
export const Phone: Story = {
  render: (args) => <Pane width="w-[360px]" bar={() => <ScheduleOnlyBar {...args} />} />,
  play: async ({ canvasElement }) => {
    const pane = must(canvasElement.querySelector<HTMLElement>('[data-pane]'));
    await expect(pane.scrollWidth).toBeLessThanOrEqual(pane.clientWidth);
    const p = pane.getBoundingClientRect();
    const r = lineOf(canvasElement).getBoundingClientRect();
    await expect(r.left).toBeGreaterThanOrEqual(p.left);
    await expect(r.right).toBeLessThanOrEqual(p.right);
  },
};

/** A reason the server didn't give: the words alone. */
export const NoReason: Story = {
  args: { label: 'This cron', text: 'Runs on schedule only' },
  render: (args) => <Pane bar={() => <ScheduleOnlyBar {...args} />} />,
};

/** In all four maps. */
export const FourUp: Story = { ...Wide, play: undefined, parameters: { fourUp: true } };
