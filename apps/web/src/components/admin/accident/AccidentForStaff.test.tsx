import { ACCIDENT_OUTCOME_LABELS, ACCIDENT_STORY_TITLE, type Accident } from '@skating/core';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * What staff read of an accident and the two things they can do about it (D501): how everyone is
 * shows here and says it's theirs alone, and neither action promises an undo.
 */

const m = vi.hoisted(() => ({
  results: new Map<string, unknown>(),
  mutations: new Map<string, (args: unknown) => Promise<unknown>>(),
  signedIn: true,
  announce: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('convex/react', async () => {
  const { getFunctionName: name } = await import('convex/server');
  return {
    useQueries: (queries: Record<string, { query: never }>) =>
      Object.fromEntries(
        Object.entries(queries).map(([k, q]) => [k, m.results.get(name(q.query))]),
      ),
    useConvexAuth: () => ({ isLoading: false, isAuthenticated: m.signedIn }),
    useMutation: (ref: never) => (args: unknown) => m.mutations.get(name(ref))?.(args),
  };
});
vi.mock('../shell/undo', async (load) => ({
  ...(await load<typeof import('../shell/undo')>()),
  useUndo: () => ({ announce: m.announce }),
}));
vi.mock('@/components/kit/toast', async (load) => ({
  ...(await load<typeof import('@/components/kit/toast')>()),
  toast: m.toast,
}));

import { api } from '@skating/convex/api';
import { ACCIDENT, OFF_ICE, RESCUE, ZONE } from '../../skater/accident/accidentFixtures';
import { BOARD_NOW } from '../../skater/panels/panelFixtures';
import { FlagBodyView } from '../inbox/handlers/Flag/FlagView';
import { SAFETY_ITEM } from '../inbox/handlers/Flag/flagFixtures';
import { resetConsoleReads } from '../reads/consoleReads';
import { AccidentForStaff, AccidentForStaffView } from './AccidentForStaff';
import { AccidentStaffActions } from './AccidentStaffActions';
import { ACCIDENT_ADMIN_WORDS as W } from './accidentAdminWords';

const answer = (ref: Parameters<typeof getFunctionName>[0], v: unknown) =>
  m.results.set(getFunctionName(ref), v);
const lands = (ref: Parameters<typeof getFunctionName>[0], fn: () => Promise<unknown>) => {
  const spy = vi.fn(fn);
  m.mutations.set(getFunctionName(ref), spy);
  return spy;
};
const report = (accident?: Accident) => ({
  waterBodyId: 'wb-example',
  skateEndTime: OFF_ICE,
  createdAt: OFF_ICE + 60_000,
  ...(accident ? { accident } : {}),
});

beforeEach(() => {
  resetConsoleReads();
  m.results.clear();
  m.signedIn = true;
  m.mutations.clear();
  m.announce.mockReset();
  m.toast.mockReset();
});

describe('what happened, for staff', () => {
  const view = (accident: Accident) => (
    <AccidentForStaffView
      accident={accident}
      skateEndTime={OFF_ICE}
      timeZone={ZONE}
      now={BOARD_NOW}
    />
  );

  it('says how everyone is, and that no reader sees it', () => {
    render(view({ ...ACCIDENT, outcome: 'serious', rescue: RESCUE }));
    expect(screen.getByRole('heading', { name: ACCIDENT_STORY_TITLE })).toBeInTheDocument();
    expect(screen.getByText(ACCIDENT_OUTCOME_LABELS.serious)).toBeInTheDocument();
    expect(screen.getByText(W.outcomeStaffOnly)).toBeInTheDocument();
    expect(screen.getByText(ACCIDENT.gotOutNote as string)).toBeInTheDocument();
    expect(screen.getByText(RESCUE.text)).toBeInTheDocument();
  });

  it('says so when that was skipped, and names who only as the author or their group', () => {
    const { rerender } = render(view({ who: ['me'] }));
    expect(screen.getByText(W.notSaid)).toBeInTheDocument();
    expect(screen.getByText(W.author)).toBeInTheDocument();
    rerender(view({ who: ['companion'] }));
    expect(screen.getByText(W.companion)).toBeInTheDocument();
    rerender(view({ who: ['me', 'companion'] }));
    expect(screen.getByText(W.both)).toBeInTheDocument();
  });
});

describe('read for one report', () => {
  const drawn = () => render(<AccidentForStaff reportId="r1" now={BOARD_NOW} />);

  it('draws nothing while it loads, on a report without one, and on one staff can’t read', () => {
    for (const r of [undefined, report(), null]) {
      answer(api.reports.get, r);
      const { container, unmount } = drawn();
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
  });

  it('asks nothing until sign-in is known', () => {
    m.signedIn = false;
    answer(api.reports.get, new Error('no one asked'));
    expect(drawn().container).toBeEmptyDOMElement();
  });

  it('says a failed read in words', () => {
    answer(api.reports.get, new Error('boom'));
    drawn();
    expect(screen.getByText(new RegExp(W.failed))).toBeInTheDocument();
  });

  it('waits for the lake’s clock, and does without one it can’t have', () => {
    answer(api.reports.get, report(ACCIDENT));
    const { container, unmount } = drawn();
    expect(container).toBeEmptyDOMElement();
    unmount();
    answer(api.waterBodies.timeZone, null);
    drawn();
    expect(screen.getByRole('heading', { name: ACCIDENT_STORY_TITLE })).toBeInTheDocument();
  });

  it('hands the console’s receipt what was done, with no undo to press', async () => {
    answer(api.reports.get, report({ ...ACCIDENT, rescue: RESCUE }));
    answer(api.waterBodies.timeZone, ZONE);
    const clear = lands(api.accidents.clearRescue, async () => null);
    drawn();
    fireEvent.click(screen.getByRole('button', { name: W.clear }));
    const ask = await screen.findByRole('alertdialog', { name: W.clear });
    fireEvent.change(within(ask).getByRole('textbox'), { target: { value: 'They asked' } });
    fireEvent.click(within(ask).getByRole('button', { name: W.clear }));
    await waitFor(() => expect(m.announce).toHaveBeenCalledTimes(1));
    expect(clear).toHaveBeenCalledWith({ reportId: 'r1', reason: 'They asked' });
    expect(m.announce).toHaveBeenCalledWith({
      title: W.clearDone,
      target: { targetType: 'report', targetId: 'r1' },
      undoable: false,
    });
  });
});

describe('the two actions', () => {
  const actions = (rescue: boolean, now = BOARD_NOW) => (
    <AccidentStaffActions
      reportId="r1"
      accident={rescue ? { rescue: RESCUE } : {}}
      skateEndTime={OFF_ICE}
      postedAt={OFF_ICE + 60_000}
      now={now}
    />
  );
  const strip = async () => {
    fireEvent.click(screen.getByRole('button', { name: W.strip }));
    const ask = await screen.findByRole('alertdialog', { name: W.strip });
    fireEvent.click(within(ask).getByRole('button', { name: W.strip }));
  };

  it('offers only what there is to do', () => {
    const { rerender, container } = render(actions(false));
    expect(screen.queryByRole('button', { name: W.clear })).toBeNull();
    expect(screen.getByRole('button', { name: W.strip })).toBeInTheDocument();
    // Long out of the strip on its own.
    rerender(actions(false, BOARD_NOW + 30 * 86_400_000));
    expect(container).toBeEmptyDOMElement();
  });

  it('takes it out of the strip without needing a reason, once', async () => {
    const hide = lands(api.accidents.hideFromStrip, async () => null);
    render(actions(true));
    await strip();
    await waitFor(() => expect(m.toast).toHaveBeenCalledWith({ title: W.stripDone }));
    expect(hide).toHaveBeenCalledWith({ reportId: 'r1' });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.queryByRole('button', { name: W.strip })).toBeNull();
    expect(screen.getByRole('button', { name: W.clear })).toBeInTheDocument();
  });

  it('puts a refusal in a toast and leaves the action there', async () => {
    lands(api.accidents.hideFromStrip, async () => {
      throw new ConvexError('It’s already out of the strip.');
    });
    render(actions(false));
    await strip();
    await waitFor(() =>
      expect(m.toast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: W.stripRefused,
          description: 'It’s already out of the strip.',
        }),
      ),
    );
    expect(m.toast).not.toHaveBeenCalledWith({ title: W.stripDone });
  });
});

describe('in the flag view', () => {
  it('asks for the reported report’s own', () => {
    const accidentOf = vi.fn((id: string) => <p>accident of {id}</p>);
    render(
      <FlagBodyView
        item={SAFETY_ITEM}
        now={BOARD_NOW}
        onWrite={vi.fn()}
        bodyLink={() => null as never}
        accidentOf={accidentOf}
      />,
    );
    expect(screen.getByText(/^accident of /)).toBeInTheDocument();
  });
});
