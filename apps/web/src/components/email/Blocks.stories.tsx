import { BLOCK_SAMPLES, blockSpec } from '@skating/email/samples';
import type { Meta, StoryObj } from '@storybook/react-vite';

import { type EmailStoryArgs, emailStory, emailStoryMeta } from './emailStories';

/**
 * **The email kit's blocks, one at a time**: each block kind from `@skating/email`, alone in a plain
 * card, so a change to one block can be seen (and checked at a phone's width) without hunting for an
 * email that uses it. A new block kind needs a sample in `samples.ts`, and so a story here.
 */
const meta = {
  title: 'Email/Blocks',
  ...emailStoryMeta,
} satisfies Meta<EmailStoryArgs>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Lede: Story = emailStory(blockSpec(BLOCK_SAMPLES.lede), 'Lede');
export const Paragraph: Story = emailStory(blockSpec(BLOCK_SAMPLES.paragraph), 'Paragraph');
export const Heading: Story = emailStory(blockSpec(BLOCK_SAMPLES.heading), 'Heading');
export const List: Story = emailStory(blockSpec(BLOCK_SAMPLES.list), 'List');
export const Facts: Story = emailStory(blockSpec(BLOCK_SAMPLES.facts), 'Facts');
export const Quote: Story = emailStory(blockSpec(BLOCK_SAMPLES.quote), 'Quote');
export const Code: Story = emailStory(blockSpec(BLOCK_SAMPLES.code), 'Code');
export const Button: Story = emailStory(blockSpec(BLOCK_SAMPLES.button), 'Button');
export const Link: Story = emailStory(blockSpec(BLOCK_SAMPLES.link), 'Link');
export const Caution: Story = emailStory(blockSpec(BLOCK_SAMPLES.caution), 'Caution');
export const Table: Story = emailStory(blockSpec(BLOCK_SAMPLES.table), 'Table');
export const Report: Story = emailStory(blockSpec(BLOCK_SAMPLES.report), 'Report');
export const Lakes: Story = emailStory(blockSpec(BLOCK_SAMPLES.lakes), 'Lakes');
export const Letter: Story = emailStory(blockSpec(BLOCK_SAMPLES.letter), 'Letter');
export const Terms: Story = emailStory(blockSpec(BLOCK_SAMPLES.terms), 'Terms');
export const Image: Story = emailStory(blockSpec(BLOCK_SAMPLES.image), 'Image');
export const Thumbs: Story = emailStory(blockSpec(BLOCK_SAMPLES.thumbs), 'Thumbs');
export const Chips: Story = emailStory(blockSpec(BLOCK_SAMPLES.chips), 'Chips');
