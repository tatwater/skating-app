import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, userEvent, within } from 'storybook/test';

import { must } from '@/components/kit/storyKit';

import { InboxMapStill } from '../../inbox/map/InboxMap';
import { STORY_AERIAL_RANGE } from '../handlers/CorpusInspectorStory';
import { HEAD_MAP_MAX_ZOOM } from './CorpusHeadMap';
import { OutlinePair, type OutlinePairState } from './OutlinePair';
import { MOORE_RESERVOIR, MOORE_RESERVOIR_OSM } from './pairMapFixtures';
import type { PairSide } from './pairMapScene';

/**
 * Two drawings of what may be one body, and the switch that says which is on top (a kit candidate,
 * board 4.1's map): OSM's Moore Reservoir as A, NHD's as B, over the summer aerial's stand-in.
 */
const meta = {
  title: 'Admin/Corpus/Candidates/OutlinePair',
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { fourUp: true },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const PAIR: OutlinePairState = {
  a: { id: 'wba', name: 'Moore Reservoir', outline: MOORE_RESERVOIR_OSM },
  b: { id: 'wbb', name: 'Moore Reservoir', outline: MOORE_RESERVOIR },
  labels: { a: 'A · OSM · 3,052 ac', b: 'B · NHD · 3,071 ac' },
  caption: 'Overlap 91 %',
};

/** `'loading'`: the reads on their way (a default parameter can't be `undefined`). */
function Pair({ state = PAIR }: { state?: OutlinePairState | 'loading' }) {
  const [top, setTop] = useState<PairSide>('a');
  return (
    <div className="w-[36rem] max-w-full">
      <OutlinePair
        state={state === 'loading' ? undefined : state}
        top={top}
        onTopChange={setTop}
        height={320}
        onRetry={() => {}}
        renderMap={(view) => (
          <InboxMapStill
            view={view}
            width={576}
            height={320}
            aerial
            aerialRange={STORY_AERIAL_RANGE}
            maxZoom={HEAD_MAP_MAX_ZOOM}
          />
        )}
      />
    </div>
  );
}

/** A on top; the switch puts B on top, its key on the option it switches to. */
export const Switch: Story = {
  render: () => <Pair />,
  play: async ({ canvasElement }) => {
    const quad = must(canvasElement.querySelector<HTMLElement>('[data-theme-scope]'));
    const map = must(quad.querySelector<HTMLElement>('[data-slot="outline-pair"]'));
    await expect(map).toHaveAttribute('data-top', 'a');
    await expect(within(quad).getByText('Overlap 91 %')).toBeVisible();
    await userEvent.click(within(quad).getByRole('button', { name: /B on top/ }));
    await expect(map).toHaveAttribute('data-top', 'b');
  },
};

/** On its way, failed, and nothing to draw (a side with no outline on file). */
export const States: Story = {
  render: () => (
    <div className="flex flex-col gap-(--space-4)">
      <Pair state="loading" />
      <Pair state={{ failed: true, pending: false, retry: () => {} }} />
      <Pair state={null} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const quad = must(canvasElement.querySelector<HTMLElement>('[data-theme-scope]'));
    await expect(quad.querySelector('[data-slot="pair-map-loading"]')).not.toBeNull();
    await expect(within(quad).getByText('The map didn’t load')).toBeVisible();
    await expect(quad.querySelectorAll('[data-slot="outline-pair"]')).toHaveLength(0);
  },
};
