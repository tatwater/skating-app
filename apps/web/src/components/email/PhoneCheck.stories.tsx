import { FIXTURES } from '@skating/email/fixtures';
import { LAYOUT_SAMPLES } from '@skating/email/samples';
import type { Meta, StoryObj } from '@storybook/react-vite';

import { EmailPreview } from './EmailPreview';
import { expectNoSidewaysScroll } from './emailStories';

/**
 * **Every email on the smallest phone, in both modes**: the whole suite at 320 px, light and dark
 * side by side, so a squeeze anywhere is one scroll away; and again at 500 px, past the phone rules
 * but under the card's width, where the desktop sizes have the least room. The tests refuse any
 * email that scrolls sideways at either width.
 */
const meta = {
  title: 'Email/Phone check',
  globals: { surface: 'skater' },
  parameters: { layout: 'padded' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const SPECS = [
  ...Object.entries(FIXTURES),
  ...Object.entries(LAYOUT_SAMPLES).map(([name, spec]) => [`layout-${name}`, spec] as const),
];

export const SmallPhone: Story = {
  name: 'Every email at 320 px',
  render: () => (
    <div className="flex flex-col gap-10">
      {SPECS.map(([name, spec]) => (
        <div key={name} className="flex flex-wrap gap-6">
          <EmailPreview spec={spec} width="Small phone (320)" scheme="light" />
          <EmailPreview spec={spec} width="Small phone (320)" scheme="dark" />
        </div>
      ))}
    </div>
  ),
  play: async ({ canvasElement }) => {
    await expectNoSidewaysScroll(canvasElement);
  },
};

export const LargePhone: Story = {
  name: 'Every email at 500 px',
  render: () => (
    <div className="flex flex-col gap-10">
      {SPECS.map(([name, spec]) => (
        <EmailPreview key={name} spec={spec} width="Large phone (500)" scheme="light" />
      ))}
    </div>
  ),
  play: async ({ canvasElement }) => {
    await expectNoSidewaysScroll(canvasElement);
  },
};
