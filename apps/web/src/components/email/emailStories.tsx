import type { HudSpec } from '@skating/email';
import type { Meta } from '@storybook/react-vite';
import { expect, waitFor } from 'storybook/test';

import { must } from '@/components/kit/storyKit';
import {
  EMAIL_WIDTHS,
  type EmailPart,
  EmailPreview,
  type EmailWidth,
  emailOverflow,
} from './EmailPreview';

/** What every email story takes: the spec (editable in the controls), a width and a part. */
export interface EmailStoryArgs {
  spec: HudSpec;
  width: EmailWidth;
  part: EmailPart;
}

/** Wait for every preview in the story to finish loading, then return them. */
export async function readyPreviews(canvas: HTMLElement): Promise<HTMLElement[]> {
  await waitFor(
    () => {
      const all = [...canvas.querySelectorAll<HTMLElement>('[data-email-preview]')];
      expect(all.length).toBeGreaterThan(0);
      for (const p of all) expect(p).toHaveAttribute('data-ready', 'true');
    },
    { timeout: 10_000 },
  );
  return [...canvas.querySelectorAll<HTMLElement>('[data-email-preview]')];
}

/** Each previewed email fits its frame: nothing scrolls sideways on a phone. */
export async function expectNoSidewaysScroll(canvas: HTMLElement): Promise<void> {
  for (const preview of await readyPreviews(canvas)) {
    const frame = preview.querySelector('iframe');
    if (frame === null) continue; // the plain-text part wraps by itself
    await expect({
      email: must(frame.getAttribute('title')),
      over: emailOverflow(frame),
    }).toEqual({ email: frame.getAttribute('title'), over: 0 });
  }
}

/** The shared meta: controls, the toolbar's mode, and the fit check on every story. */
export const emailStoryMeta = {
  // Only the surface is pinned: the toolbar's Mode stays free, and the email follows it.
  globals: { surface: 'skater' },
  parameters: { layout: 'padded' },
  argTypes: {
    width: { control: 'inline-radio', options: Object.keys(EMAIL_WIDTHS) },
    part: { control: 'inline-radio', options: ['html', 'text'] },
    spec: { control: 'object' },
  },
  args: { width: 'Phone (375)', part: 'html' },
  render: (args, { globals }) => (
    <EmailPreview
      spec={args.spec}
      width={args.width}
      part={args.part}
      scheme={globals.mode === 'dark' ? 'dark' : 'light'}
    />
  ),
  play: async ({ canvasElement }) => {
    await expectNoSidewaysScroll(canvasElement);
  },
} satisfies Omit<Meta<EmailStoryArgs>, 'title'>;

/** One email's story. */
export function emailStory(spec: HudSpec, name: string): { name: string; args: { spec: HudSpec } } {
  return { name, args: { spec } };
}
