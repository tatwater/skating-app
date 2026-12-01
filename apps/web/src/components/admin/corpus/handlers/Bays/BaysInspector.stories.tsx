import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, within } from 'storybook/test';

import { must } from '@/components/kit/storyKit';

import type { DecidedState } from '../../../inspector/InspectorFrame';
import type { Loadable } from '../../../reads/consoleReads';
import type { BayParentsView } from '../../corpusTypes';
import { decidedStateOf } from '../../inspector/corpusLock';
import { pair, quads, STORY_ZONE, StoryPane } from '../CorpusInspectorStory';
import { type BayDecision, BaysInspector } from './BaysInspector';
import {
  BAYS_NOW,
  HEBRON,
  HEBRON_ASKED_AGAIN,
  HEBRON_DECIDED,
  HEBRON_LOCK,
  HEBRON_NOT_MEASURED,
  HEBRON_PARENTS,
  HEBRON_RECLASSED_ELSEWHERE,
  HEBRON_REFUSED,
  HEBRON_REFUSED_PARENTS,
  MELVIN,
  MELVIN_PARENTS,
  SNOWS_COVE,
  SNOWS_COVE_PARENTS,
} from './baysFixtures';
import type { BaysItem, BayVerb } from './baysModel';
import { StillBay } from './baysStory';

/**
 * Board 4.5 and the states an orphan bay can be in — measured with its candidates, not measured
 * yet, decided and locked, every verb refused, asked again, the candidates' read on its way and
 * failed; Melvin Bay, which its lake already holds (the fold, D323); Snow's Cove, which only touches
 * its lake (a landmark on its shore, D329) — at the inspector's width in
 * both modes. The real frame; the map a still over the board's real outlines.
 */
const meta = {
  title: 'Admin/Corpus/Handlers/Orphan bays',
  parameters: { layout: 'fullscreen' },
  globals: { surface: 'admin' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

function Bays({
  item,
  parents = HEBRON_PARENTS,
  locked = null,
  onDecide = async () => true,
  pending = null,
}: {
  item: BaysItem;
  /** `'loading'`: the read on its way (a default parameter can't be `undefined`). */
  parents?: Loadable<BayParentsView> | 'loading';
  locked?: DecidedState | null;
  onDecide?: (d: BayDecision) => Promise<boolean>;
  pending?: BayVerb | null;
}) {
  return (
    <StoryPane now={BAYS_NOW}>
      {(pane) => (
        <BaysInspector
          item={item}
          locked={locked}
          now={BAYS_NOW}
          parents={parents === 'loading' ? undefined : parents}
          map={(picked) => <StillBay item={item} picked={picked} />}
          bodyLink={<a href={`/admin/body/${item.body.id}`}>Open</a>}
          onDecide={onDecide}
          pending={pending}
          pane={pane}
          timeZone={STORY_ZONE}
        />
      )}
    </StoryPane>
  );
}

const decide = fn(async (_d: BayDecision) => true);

const bar = (q: HTMLElement) =>
  [...q.querySelectorAll<HTMLElement>('[role="toolbar"]')].find(
    (t) => t.closest('[data-slot="action-bar-measure"]') === null,
  );

/** 4.5 as the board draws it: Newfound Lake suggested and picked, the bar naming it. */
export const FactsPresent: Story = {
  render: () => pair(() => <Bays item={HEBRON} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await expect(s.getByRole('radio', { name: 'Newfound Lake' })).toBeChecked();
      await expect(s.getByText('Smaller than the bay, so it can’t hold it')).toBeVisible();
      await expect(s.getByText('48 of 112 ac')).toBeVisible();
      await expect(s.getByText('48 ac: the water inside the shore')).toBeVisible();
      await expect(s.getByText('Newfound Lake › Hebron Bay')).toBeVisible();
      await expect(s.getByText('2, both move with it')).toBeVisible();
      const b = within(must(bar(q)));
      await expect(b.getByRole('button', { name: /Make a bay of Newfound Lake/ })).toBeVisible();
      await expect(b.getByRole('button', { name: /Demote to landmark/ })).toBeVisible();
      await expect(b.getByRole('button', { name: /Not a bay/ })).toBeVisible();
      await expect(b.queryByRole('button', { name: /Fold into/ })).toBeNull();
    }
  },
};

/** *Make a bay* sends the parent picked; *Not a bay* opens its classes. */
export const MakeABay: Story = {
  render: () => pair(() => <Bays item={HEBRON} onDecide={decide} />),
  play: async ({ canvasElement }) => {
    decide.mockClear();
    const q = must(quads(canvasElement)[0]);
    const b = within(must(bar(q)));
    await userEvent.click(b.getByRole('button', { name: /Make a bay of Newfound Lake/ }));
    await expect(decide).toHaveBeenCalledWith(
      expect.objectContaining({
        verb: 'makeBay',
        parent: expect.objectContaining({ name: 'Newfound Lake' }),
      }),
    );
    await userEvent.click(b.getByRole('button', { name: /Not a bay/ }));
    await userEvent.click(await within(document.body).findByRole('menuitem', { name: 'Wetland' }));
    await expect(decide).toHaveBeenCalledWith({
      verb: 'notABay',
      bodyClass: 'wetland',
      shown: 'bay',
      evidence: 'outline:hebron-bay',
    });
  },
};

/** Not measured yet: the list's *Being measured*, the candidates read live all the same. */
export const NotRecorded: Story = {
  render: () => pair(() => <Bays item={HEBRON_NOT_MEASURED} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await expect(within(q).getByRole('radio', { name: 'Newfound Lake' })).toBeChecked();
    }
  },
};

