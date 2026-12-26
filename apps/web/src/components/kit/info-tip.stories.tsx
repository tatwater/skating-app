import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCircleInfo } from '@fortawesome/sharp-light-svg-icons';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { Button } from './button';
import { InfoTip } from './info-tip';
import { must, phoneScreen, realPointer } from './storyKit';

const meta = {
  title: 'Kit/InfoTip',
  component: InfoTip,
  tags: ['autodocs'],
  globals: { surface: 'skater', mode: 'light' },
  args: { content: 'Reports from the last 3 days, weighted to the newest.', children: '3 reports' },
  // Room above the trigger for the plate.
  decorators: [(Story) => <div className="p-[1rem] pt-[10rem]">{Story()}</div>],
} satisfies Meta<typeof InfoTip>;

export default meta;
type Story = StoryObj<typeof meta>;

const hint = () => document.querySelector<HTMLElement>('[data-slot="tooltip-content"]');
const plate = () => document.querySelector<HTMLElement>('[data-slot="info-tip-content"]');

/** Under a mouse it's the Tooltip: there while you're over it, gone when you leave. */
export const Hover: Story = {
  tags: ['!dev'],
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: '3 reports' });
    await realPointer().hover(trigger);
    await waitFor(() => expect(must(hint())).toHaveTextContent(/Reports from the last 3 days/));
    await expect(plate()).toBeNull();
    await realPointer().park();
    await waitFor(() => expect(hint()).toBeNull());
  },
};

/**
 * From the keyboard: focus shows the words, Enter pins them, Esc puts them away and hands focus
 * back without saying them a second time.
 */
export const Keyboard: Story = {
  args: { variant: 'text' },
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: '3 reports' });
    await userEvent.tab();
    await expect(trigger).toHaveFocus();
    await waitFor(() => expect(hint()).not.toBeNull());
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(must(plate())).toHaveAccessibleName('3 reports'));
    // One plate at a time.
    await waitFor(() => expect(hint()).toBeNull());
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(plate()).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
    await expect(hint()).toBeNull();
  },
};

/** Under a finger there's no hover, so a tap opens the same plate, and a tap elsewhere closes it. */
export const Tap: Story = {
  tags: ['!dev'],
  play: async ({ canvasElement }) => {
    await phoneScreen(320, 568);
    const trigger = within(canvasElement).getByRole('button', { name: '3 reports' });
    await userEvent.pointer([
      { keys: '[TouchA>]', target: trigger },
      { keys: '[/TouchA]', target: trigger },
    ]);
    const open = await waitFor(() => must(plate()));
    await expect(open).toHaveTextContent(/weighted to the newest/);
    await expect(hint()).toBeNull();
    await waitFor(() => {
      const box = must(plate()).getBoundingClientRect();
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(320);
    });
    await userEvent.click(document.body);
    await waitFor(() => expect(plate()).toBeNull());
  },
};

/** An icon alone takes a `label`; a kit Button passed whole is the trigger, not wrapped in another. */
export const Triggers: Story = {
  render: () => (
    <div className="flex items-center gap-(--space-6)">
      <InfoTip label="About drive time" content="Measured from your home, one way.">
        <FontAwesomeIcon icon={faCircleInfo} className="h-3.5 text-fg2" />
      </InfoTip>
      <InfoTip title="Confidence" content="How recent and how many the reports are.">
        <Button size="sm">Confidence</Button>
      </InfoTip>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const buttons = within(canvasElement).getAllByRole('button');
    await expect(buttons.map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual([
      'About drive time',
      'Confidence',
    ]);
    await expect(canvasElement.querySelector('button button')).toBeNull();
    await userEvent.click(must(buttons[1]));
    await waitFor(() =>
      expect(must(plate())).toHaveTextContent('ConfidenceHow recent and how many the reports are.'),
    );
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(plate()).toBeNull());
  },
};
