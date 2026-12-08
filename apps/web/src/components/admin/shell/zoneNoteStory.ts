import { expect, waitFor } from 'storybook/test';
import { faceLoaded, must } from '@/components/kit/storyKit';

/**
 * **The page's zone note, drawn whole** (a story's check): one note is drawn in `root`, its words
 * `Times in …`, none of them cut — nothing past its own box, and its box inside its head's from side
 * to side. Measured in the note's own face, the read and its assertion in one retry, so a measure
 * taken before the face lands or mid-layout is never judged.
 */
export async function expectZoneNoteWhole(
  root: HTMLElement,
  words = /^Times in \S+/,
): Promise<void> {
  const drawn = () =>
    [...root.querySelectorAll<HTMLElement>('[data-slot="zone-note"]')].filter(
      (el) => el.getClientRects().length > 0,
    );
  await waitFor(() => expect(drawn()).toHaveLength(1));
  await faceLoaded(must(drawn()[0]), 'T');
  await waitFor(() => {
    const [note] = drawn();
    const el = must(note);
    expect(el.textContent).toMatch(words);
    expect(getComputedStyle(el).textOverflow).not.toBe('ellipsis');
    expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth + 1);
    const box = el.getBoundingClientRect();
    const head = must(el.parentElement).getBoundingClientRect();
    expect(box.width).toBeGreaterThan(0);
    expect(box.left).toBeGreaterThanOrEqual(head.left - 1);
    expect(box.right).toBeLessThanOrEqual(head.right + 1);
  });
}
