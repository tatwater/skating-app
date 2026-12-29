import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useNavigate,
  useRouter,
  useRouterState,
} from '@tanstack/react-router';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

vi.mock('@/lib/analytics', async (load) => ({
  ...(await load<typeof import('@/lib/analytics')>()),
  useAnalytics: () => ({ capture: vi.fn() }),
}));

import { pinLinkState, useClosePanel, usePanelDoor } from './panelNavigation';

/**
 * The way back from a card, through the router itself: what the mocked tests can't say is where the
 * browser ends up.
 */
const LAKE = { bodyId: 'w1' };
const BAY = { ...LAKE, subAreaId: 's1' };

/** What the map is on, by the page's address, as the lake's page has it. */
const focusOf = (search: { sub?: string }) => (search.sub === undefined ? LAKE : BAY);

/** The map, under every page: two of its lake's pins, and one of the next lake's. */
function Root() {
  const navigate = useNavigate();
  const router = useRouter();
  const pin = (id: string) => () => {
    const page = router.latestLocation;
    return navigate({ to: `/hazard/${id}`, state: pinLinkState(page, focusOf(page.search)) });
  };
  return (
    <>
      <button type="button" onClick={pin('h1')}>
        Pin 1
      </button>
      <button type="button" onClick={pin('h2')}>
        Pin 2
      </button>
      <button type="button" onClick={pin('h3')}>
        Pin on the next lake
      </button>
      <Outlet />
    </>
  );
}

function Card() {
  const { behind } = usePanelDoor(null);
  const { pathname } = useRouterState({ select: (s) => s.location });
  // A hazard on this lake is in whatever bay the card was opened from (`useBayBehind`).
  const lake = pathname === '/hazard/h3' ? { bodyId: 'w2' } : (behind ?? LAKE);
  const close = useClosePanel(lake, behind);
  return (
    <button type="button" onClick={close}>
      Close {pathname}
    </button>
  );
}

function open(entries: string[]) {
  const root = createRootRoute({ component: Root });
  const page = (path: string, component: () => React.ReactNode) =>
    createRoute({ getParentRoute: () => root, path, component });
  const router = createRouter({
    routeTree: root.addChildren([
      page('/', () => <p>Explore</p>),
      page('/water/$id', () => <p>The lake</p>),
      page('/hazard/$id', Card),
    ]),
    history: createMemoryHistory({ initialEntries: entries }),
  });
  render(<RouterProvider router={router as never} />);
  return router;
}

const press = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));

it('a pin’s card closes to the lake’s page as it was, tab and bay, and leaves nothing behind it', async () => {
  const router = open(['/', '/water/w1?tab=weather&sub=s1']);
  await screen.findByText('The lake');
  await press('Pin 1');
  await press('Close /hazard/h1');
  await screen.findByText('The lake');
  expect(router.state.location.href).toBe('/water/w1?tab=weather&sub=s1');
  router.history.back();
  await screen.findByText('Explore');
});

it('a card about another lake than the page behind goes to its own', async () => {
  const router = open(['/', '/water/w1?tab=weather']);
  await screen.findByText('The lake');
  await press('Pin on the next lake');
  await press('Close /hazard/h3');
  await waitFor(() => expect(router.state.location.href).toBe('/water/w2'));
});

it('so does the card of a second pin, pressed over the first', async () => {
  const router = open(['/', '/water/w1?tab=weather']);
  await screen.findByText('The lake');
  await press('Pin 1');
  await screen.findByRole('button', { name: 'Close /hazard/h1' });
  await press('Pin 2');
  await press('Close /hazard/h2');
  await screen.findByText('The lake');
  expect(router.state.location.href).toBe('/water/w1?tab=weather');
  router.history.back();
  await screen.findByText('Explore');
});

it('a pin pressed over a linked card has no lake’s page to go back to, and opens it', async () => {
  const router = open(['/hazard/h1']);
  await press('Pin 2');
  await press('Close /hazard/h2');
  await screen.findByText('The lake');
  await waitFor(() => expect(router.state.location.href).toBe('/water/w1'));
});
