import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { must } from '@/components/kit/storyKit';

import type { DecidedState } from '../../../inspector/InspectorFrame';
import type { PairSide } from '../../map/pairMapScene';
import { pair, quads, STORY_ZONE, StoryPane } from '../CorpusInspectorStory';
import { DuplicatesInspector } from './DuplicatesInspector';
import {
  CRYSTAL_NOT_RECORDED,
  CRYSTAL_TWICE,
  DUPLICATES_NOW,
  MOORE,
  MOORE_ASKED_AGAIN,
  MOORE_DECIDED,
  MOORE_KEEP_B_REFUSED,
  MOORE_LOCK,
  MOORE_NOT_MEASURED,
  MOORE_REFUSED,
  SOLO,
} from './duplicatesFixtures';
import type { DuplicatesItem, DuplicateVerb } from './duplicatesModel';
import { StillPair } from './duplicatesStory';

/**
 * Board 4.1 and the states a duplicate can be in — a pair with every fact recorded, its overlap not
 * measured, decided and locked, every verb refused, asked again; one catalog's feature twice (with
 * what was folded in, and before it is recorded); a flagged body with no partner — at the inspector's
 * width in both modes. The real frame; the pair's map a still over the board's real outlines.
 */
const meta = {
  title: 'Admin/Corpus/Handlers/Duplicates',
  parameters: { layout: 'fullscreen' },
  globals: { surface: 'admin' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

function Duplicates({
  item,
  locked = null,
  onDecide = async () => true,
  pending = null,
}: {
  item: DuplicatesItem;
  locked?: DecidedState | null;
  onDecide?: (verb: DuplicateVerb) => Promise<boolean>;
  pending?: DuplicateVerb | null;
}) {
  const [top, setTop] = useState<PairSide>('a');
  return (
    <StoryPane now={DUPLICATES_NOW}>
      {(pane) => (
        <DuplicatesInspector
          item={item}
          locked={locked}
          now={DUPLICATES_NOW}
          top={top}
          map={item.b === null ? null : <StillPair item={item} top={top} onTop={setTop} />}
          bodyLink={<a href={`/admin/body/${top === 'a' ? item.a.id : item.b?.id}`}>Open</a>}
          onDecide={onDecide}
          pending={pending}
          pane={pane}
          timeZone={STORY_ZONE}
        />
      )}
    </StoryPane>
  );
}

const decide = fn(async (_verb: DuplicateVerb) => true);

const bar = (q: HTMLElement) =>
  [...q.querySelectorAll<HTMLElement>('[role="toolbar"]')].find(
    (t) => t.closest('[data-slot="action-bar-measure"]') === null,
  );

/** 4.1 as the board draws it: both outlines, why, side by side, kept either way, the three verbs. */
export const FactsPresent: Story = {
  render: () => pair(() => <Duplicates item={MOORE} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await expect(s.getByText('A · OSM · 3,052 ac')).toBeVisible();
      await expect(s.getByText('B · NHD · 3,071 ac')).toBeVisible();
      await expect(s.getByText('Overlap 91 %')).toBeVisible();
      await expect(s.getByText('The merge found the outlines overlap')).toBeVisible();
      await expect(s.getByText('3 of 8 fields differ')).toBeVisible();
      await expect(
        s.getByText('Kept either way: both states, NH and VT; A’s 4 reports and its landmark.'),
      ).toBeVisible();
      await expect(s.getByText('4 reports · 1 landmark · 1 ask')).toBeVisible();
      for (const name of [/^Keep A/, /^Keep B/, /^Not duplicates/]) {
        await expect(within(must(bar(q))).getByRole('button', { name })).toBeVisible();
      }
      await expect(s.queryByRole('button', { name: /Looks right/ })).toBeNull();
      const pane = must(q.querySelector<HTMLElement>('[data-pane="inspector"]'));
      await waitFor(() => expect(pane.scrollWidth).toBeLessThanOrEqual(pane.clientWidth));
    }
  },
};

/** The switch swaps which outline is the shore, and the legend's strokes follow it. */
export const BOnTop: Story = {
  render: () => pair(() => <Duplicates item={MOORE} onDecide={decide} />),
  play: async ({ canvasElement }) => {
    decide.mockClear();
    const q = must(quads(canvasElement)[0]);
    const s = within(q);
    const map = must(q.querySelector<HTMLElement>('[data-slot="outline-pair"]'));
    await expect(map).toHaveAttribute('data-top', 'a');
    await userEvent.click(s.getByRole('button', { name: /B on top/ }));
    await expect(map).toHaveAttribute('data-top', 'b');
    await userEvent.click(within(must(bar(q))).getByRole('button', { name: /^Keep B/ }));
    await expect(decide).toHaveBeenCalledWith('keepB');
  },
};

/** Flagged by a catalog id: no overlap measured, no reason stored — each said, never guessed. */
export const NotRecorded: Story = {
  render: () => pair(() => <Duplicates item={MOORE_NOT_MEASURED} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await expect(s.getByText('Overlap not measured')).toBeVisible();
      await expect(
        s.getByText('Not recorded: this pair was flagged before the reason was kept.'),
      ).toBeVisible();
      await expect(s.getByText('Not recorded until the next campaign')).toBeVisible();
      await expect(q.querySelector('[data-slot="duplicates-kept"]')).toBeNull();
    }
  },
};

