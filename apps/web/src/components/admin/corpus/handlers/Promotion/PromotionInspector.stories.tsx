import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { must } from '@/components/kit/storyKit';

import type { DecidedState } from '../../../inspector/InspectorFrame';
import { LIBRARY_PANE, pair, quads, STORY_ZONE, StoryPane } from '../CorpusInspectorStory';
import { PromotionInspector } from './PromotionInspector';
import {
  CRYSTAL_PIN,
  CRYSTAL_PROMOTED,
  FAIRLEE_PIN,
  FAIRLEE_REFUSED,
  MOREY_LEFT_HIDDEN,
  MOREY_PIN,
  PROMOTION_NOW,
} from './promotionFixtures';
import {
  type PromotionDecision,
  type PromotionItem,
  patternPath,
  pinBodyPath,
} from './promotionModel';
import { StillPromotionMap } from './promotionStory';
import { PROMOTION_WORDS as W } from './promotionWords';

/**
 * Board 4.9 and the states a candidate can be in — a pin a pattern holds (the board's), one no
 * pattern holds, one archived by its votes, decided (promoted; left hidden) and locked, every verb
 * refused — at the library's inspector width (the lane's layout, 380) in both modes. The real
 * frame; the map a still over the lake's real shore.
 */
const meta = {
  title: 'Admin/Corpus/Handlers/Promotion candidates',
  parameters: { layout: 'fullscreen' },
  globals: { surface: 'admin' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

function Promotion({
  item,
  locked = null,
  onDecide = async () => true,
}: {
  item: PromotionItem;
  locked?: DecidedState | null;
  onDecide?: (d: PromotionDecision) => Promise<boolean>;
}) {
  return (
    <StoryPane now={PROMOTION_NOW} width={LIBRARY_PANE.width} height={LIBRARY_PANE.height}>
      {(pane) => (
        <PromotionInspector
          item={item}
          locked={locked}
          now={PROMOTION_NOW}
          map={(height) => <StillPromotionMap item={item} height={height} />}
          bodyLink={<a href={pinBodyPath(item.body.id)}>Open in Body</a>}
          {...(item.alsoPattern !== null && {
            patternLink: <a href={patternPath(item.alsoPattern.id)}>Recurrence</a>,
          })}
          onDecide={onDecide}
          pending={null}
          pane={pane}
          timeZone={STORY_ZONE}
        />
      )}
    </StoryPane>
  );
}

const decide = fn(async (_d: PromotionDecision) => true);

const bar = (q: HTMLElement) =>
  [...q.querySelectorAll<HTMLElement>('[role="toolbar"]')].find(
    (t) => t.closest('[data-slot="action-bar-measure"]') === null,
  );

/**
 * Everything whole at the library's width: the head, the scroll and each section no wider than the
 * pane, and nothing in a section running past its right edge (a long type, a long lake).
 */
async function expectWhole(q: HTMLElement) {
  for (const name of ['inbox-inspector-head', 'inbox-inspector-scroll']) {
    const el = must(q.querySelector<HTMLElement>(`[data-slot="${name}"]`));
    await expect(el.scrollWidth, name).toBeLessThanOrEqual(el.clientWidth + 1);
  }
  const scroll = must(q.querySelector<HTMLElement>('[data-slot="inbox-inspector-scroll"]'));
  const right = scroll.getBoundingClientRect().right;
  for (const el of scroll.querySelectorAll<HTMLElement>('[data-slot^="promotion-"]')) {
    await expect(el.getBoundingClientRect().right, el.dataset.slot).toBeLessThanOrEqual(right + 1);
  }
}

const lock = (by: string, decisionWord: string): DecidedState => ({
  by,
  at: PROMOTION_NOW - 3 * 3_600_000,
  decisionWord,
  byMe: false,
  actionId: 'macrystal',
});

/** 4.9 as the board draws it: Crystal Lake's gas hole, a pattern holding it. */
export const FactsPresent: Story = {
  name: 'Facts present',
  render: () => pair(() => <Promotion item={CRYSTAL_PIN} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await expectWhole(q);
      await expect(s.getByText('Crystal Lake')).toBeVisible();
      await expect(s.getByText('2025–26')).toBeVisible();
      await expect(s.getByText('Kate Donovan')).toBeVisible();
      await expect(s.getByText('9 Jan 2026')).toBeVisible();
      await expect(s.getByText('4 times · last 2 Mar')).toBeVisible();
      await expect(s.getByText(W.steer(2, 4))).toBeVisible();
      await expect(s.getByText('Suggested')).toBeVisible();
      await expect(s.getByText('Point, 8 m radius · as Kate Donovan drew it')).toBeVisible();
      await expect(s.getByText('Gas hole · 8 m')).toBeVisible();
      const b = must(bar(q));
      await expect(within(b).getByRole('button', { name: /Promote/ })).toBeVisible();
      await expect(within(b).getByRole('button', { name: /Leave hidden/ })).toBeVisible();
      const pane = must(q.querySelector<HTMLElement>('[data-pane="inspector"]'));
      await waitFor(() => expect(pane.scrollWidth).toBeLessThanOrEqual(pane.clientWidth + 1));
    }
  },
};

/** Promote needs a reason; Leave hidden doesn't (it takes nothing away). */
export const ReasonFirst: Story = {
  name: 'A reason to promote',
  render: () => pair(() => <Promotion item={CRYSTAL_PIN} onDecide={decide} />),
  play: async ({ canvasElement }) => {
    decide.mockClear();
    const q = must(quads(canvasElement)[0]);
    const s = within(q);
    await expectWhole(q);
    await userEvent.click(within(must(bar(q))).getByRole('button', { name: /Promote/ }));
    await expect(decide).not.toHaveBeenCalled();
    await expect(s.getByText(W.reasonNeeded)).toBeVisible();
    await userEvent.click(within(must(bar(q))).getByRole('button', { name: /Leave hidden/ }));
    await expect(decide).toHaveBeenLastCalledWith({ verb: 'leaveHidden', reason: '' });
    await userEvent.type(s.getByPlaceholderText(W.reasonPlaceholder), 'Opens every January');
    await userEvent.click(within(must(bar(q))).getByRole('button', { name: /Promote/ }));
    await expect(decide).toHaveBeenLastCalledWith({
      verb: 'promoteCandidate',
      type: 'gas_hole',
      note: '',
      reason: 'Opens every January',
    });
  },
};

/** No pattern holds it: no steer to Recurrence. */
export const NoPattern: Story = {
  name: 'No pattern',
  render: () => pair(() => <Promotion item={MOREY_PIN} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await expectWhole(q);
      await expect(s.queryByText(/Promote the pattern/)).toBeNull();
      await expect(s.getByText('Near Bonnie Oaks dock')).toBeVisible();
    }
  },
};

