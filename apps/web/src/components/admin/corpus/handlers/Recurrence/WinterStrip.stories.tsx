import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';

import { faceLoaded, must } from '@/components/kit/storyKit';

import { inRunWindow, MASCOMA, rowOf, UNDATED } from './recurrenceFixtures';
import { winterCells } from './recurrenceModel';
import { WinterCellMark, WinterHead, WinterStrip } from './WinterStrip';

/**
 * A pattern's winters (a kit candidate, with its parts): the strip a narrow row draws, each winter
 * written under its cell; and the wide table's parts — a winter's head over the months' letters (the
 * winter the run computed in marked *Under way*), and the cell alone under it. Every state a cell
 * can be in: pins with their run, no pins, no pins yet, seen with its dates not recorded.
 */
const meta = {
  title: 'Admin/Corpus/Candidates/WinterStrip',
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { fourUp: true },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** The run's window: three completed winters and the one under way. */
const RUN = winterCells(inRunWindow(rowOf(MASCOMA)));
const UNDATED_CELLS = winterCells(UNDATED);

/** The strip as a narrow row draws it, and as the wide table draws it: heads over cells. */
export const Strip: Story = {
  render: () => (
    <div className="flex flex-col gap-(--space-6) p-(--space-5)">
      <WinterStrip cells={RUN} />
      <WinterStrip cells={UNDATED_CELLS} />
      <table className="border-separate border-spacing-x-(--space-2_5)">
        <thead>
          <tr className="text-kick leading-none font-medium tracking-head text-fg3 uppercase">
            {RUN.map((c) => (
              <th key={c.season} className="text-left align-bottom">
                <WinterHead label={c.label} underway={c.underway} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            {RUN.map((c) => (
              <td key={c.season} className="pt-(--space-2)">
                <WinterCellMark cell={c} />
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  ),
  play: async ({ canvasElement }) => {
    for (const q of canvasElement.querySelectorAll<HTMLElement>('[data-theme-scope]')) {
      const s = within(q);
      // The strip writes each winter under its cell; the table's cells write none.
      const [strip] = q.querySelectorAll<HTMLElement>('[data-slot="winter-strip"]');
      await expect(must(strip).textContent).toContain('2023–24');
      const heads = q.querySelectorAll<HTMLElement>('[data-slot="winter-head"]');
      await expect(heads).toHaveLength(4);
      await expect(q.querySelectorAll('[data-slot="winter-head-underway"]')).toHaveLength(1);
      await expect(must(heads[3]).textContent).toBe('Under way2026–27NDJFM');
      await expect(s.getAllByRole('img', { name: /2026–27: not over when computed/ })).toHaveLength(
        2,
      );
      // 2024–25 had no pin of it: the run's strip, the undated strip and the table's cell.
      await expect(s.getAllByRole('img', { name: /2024–25: no pins of it reported/ })).toHaveLength(
        3,
      );
      await expect(s.getAllByRole('img', { name: /dates not recorded/ }).length).toBeGreaterThan(0);
      // Every cell's words inside its line's ends (60 of its 64 px): *No pins yet* included, in
      // the mono face once it has landed (a fallback's glyphs measure narrower).
      const texts = [...q.querySelectorAll<SVGTextElement>('[data-slot="winter-cell"] text')];
      await faceLoaded(must(texts[0]), 'NO PINS YET');
      for (const text of texts) {
        await expect(text.getComputedTextLength(), text.textContent ?? '').toBeLessThanOrEqual(
          60.5,
        );
      }
    }
  },
};
