import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { Toaster } from '@/components/kit/toast';
import { KeysProvider } from '@/lib/keys';
import { stubJsdomAnimations } from '../../body/tabs/jsdomStubs';
import { UndoProvider } from '../../shell/undo';
import type { FlagItem } from '../handlers/Flag/flagTypes';
import { forgetTicketDrafts } from '../handlers/Ticket/ticketDrafts';
import type { TicketItem } from '../handlers/Ticket/ticketModel';
import { LANES } from '../list/inboxFixtures';
import { harness as h, installInboxRouteMocks, must, resetHarness } from '../testing/routeHarness';
import {
  BACK_FLAG,
  HOME_FLAG,
  MOREY_CAM,
  MOREY_DOWN,
  MOREY_HIDDEN,
  MOREY_OFF,
  OWNER_EMAILED,
  OWNER_EMAILED_PICKED,
  OWNER_IN_APP,
  OWNER_WANTS_NOTHING,
  PLACE_FLAGS,
} from './camItems';
import { replyOnceDown } from './ticketCams';

/**
 * **Lake cams through the Inbox's real route and view**: a ticket's camera is read and drawn, picked
 * and unpicked; taking it down starts the answer, once, and never over words already there; a flag on a
 * camera leads to its fix; and a camera deleted meanwhile, or unread, breaks neither.
 */
const writes = vi.hoisted(() => ({
  calls: [] as { name: string; args: Record<string, unknown> }[],
  answer: {} as Record<string, (args: Record<string, unknown>) => unknown>,
}));
vi.doMock('convex/react', async (orig) => ({
  ...(await orig<typeof import('convex/react')>()),
  useAction: () => async () => null,
  useMutation: (ref: never) => {
    const name = getFunctionName(ref);
    return async (args: Record<string, unknown>) => {
      writes.calls.push({ name, args });
      return (
        writes.answer[name]?.(args) ?? {
          ...args,
          actionId: 'ma_wired',
          undoable: true,
          undoNeedsReason: false,
          flagsClosed: 1,
        }
      );
    };
  },
}));
const { Route } = await installInboxRouteMocks();
const ui = () => (
  <Toaster>
    <UndoProvider server={{ latestOwn: async () => null, run: async () => {} }}>
      <Route />
    </UndoProvider>
  </Toaster>
);

beforeAll(() => {
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    value: () => ({
      cancel() {},
      pause() {},
      play() {},
      currentTime: 0,
      finished: Promise.resolve(),
    }),
  });
  stubJsdomAnimations();
});
beforeEach(() => {
  resetHarness();
  writes.calls = [];
  writes.answer = {};
  forgetTicketDrafts();
  h.lanes = LANES;
  h.answers['lakeCamsStaff:get'] = () => MOREY_CAM;
  h.answers['lakeCamsStaff:list'] = () => ({ cams: [MOREY_CAM] });
});

const mount = (item: TicketItem | FlagItem) => {
  h.search = { lane: item.lane, item: item.itemId };
  h.answers['inbox:item'] = () => ({ item, pending: false });
  return render(ui(), { wrapper: KeysProvider });
};
const pane = () =>
  must(document.querySelector<HTMLElement>('[data-pane="detail"]'), 'the inspector');
const press = (name: string | RegExp, root: HTMLElement = pane()) =>
  fireEvent.click(within(root).getByRole('button', { name }));
const called = (name: string) => writes.calls.filter((c) => c.name === name).map((c) => c.args);
const reply = () => within(pane()).getByRole('textbox', { name: 'Your reply' });
const camera = () => pane().querySelector('[data-slot="ticket-camera"]');

/** Press the button, confirm its dialog, and let the camera read as it is afterwards. */
async function takeDown(button: RegExp, after: typeof MOREY_CAM, view: ReturnType<typeof mount>) {
  press(button);
  const dialog = await screen.findByRole('alertdialog');
  const hide = within(dialog).queryByRole('radio', { name: /want the link either/ });
  if (hide) fireEvent.click(hide);
  await act(async () => press(button, dialog));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  h.answers['lakeCamsStaff:get'] = () => after;
  view.rerender(ui());
}

