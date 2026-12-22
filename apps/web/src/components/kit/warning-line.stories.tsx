import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';

import { FourUp } from '../../../.storybook/theme';
import { computedColor, sameColor } from './measure';
import { WarningLine, WarningLineAction } from './warning-line';

const meta = {
  title: 'Kit/Warning line',
  component: WarningLine,
  tags: ['autodocs'],
  args: {
    lead: 'Thin ice reported: 1.5″.',
    children: 'You can break through without warning.',
    action: <WarningLineAction>Why it matters</WarningLineAction>,
  },
  parameters: {
    docs: {
      description: {
        component:
          'A danger named in a few words, above what it is about: amber on its wash, the lead bold, one button for the rest. It is part of the page, never an alert, and nothing dismisses it. For something that waits on a person, use a **Note**.',
      },
    },
  },
} satisfies Meta<typeof WarningLine>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One line where there is room for one. */
export const Default: Story = {
  decorators: [(Story) => <div className="w-[40rem] max-w-full">{Story()}</div>],
  play: async ({ canvasElement }) => {
    const note = within(canvasElement).getByRole('note');
    const s = getComputedStyle(note);
    await expect(s.borderLeftWidth).toBe('2px');
    await expect(s.borderLeftColor).toEqual(sameColor(computedColor(note, 'var(--warn)')));
    await expect(s.borderRadius).toBe('0px');
    const button = within(note).getByRole('button', { name: 'Why it matters' });
    // On the lead's own line.
    const lead = within(note).getByText('Thin ice reported: 1.5″.');
    await expect(
      Math.abs(button.getBoundingClientRect().bottom - lead.getBoundingClientRect().bottom),
    ).toBeLessThan(4);
  },
};

/** In a narrow column the words wrap and the button keeps its own words together. */
export const Narrow: Story = {
  decorators: [(Story) => <div className="w-[17rem]">{Story()}</div>],
  play: async ({ canvasElement }) => {
    const note = within(canvasElement).getByRole('note');
    await expect(note.scrollWidth).toBeLessThanOrEqual(note.clientWidth);
    await expect(within(note).getByRole('button').getClientRects()).toHaveLength(1);
  },
};

/** Without a button: the line alone. */
export const NoAction: Story = { args: { action: undefined } };

/** Every surface and mode. */
export const Themes: Story = {
  parameters: { layout: 'fullscreen' },
  render: (args) => <FourUp>{() => <WarningLine {...args} />}</FourUp>,
};
