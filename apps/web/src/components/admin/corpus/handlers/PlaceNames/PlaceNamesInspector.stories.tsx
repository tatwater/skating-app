import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { must } from '@/components/kit/storyKit';

import type { DecidedState } from '../../../inspector/InspectorFrame';
import { pair, quads, StoryPane } from '../CorpusInspectorStory';
import { type PlaceNameDecision, PlaceNamesInspector } from './PlaceNamesInspector';
import {
  FLATS,
  FLATS_DISMISSED,
  HEROS,
  HEROS_PLACED,
  HEROS_PLACED_LOCK,
  HEROS_REFUSED,
  NARROWS,
  PLACES_NOW,
  TOWN_LINE,
} from './placeNamesFixtures';
import type { PlaceNameItem } from './placeNamesModel';
import { storyOutline, useStorySearch } from './placeNamesStory';

/**
 * Board 4.7 and the states a place name can be in — the lakes it met with one suggested, none
 * suggested, on a lake from the emails, neither a lake nor a lake met, placed (locked), dismissed
 * (*Reopen*), every verb refused — at the inspector's width in both modes. The real frame.
 */
const meta = {
  title: 'Admin/Corpus/Handlers/Place names',
  parameters: { layout: 'fullscreen' },
  globals: { surface: 'admin' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

function Places({
  item,
  locked = null,
  onDecide = async () => true,
}: {
  item: PlaceNameItem;
  locked?: DecidedState | null;
  onDecide?: (d: PlaceNameDecision) => Promise<boolean>;
}) {
  const search = useStorySearch();
  return (
    <StoryPane now={PLACES_NOW}>
      {(pane) => (
        <PlaceNamesInspector
          item={item}
          locked={locked}
          now={PLACES_NOW}
          outlineOf={storyOutline}
          search={search}
          onDecide={onDecide}
          pending={null}
          pane={pane}
        />
      )}
    </StoryPane>
  );
}

const decide = fn(async (_d: PlaceNameDecision) => true);

const bar = (q: HTMLElement) =>
  [...q.querySelectorAll<HTMLElement>('[role="toolbar"]')].find(
    (t) => t.closest('[data-slot="action-bar-measure"]') === null,
  );

/** 4.7 as the board draws it: three spellings, three lakes, Lake Champlain suggested and picked. */
export const LakesMet: Story = {
  render: () => pair(() => <Places item={HEROS} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await expect(s.getByText('All on skating days')).toBeVisible();
      await expect(s.getByText('1 state')).toBeVisible();
      await expect(s.getAllByText('Suggested')).toHaveLength(2);
      await expect(s.getByRole('radio', { name: 'Lake Champlain' })).toBeChecked();
      await expect(s.getByRole('button', { name: /Set Lake Champlain/ })).toBeVisible();
      await expect(s.getByRole('button', { name: /^Dismiss/ })).toBeVisible();
      await expect(s.getByText('4 emails')).toBeInTheDocument();
      await expect(q.querySelectorAll('[data-slot="outline-thumb"] svg')).toHaveLength(3);
      const pane = must(q.querySelector<HTMLElement>('[data-pane="inspector"]'));
      await waitFor(() => expect(pane.scrollWidth).toBeLessThanOrEqual(pane.clientWidth + 1));
    }
  },
};

/** Picking another lake renames the bar's button; *Dismiss* opens its five reasons. */
export const PickAndDismiss: Story = {
  render: () => pair(() => <Places item={HEROS} onDecide={decide} />),
  play: async ({ canvasElement }) => {
    decide.mockClear();
    const s = within(must(quads(canvasElement)[0]));
    await userEvent.click(s.getByRole('radio', { name: 'Lake Carmi' }));
    await userEvent.click(s.getByRole('button', { name: /Set Lake Carmi/ }));
    await expect(decide).toHaveBeenCalledWith(
      expect.objectContaining({ verb: 'setLake', lake: 'Lake Carmi' }),
    );
    await userEvent.click(s.getByRole('button', { name: /^Dismiss/ }));
    const menu = await waitFor(() =>
      must(document.querySelector<HTMLElement>('[data-slot="place-names-dismiss-menu"]')),
    );
    await userEvent.click(within(menu).getByText('Too vague'));
    await expect(decide).toHaveBeenCalledWith({ verb: 'dismissPlaceName', reason: 'too_vague' });
  },
};

/** Board `?pick=flats`: four lakes met and none suggested — no pick, no *Set*, until one is made. */
export const NoneSuggested: Story = {
  render: () => pair(() => <Places item={FLATS} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await expect(s.queryByText('Suggested')).toBeNull();
      await expect(s.queryByRole('button', { name: /^Set / })).toBeNull();
      for (const r of s.getAllByRole('radio')) await expect(r).not.toBeChecked();
    }
  },
};

