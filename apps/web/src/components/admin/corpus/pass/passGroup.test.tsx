import { zonedInstant } from '@skating/core';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { LANE_COUNTS } from '../../bodies/bodiesFixtures';
import { CorpusLanes } from '../CorpusLanes';
import { BOARD_LANES } from '../corpusBoardFixtures';
import type { CorpusPassView } from '../corpusTypes';
import { TASK_LANES } from '../taskLanes';
import { laneTab, sidebarLanes } from '../useCorpusSidebar';
import { PASS_GROUP } from '../words/corpusWords';
import { lanesWithPass, PASS_STATE_NAMES, PASS_STATES, WIDEST_DONE } from './passFixtures';
import { PASS_OPEN_KEY, passGroupShape, readPassOpen, writePassOpen } from './passGroup';
import {
  notDoneFrom,
  PASS_DECIDED_TAB,
  passGroupView,
  passLaneKicker,
  passOverdue,
  passRowPlace,
  passRowTone,
  passRowValue,
} from './passModel';
import { PASS_WORDS } from './passWords';

const NY = 'America/New_York';

describe('passLaneKicker — the pass lanes’ own kickers (boards 4.8, 4.9)', () => {
  it('Recurrence says its window and the run’s date; Promotion candidates its winter', () => {
    expect(passLaneKicker('recurrence', PASS_STATES.open, NY)).toMatch(
      /^The last 4 winters · Computed \d{1,2} [A-Z][a-z]{2}$/,
    );
    expect(passLaneKicker('recurrence', PASS_STATES.computing, NY)).toBe('The last 4 winters');
    expect(passLaneKicker('promotion', PASS_STATES.open, NY)).toBe('From winter 2025–26');
  });

  it('leaves every other lane, an unread pass and a hidden one to the frame’s count', () => {
    expect(passLaneKicker('knownFeatures', PASS_STATES.open, NY)).toBeNull();
    expect(passLaneKicker('duplicates', PASS_STATES.open, NY)).toBeNull();
    expect(passLaneKicker('recurrence', null, NY)).toBeNull();
    expect(
      passLaneKicker(
        'recurrence',
        { show: 'hidden', season: 2026, computedAt: null, skippedBodies: 0 },
        NY,
      ),
    ).toBeNull();
  });
});

describe('passGroupView — each seasonal state’s shape and words (GR38, GR43, FQ5 (c))', () => {
  it('draws no group for a pass not served, not read, or hidden', () => {
    expect(passGroupView(null)).toEqual({ kind: 'hidden' });
    expect(passGroupView(undefined)).toEqual({ kind: 'hidden' });
    expect(passGroupView(PASS_STATES.hidden)).toEqual({ kind: 'hidden' });
  });

  it('dresses every state before done, its line under the meter, red where the run failed', () => {
    const lines = {
      startsThisWeek: [PASS_WORDS.startsThisWeek, false],
      notStarted: [PASS_WORDS.notStarted, true],
      computing: [PASS_WORDS.computing, false],
      notComputed: [PASS_WORDS.notComputed, true],
      open: ['3 of 10 decided', false],
    } as const;
    for (const [name, [line, alarm]] of Object.entries(lines)) {
      const v = passGroupView(PASS_STATES[name as keyof typeof lines], NY);
      expect(v).toMatchObject({ kind: 'dressed', line, alarm });
    }
  });

  it('measures the meter only once the pass has tasks: never a zero before', () => {
    expect(passGroupView(PASS_STATES.computing)).toMatchObject({ meter: null, counted: false });
    expect(passGroupView(PASS_STATES.open)).toMatchObject({
      meter: { value: 3, max: 10 },
      counted: true,
    });
  });

  it('collapses done, nothing to decide and ended: the short word beside the kicker, the long apart', () => {
    expect(passGroupView(PASS_STATES.done, NY)).toEqual({
      kind: 'collapsed',
      state: 'done',
      summary: '14 Sep',
      long: 'Done 14 Sep',
    });
    expect(passGroupView(WIDEST_DONE, NY)).toMatchObject({ summary: '28 May' });
    expect(passGroupView(PASS_STATES.nothingToDecide, NY)).toMatchObject({
      summary: 'None',
      long: 'Nothing to decide',
    });
    expect(passGroupView(PASS_STATES.ended, NY)).toMatchObject({
      summary: 'Ended',
      long: 'Ended with 3 undecided',
    });
  });

  it('dates a done pass in the viewer’s zone, as every console date', () => {
    // 01:30 UTC on 15 Sep is still 14 Sep in New York.
    const late: CorpusPassView = { ...PASS_STATES.done, at: Date.UTC(2026, 8, 15, 1, 30) };
    expect(passGroupView(late, NY)).toMatchObject({ summary: '14 Sep' });
    expect(passGroupView(late, 'UTC')).toMatchObject({ summary: '15 Sep' });
  });
});

