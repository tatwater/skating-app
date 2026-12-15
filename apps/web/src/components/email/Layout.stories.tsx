import { LAYOUT_SAMPLES } from '@skating/email/samples';
import type { Meta, StoryObj } from '@storybook/react-vite';

import { type EmailStoryArgs, emailStory, emailStoryMeta } from './emailStories';

/**
 * **The layout's switches**: the ice and safety tones, the dev banner, the group post's lighter
 * version, and a title and meta line long enough to wrap.
 */
const meta = {
  title: 'Email/Layout',
  ...emailStoryMeta,
} satisfies Meta<EmailStoryArgs>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Ice: Story = emailStory(LAYOUT_SAMPLES.ice, 'Ice tone');
export const Safety: Story = emailStory(LAYOUT_SAMPLES.safety, 'Safety tone');
export const Dev: Story = emailStory(LAYOUT_SAMPLES.dev, 'On dev');
export const Light: Story = emailStory(LAYOUT_SAMPLES.light, 'Group post (light version)');
export const Long: Story = emailStory(LAYOUT_SAMPLES.long, 'Long title and meta');