/** On Mascoma Lake from the emails: *Now* on its card, no *Set* for the lake it is already on. */
export const OnALake: Story = {
  render: () => pair(() => <Places item={NARROWS} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await expect(s.getByText('Now')).toBeVisible();
      await expect(s.queryByRole('button', { name: /^Set / })).toBeNull();
      await expect(s.getByText('9 on skating days')).toBeVisible();
    }
  },
};

/** Neither a lake nor a lake met: *Another lake* finds one, and *Set* names it. */
export const NoLakeMet: Story = {
  render: () => pair(() => <Places item={TOWN_LINE} onDecide={decide} />),
  play: async ({ canvasElement }) => {
    decide.mockClear();
    const s = within(must(quads(canvasElement)[0]));
    await expect(q0(canvasElement).querySelector('[data-slot="lake-cards"]')).toBeNull();
    await userEvent.type(s.getByRole('searchbox', { name: 'Search any body' }), 'pleasant');
    await userEvent.click(s.getByRole('button', { name: /Pleasant Lake/ }));
    await expect(s.getByRole('radio', { name: 'Pleasant Lake' })).toBeChecked();
    await userEvent.click(s.getByRole('button', { name: /Set Pleasant Lake/ }));
    await expect(decide).toHaveBeenCalledWith(
      expect.objectContaining({ verb: 'setLake', lake: 'Pleasant Lake' }),
    );
  },
};

const q0 = (root: HTMLElement) => must(quads(root)[0]);

/** The spellings changed in place: a dot makes one the name, × removes one, a new one is added. */
export const ChangeSpellings: Story = {
  render: () => pair(() => <Places item={HEROS} onDecide={decide} />),
  play: async ({ canvasElement }) => {
    decide.mockClear();
    const s = within(q0(canvasElement));
    await userEvent.click(s.getByRole('button', { name: 'Make “Heros Welcome” the name' }));
    await expect(decide).toHaveBeenCalledWith({
      verb: 'setSpellings',
      change: { kind: 'name', spelling: 'Heros Welcome' },
    });
    await userEvent.click(
      s.getByRole('button', { name: 'Not this place: remove “the Hero’s Welcome store”' }),
    );
    await userEvent.click(s.getByRole('button', { name: /Add a spelling/ }));
    await userEvent.type(
      s.getByRole('textbox', { name: 'A new spelling' }),
      'Heroes Welcome{Enter}',
    );
    await expect(decide).toHaveBeenLastCalledWith({
      verb: 'setSpellings',
      change: { kind: 'add', spelling: 'Heroes Welcome' },
    });
  },
};

/** Placed by another staff member: the lock, no bar, the spellings and lakes read only. */
export const PlacedAndLocked: Story = {
  render: () => pair(() => <Places item={HEROS_PLACED} locked={HEROS_PLACED_LOCK} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await expect(bar(q)).toBeUndefined();
      await expect(must(s.getAllByText(/Kate Donovan/)[0])).toBeVisible();
      await expect(s.queryByRole('button', { name: /Add a spelling/ })).toBeNull();
      await expect(s.queryByRole('searchbox')).toBeNull();
    }
  },
};

/** Dismissed as too vague: the reason said, and *Reopen* its one verb. */
export const Dismissed: Story = {
  render: () => pair(() => <Places item={FLATS_DISMISSED} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await expect(s.getByText('Dismissed as too vague')).toBeVisible();
      await expect(s.getByRole('button', { name: /Reopen/ })).toBeVisible();
      await expect(s.queryByRole('button', { name: /^Dismiss/ })).toBeNull();
    }
  },
};

/** Every verb refused: no bar, the refusal said once, the chips read only. */
export const Refused: Story = {
  render: () => pair(() => <Places item={HEROS_REFUSED} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await expect(bar(q)).toBeUndefined();
      await expect(s.getAllByText('You need the place names permission.')).toHaveLength(1);
      await expect(s.queryByRole('button', { name: /Add a spelling/ })).toBeNull();
    }
  },
};
