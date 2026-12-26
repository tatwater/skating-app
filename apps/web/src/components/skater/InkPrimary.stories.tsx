import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';

import { Button } from '../kit/button';
import { pairQuads, SkaterPair } from './storySupport';
import { INK_PRIMARY } from './styles';

/** The skater app's own primary, solid ink over the kit's (`INK_PRIMARY`), beside the kit's own. */
const meta = {
  title: 'Skater/Ink primary',
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** A name the test finds each by, and what is drawn over the kit's `primary`. */
const BOTH = [
  ['Ink', INK_PRIMARY],
  ['Kit', undefined],
] as const;

/**
 * Ready, off and busy. Off, the ink is gone: ground, label and edge are the kit's disabled primary,
 * so a *Save changes* with nothing to save doesn't look like the thing to press.
 */
export const States: Story = {
  render: () => (
    <SkaterPair height="14rem">
      {() => (
        <div className="flex flex-col gap-(--space-4) p-(--space-6)">
          {BOTH.map(([name, className]) => (
            <div key={name} className="flex flex-wrap gap-(--space-3)">
              <Button variant="primary" className={className}>
                {name} ready
              </Button>
              <Button variant="primary" className={className} disabled>
                {name} off
              </Button>
              <Button variant="primary" className={className} loading>
                {name} busy
              </Button>
            </div>
          ))}
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    for (const quad of pairQuads(canvasElement)) {
      const face = (name: string) => {
        const style = getComputedStyle(within(quad).getByRole('button', { name }));
        return {
          ground: style.backgroundColor,
          ink: style.color,
          dots: style.getPropertyValue('--dot-opacity').trim(),
          opacity: style.opacity,
        };
      };
      await expect(face('Ink off')).toEqual(face('Kit off'));
      await expect(face('Ink busy')).toEqual(face('Kit busy'));
      await expect(face('Ink off').ground).not.toBe(face('Ink ready').ground);
      await expect(face('Ink ready').ground).not.toBe(face('Kit ready').ground);
    }
  },
};