/** Merged by another staff member: the lock, no bar. */
export const DecidedAndLocked: Story = {
  render: () => pair(() => <Duplicates item={MOORE_DECIDED} locked={MOORE_LOCK} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await expect(bar(q)).toBeUndefined();
      await expect(must(within(q).getAllByText(/Kate Donovan/)[0])).toBeVisible();
    }
  },
};

/** Every verb refused: no bar, the refusal said once in the body. */
export const Refused: Story = {
  render: () => pair(() => <Duplicates item={MOORE_REFUSED} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await expect(bar(q)).toBeUndefined();
      await expect(
        within(q).getAllByText('A skater’s drawing of this water is still in review in the Inbox.'),
      ).toHaveLength(1);
    }
  },
};

/** One verb refused for its own reason: the other two drawn, the one said with its verb. */
export const KeepBRefused: Story = {
  render: () => pair(() => <Duplicates item={MOORE_KEEP_B_REFUSED} />),
  play: async ({ canvasElement }) => {
    const q = must(quads(canvasElement)[0]);
    const b = within(must(bar(q)));
    await expect(b.getByRole('button', { name: /^Keep A/ })).toBeVisible();
    await expect(b.queryByRole('button', { name: /^Keep B/ })).toBeNull();
    await expect(within(q).getByText('B is a skater’s drawing; keep the catalog’s.')).toBeVisible();
  },
};

/** Settled as distinct once, asked again because a catalog paired them again (D306). */
export const AskedAgain: Story = {
  render: () => pair(() => <Duplicates item={MOORE_ASKED_AGAIN} />),
  play: async ({ canvasElement }) => {
    const s = within(must(quads(canvasElement)[0]));
    await expect(
      s.getByText(/Asked again: Kate Donovan settled it on .* \(not duplicates\)/),
    ).toBeVisible();
  },
};

/** One catalog's feature twice: what the merge folded in, and only *Looks right*. */
export const CatalogTwice: Story = {
  render: () => pair(() => <Duplicates item={CRYSTAL_TWICE} onDecide={decide} />),
  play: async ({ canvasElement }) => {
    decide.mockClear();
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await expect(s.getByText('nhd/2071890 · 389 ac')).toBeVisible();
      await expect(q.querySelector('[data-slot="outline-pair"]')).toBeNull();
      await expect(s.getByText('6 reports')).toBeVisible();
    }
    const q = must(quads(canvasElement)[0]);
    const b = within(must(bar(q)));
    await expect(b.queryByRole('button', { name: /Keep/ })).toBeNull();
    await userEvent.click(b.getByRole('button', { name: /Looks right/ }));
    await expect(decide).toHaveBeenCalledWith('looksRight');
  },
};

/** The same, before the campaign that records what was folded in. */
export const CatalogTwiceNotRecorded: Story = {
  render: () => pair(() => <Duplicates item={CRYSTAL_NOT_RECORDED} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await expect(
        within(q).getAllByText('Not recorded until the next campaign').length,
      ).toBeGreaterThanOrEqual(2);
    }
  },
};

/** A flagged body with no partner on file: *Looks right* only. */
export const Solo: Story = {
  render: () => pair(() => <Duplicates item={SOLO} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await expect(s.getByText(/no partner is on file any more/)).toBeVisible();
      await expect(within(must(bar(q))).getByRole('button', { name: /Looks right/ })).toBeVisible();
    }
  },
};

/** A decision on its way: the pressed verb spins, every other waits. */
export const Pending: Story = {
  render: () => pair(() => <Duplicates item={MOORE} pending="keepA" />),
  play: async ({ canvasElement }) => {
    const q = must(quads(canvasElement)[0]);
    const b = within(must(bar(q)));
    await expect(b.getByRole('button', { name: /^Keep B/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  },
};
