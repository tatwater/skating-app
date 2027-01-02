import {
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  type RouterHistory,
  RouterProvider,
  useNavigate,
  useRouterState,
} from '@tanstack/react-router';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('@/lib/analytics', async (load) => ({
  ...(await load<typeof import('@/lib/analytics')>()),
  useAnalytics: () => ({ capture: vi.fn() }),
}));
vi.mock('convex/react', async (load) => ({
  ...(await load<typeof import('convex/react')>()),
  useMutation: () => async () => null,
  useQuery: () => ({ open: true, crossings: 0 }),
}));

import { hearBackFirst } from '@/lib/backStack';
import { BackToCloseProvider, backStackOf } from '@/lib/useBackToClose';
import { OwnActions } from './OwnActions';
import {
  panelLinkState,
  useClosePanel,
  useLeaveForList,
  usePictureLinkState,
} from './panelNavigation';
import { TakeBackHazard } from './TakeBackHazard';

/**
 * Deleting one's own, on a phone, where the question holds an entry over the page: through the browser's own
 * history, the router's, and the way back from a card. One step back, to the lake the card was opened from.
 */
const LAKE = { bodyId: 'w1' };
const SEEN = '/water/w1?tab=reports';
const { go } = History.prototype;
let history: RouterHistory;
let destroy = () => {};
let steps: { mock: { calls: unknown[][] } };

function Report() {
  const close = useClosePanel(LAKE, LAKE);
  return (
    <OwnActions
      reportId="r1"
      leaves={{ access: { count: 0, kept: 0 }, hazards: [], answers: [] }}
      onDeleted={close}
    />
  );
}
function Hazard() {
  const close = useClosePanel(LAKE, LAKE);
  return (
    <TakeBackHazard
      hazardId={'h1' as never}
      type="thin_ice"
      which={{ label: 'Thin ice', detail: 'By Fox Point', called: 'Thin ice' }}
      onTakenBack={close}
    />
  );
}

const settled = () => act(async () => new Promise((r) => setTimeout(r, 60)));

beforeEach(() => {
  hearBackFirst();
  history = createBrowserHistory();
  steps = vi.spyOn(History.prototype, 'go');
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(async () => {
  await settled();
  destroy();
  history.destroy();
  // Put back on `history` itself, where it's this test's counter that the next one would go through.
  Reflect.deleteProperty(window.history, 'go');
  Reflect.deleteProperty(window.history, 'back');
  vi.restoreAllMocks();
});

it.each([
  ['report', '/report/r1', 'Delete', 'Delete report'],
  ['hazard', '/hazard/h1', 'Take this hazard back', 'Remove hazard'],
])('a %s deleted goes back to its lake, and no further', async (_, page, ask, answer) => {
  await act(async () => history.push('/before'));
  await act(async () => history.push(SEEN));
  await act(async () => history.push(page, panelLinkState('water_body', LAKE) as never));
  const root = createRootRoute({
    component: () => (
      <BackToCloseProvider overlays>
        <Outlet />
      </BackToCloseProvider>
    ),
  });
  const route = (path: string, component: () => React.ReactNode) =>
    createRoute({ getParentRoute: () => root, path, component });
  const router = createRouter({
    routeTree: root.addChildren([
      route('/before', () => <p>Before</p>),
      route('/water/$id', () => <p>The lake</p>),
      route('/report/$id', Report),
      route('/hazard/$id', Hazard),
    ]),
    history,
  });
  render(<RouterProvider router={router as never} />);
  fireEvent.click(await screen.findByRole('button', { name: ask }));
  destroy = () => backStackOf(router as never).destroy();
  await settled();
  expect(window.history.state).toMatchObject({ overlayEntry: true });
  // It asks for a second press.
  const name = new RegExp(`^${answer}`);
  for (const _press of [1, 2]) {
    await act(async () => void fireEvent.click(screen.getByRole('button', { name })));
    await act(async () => new Promise((r) => setTimeout(r, 400)));
  }
  // The question's entry and the page, in one: another would be the page before the lake's.
  expect(steps.mock.calls).toEqual([[-2]]);
  expect(router.state.location.href).toBe(SEEN);
  expect(screen.getByText('The lake')).toBeVisible();
  await act(async () => go.call(window.history, -1));
  await settled();
  expect(router.state.location.pathname).toBe('/before');
});

/** Latest, with a report over it or none, and the way from its picture to the full map. */
function Latest() {
  const open = useRouterState({ select: (s) => 'report' in (s.location.search as object) });
  const navigate = useNavigate();
  const state = usePictureLinkState('Latest');
  return open ? (
    <button
      type="button"
      onClick={() => void navigate({ to: '/report/$id', params: { id: 'r1' }, state } as never)}
    >
      The picture
    </button>
  ) : (
    <p>The list</p>
  );
}
function FullMap() {
  const leave = useLeaveForList();
  return (
    <OwnActions
      reportId="r1"
      leaves={{ access: { count: 0, kept: 0 }, hazards: [], answers: [] }}
      onDeleted={leave}
    />
  );
}

it.each([
  ['the list, and Back from there is the page before it', true, '/before'],
  // There's no list behind a report loaded at its own address: that page is the one before.
  ['Latest, where the report was loaded at its address', false, '/latest?report=r1'],
])('a report deleted on its full map goes to %s', async (_, fromList, before) => {
  await act(async () => history.push('/before'));
  if (fromList) await act(async () => history.push('/latest'));
  await act(async () =>
    history.push('/latest?report=r1', (fromList ? panelLinkState('latest') : {}) as never),
  );
  const root = createRootRoute({
    component: () => (
      <BackToCloseProvider overlays>
        <Outlet />
      </BackToCloseProvider>
    ),
  });
  const route = (path: string, component: () => React.ReactNode) =>
    createRoute({ getParentRoute: () => root, path, component });
  const router = createRouter({
    routeTree: root.addChildren([
      route('/before', () => <p>Before</p>),
      route('/latest', Latest),
      route('/report/$id', FullMap),
    ]),
    history,
  });
  render(<RouterProvider router={router as never} />);
  destroy = () => backStackOf(router as never).destroy();
  fireEvent.click(await screen.findByRole('button', { name: 'The picture' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
  await settled();
  for (const _press of [1, 2]) {
    await act(
      async () => void fireEvent.click(screen.getByRole('button', { name: /^Delete report/ })),
    );
    await act(async () => new Promise((r) => setTimeout(r, 400)));
  }
  expect(router.state.location.href).toBe('/latest');
  expect(screen.getByText('The list')).toBeVisible();
  await act(async () => go.call(window.history, -1));
  await settled();
  expect(router.state.location.href).toBe(before);
});
