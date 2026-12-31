import {
  ACCIDENT_OUTCOME_LABELS,
  ACCIDENT_OUTCOME_ROW,
  ACCIDENT_OUTCOME_WORDS,
  ACCIDENT_STORY_TITLE,
  type Accident,
} from '@skating/core';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * What staff read of an accident and what they can do about it (D503): how everyone is shows here and
 * says whether readers see it, and no action promises an undo.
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
import type { SpotMove } from './SpotMoves';

const answer = (ref: Parameters<typeof getFunctionName>[0], v: unknown) =>
  m.results.set(getFunctionName(ref), v);
const lands = (ref: Parameters<typeof getFunctionName>[0], fn: () => Promise<unknown>) => {
  const spy = vi.fn(fn);
  m.mutations.set(getFunctionName(ref), spy);
  return spy;
};
const told = (accident: Accident, timeZone: string | null = ZONE) => ({
  accident,
  skateEndTime: OFF_ICE,
  timeZone,
  inStrip: true,
  spotMoves: [] as SpotMove[],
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

  it('says how everyone is, and whether readers see it', () => {
    const { rerender } = render(view({ ...ACCIDENT, outcome: 'serious', rescue: RESCUE }));
    expect(screen.getByRole('heading', { name: ACCIDENT_STORY_TITLE })).toBeInTheDocument();
    expect(screen.getByText(ACCIDENT_OUTCOME_LABELS.serious)).toBeInTheDocument();
    expect(screen.getByText(W.outcomeStaffOnly)).toBeInTheDocument();
    expect(screen.getByText(ACCIDENT.gotOutNote as string)).toBeInTheDocument();
    expect(screen.getByText(RESCUE.text)).toBeInTheDocument();
    rerender(view({ ...ACCIDENT, outcome: 'serious', outcomeShown: true }));
    expect(screen.getByText(W.outcomeShown)).toBeInTheDocument();
    expect(screen.queryByText(W.outcomeStaffOnly)).toBeNull();
    // Said once: the reader's own row for it isn't repeated under staff's.
    expect(screen.getAllByText(ACCIDENT_OUTCOME_ROW)).toHaveLength(1);
  });

  it('says so when that was skipped, and names who only as the author or their group', () => {
    const { rerender } = render(view({ who: ['me'] }));
    expect(screen.getByText(W.notSaid)).toBeInTheDocument();
    expect(screen.queryByText(W.outcomeStaffOnly)).toBeNull();
    expect(screen.getByText(W.author)).toBeInTheDocument();
    rerender(view({ who: ['companion'] }));
    expect(screen.getByText(W.companion)).toBeInTheDocument();
    rerender(view({ who: ['me', 'companion'] }));
    expect(screen.getByText(W.both)).toBeInTheDocument();
  });
});

