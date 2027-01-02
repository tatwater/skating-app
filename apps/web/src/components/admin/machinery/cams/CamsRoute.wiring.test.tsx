import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { Toaster } from '@/components/kit/toast';
import { KeysProvider } from '@/lib/keys';
import { stubJsdomAnimations } from '../../body/tabs/jsdomStubs';
import type { StaffCam } from '../../cams/camTypes';
import { failedRead } from '../../reads/readFailureFixtures';
import { UndoProvider } from '../../shell/undo';
import {
  CAMS,
  DOWN,
  FLAGGED,
  LATE,
  LINK,
  listOf,
  NEW,
  NOW,
  OFF,
  SHOWING,
} from './camsPageFixtures';

/**
 * **Machinery › Lake cams, its route and view together**, with the router, the role, the read layer and
 * the writes stood in: what each viewer may read and press, a refusal's toast, a camera deleted while
 * it's open, and the list's rest between answers.
 */
const h = {
  search: {} as Record<string, unknown>,
  navigated: [] as { to: string; search?: Record<string, unknown>; replace?: boolean }[],
  can: (_c: string) => true,
  asked: [] as { name: string; args: Record<string, unknown> }[],
  asks: {} as Record<string, boolean>,
  answers: {} as Record<string, (args: Record<string, unknown>) => unknown>,
  calls: [] as { name: string; args: unknown }[],
  write: {} as Record<string, () => unknown>,
};
vi.doMock('@tanstack/react-router', () => ({
  useSearch: () => h.search,
  useNavigate: () => (to: (typeof h.navigated)[number]) => h.navigated.push(to),
  Link: ({
    children,
    to,
    search,
    ...rest
  }: {
    children?: ReactNode;
    to: string;
    search?: Record<string, string>;
  }) => (
    <a {...rest} href={search === undefined ? to : `${to}?${new URLSearchParams(search)}`}>
      {children}
    </a>
  ),
  Outlet: () => null,
}));
vi.doMock('@/lib/useRole', () => ({ useRole: () => ({ can: (c: string) => h.can(c) }) }));
vi.doMock('convex/react', async (orig) => ({
  ...(await orig<typeof import('convex/react')>()),
  useMutation: (ref: never) => async (args: unknown) => {
    const name = getFunctionName(ref);
    h.calls.push({ name, args });
    return h.write[name]?.() ?? { actionId: 'ma_wired' };
  },
}));
vi.doMock('@/components/admin/reads/consoleReads', async (orig) => ({
  ...(await orig<typeof import('@/components/admin/reads/consoleReads')>()),
  useConsoleReadSet: (specs: Record<string, { query: never; args: never } | null>) => {
    const reads: Record<string, unknown> = {};
    for (const [key, spec] of Object.entries(specs)) {
      h.asks[key] = spec !== null;
      if (spec === null) continue;
      const name = getFunctionName(spec.query);
      h.asked.push({ name, args: spec.args });
      reads[key] = h.answers[name]?.(spec.args);
    }
    return { reads, retry: () => {}, live: true, failed: false, pending: false };
  },
}));
vi.doMock('../crons', () => ({
  CronRunsDrawer: (p: {
    job: string;
    open: boolean;
    onClose: () => void;
    onJobChange: (job: string) => void;
    tabs: readonly string[];
    labelOf: (job: string) => string;
  }) =>
    p.open ? (
      <div data-slot="runs" data-job={p.job}>
        {p.tabs.map((t) => (
          <button key={t} type="button" onClick={() => p.onJobChange(t)}>
            {p.labelOf(t)}
          </button>
        ))}
        <button type="button" onClick={p.onClose}>
          Close runs
        </button>
      </div>
    ) : null,
}));
const { CamsRoute } = await import('./CamsRoute');
const { MachinerySidebarProvider } = await import('../MachineryRoute');