/** Archived by its votes: the line's stop says so, never *healed*. */
export const ArchivedByVotes: Story = {
  name: 'Archived by votes',
  render: () => pair(() => <Promotion item={FAIRLEE_PIN} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await expectWhole(q);
      await expect(s.getByRole('img', { name: /archived by votes 18 Feb/ })).toBeVisible();
    }
  },
};

/** Decided: promoted, and left hidden — locked, no bar. */
export const Decided: Story = {
  render: () =>
    pair(() => <Promotion item={CRYSTAL_PROMOTED} locked={lock('Sarah Berman', 'promoted')} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await expectWhole(q);
      await expect(s.queryByRole('button', { name: /Promote/ })).toBeNull();
      await expect(s.queryByText(W.becomes)).toBeNull();
    }
  },
};
export const LeftHidden: Story = {
  name: 'Left hidden',
  render: () =>
    pair(() => (
      <Promotion item={MOREY_LEFT_HIDDEN} locked={lock('Matt Steinberg', 'left hidden')} />
    )),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await expectWhole(q);
      // *Reopen* whole in the bar at the library's width.
      const b = must(bar(q));
      const reopen = within(b).getByRole('button', { name: /Reopen/ });
      await expect(reopen).toBeVisible();
      await expect(reopen.getBoundingClientRect().right).toBeLessThanOrEqual(
        b.getBoundingClientRect().right + 1,
      );
    }
  },
};

/** Refused: said once in the body, never a button. */
export const Refused: Story = {
  render: () => pair(() => <Promotion item={FAIRLEE_REFUSED} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await expectWhole(q);
      await expect(s.getAllByText('This pin was hidden since the pass opened.')).toHaveLength(1);
      await expect(bar(q)).toBeUndefined();
    }
  },
};

/** A long lake, a long place and the longest type, at the library's width: they wrap, nothing runs over. */
export const LongNames: Story = {
  name: 'Long names',
  render: () =>
    pair(() => (
      <Promotion
        item={{
          ...MOREY_PIN,
          body: { ...MOREY_PIN.body, name: 'Lake Memphremagog', place: 'Newport, VT' },
          lake: 'Lake Memphremagog',
          place: 'Between Province Island and the border buoys',
          town: 'Newport VT',
        }}
      />
    )),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      await expectWhole(q);
      await expect(within(q).getAllByText(/Lake Memphremagog/).length).toBeGreaterThan(0);
    }
  },
};
