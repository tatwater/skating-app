import { EXPENSIVE_RUN_REFUSAL } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { FILL_HISTORY, FillHistoryPressView } from './FillHistoryPress';

/**
 * Seasons' *Fill history* (the page's *Every season, replayed* action), on the old page's look: for
 * an admin who holds expensive runs, the press; for one who doesn't (D426), the press drawn disabled
 * but focusable, its tooltip and its description saying what it needs and where it is given.
 */
const meta = {
  title: 'Admin/Seasons/Fill history',
  component: FillHistoryPressView,
  globals: { surface: 'skater', mode: 'dark' },
  args: { busy: false, onPress: fn(), canRun: true },
  decorators: [
    (Story) => (
      <div className="flex justify-end p-6">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof FillHistoryPressView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Pressable: Story = {
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: FILL_HISTORY }));
    await expect(args.onPress).toHaveBeenCalledTimes(1);
  },
};

export const Locked: Story = {
  args: { canRun: false },
  play: async ({ canvasElement, args }) => {
    const press = within(canvasElement).getByRole('button', { name: FILL_HISTORY });
    await expect(press).toHaveAttribute('aria-disabled', 'true');
    await expect(press).toHaveAccessibleDescription(EXPENSIVE_RUN_REFUSAL);
    press.focus();
    await expect(press).toHaveFocus();
    await waitFor(() =>
      expect(document.body.querySelector('[data-slot="tooltip-body"]')).toHaveTextContent(
        EXPENSIVE_RUN_REFUSAL,
      ),
    );
    await userEvent.click(press);
    await expect(args.onPress).not.toHaveBeenCalled();
  },
};
export const LockedLight: Story = { ...Locked, globals: { surface: 'skater', mode: 'light' } };