describe('the Overview row and the status bar (GR38, GR43)', () => {
  it('words each state as the sidebar does, the collapsed line in its long form', () => {
    const value = (name: keyof typeof PASS_STATES) =>
      passRowValue(passGroupView(PASS_STATES[name], NY));
    expect(value('hidden')).toBeNull();
    expect(value('open')).toBe('3 of 10 decided');
    expect(value('done')).toBe('Done 14 Sep');
    expect(value('nothingToDecide')).toBe('Nothing to decide');
    expect(value('ended')).toBe('Ended with 3 undecided');
  });

  it('is red where a run failed, amber while it waits on a person, plain otherwise', () => {
    const tone = (name: keyof typeof PASS_STATES) => passRowTone(passGroupView(PASS_STATES[name]));
    expect(tone('notStarted')).toBe('bad');
    expect(tone('notComputed')).toBe('bad');
    expect(tone('open')).toBe('warn');
    expect(tone('computing')).toBe('default');
    expect(tone('done')).toBe('default');
    expect(tone('hidden')).toBe('default');
  });

  it('opens the first lane with an open task, and once done the first lane’s decisions', () => {
    const open = passGroupView(PASS_STATES.open);
    expect(passRowPlace(open, { recurrence: 2, promotion: 1 })).toEqual({
      lane: 'recurrence',
      tab: null,
    });
    expect(passRowPlace(open, { recurrence: 0, promotion: 1 })).toEqual({
      lane: 'promotion',
      tab: null,
    });
    expect(passRowPlace(open, { recurrence: 0, promotion: 0 })).toEqual({
      lane: 'recurrence',
      tab: null,
    });
    expect(passRowPlace(passGroupView(PASS_STATES.done), { recurrence: 0, promotion: 0 })).toEqual({
      lane: 'recurrence',
      tab: 'promoted',
    });
  });

  it('names the pass in the status bar from 1 October of its season while it waits, never once done', () => {
    const oct1 = notDoneFrom(2026);
    expect(oct1).toBe(Date.UTC(2026, 9, 1));
    expect(passOverdue(PASS_STATES.open, oct1 - 1)).toBe(false);
    expect(passOverdue(PASS_STATES.open, oct1)).toBe(true);
    expect(passOverdue(PASS_STATES.notComputed, oct1 + 1)).toBe(true);
    expect(passOverdue(PASS_STATES.done, oct1 + 1)).toBe(false);
    expect(passOverdue(PASS_STATES.hidden, oct1 + 1)).toBe(false);
    expect(passOverdue(null, oct1 + 1)).toBe(false);
  });
});

describe('the sidebar’s lanes with the pass (B01-7d)', () => {
  const ids = (pass: CorpusPassView | null) =>
    sidebarLanes({ ...BOARD_LANES, pass }, LANE_COUNTS).map((l) => l.id);

  it('leaves the pass’s lanes out while the pass is hidden or unread', () => {
    expect(ids(null)).not.toContain('recurrence');
    expect(ids(PASS_STATES.hidden)).not.toContain('known-features');
    expect(ids(PASS_STATES.open)).toEqual(
      expect.arrayContaining(['recurrence', 'promotion', 'known-features']),
    );
  });

  it('counts the pass’s queues only once it opens; Known features, a record, always', () => {
    const lanes = (pass: CorpusPassView) =>
      sidebarLanes(lanesWithPass(BOARD_LANES, pass), LANE_COUNTS);
    const computing = lanes(PASS_STATES.computing);
    expect(computing.find((l) => l.id === 'recurrence')?.count).toBeNull();
    expect(computing.find((l) => l.id === 'known-features')?.count).toEqual({
      count: 12,
      capped: false,
    });
    expect(lanes(PASS_STATES.open).find((l) => l.id === 'recurrence')?.count).toEqual({
      count: 7,
      capped: false,
    });
  });

  it('opens a pass lane on its decisions from the collapsed group (fork 11), else on its first tab', () => {
    const done = passGroupView(PASS_STATES.done);
    const open = passGroupView(PASS_STATES.open);
    expect(laneTab(TASK_LANES.recurrence, done)).toBe(PASS_DECIDED_TAB.recurrence);
    expect(laneTab(TASK_LANES.promotion, done)).toBe('promoted');
    expect(laneTab(TASK_LANES.knownFeatures, done)).toBeNull();
    expect(laneTab(TASK_LANES.recurrence, open)).toBeNull();
    expect(laneTab(TASK_LANES.nameConflicts, done)).toBeNull();
  });
});