/** The candidates on their way, then failed: no parent lever until they are in. */
export const CandidatesLoading: Story = {
  render: () => pair(() => <Bays item={HEBRON} parents="loading" />),
  play: async ({ canvasElement }) => {
    const q = must(quads(canvasElement)[0]);
    const b = within(must(bar(q)));
    await expect(b.queryByRole('button', { name: /Make a bay/ })).toBeNull();
    await expect(b.getByRole('button', { name: /Not a bay/ })).toBeVisible();
  },
};

export const CandidatesFailed: Story = {
  render: () =>
    pair(() => <Bays item={HEBRON} parents={{ failed: true, pending: false, retry: () => {} }} />),
  play: async ({ canvasElement }) => {
    const q = must(quads(canvasElement)[0]);
    await expect(within(q).getByText('Who could hold it couldn’t be read')).toBeVisible();
  },
};

/** Made a bay by another staff member: the lock, no bar, the holders read only. */
export const DecidedAndLocked: Story = {
  render: () => pair(() => <Bays item={HEBRON_DECIDED} locked={HEBRON_LOCK} parents="loading" />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await expect(bar(q)).toBeUndefined();
      await expect(must(within(q).getAllByText(/Kate Donovan/)[0])).toBeVisible();
      await expect(within(q).getByText('Held by')).toBeVisible();
    }
  },
};

/** Reclassed in the Body console (Co39): the lock says who and *reclassed elsewhere*, no bar. */
export const ReclassedElsewhere: Story = {
  render: () =>
    pair(() => (
      <Bays
        item={HEBRON_RECLASSED_ELSEWHERE}
        locked={decidedStateOf(
          'orphanBays',
          HEBRON_RECLASSED_ELSEWHERE.decided as NonNullable<BaysItem['decided']>,
        )}
        parents="loading"
      />
    )),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await expect(bar(q)).toBeUndefined();
      await expect(must(within(q).getAllByText(/Kate Donovan/)[0])).toBeVisible();
      await expect(must(within(q).getAllByText(/reclassed elsewhere/)[0])).toBeVisible();
    }
  },
};

/** Every verb refused: no bar, the refusal said once in the body. */
export const Refused: Story = {
  render: () => pair(() => <Bays item={HEBRON_REFUSED} parents={HEBRON_REFUSED_PARENTS} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await expect(bar(q)).toBeUndefined();
      await expect(
        within(q).getAllByText('Hebron Bay was merged into another body since this was asked.')
          .length,
      ).toBeGreaterThan(0);
    }
  },
};

/** Settled once, asked again because its outline changed. */
export const AskedAgain: Story = {
  render: () => pair(() => <Bays item={HEBRON_ASKED_AGAIN} />),
  play: async ({ canvasElement }) => {
    await expect(
      within(must(quads(canvasElement)[0])).getByText(/Asked again: Kate Donovan settled it on/),
    ).toBeVisible();
  },
};

/** Melvin Bay: its lake already holds a bay of the name — the fold is offered (D323). */
export const FoldOffered: Story = {
  render: () => pair(() => <Bays item={MELVIN} parents={MELVIN_PARENTS} onDecide={decide} />),
  play: async ({ canvasElement }) => {
    decide.mockClear();
    const q = must(quads(canvasElement)[0]);
    const b = within(must(bar(q)));
    await expect(within(q).getByText(/Melvin Bay is already there/)).toBeVisible();
    // Four long buttons are wider than the pane: the bar folds what doesn't fit into *More*.
    const fold =
      b.queryByRole('button', { name: /Fold into Lake Winnipesaukee’s Melvin Bay/ }) ??
      (await (async () => {
        await userEvent.click(b.getByRole('button', { name: 'More actions' }));
        return within(document.body).findByRole('menuitem', { name: /Fold into/ });
      })());
    await userEvent.click(fold);
    await expect(decide).toHaveBeenCalledWith(expect.objectContaining({ verb: 'foldIntoBay' }));
  },
};

/**
 * Snow's Cove: none of it inside Wequaquet Lake, whose shore it touches (D329). The lake is suggested
 * for a landmark on its shore: *Demote to landmark* is drawn, *Make a bay* isn't — and why is said once
 * in the body, never as a disabled button.
 */
export const TouchingOnly: Story = {
  render: () =>
    pair(() => <Bays item={SNOWS_COVE} parents={SNOWS_COVE_PARENTS} onDecide={decide} />),
  play: async ({ canvasElement }) => {
    decide.mockClear();
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await expect(s.getByRole('radio', { name: 'Wequaquet Lake' })).toBeChecked();
      const b = within(must(bar(q)));
      await expect(b.getByRole('button', { name: /Demote to landmark/ })).toBeEnabled();
      await expect(b.queryByRole('button', { name: /Make a bay/ })).toBeNull();
      await expect(s.getAllByText(/sits beside the lake, not inside it/)).toHaveLength(1);
      // No *As a bay of …*: holding none of it, the lake can't take it as a bay at all.
      await expect(q.querySelector('[data-slot="bays-as-a-bay"]')).toBeNull();
    }
    const q = must(quads(canvasElement)[0]);
    await userEvent.click(within(must(bar(q))).getByRole('button', { name: /Demote to landmark/ }));
    await expect(decide).toHaveBeenCalledWith(
      expect.objectContaining({
        verb: 'bayToLandmark',
        parent: expect.objectContaining({ name: 'Wequaquet Lake' }),
      }),
    );
  },
};
