import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent } from 'storybook/test';

import { must } from '@/components/kit/storyKit';

import { ScheduleOnlyPill } from './ScheduleOnlyPill';

/**
 * A kit candidate (proposed, not promoted): where a press would float at a pane's foot, a cron that
 * can't be pressed says *Runs on schedule only* and why, in plain words a tap needn't open. Nothing in
 * it is a control.
 */
const meta = {
  title: 'Admin/Machinery/Family scaffold/Schedule-only pill',
  component: ScheduleOnlyPill,
  globals: { surface: 'admin', mode: 'dark' },
  args: {
    kicker: 'This cron',
    label: 'Runs on schedule only',
    reason: 'It deletes for good, so it only runs on its schedule — never more than a day away.',
  },
  decorators: [
    (Story) => (
      <div className="relative h-[12rem] w-[45rem] max-w-full border border-solid border-line">
        <button type="button" data-slot="before">
          Before
        </button>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ScheduleOnlyPill>;

export default meta;
type Story = StoryObj<typeof meta>;

const pill = (root: ParentNode) =>
  must(root.querySelector<HTMLElement>('[data-slot="schedule-only"]'));

/** At a pane's foot: its kicker names the group, its reason is on show, no Tab stop. */
export const AtTheFoot: Story = {
  play: async ({ canvasElement, args }) => {
    const p = pill(canvasElement);
    await expect(p).toHaveAttribute('role', 'group');
    await expect(p).toHaveAccessibleName(args.kicker);
    await expect(must(p.querySelector('[data-slot="schedule-only-reason"]'))).toBeVisible();
    await expect(
      getComputedStyle(must(p.querySelector('[data-slot="schedule-only-label"]'))).borderTopStyle,
    ).toBe('dashed');
    // Floats clear of the foot.
    const frame = must(p.parentElement).getBoundingClientRect();
    await expect(frame.bottom - p.getBoundingClientRect().bottom).toBeGreaterThan(4);
    // Nothing to focus: Tab passes it by.
    must(canvasElement.querySelector<HTMLElement>('[data-slot="before"]')).focus();
    await userEvent.tab();
    await expect(p.contains(document.activeElement)).toBe(false);
  },
};
export const AtTheFootLight: Story = { globals: { surface: 'admin', mode: 'light' } };
export const AtTheFootFourUp: Story = {
  name: 'At the foot · four-up',
  parameters: { fourUp: true },
};

/** On a phone's pane the reason wraps under the label, never sideways. */
export const Narrow: Story = {
  decorators: [
    (Story) => (
      <div className="relative h-[14rem] w-[22.5rem] border border-solid border-line">
        <Story />
      </div>
    ),
  ],
  play: async ({ canvasElement }) => {
    const p = pill(canvasElement);
    await expect(p.scrollWidth).toBeLessThanOrEqual(p.clientWidth + 1);
    const frame = must(p.parentElement).getBoundingClientRect();
    await expect(p.getBoundingClientRect().right).toBeLessThanOrEqual(frame.right);
  },
};
