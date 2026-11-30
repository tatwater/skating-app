import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { must } from '@/components/kit/storyKit';

import type { DecidedState } from '../../../inspector/InspectorFrame';
import { isTaskView } from '../../corpusTypes';
import {
  BOARD_PANE,
  LIBRARY_PANE,
  pair,
  quads,
  STORY_ZONE,
  StoryPane,
} from '../CorpusInspectorStory';
import { RecurrenceInspector } from './RecurrenceInspector';
import {
  CRYSTAL,
  MASCOMA,
  MASCOMA_DECIDED,
  MASCOMA_REFUSED,
  ONE_WINTER,
  RECURRENCE_NOW,
  SUPPRESSED,
  UNDATED,
} from './recurrenceFixtures';
import { patternBodyPath, type RecurrenceDecision, type RecurrenceItem } from './recurrenceModel';
import { StillRecurrenceMap } from './recurrenceStory';
import { RECURRENCE_WORDS as W } from './recurrenceWords';

/**
 * Board 4.8 and the states a pattern can be in — every fact recorded, a pattern computed before its
 * pins' dates were kept (no ticks, no shape), decided and locked, every verb refused, and the
 * read-only tabs' patterns (Suppressed, with *Unsuppress*; 1 winter) — at the library's inspector
 * width (the lane's layout, 380) in both modes. The real frame; the map a still over the lake's real
 * shore.
 */
