import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CSSProperties } from 'react';
import { expect } from 'storybook/test';

import { MapHandle, type MapHandleKind } from './map-handle';
import { computedColor, sameColor } from './measure';
import { must, PSEUDO_STATES, phoneScreen, StateMatrix } from './storyKit';

const meta = {
  title: 'Kit/MapHandle',
  component: MapHandle,
  tags: ['autodocs'],
  args: { kind: 'point', x: 0, y: 0, 'aria-label': 'Point 1' },
  parameters: {
    docs: {
      description: {
        component:
          'What a person takes hold of to change something drawn on a map: a button standing on its point (`x`, `y`), for a mouse, a finger and the arrow keys alike. `point` is one of the drawing’s own points, `target` the one that finishes it when pressed, `add` the middle of a side where a new point can go, `size` an edge to pull and `move` the whole drawing. What’s seen is small; what’s pressed is 24 px for a mouse and 44 for a finger. The drawing says what each one does.',
      },
    },
  },
} satisfies Meta<typeof MapHandle>;

export default meta;
type Story = StoryObj<typeof meta>;

const KINDS = [
  { key: 'point', label: 'Point' },
  { key: 'target', label: 'Closes it' },
  { key: 'add', label: 'Add' },
  { key: 'size', label: 'Size' },
  { key: 'move', label: 'Move' },
] as const satisfies readonly { key: MapHandleKind; label: string }[];
const STATES = [
  { key: 'rest', label: 'Rest' },
  { key: 'hover', label: 'Hover' },
  { key: 'focus', label: 'Focus' },
  { key: 'selected', label: 'Selected' },
  { key: 'passage', label: 'Crossing' },
] as const;

function Board() {
  return (
    <div
      className="w-fit bg-bg p-(--space-2)"
      style={{ '--map-ground': 'var(--bg)' } as CSSProperties}
    >
      <StateMatrix
        rows={KINDS}
        states={STATES}
        cell={(kind, state) => (
          <span className="relative block size-11">
            <MapHandle
              kind={kind}
              x={22}
              y={22}
              aria-label={`${kind}, ${state}`}
              data-state={state}
              selected={state === 'selected'}
              tone={state === 'passage' ? 'passage' : 'danger'}
            />
          </span>
        )}
      />
    </div>
  );
}

const cell = (root: ParentNode, kind: MapHandleKind, state: string) =>
  must(root.querySelector<HTMLElement>(`[data-kind="${kind}"][data-state="${state}"]`));

/** Every handle in every state, each standing on its point. */
export const Matrix: Story = {
  render: () => <Board />,
  parameters: PSEUDO_STATES,
  play: async ({ canvasElement }) => {
    const middle = (el: Element) => {
      const { left, top, width, height } = el.getBoundingClientRect();
      return [Math.round(left + width / 2), Math.round(top + height / 2)];
    };
    for (const { key } of KINDS) {
      const at = cell(canvasElement, key, 'rest');
      await expect(middle(at)).toEqual(middle(must(at.parentElement)));
      await expect(at.getBoundingClientRect().width).toBeGreaterThanOrEqual(24);
    }
    const face = (state: string) =>
      getComputedStyle(must(cell(canvasElement, 'point', state).firstElementChild)).backgroundColor;
    await expect(face('rest')).toEqual(sameColor(computedColor(canvasElement, 'var(--bad)')));
    await expect(face('passage')).toEqual(sameColor(computedColor(canvasElement, 'var(--acc)')));
  },
};

/** Under a finger each is 44 px to press, and none lets the page have the drag. */
export const UnderAFinger: Story = {
  tags: ['!dev'],
  render: () => <Board />,
  play: async ({ canvasElement }) => {
    await phoneScreen();
    for (const { key } of KINDS) {
      const at = cell(canvasElement, key, 'rest');
      await expect(at.getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
      await expect(getComputedStyle(at).touchAction).toBe('none');
    }
  },
};

/** The handles in all four themes. */
export const FourUp: Story = {
  render: () => <Board />,
  parameters: { fourUp: true, ...PSEUDO_STATES },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll('[data-theme-scope]')).toHaveLength(4);
  },
};