describe('a ticket from a camera’s owner', () => {
  it('names itself, and shows the camera beside where they write from', () => {
    mount(OWNER_IN_APP);
    expect(pane()).toHaveTextContent('Support · camera owner');
    expect(camera()).toHaveTextContent('Lake Morey Resort');
    expect(camera()).toHaveTextContent('Sender');
    expect(h.asked.some((a) => a.args.cameraId === MOREY_CAM._id)).toBe(true);
    expect(within(pane()).getByRole('link', { name: 'Lake Morey in Body' })).toHaveAttribute(
      'href',
      expect.stringContaining('/admin/body/'),
    );
    // They named it themselves: not for us to change.
    expect(within(pane()).queryByRole('button', { name: 'Pick another' })).toBeNull();
  });

  it.each([
    ['a ticket', OWNER_IN_APP],
    ['a flag', HOME_FLAG],
  ])('asks YouTube for nothing as %s opens, until somebody presses play', (_, item) => {
    const servedAt = Date.now();
    const shows = { as: 'video', videoId: 'aaaaaaaaaaa', confirmedAt: servedAt };
    h.answers['lakeCamsStaff:get'] = () => ({ ...MOREY_CAM, shows, servedAt });
    mount(item);
    expect(pane().querySelector('iframe')).toBeNull();
    press('Watch live');
    expect(pane().querySelector('iframe')).not.toBeNull();
  });

  it('taken down, starts the answer that checks it’s theirs, and sends nothing', async () => {
    const view = mount(OWNER_IN_APP);
    await takeDown(/Take it down/, MOREY_DOWN, view);
    await waitFor(() => expect(reply()).toHaveValue(replyOnceDown(MOREY_DOWN, true)));
    expect(writes.calls.map((c) => c.name).filter((n) => n.startsWith('support:'))).toEqual([]);
    // Cleared, it stays cleared: it's started once, and the button is there for another.
    fireEvent.change(reply(), { target: { value: '' } });
    view.rerender(ui());
    expect(reply()).toHaveValue('');
    press('Start the reply');
    expect(reply()).toHaveValue(replyOnceDown(MOREY_DOWN, true));
  });

  it('asks them nothing where their answer wouldn’t be read', async () => {
    const view = mount({ ...OWNER_IN_APP, answersByEmail: false });
    await takeDown(/Take it down/, MOREY_DOWN, view);
    await waitFor(() => expect(reply()).toHaveValue(replyOnceDown(MOREY_DOWN, false)));
  });

  it('never over words already in the dock', async () => {
    const view = mount(OWNER_IN_APP);
    fireEvent.change(reply(), { target: { value: 'Hello Pat,' } });
    await takeDown(/Take it down/, MOREY_DOWN, view);
    await act(async () => {});
    expect(reply()).toHaveValue('Hello Pat,');
    expect(within(pane()).queryByRole('button', { name: 'Start the reply' })).toBeNull();
  });

  it('who wants the link gone too gets no answer until it is', async () => {
    const view = mount(OWNER_WANTS_NOTHING);
    await takeDown(/Take it down/, MOREY_DOWN, view);
    await act(async () => {});
    expect(reply()).toHaveValue('');
    await takeDown(/Hide it completely/, MOREY_HIDDEN, view);
    await waitFor(() => expect(reply()).toHaveValue(replyOnceDown(MOREY_HIDDEN, true)));
  });

  it('says so when it has been deleted, or can’t be read', () => {
    h.answers['lakeCamsStaff:get'] = () => null;
    const { unmount } = mount(OWNER_IN_APP);
    expect(pane()).toHaveTextContent('That camera has been deleted');
    unmount();
    h.answers['lakeCamsStaff:get'] = () => ({ failed: true, pending: false, retry: () => {} });
    mount(OWNER_IN_APP);
    expect(pane()).toHaveTextContent('This camera couldn’t be read.');
  });
});

describe('one that came by email', () => {
  it('can be given another camera when the one picked was deleted, or can’t be read', () => {
    for (const answer of [null, { failed: true, pending: false, retry: () => {} }]) {
      h.answers['lakeCamsStaff:get'] = () => answer;
      const { unmount } = mount(OWNER_EMAILED_PICKED);
      expect(within(pane()).getByRole('button', { name: 'Pick another' })).toBeEnabled();
      expect(within(pane()).getByRole('button', { name: 'Not about a camera' })).toBeEnabled();
      unmount();
    }
  });

  it('has its camera found by its lake, and named', async () => {
    mount(OWNER_EMAILED);
    expect(camera()).toBeNull();
    // Nothing of the cameras is read until staff go to pick one.
    expect(h.asked.some((a) => a.name === 'lakeCamsStaff:list')).toBe(false);
    press('Pick the lake cam');
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'morey' } });
    await act(async () =>
      fireEvent.click(screen.getByRole('option', { name: /Lake Morey Resort/ })),
    );
    expect(called('support:setCamera')).toEqual([
      { ticketId: OWNER_EMAILED.ticket.ticketId, cameraId: MOREY_CAM._id },
    ]);
  });

  it('can be said to be about none, and a refusal is said in a toast', async () => {
    mount(OWNER_EMAILED_PICKED);
    writes.answer['support:setCamera'] = () => {
      throw new ConvexError('That camera has been deleted.');
    };
    await act(async () => press('Not about a camera'));
    expect(called('support:setCamera')).toEqual([
      { ticketId: OWNER_EMAILED.ticket.ticketId, cameraId: null },
    ]);
    expect((await screen.findAllByText('Camera not saved')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('That camera has been deleted.').length).toBeGreaterThan(0);
  });

  it('offers nobody the pick who can’t write on the ticket', () => {
    mount({ ...OWNER_EMAILED, can: { ...OWNER_EMAILED.can, note: 'Not yours' } } as TicketItem);
    expect(within(pane()).queryByRole('button', { name: 'Pick the lake cam' })).toBeNull();
  });

  it('a backend a deploy behind still offers it', () => {
    const { camera: _, replyTo: __, ...older } = OWNER_EMAILED.ticket;
    mount({ ...OWNER_EMAILED, ticket: older } as TicketItem);
    expect(within(pane()).getByRole('button', { name: 'Pick the lake cam' })).toBeVisible();
  });
});