const ui = () => (
  <Toaster>
    <UndoProvider server={{ latestOwn: async () => null, run: async () => {} }}>
      <MachinerySidebarProvider>
        <CamsRoute />
      </MachinerySidebarProvider>
    </UndoProvider>
  </Toaster>
);
const mount = () => render(ui(), { wrapper: KeysProvider });
const pane = () => document.querySelector<HTMLElement>('[data-pane="detail"]') as HTMLElement;
const list = () => screen.getByRole('listbox', { name: 'Cameras' });
const asked = (name: string) => h.asked.filter((a) => a.name === name);
const answerWith = (cams: readonly StaffCam[]) => {
  h.answers['lakeCamsStaff:list'] = () => listOf(cams);
  h.answers['lakeCamsStaff:get'] = ({ cameraId }) => cams.find((c) => c._id === cameraId) ?? null;
};

beforeAll(() => {
  // A toast's countdown plays and pauses, which the shared stub doesn't draw.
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
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  Object.assign(h, { search: {}, navigated: [], can: () => true, asked: [], calls: [], write: {} });
  h.answers = {};
  answerWith(CAMS);
});
afterEach(() => vi.useRealTimers());

describe('what’s read', () => {
  it('keeps the camera it opened on when the list is sorted again', () => {
    h.search = {};
    const { rerender } = mount();
    expect(pane()).toHaveTextContent(LATE.name);
    answerWith([SHOWING, LATE]);
    rerender(ui());
    expect(within(list()).getAllByRole('option')[0]).toHaveTextContent(SHOWING.name);
    expect(pane()).toHaveTextContent(LATE.name);
  });

  it('lists every camera and opens the one that most needs somebody', () => {
    mount();
    expect(asked('lakeCamsStaff:list').at(-1)?.args).toEqual({ filter: 'all' });
    expect(within(list()).getAllByRole('option')).toHaveLength(CAMS.length);
    expect(asked('lakeCamsStaff:get').at(-1)?.args).toEqual({ cameraId: LATE._id });
    expect(pane()).toHaveTextContent(LATE.name);
    expect(screen.getByRole('link', { name: /Lake cams/ })).toHaveAttribute(
      'href',
      '/admin/machinery/lake-cams',
    );
  });

  it.each(['machinery.read', 'body.read'])('reads nothing for a viewer without %s', (without) => {
    h.can = (c) => c !== without;
    mount();
    expect(asked('lakeCamsStaff:list')).toEqual([]);
    expect(asked('lakeCamsStaff:get')).toEqual([]);
  });

  it('plays a live camera somebody opened, and only offers the one it opened on by itself', () => {
    const live = { ...SHOWING, shows: { as: 'video', videoId: 'aaaaaaaaaaa', confirmedAt: NOW } };
    answerWith([live as StaffCam]);
    const { rerender } = mount();
    expect(pane().querySelector('iframe')).toBeNull();
    fireEvent.click(within(pane()).getByRole('button', { name: 'Watch live' }));
    expect(pane().querySelector('iframe')).not.toBeNull();
    h.search = { cam: live._id };
    rerender(ui());
    expect(pane().querySelector('iframe')).not.toBeNull();
    expect(within(pane()).queryByRole('button', { name: 'Watch live' })).toBeNull();
  });

  it('opens the camera its address names, and puts a chosen one in the address', () => {
    h.search = { cam: OFF._id };
    mount();
    expect(pane()).toHaveTextContent(OFF.name);
    fireEvent.click(within(list()).getByText(FLAGGED.name));
    expect(h.navigated).toEqual([
      { to: '/admin/machinery/lake-cams', search: { cam: FLAGGED._id }, replace: true },
    ]);
  });

  it('says so of one removed while it was open, and the list stays', () => {
    h.search = { cam: LATE._id };
    const { rerender } = mount();
    h.answers['lakeCamsStaff:get'] = () => null;
    rerender(ui());
    expect(pane()).toHaveTextContent('This camera isn’t here any more.');
    expect(within(list()).getAllByRole('option')).toHaveLength(CAMS.length);
  });

  it('keeps the page when one camera can’t be read, and says it of the page when none can', () => {
    h.answers['lakeCamsStaff:get'] = () => failedRead();
    const { rerender } = mount();
    expect(pane()).toHaveTextContent('This camera couldn’t be read.');
    h.answers['lakeCamsStaff:list'] = () => failedRead();
    rerender(ui());
    expect(screen.getByText('The cameras couldn’t be read.')).toBeVisible();
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('waits for one that’s on its way, and for the list', () => {
    h.answers['lakeCamsStaff:get'] = () => undefined;
    const { unmount } = mount();
    expect(within(pane()).getByLabelText('Loading the camera')).toBeVisible();
    unmount();
    h.answers['lakeCamsStaff:list'] = () => undefined;
    mount();
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('has nothing to open with no cameras', () => {
    answerWith([]);
    mount();
    expect(screen.getByText('No cameras yet')).toBeVisible();
    expect(asked('lakeCamsStaff:get')).toEqual([]);
  });

  it('shows staff the picture we hold of one just added, and what skaters are told meanwhile', () => {
    const shows = { as: 'off', lastSeenAt: null, newUntil: Date.now() + 60_000 } as const;
    const storedPicture = { url: 'https://files.example/first.jpg', ageKnown: false };
    answerWith([{ ...SHOWING, shows, storedPicture, lastSeenAt: null }]);
    mount();
    expect(pane().querySelector('img')).toHaveAttribute('src', storedPicture.url);
    expect(pane()).toHaveTextContent('Skaters see that it’s just been added');
  });

  it('rests the list once it has moved, and asks again at once after a takedown here', async () => {
    const { rerender } = mount();
    expect(h.asks.list).toBe(true);
    answerWith([SHOWING, ...CAMS.slice(1)]);
    rerender(ui());
    await waitFor(() => expect(h.asks.list).toBe(false));
    h.search = { cam: SHOWING._id };
    rerender(ui());
    fireEvent.click(within(pane()).getByRole('button', { name: /Take it down/ }));
    const dialog = await screen.findByRole('alertdialog');
    await act(async () =>
      fireEvent.click(within(dialog).getByRole('button', { name: /Take it down/ })),
    );
    await waitFor(() => expect(h.asks.list).toBe(true));
    expect(h.calls.map((c) => c.name)).toEqual(['lakeCamsStaff:takeDown']);
  });
});

describe('what’s pressed', () => {
  it('asks for the list again at once when a takedown is undone', async () => {
    const { rerender } = mount();
    h.search = { cam: SHOWING._id };
    rerender(ui());
    fireEvent.click(within(pane()).getByRole('button', { name: /Take it down/ }));
    const dialog = await screen.findByRole('alertdialog');
    await act(async () =>
      fireEvent.click(within(dialog).getByRole('button', { name: /Take it down/ })),
    );
    answerWith([DOWN, ...CAMS.slice(1)]);
    rerender(ui());
    await waitFor(() => expect(h.asks.list).toBe(false));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Undo/ })));
    await waitFor(() => expect(h.asks.list).toBe(true));
  });

  it('stops saying it’s checking once a look was cut off', async () => {
    const cut = { ...SHOWING, checking: true, visitedAt: NOW - 86_400_000, servedAt: NOW };
    answerWith([cut]);
    mount();
    await waitFor(() => expect(pane()).not.toHaveTextContent('Checking now'));
    expect(pane()).toHaveTextContent(/Checked \d/);
  });

  const checkNow = () => within(pane()).getByRole('button', { name: /Check now/ });

  it('asks for a look at this camera', async () => {
    h.write['lakeCamsChecker:checkNow'] = () => ({ started: true, startsAt: NOW, cameraIds: [] });
    mount();
    await act(async () => fireEvent.click(checkNow()));
    expect(h.calls).toEqual([{ name: 'lakeCamsChecker:checkNow', args: { cameraId: LATE._id } }]);
  });

  it('says a refusal in a toast, and leaves the page as it was', async () => {
    h.write['lakeCamsChecker:checkNow'] = () => {
      throw new ConvexError('That camera isn’t here any more.');
    };
    mount();
    await act(async () => fireEvent.click(checkNow()));
    expect((await screen.findAllByText('That camera isn’t here any more.')).length).toBeGreaterThan(
      0,
    );
    expect(pane()).not.toHaveTextContent('That camera isn’t here any more.');
  });

  it('opens it on its lake’s page to edit, with the way back to it here', () => {
    mount();
    fireEvent.click(within(pane()).getByRole('button', { name: /Edit/ }));
    expect(h.navigated).toEqual([
      {
        to: `/admin/body/${LATE.waterBodyId}`,
        search: {
          tab: 'cams',
          lit: `camera:${LATE._id}`,
          from: `/admin/machinery/lake-cams?cam=${LATE._id}`,
        },
      },
    ]);
  });

  it('gives a viewer who can only look nothing to press', () => {
    h.can = (c) => c !== 'body.cameras';
    mount();
    expect(pane()).toHaveTextContent(LATE.name);
    for (const name of [/Check now/, /Edit/, /Take it down/, /Hide it/]) {
      expect(within(pane()).queryByRole('button', { name })).toBeNull();
    }
  });

  it('never offers to check a link, or to edit one that’s on no lake', () => {
    h.search = { cam: LINK._id };
    const { unmount } = mount();
    expect(within(pane()).queryByRole('button', { name: /Check now/ })).toBeNull();
    expect(pane().querySelector('table')).toBeNull();
    unmount();
    h.search = { cam: NEW._id };
    mount();
    expect(within(pane()).queryByRole('button', { name: /Edit/ })).toBeNull();
  });

  it('asks for no flag on a camera that has none', () => {
    h.search = { cam: SHOWING._id };
    mount();
    expect(asked('lakeCamsAsks:openFlag')).toEqual([]);
  });

  it('leads from flags to what was said, for somebody who may read the Inbox', () => {
    h.answers['lakeCamsAsks:openFlag'] = ({ cameraId }) =>
      cameraId === FLAGGED._id ? 'fl_home' : null;
    h.search = { cam: FLAGGED._id };
    const { rerender } = mount();
    expect(within(pane()).getByRole('link', { name: /Read what they said/ })).toHaveAttribute(
      'href',
      '/admin/inbox?item=flag%3Afl_home',
    );
    h.can = (c) => c !== 'inbox.read';
    rerender(ui());
    expect(pane()).toHaveTextContent('There are 2 open flags on it.');
    expect(within(pane()).queryByRole('link', { name: /Read what they said/ })).toBeNull();
  });

  it('leads from “it’s back” to it too, and doesn’t call that a flag', () => {
    h.answers['lakeCamsAsks:openFlag'] = () => 'fl_back';
    Object.assign(h.answers, { 'lakeCamsStaff:get': () => ({ ...OFF, saysBack: true }) });
    h.search = { cam: OFF._id };
    mount();
    expect(pane()).toHaveTextContent('A skater says it’s back.');
    expect(pane()).not.toHaveTextContent('open flag');
    expect(within(pane()).getByRole('link', { name: /Read what they said/ })).toBeVisible();
  });
});

describe('the two jobs’ runs', () => {
  const runs = () => document.querySelector<HTMLElement>('[data-slot="runs"]');
  it('open from the head or from Health’s link, over the same camera, and close back to it', () => {
    h.search = { cam: OFF._id };
    const { rerender } = mount();
    expect(runs()).toBeNull();
    expect(screen.getByRole('link', { name: 'Runs' })).toHaveAttribute(
      'href',
      `/admin/machinery/lake-cams?cam=${OFF._id}&job=check+lake+cams`,
    );
    h.search = { cam: OFF._id, job: 'erase old youtube data' };
    rerender(ui());
    expect(runs()).toHaveAttribute('data-job', 'erase old youtube data');
    fireEvent.click(screen.getByText('Check'));
    fireEvent.click(screen.getByText('Close runs'));
    expect(h.navigated.map((n) => n.search)).toEqual([
      { cam: OFF._id, job: 'check lake cams' },
      { cam: OFF._id },
    ]);
  });
});
