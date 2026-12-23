import { expect, waitFor } from 'storybook/test';
import { rootPx } from '../../kit/storyKit';

/** What a person sees beside the rule: anything with words or a face of its own. */
const SEEN = 'button, input, a, p, span, label';

/**
 * An "or" rule's spacing as it's drawn (`OrSplit`): the same above and below, 10 px each. Measured to
 * the nearest thing seen on each side, not to the boxes around them, so padding or a margin added
 * inside either side is caught too. Pass the story's canvas, or the page for a dialog.
 */
export async function expectOrRuleSpacing(root: ParentNode): Promise<void> {
  await waitFor(() => {
    const split = root.querySelector('[data-slot="or-split"]');
    const rule = split?.querySelector('[data-slot="or-rule"]')?.getBoundingClientRect();
    if (!split || !rule) throw new Error('no "or" rule here');
    const seen = [...split.querySelectorAll(SEEN)]
      .map((el) => el.getBoundingClientRect())
      .filter((box) => box.height > 8);
    const above =
      rule.top - Math.max(...seen.map((b) => b.bottom).filter((y) => y <= rule.top + 1));
    const below =
      Math.min(...seen.map((b) => b.top).filter((y) => y >= rule.bottom - 1)) - rule.bottom;
    const gap = 0.625 * rootPx();
    expect(Math.abs(above - gap)).toBeLessThanOrEqual(1);
    expect(Math.abs(below - gap)).toBeLessThanOrEqual(1);
  });
}
