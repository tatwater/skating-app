import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';

import { Spinner } from './spinner';

/**
 * **A spinner the size of its words** — a kit candidate (`spinner.tsx`), drawn where the summer
 * aerial's credit waits for its dates. At the sizes the console sets words in, after the words it
 * belongs to, in their color.
 */
const meta = {
  title: 'Admin/Body/Spinner (kit candidate)',
  component: Spinner,
  globals: { surface: 'admin', mode: 'dark' },
} satisfies Meta<typeof Spinner>;

export default meta;
type Story = StoryObj<typeof meta>;

const SIZES = ['text-kick', 'text-assist', 'text-body', 'text-title'] as const;

export const FourUp: Story = {
  render: () => (
    <div className="flex flex-col gap-(--space-3)">
      {SIZES.map((size) => (
        <span
          key={size}
          data-size={size}
          className={`flex items-center gap-[0.35em] leading-none text-fg2 ${size}`}
        >
          NAIP
          <Spinner />
        </span>
      ))}
    </div>
  ),
  parameters: { fourUp: true },
  play: async ({ canvasElement }) => {
    const quads = [...canvasElement.querySelectorAll<HTMLElement>('[data-theme-scope]')];
    await expect(quads).toHaveLength(4);
    for (const q of quads) {
      for (const line of q.querySelectorAll<HTMLElement>('[data-size]')) {
        const spinner = line.querySelector<HTMLElement>('[data-slot="spinner"]');
        await expect(spinner).toHaveAttribute('aria-hidden', 'true');
        // A glyph the words' own height, in their color: the line keeps its height.
        const svg = spinner?.querySelector('svg') as SVGElement;
        const em = Number.parseFloat(getComputedStyle(line).fontSize);
        await expect(Math.abs(svg.getBoundingClientRect().height - em)).toBeLessThanOrEqual(1);
        await expect(Math.abs(line.getBoundingClientRect().height - em)).toBeLessThanOrEqual(1);
        await expect(getComputedStyle(svg).color).toBe(getComputedStyle(line).color);
        await expect(svg).toHaveClass('motion-safe:animate-spin');
      }
    }
  },
};