describe('a flag on a camera', () => {
  const homeBlock = () => pane().querySelector<HTMLElement>('[data-slot="flag-camera-home"]');

  it('somebody’s home comes first, with the button that hides it', () => {
    mount(HOME_FLAG);
    expect(pane()).toHaveTextContent('Flagged: somebody’s home');
    const block = must(homeBlock(), 'the home block');
    expect(within(block).getByRole('button', { name: /Hide it completely/ })).toBeVisible();
    const view = must(pane().querySelector('[data-slot="flag-camera"]'), 'the camera');
    expect(view.firstElementChild).toBe(block);
  });

  it('says it’s hidden once it is, and still asks for Fixed', () => {
    h.answers['lakeCamsStaff:get'] = () => MOREY_HIDDEN;
    mount(HOME_FLAG);
    expect(homeBlock()).toHaveTextContent('It’s hidden.');
    expect(pane()).toHaveTextContent('press Fixed');
  });

  it('each other reason leads to its own fix, and Fixed closes them at one press', async () => {
    mount(PLACE_FLAGS);
    expect(homeBlock()).toBeNull();
    const to = (name: string) =>
      within(pane()).getByRole('link', { name }).getAttribute('href') ?? '';
    expect(to('Move its pin')).toContain(`item=${MOREY_CAM._id}`);
    expect(to('Turn it')).toContain('/admin/corpus');
    expect(to('Change its lake')).toContain(`/admin/body/${MOREY_CAM.waterBodyId}`);
    await act(async () => press('Fixed'));
    expect(called('inboxWrites:fixedFlags')).toEqual([{ itemId: PLACE_FLAGS.itemId }]);
  });

  it('offers no fix nobody asked for, and no Fixed to who can’t', () => {
    const only = { ...PLACE_FLAGS, can: {}, flags: PLACE_FLAGS.flags.slice(0, 1) } as FlagItem;
    mount(only);
    expect(within(pane()).getByRole('link', { name: 'Move its pin' })).toBeVisible();
    expect(within(pane()).queryByRole('link', { name: 'Turn it' })).toBeNull();
    expect(pane()).not.toHaveTextContent('press Fixed');
  });

  it('one that says it’s back leads to the camera, and says what to press there and after', () => {
    h.answers['lakeCamsStaff:get'] = () => MOREY_OFF;
    mount(BACK_FLAG);
    expect(pane()).toHaveTextContent('A skater says it’s back');
    const link = within(pane()).getByRole('link', { name: 'Open it' });
    expect(link.getAttribute('href')).toContain(`/admin/body/${MOREY_OFF.waterBodyId}`);
    expect(link.getAttribute('href')).toContain(MOREY_OFF._id);
    expect(pane()).toHaveTextContent('press It’s on again');
    expect(pane()).not.toHaveTextContent('Once it’s right');
  });

  it('says what to do as the camera stands by then, and opens only one that’s off', () => {
    const { saidOff: _, ...camera } = MOREY_OFF.camera;
    for (const [cam, says, opens] of [
      [MOREY_DOWN, 'It’s on again here. Press Fixed', false],
      [MOREY_HIDDEN, 'It’s hidden.', false],
      [{ ...MOREY_OFF, camera }, 'edit it so we can check it', true],
      [{ ...MOREY_OFF, camera, canCheck: true }, 'it comes back by itself', true],
    ] as const) {
      h.answers['lakeCamsStaff:get'] = () => cam;
      mount(BACK_FLAG);
      expect(pane()).toHaveTextContent(says);
      expect(within(pane()).queryByRole('link', { name: 'Open it' }) !== null).toBe(opens);
      cleanup();
    }
  });

  it('a camera deleted while the flag was open says so', () => {
    h.answers['lakeCamsStaff:get'] = () => null;
    mount(HOME_FLAG);
    expect(pane()).toHaveTextContent('That camera has been deleted');
  });
});
