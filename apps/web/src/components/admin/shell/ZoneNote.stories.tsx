import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import { must } from '@/components/kit/storyKit';
import { ZoneNote } from './ZoneNote';
import { expectZoneNoteWhole } from './zoneNoteStory';

/** A January afternoon in New York: *Times in EST*. */
const NOW = Date.UTC(2027, 0, 16, 17);

/**
 * A list column's head as the console draws it (the page word, its kicker, the zone note at the
 * end), at a given width: the note gives way first by wrapping, and is never cut.
 */
function ListHead({ width, kicker }: { width: string; kicker: string }) {
  return (
    <div style={{ width }} className="border-0 border-b border-solid border-line">
      <div
        data-slot="story-head"
        className="flex min-w-0 shrink-0 items-end gap-(--space-3_5) px-gutter pt-(--space-4) pb-(--space-3)"
      >
        <h1 className="m-0 text-disp leading-none font-semibold tracking-disp whitespace-nowrap text-fg uppercase">
          Everyone
        </h1>
        <span className="min-w-0 truncate pb-(--space-0_5) text-kick leading-none font-medium tracking-kick text-fg3 uppercase">
          {kicker}
        </span>
        <ZoneNote now={NOW} timeZone="America/New_York" className="ms-auto pb-(--space-0_5)" />
      </div>
    </div>
  );
}

/** The zone note (*Times in EST*) in a page head: said once, never cut. */
const meta = {
  title: 'Admin/Shell/ZoneNote',
  component: ListHead,
  globals: { surface: 'admin', mode: 'dark' },
  args: { width: '22.5rem', kicker: '1,204 people' },
} satisfies Meta<typeof ListHead>;

export default meta;
type Story = StoryObj<typeof meta>;
const light = { globals: { surface: 'admin', mode: 'light' } } as const;

/** A phone's 360: beside a long word and its kicker the note wraps onto two lines, whole. */
export const AtPhoneWidth: Story = {
  play: async ({ canvasElement }) => {
    await expectZoneNoteWhole(canvasElement, /^Times in EST$/);
    const note = must(canvasElement.querySelector<HTMLElement>('[data-slot="zone-note"]'));
    // Its own end at the head's end, inside the gutter.
    const head = must(canvasElement.querySelector<HTMLElement>('[data-slot="story-head"]'));
    const pad = Number.parseFloat(getComputedStyle(head).paddingRight);
    await expect(
      Math.abs(note.getBoundingClientRect().right - (head.getBoundingClientRect().right - pad)),
    ).toBeLessThanOrEqual(1);
  },
};
export const AtPhoneWidthLight: Story = { ...AtPhoneWidth, ...light };

/** The narrowest list column, a long kicker beside it: the kicker gives way, the note stays whole. */
export const NarrowColumnLongKicker: Story = {
  args: { width: '17.5rem', kicker: '1,204 people · 18 suspended · 3 leaving' },
  play: async ({ canvasElement }) => {
    await expectZoneNoteWhole(canvasElement, /^Times in EST$/);
  },
};

/** Room to spare: one line, at the head's end. */
export const Wide: Story = {
  args: { width: '40rem' },
  play: async ({ canvasElement }) => {
    await expectZoneNoteWhole(canvasElement, /^Times in EST$/);
    const note = must(canvasElement.querySelector<HTMLElement>('[data-slot="zone-note"]'));
    const lineHeight = Number.parseFloat(getComputedStyle(note).fontSize);
    // One line: no taller than a line of its own face (leading-none).
    await expect(note.getBoundingClientRect().height).toBeLessThanOrEqual(lineHeight * 1.5);
  },
};
