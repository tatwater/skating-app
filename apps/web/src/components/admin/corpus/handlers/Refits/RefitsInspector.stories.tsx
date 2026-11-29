import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { must } from '@/components/kit/storyKit';

import type { DecidedState } from '../../../inspector/InspectorFrame';
import { pair, quads, STORY_ZONE, StoryPane } from '../CorpusInspectorStory';
import { RefitsInspector } from './RefitsInspector';
import {
  ALTON,
  ALTON_DECIDED,
  ALTON_LOCK,
  ALTON_NO_TAKE,
  ALTON_REFUSED,
  HERRICK_UNRECORDED,
  MALLETTS,
  REFITS_NOW,
  ST_ALBANS,
} from './refitsFixtures';
import type { RefitLever, RefitsItem } from './refitsModel';
import { StillRefitMap } from './refitsStory';

/**
 * Board 4.6 and the states a re-fit can be in — held back with every figure recorded, applied unseen
 * (the drawing for comparison only), a stale mouth, a review with no record, the re-fit not to be
 * taken, decided and locked, every verb refused — at the inspector's width in both modes. The real
 * frame; the map a still over the board's real shore.
 */
const meta = {
  title: 'Admin/Corpus/Handlers/Chord re-fits',
  parameters: { layout: 'fullscreen' },
  globals: { surface: 'admin' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

function Refits({
  item,
  locked = null,
  onDecide = async () => true,
}: {
  item: RefitsItem;
  locked?: DecidedState | null;
  onDecide?: (lever: RefitLever) => Promise<boolean>;
}) {
  return (
    <StoryPane now={REFITS_NOW}>
      {(pane) => (
        <RefitsInspector
          item={item}
          locked={locked}
          now={REFITS_NOW}
          map={(show, height) => <StillRefitMap item={item} show={show} height={height} />}
          bodyLink={<a href={`/admin/body/${item.body.id}`}>Redraw</a>}
          bodyLinkLabel="Redraw in Body"
          onDecide={onDecide}
          pending={null}
          pane={pane}
          timeZone={STORY_ZONE}
        />
      )}
    </StoryPane>
  );
}

const decide = fn(async (_lever: RefitLever) => true);

const bar = (q: HTMLElement) =>
  [...q.querySelectorAll<HTMLElement>('[role="toolbar"]')].find(
    (t) => t.closest('[data-slot="action-bar-measure"]') === null,
  );

/** 4.6 as the board draws it: the re-fit held back, suggested and picked; ⏎ takes it. */
export const HeldBack: Story = {
  render: () => pair(() => <Refits item={ALTON} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await expect(s.getByText('×1.7')).toBeVisible();
      await expect(s.getByText('Waits past ×1.5')).toBeVisible();
      await expect(s.getByText('West end, north')).toBeVisible();
      await expect(s.getByText('Of the two outlines')).toBeVisible();
      await expect(s.getByText(/held the re-fit back and kept the outline as drawn/)).toBeVisible();
      await expect(s.getByText('Sarah')).toBeVisible();
      await expect(s.getByRole('radio', { name: 'Re-fit' })).toBeChecked();
      await expect(s.getByText('Suggested')).toBeVisible();
      await expect(s.getByText('Now')).toBeVisible();
      await expect(s.getByText('1,125 ac')).toBeVisible();
      await expect(s.getByRole('button', { name: /Take the re-fit/ })).toBeVisible();
      // The map's key names what is drawn: both outlines, the shore before, the shore now.
      await expect(s.getByText('Shore now')).toBeVisible();
      await expect(s.getByText(/^Shore before /)).toBeVisible();
      const pane = must(q.querySelector<HTMLElement>('[data-pane="inspector"]'));
      await waitFor(() => expect(pane.scrollWidth).toBeLessThanOrEqual(pane.clientWidth + 1));
    }
  },
};

/** Picking the drawing renames the bar's button; the switch narrows the map to one outline. */
export const PickTheDrawing: Story = {
  render: () => pair(() => <Refits item={ALTON} onDecide={decide} />),
  play: async ({ canvasElement }) => {
    decide.mockClear();
    const s = within(must(quads(canvasElement)[0]));
    await userEvent.click(s.getByRole('radio', { name: 'As drawn' }));
    await userEvent.click(s.getByRole('button', { name: /Keep as drawn/ }));
    await expect(decide).toHaveBeenCalledWith(
      expect.objectContaining({ verb: 'keepAsDrawn', take: 'drawn' }),
    );
    await userEvent.click(s.getByRole('button', { name: 'Re-fit' }));
    await expect(s.queryByText('Shore now')).toBeVisible();
    await expect(s.queryByText('As drawn', { selector: '[data-slot="map-legend"] *' })).toBeNull();
  },
};

/** The drawing no longer fit, so the re-fit was applied unseen: confirm-only, the drawing never offered. */
export const AppliedUnseen: Story = {
  render: () => pair(() => <Refits item={MALLETTS} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await expect(s.getByText(/found the outline as drawn no longer fit the lake/)).toBeVisible();
      await expect(s.getByRole('button', { name: /Keep the re-fit/ })).toBeVisible();
      await expect(s.queryByText('Suggested')).toBeNull();
      await expect(s.getByRole('radio', { name: 'As drawn' })).toHaveAttribute(
        'aria-disabled',
        'true',
      );
    }
  },
};

/** A stale mouth: one outline, the re-clip kept by dropping the mouth. */
export const StaleMouth: Story = {
  render: () => pair(() => <Refits item={ST_ALBANS} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await expect(s.getByRole('button', { name: /Keep the re-clipped outline/ })).toBeVisible();
      await expect(q.querySelector('[data-slot="refits-stats"]')).toBeNull();
      await expect(q.querySelector('[data-slot="refit-map-switch"]')).toBeNull();
    }
  },
};

/** No record beside the review: nothing guessed, only *Keep as it is*. */
export const NotRecorded: Story = {
  render: () => pair(() => <Refits item={HERRICK_UNRECORDED} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await expect(s.getByText(/^Not recorded: this bay was asked about/)).toBeVisible();
      await expect(s.getByText('No outline of this bay is on file to draw.')).toBeVisible();
      await expect(s.getByRole('button', { name: /Keep as it is/ })).toBeVisible();
      await expect(q.querySelector('[data-slot="refits-stats"]')).toBeNull();
    }
  },
};

/** The re-fit isn't on file to take: the drawing is the pick, and why is said once. */
export const ReFitRefused: Story = {
  render: () => pair(() => <Refits item={ALTON_NO_TAKE} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await expect(s.getByRole('radio', { name: 'As drawn' })).toBeChecked();
      await expect(s.getByRole('button', { name: /Keep as drawn/ })).toBeVisible();
      await expect(s.getAllByText('The re-fit isn’t on file to take.')).toHaveLength(1);
    }
  },
};

/** Decided by another staff member: the lock, no bar, the outlines read only. */
export const DecidedAndLocked: Story = {
  render: () => pair(() => <Refits item={ALTON_DECIDED} locked={ALTON_LOCK} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await expect(bar(q)).toBeUndefined();
      await expect(must(s.getAllByText(/Kate Donovan/)[0])).toBeVisible();
      for (const r of s.getAllByRole('radio')) await expect(r).not.toBeChecked();
    }
  },
};

/** Every verb refused: no bar, the refusal said once in the body. */
export const Refused: Story = {
  render: () => pair(() => <Refits item={ALTON_REFUSED} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await expect(bar(q)).toBeUndefined();
      await expect(s.getAllByText('Alton Bay was redrawn since this was asked.')).toHaveLength(1);
    }
  },
};