const meta = {
  title: 'Admin/Corpus/Handlers/Recurrence',
  parameters: { layout: 'fullscreen' },
  globals: { surface: 'admin' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

function Recurrence({
  item,
  locked = null,
  onDecide = async () => true,
  width = LIBRARY_PANE.width,
}: {
  item: RecurrenceItem;
  locked?: DecidedState | null;
  onDecide?: (d: RecurrenceDecision) => Promise<boolean>;
  /** The pane's width: the library's, unless the inspector has the page. */
  width?: number;
}) {
  const path = isTaskView(item) ? patternBodyPath(item.body.id) : null;
  return (
    <StoryPane now={RECURRENCE_NOW} width={width} height={LIBRARY_PANE.height}>
      {(pane) => (
        <RecurrenceInspector
          item={item}
          locked={locked}
          now={RECURRENCE_NOW}
          map={(height) => <StillRecurrenceMap item={item} height={height} />}
          {...(path !== null && {
            bodyLink: <a href={path}>Open in Body</a>,
            bodyLinkLabel: W.openInBody,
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

const decide = fn(async (_d: RecurrenceDecision) => true);

/**
 * Everything whole at the library's width: the head, the scroll and the pins no wider than the
 * pane; the stats side by side, *Seen*'s figure and unit never running into *Pins*.
 */
async function expectWhole(q: HTMLElement) {
  for (const name of ['inbox-inspector-head', 'inbox-inspector-scroll', 'recurrence-pins']) {
    const el = must(q.querySelector<HTMLElement>(`[data-slot="${name}"]`));
    await expect(el.scrollWidth, name).toBeLessThanOrEqual(el.clientWidth + 1);
  }
  const cells = [
    ...q.querySelectorAll<HTMLElement>('[data-slot="recurrence-stats"] [data-slot="stat-cell"]'),
  ];
  await expect(cells).toHaveLength(3);
  for (const [i, cell] of cells.entries()) {
    const value = must(cell.querySelector<HTMLElement>('[data-slot="value"]'));
    await expect(value.scrollWidth).toBeLessThanOrEqual(value.clientWidth + 1);
    const next = cells[i + 1];
    if (next !== undefined) {
      await expect(value.getBoundingClientRect().right).toBeLessThanOrEqual(
        next.getBoundingClientRect().left + 1,
      );
    }
  }
}

const bar = (q: HTMLElement) =>
  [...q.querySelectorAll<HTMLElement>('[role="toolbar"]')].find(
    (t) => t.closest('[data-slot="action-bar-measure"]') === null,
  );

/** 4.8 as the board draws it: Mascoma Lake's ridge, every fact on file. */
export const FactsPresent: Story = {
  name: 'Facts present',
  render: () => pair(() => <Recurrence item={MASCOMA} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await expectWhole(q);
      await expect(s.getByText('Mascoma Lake')).toBeVisible();
      await expect(s.getByText('Computed 2 Jul')).toBeVisible();
      await expect(s.getByRole('button', { name: W.recompute })).toBeVisible();
      await expect(s.getByText('3 / 4')).toBeVisible();
      await expect(s.getByText('No pins in 2024–25')).toBeVisible();
      await expect(s.getByText('From 4 people')).toBeVisible();
      await expect(s.getByText('Near Black Point')).toBeVisible();
      // The pins, the representative marked.
      const pins = s.getByRole('table', { name: W.pinsTable });
      await expect(within(pins).getAllByRole('row')).toHaveLength(8);
      await expect(within(pins).getByRole('img', { name: W.representative })).toBeVisible();
      // Becomes: the suggested type, the shape, the note's placeholder (GR50).
      await expect(s.getByText('Suggested')).toBeVisible();
      await expect(s.getByText('Kate Donovan’s line, 20 m buffer')).toBeVisible();
      await expect(s.getByPlaceholderText('e.g. Reported here in most winters')).toBeVisible();
      await expect(s.getByText('The shape it would keep')).toBeVisible();
      const b = must(bar(q));
      await expect(within(b).getByRole('button', { name: /Promote/ })).toBeVisible();
      await expect(within(b).getByRole('button', { name: /Suppress/ })).toBeVisible();
      const pane = must(q.querySelector<HTMLElement>('[data-pane="inspector"]'));
      await waitFor(() => expect(pane.scrollWidth).toBeLessThanOrEqual(pane.clientWidth));
    }
  },
};

/** A decision needs a reason: pressed without one, the field says so; with one, it is sent. */
export const ReasonFirst: Story = {
  name: 'A reason first',
  render: () => pair(() => <Recurrence item={MASCOMA} onDecide={decide} />),
  play: async ({ canvasElement }) => {
    decide.mockClear();
    const q = must(quads(canvasElement)[0]);
    const s = within(q);
    await expectWhole(q);
    await userEvent.click(within(must(bar(q))).getByRole('button', { name: /Suppress/ }));
    await expect(decide).not.toHaveBeenCalled();
    await expect(s.getByText(W.reasonNeeded)).toBeVisible();
    await userEvent.type(s.getByPlaceholderText(W.reasonPlaceholder), 'Three people, one shadow');
    await expect(s.queryByText(W.reasonNeeded)).toBeNull();
    await userEvent.click(within(must(bar(q))).getByRole('button', { name: /Promote/ }));
    await expect(decide).toHaveBeenCalledWith({
      verb: 'promotePattern',
      type: 'recurring_pressure_ridge',
      note: '',
      reason: 'Three people, one shadow',
    });
  },
};

/** A pattern held by a candidate, a point's shape. */
export const AlsoACandidate: Story = {
  name: 'Also a candidate',
  render: () => pair(() => <Recurrence item={CRYSTAL} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await expectWhole(q);
      await expect(s.getByText('No pins in 2022–23, 2023–24')).toBeVisible();
      await expect(s.getByText('Kate Donovan’s point, 8 m radius')).toBeVisible();
    }
  },
};

/** Not recorded: a pattern computed before its pins' dates were kept — no shape, no suggestion. */
export const NotRecorded: Story = {
  name: 'Not recorded',
  render: () => pair(() => <Recurrence item={UNDATED} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await expectWhole(q);
      await expect(s.getByText(W.noShape)).toBeVisible();
      await expect(s.getAllByText(W.notRecorded).length).toBeGreaterThan(0);
      await expect(s.queryByText('Suggested')).toBeNull();
    }
  },
};

/** Decided: locked, no bar, who decided. */
export const Decided: Story = {
  render: () =>
    pair(() => (
      <Recurrence
        item={MASCOMA_DECIDED}
        locked={{
          by: 'Sarah Berman',
          at: RECURRENCE_NOW - 7_200_000,
          decisionWord: 'promoted',
          byMe: false,
          actionId: 'mamascoma',
        }}
      />
    )),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await expectWhole(q);
      await expect(s.queryByRole('button', { name: /Promote/ })).toBeNull();
      await expect(s.queryByText(W.becomes)).toBeNull();
      await expect(s.getAllByText(/Sarah Berman/).length).toBeGreaterThan(0);
    }
  },
};

/** Refused: each refusal said once in the body, never a button; Recompute still offered. */
export const Refused: Story = {
  render: () => pair(() => <Recurrence item={MASCOMA_REFUSED} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await expectWhole(q);
      await expect(s.getAllByText(/recomputed since the pass opened/)).toHaveLength(1);
      await expect(s.queryByRole('button', { name: /Promote/ })).toBeNull();
      await expect(s.getByRole('button', { name: W.recompute })).toBeVisible();
    }
  },
};

/** The Suppressed tab's pattern: no task, no body — *Unsuppress*, with its reason. */
export const Suppressed: Story = {
  render: () => pair(() => <Recurrence item={SUPPRESSED} onDecide={decide} />),
  play: async ({ canvasElement }) => {
    decide.mockClear();
    const q = must(quads(canvasElement)[0]);
    const s = within(q);
    await expectWhole(q);
    await expect(s.getByText(W.readOnlyNote.suppressed)).toBeVisible();
    await expect(s.queryByRole('link', { name: /Open in Body/ })).toBeNull();
    await expect(s.queryByRole('button', { name: W.recompute })).toBeNull();
    await userEvent.type(s.getByPlaceholderText(W.unsuppressReasonPlaceholder), 'One more look');
    await userEvent.click(within(must(bar(q))).getByRole('button', { name: /Unsuppress/ }));
    await expect(decide).toHaveBeenCalledWith({
      verb: 'unsuppressPattern',
      reason: 'One more look',
    });
  },
};

/** The 1 winter tab's pattern: read only. */
export const OneWinter: Story = {
  name: 'One winter',
  render: () => pair(() => <Recurrence item={ONE_WINTER} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const s = within(q);
      await expectWhole(q);
      await expect(s.getByText(W.readOnlyNote.oneWinter)).toBeVisible();
      await expect(bar(q)).toBeUndefined();
    }
  },
};

/** A long lake, a long place and the longest type, at the library's width: they wrap, nothing runs over. */
export const LongNames: Story = {
  name: 'Long names',
  render: () =>
    pair(() => (
      <Recurrence
        item={{
          ...MASCOMA,
          body: { ...MASCOMA.body, name: 'Lake Memphremagog' },
          lake: 'Lake Memphremagog',
          place: 'Between Province Island and the border buoys',
          type: 'spring_current',
          family: 'spring',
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

/**
 * The inspector given the page (below three columns, a pattern open): the stats share the width in
 * thirds, as they do wherever there is room — *Seen* takes only as much more as its figure needs.
 */
export const FullWidth: Story = {
  name: 'Full width',
  render: () => pair(() => <Recurrence item={MASCOMA} width={BOARD_PANE.width} />),
  play: async ({ canvasElement }) => {
    for (const q of quads(canvasElement)) {
      const cells = [
        ...q.querySelectorAll<HTMLElement>(
          '[data-slot="recurrence-stats"] [data-slot="stat-cell"]',
        ),
      ].map((c) => c.getBoundingClientRect().width);
      await expect(cells).toHaveLength(3);
      for (const w of cells) await expect(Math.abs(w - (cells[1] ?? 0))).toBeLessThanOrEqual(1);
    }
  },
};