describe('read for one report', () => {
  const drawn = () => render(<AccidentForStaff reportId="r1" now={BOARD_NOW} />);

  it('draws nothing while it loads, and on a report without one', () => {
    for (const r of [undefined, null]) {
      answer(api.accidents.forStaff, r);
      const { container, unmount } = drawn();
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
  });

  it('asks nothing until sign-in is known', () => {
    m.signedIn = false;
    answer(api.accidents.forStaff, new Error('no one asked'));
    expect(drawn().container).toBeEmptyDOMElement();
  });

  it('says a failed read in words', () => {
    answer(api.accidents.forStaff, new Error('boom'));
    drawn();
    expect(screen.getByText(new RegExp(W.failed))).toBeInTheDocument();
  });

  it('does without the lake’s clock when there isn’t one', () => {
    answer(api.accidents.forStaff, told(ACCIDENT, null));
    drawn();
    expect(screen.getByRole('heading', { name: ACCIDENT_STORY_TITLE })).toBeInTheDocument();
  });

  it('says each time the author moved the spot, and nothing of it when they haven’t', () => {
    const [from, to] = [
      { lat: 43.65, lng: -72.15 },
      { lat: 43.65, lng: -72.1451 },
    ];
    answer(api.accidents.forStaff, told(ACCIDENT));
    const { unmount } = drawn();
    expect(screen.queryByText(W.spotMoved)).toBeNull();
    unmount();
    answer(api.accidents.forStaff, {
      ...told(ACCIDENT),
      spotMoves: [{ at: OFF_ICE, from, to, meters: 394 }],
    });
    drawn();
    expect(screen.getByText(W.spotMoved)).toBeInTheDocument();
    expect(screen.getByText(/ · about 1,300 ft$/)).toBeInTheDocument();
    expect(screen.getByText('From 43.65000, -72.15000 to 43.65000, -72.14510')).toBeInTheDocument();
  });

  it('offers the strip only while it could be there', () => {
    answer(api.accidents.forStaff, { ...told(ACCIDENT), inStrip: false });
    drawn();
    expect(screen.queryByRole('button', { name: W.strip })).toBeNull();
  });

  it('hands the console’s receipt what was done, with no undo to press', async () => {
    answer(api.accidents.forStaff, told({ ...ACCIDENT, rescue: RESCUE }));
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

describe('the actions', () => {
  const actions = (canClear: boolean, canStrip = true) => (
    <AccidentStaffActions
      reportId="r1"
      accident={{ who: ['me'], ...(canClear ? { rescue: RESCUE } : {}) }}
      canStrip={canStrip}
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
    rerender(actions(false, false));
    expect(container).toBeEmptyDOMElement();
  });

  it('takes it out of the strip without needing a reason', async () => {
    const hide = lands(api.accidents.hideFromStrip, async () => null);
    render(actions(true));
    await strip();
    await waitFor(() => expect(m.toast).toHaveBeenCalledWith({ title: W.stripDone }));
    expect(hide).toHaveBeenCalledWith({ reportId: 'r1' });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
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

describe('showing how everyone is', () => {
  const actions = (more: Partial<Accident>) => (
    <AccidentStaffActions reportId="r1" accident={{ who: ['me'], ...more }} canStrip={false} />
  );
  const asked = (name: string) => {
    fireEvent.click(screen.getByRole('button', { name }));
    return screen.findByRole('alertdialog', { name });
  };

  it('quotes what readers will see, asks why, and sends the answer it quoted', async () => {
    const show = lands(api.accidents.showOutcome, async () => null);
    const { rerender } = render(actions({ outcome: 'okay' }));
    const ask = await asked(W.show);
    expect(ask).toHaveTextContent(ACCIDENT_OUTCOME_WORDS.okay);
    expect(ask).not.toHaveTextContent(W.showGrave);
    const confirm = within(ask).getByRole('button', { name: W.show });
    expect(confirm).toBeDisabled();
    // Changed by the author while the question is open: it still says, and sends, what was read.
    rerender(actions({ outcome: 'died' }));
    expect(ask).toHaveTextContent(ACCIDENT_OUTCOME_WORDS.okay);
    fireEvent.change(within(ask).getByRole('textbox'), { target: { value: 'People are asking' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(m.toast).toHaveBeenCalledWith({ title: W.showDone }));
    expect(show).toHaveBeenCalledWith({
      reportId: 'r1',
      outcome: 'okay',
      reason: 'People are asking',
    });
  });

  it('reminds them of the family when it’s the worst news', async () => {
    render(actions({ outcome: 'died' }));
    expect(await asked(W.show)).toHaveTextContent(W.showGrave);
  });

  it('offers to take it off once it’s shown, with no reason needed', async () => {
    const hide = lands(api.accidents.hideOutcome, async () => null);
    render(actions({ outcome: 'hurt', outcomeShown: true }));
    expect(screen.queryByRole('button', { name: W.show })).toBeNull();
    const ask = await asked(W.hide);
    fireEvent.click(within(ask).getByRole('button', { name: W.hide }));
    await waitFor(() => expect(m.toast).toHaveBeenCalledWith({ title: W.hideDone }));
    expect(hide).toHaveBeenCalledWith({ reportId: 'r1' });
  });

  it('offers neither when the author didn’t say', () => {
    expect(render(actions({})).container).toBeEmptyDOMElement();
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