/** The sidebar as a route holds it, the pass handed in. */
function Sidebar({ pass }: { pass: CorpusPassView }) {
  const [open, setOpen] = useState(false);
  const shape = passGroupShape(passGroupView(pass, NY), open, setOpen);
  return (
    <CorpusLanes
      lanes={sidebarLanes(lanesWithPass(BOARD_LANES, pass), LANE_COUNTS)}
      groupShapes={shape === null ? {} : { [PASS_GROUP]: shape }}
      selected="active"
      onSelect={() => {}}
    />
  );
}

const groupOrder = () =>
  [
    ...screen
      .getByRole('navigation', { name: 'Corpus' })
      .querySelectorAll('[data-slot="lanes-kicker"], [data-slot="lanes-line"] [id]'),
  ].map((k) => k.textContent);

describe('the pass group’s place (D302, amended)', () => {
  it('moves to the foot on its last decision and back to the top on that decision’s undo', () => {
    const nine: Extract<CorpusPassView, { show: 'dressed' }> = { ...PASS_STATES.open, decided: 9 };
    const view = render(<Sidebar pass={nine} />);
    expect(groupOrder()[0]).toBe(PASS_GROUP);
    // The last decision: done.
    view.rerender(
      <Sidebar
        pass={{ ...PASS_STATES.done, at: zonedInstant(2026, 9, 14, 900, NY) } as CorpusPassView}
      />,
    );
    expect(groupOrder().at(-1)).toBe(PASS_GROUP);
    expect(groupOrder().indexOf('Standing')).toBeLessThan(groupOrder().indexOf(PASS_GROUP));
    // Its undo reopens the pass: the card is back at the top, its lanes in view.
    view.rerender(<Sidebar pass={nine} />);
    expect(groupOrder()[0]).toBe(PASS_GROUP);
    expect(screen.getByText('9 of 10 decided')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Recurrence/ })).toBeVisible();
  });

  it('names the collapsed line by its long form, and opens and closes it', () => {
    render(<Sidebar pass={PASS_STATES.nothingToDecide} />);
    const line = screen.getByRole('button', { name: 'Pre-Season Pass: Nothing to decide' });
    expect(line).toHaveAttribute('aria-expanded', 'false');
    act(() => fireEvent.click(line));
    expect(line).toHaveAttribute('aria-expanded', 'true');
  });

  it('draws every state without a pass lane shown under a hidden pass', () => {
    for (const name of PASS_STATE_NAMES) {
      const view = render(<Sidebar pass={PASS_STATES[name]} />);
      const has = screen.queryAllByText(PASS_GROUP).length > 0;
      expect(has, name).toBe(name !== 'hidden');
      view.unmount();
    }
  });
});

describe('the collapsed group’s open state, kept in this browser', () => {
  afterEach(() => window.localStorage.removeItem(PASS_OPEN_KEY));

  it('reads closed by default, open once written, closed again', () => {
    expect(readPassOpen()).toBe(false);
    writePassOpen(true);
    expect(window.localStorage.getItem(PASS_OPEN_KEY)).toBe('open');
    expect(readPassOpen()).toBe(true);
    writePassOpen(false);
    expect(readPassOpen()).toBe(false);
  });

  it('reads closed and writes nothing when storage throws', () => {
    const get = Storage.prototype.getItem;
    const set = Storage.prototype.setItem;
    Storage.prototype.getItem = () => {
      throw new Error('blocked');
    };
    Storage.prototype.setItem = () => {
      throw new Error('blocked');
    };
    try {
      expect(readPassOpen()).toBe(false);
      expect(() => writePassOpen(true)).not.toThrow();
    } finally {
      Storage.prototype.getItem = get;
      Storage.prototype.setItem = set;
    }
  });
});
