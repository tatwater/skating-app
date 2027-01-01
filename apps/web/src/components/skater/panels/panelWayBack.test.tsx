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

import { PanelDrawer, PanelDrawerHost } from './PanelDrawer';
import { pinLinkState, useClosePanel, usePanelDoor } from './panelNavigation';
import { polyfillAnimate } from './panelTestMocks';
import { ReportPictureView } from './ReportPicture';

/**
 * The way back from a card, through the router itself: what the mocked tests can't say is where the
 * browser ends up.
 */
const LAKE = { bodyId: 'w1' };
const BAY = { ...LAKE, subAreaId: 's1' };

/** What the map is on, by the page's address, as the lake's page has it. */
const focusOf = (search: { sub?: string }) => (search.sub === undefined ? LAKE : BAY);

/** Latest, with a report open over it and the way to its full map in that. */
function Latest() {
  const open = useRouterState({ select: (s) => 'report' in (s.location.search as object) });
  return (
    <PanelDrawerHost
      drawer={
        open ? (
          <PanelDrawer label="Report" backTo="Latest" returnKey="report:r1" onClose={() => {}}>
            <ReportPictureView
              reportId="r1"
              over="Latest"
              lake="Lake Morey"
              water={null}
              drawn={undefined}
              hazards={[]}
            />
          </PanelDrawer>
        ) : undefined
      }
    >
      <p>Latest</p>
    </PanelDrawerHost>
  );
}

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
      page('/latest', Latest),
      page('/report/$id', () => <p>The full map</p>),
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

it('Back from a report’s full map has focus on the picture that led to it, and only then', async () => {
  polyfillAnimate();
  const router = open(['/latest?report=r1']);
  const picture = () => screen.findByRole('link', { name: 'Open the full map of Lake Morey' });
  await picture();
  // As it opens, focus is on the card itself.
  await waitFor(() => expect(screen.getByRole('dialog')).toHaveFocus());
  fireEvent.click(await picture());
  await screen.findByText('The full map');
  router.history.back();
  const again = await picture();
  await waitFor(() => expect(again).toHaveFocus());
  // And it's left there, whatever the card does as it opens.
  await new Promise((done) => setTimeout(done, 100));
  expect(again).toHaveFocus();
  // Opened afresh, it's the card again.
  router.history.push('/');
  await screen.findByText('Explore');
  router.history.push('/latest?report=r1');
  await picture();
  await waitFor(() => expect(screen.getByRole('dialog')).toHaveFocus());
});
