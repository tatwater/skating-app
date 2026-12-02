import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RetentionRuler } from './RetentionRuler';

/**
 * The ruler's measure, in jsdom: every box drawn as wide as the band, so no width can hold them on
 * one line (an unclean layout), and the fonts settle after the first measure.
 */
describe('RetentionRuler', () => {
  let settle: () => void = () => {};
  beforeEach(() => {
    const ready = new Promise<void>((r) => {
      settle = r;
    });
    Object.defineProperty(document, 'fonts', { configurable: true, value: { ready } });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const w = this.dataset.slot === 'ruler-group' ? 700 : 1_000;
      return { width: w, height: 40, top: 0, left: 0, right: w, bottom: 40, x: 0, y: 0 } as DOMRect;
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(document, 'fonts');
  });

  it('an unclean width draws the list, and the fonts settling later keeps it a list', async () => {
    const { container } = render(<RetentionRuler />);
    const ruler = () => container.querySelector<HTMLElement>('[data-slot="retention-ruler"]');
    expect(ruler()).toHaveAttribute('data-layout', 'list');
    await act(async () => {
      settle();
      await Promise.resolve();
    });
    expect(ruler()).toHaveAttribute('data-layout', 'list');
    expect(container.querySelectorAll('[data-slot="ruler-group"].invisible')).toHaveLength(0);
  });
});
