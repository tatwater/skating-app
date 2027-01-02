import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CSSProperties } from 'react';
import { expect } from 'storybook/test';

import { HazardMark, MARK_BOX, PhotoPin } from './map-marks';
import {
  type ReadingAt,
  ReadingDot,
  ReadingLetter,
  ReadingLetterDot,
  type ReadingRow,
  ReadingStem,
  ReadingTag,
} from './reading-tag';
import { must } from './storyKit';

const meta = {
  title: 'Kit/ReadingTag',
  component: ReadingTag,
  parameters: {
    docs: {
      description: {
        component:
          'A thickness reading on a map: a dot on the spot and a plate beside it, on a stem, with the letter its line in the report has, and the figure. The warning’s color is for one the thin-ice warning is for. Readings at one hole share a plate, a row each, and one with no room near it for a plate has its letter alone, shared with any too near it to have its own. It takes no pointer, so a hazard under it gets the press.',
      },
    },
  },
} satisfies Meta<typeof ReadingTag>;

export default meta;
type Story = StoryObj;

const row = (letter: string, text: string, thin = false): ReadingRow => ({ letter, text, thin });
const TAGS: { rows: ReadingRow[]; more?: string[]; moreThin?: number; at?: ReadingAt }[] = [
  { rows: [row('A', '4″')] },
  { rows: [row('B', '1.5″', true)] },
  { rows: [row('C', '3″+')] },
  { rows: [row('D', '~3″')] },
  { rows: [row('E', '3″ told')] },
  { rows: [row('G', '1.5″', true), row('F', '5″')] },
  { rows: [row('H', '2 pokes', true), row('I', '4″'), row('J', 'No figure')], more: ['T', 'U'] },
  {
    rows: [row('N', '1″', true), row('O', '1.25″', true), row('P', '1.5″', true)],
    more: ['V', 'W', 'X'],
    moreThin: 2,
  },
  { rows: [row('K', 'Didn’t hold', true)], at: { x: 0, y: 22 } },
  { rows: [row('L', '6″')], at: { x: 32, y: 0 } },
  { rows: [row('M', '6″')], at: { x: -50, y: -34 } },
];
const GROUND = { '--map-ground': 'var(--map-earth)' } as CSSProperties;

/** Each kind, and beside a hazard's mark and a photo's pin, which it must not be taken for. */
export const Kinds: Story = {
  render: () => (
    <div className="flex flex-wrap items-end gap-x-24 gap-y-16 bg-map-earth p-20" style={GROUND}>
      {TAGS.map(({ rows, ...tag }) => (
        <span key={rows[0]?.letter} className="relative block size-0">
          <ReadingDot thin={rows[0]?.thin === true} />
          <ReadingStem
            {...(tag.at ? { at: tag.at } : {})}
            thin={rows[0]?.thin === true}
            className="absolute"
          />
          <ReadingTag rows={rows} {...tag} className="absolute" />
        </span>
      ))}
      <ReadingLetterDot role="img" aria-label="Thickness reading Q" rows={[row('Q', '')]} />
      <ReadingLetterDot
        role="img"
        aria-label="Thickness readings R and S"
        rows={[row('R', '', true), row('S', '')]}
      />
      <HazardMark />
      <PhotoPin n={3} />
      <span className="text-assist text-fg1">
        <ReadingLetter letter="A" thin={false} />
        4″ (measured), north end
      </span>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const spot = must(canvasElement.querySelector('[data-slot="reading-dot"]'));
    const dot = spot.getBoundingClientRect();
    const plate = must(
      canvasElement.querySelector('[data-slot="reading-tag"] > span'),
    ).getBoundingClientRect();
    // Over its spot, in the middle, and clear of a hazard's mark there.
    await expect(
      Math.abs((plate.left + plate.right) / 2 - (dot.left + dot.right) / 2),
    ).toBeLessThan(1);
    await expect((dot.top + dot.bottom) / 2 - plate.bottom).toBeGreaterThan(MARK_BOX / 2 - 7);
    await expect(plate.height).toBeLessThan(20);
  },
};
