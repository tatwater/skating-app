import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  RouterProvider,
  useNavigate,
  useRouter,
  useRouterState,
  useSearch,
} from '@tanstack/react-router';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

vi.mock('@/lib/analytics', async (load) => ({
  ...(await load<typeof import('@/lib/analytics')>()),
  useAnalytics: () => ({ capture: vi.fn() }),
}));

import { HazardLink } from './HazardLink';
import { InsetCard, PanelColumn } from './InsetCard';
import { PanelDrawer, PanelDrawerHost } from './PanelDrawer';
import {
  panelLinkState,
  panelTriggerProps,
  pinLinkState,
  useClosePanel,
  usePanelDoor,
  useReportBehind,
} from './panelNavigation';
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
  // The page's own search, as the app has it: the address changes while this page is still the one drawn.
  const { report } = useSearch({ strict: false }) as { report?: string };
  return (
    <PanelDrawerHost
      drawer={
        report !== undefined ? (
          <PanelDrawer
            label="Report"
            backTo="Latest"
            returnKey={`report:${report}`}
            onClose={() => {}}
          >
            <ReportPictureView
              reportId={report}
              over="Latest"
              lake="Lake Morey"
              water={null}
              drawn={undefined}
              hazards={[]}
            />
            <Link to="/u/$username" params={{ username: 'noreen' }}>
              Noreen
            </Link>
            <HazardLink hazardId="h1" attr="a">
              Pressure ridge
            </HazardLink>
            <HazardLink hazardId="h2" attr="a">
              Open water
            </HazardLink>
          </PanelDrawer>
        ) : undefined
      }
    >
      <p>Latest</p>
    </PanelDrawerHost>
  );
}

/** A skater's page, which lists their reports: the one just read is among them. */
function Profile() {
  return (
    <main data-slot="skater-page" tabIndex={-1}>
      <h1>Noreen</h1>
      <Link to="/report/$id" params={{ id: 'r2' }} {...panelTriggerProps('report', 'r2')}>
        Their report
      </Link>
    </main>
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
  const report = useReportBehind();
  return (
    <>
      <button type="button" onClick={close}>
        Close {pathname}
      </button>
      <p>Back to {report ?? 'the lake'}</p>
    </>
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
      page('/u/$username', Profile),
      page('/card/$id', () => (
        <PanelColumn>
          <InsetCard backTo={null} label="Report" returnKey="report:r2" onClose={() => {}}>
            A report’s card
          </InsetCard>
        </PanelColumn>
      )),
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

it('a pin’s card pressed over a report closes to the report, and that to the lake, as it was', async () => {
  const router = open(['/', '/water/w1?tab=reports']);
  await screen.findByText('The lake');
  router.history.push('/report/r1', panelLinkState('water_body', LAKE) as never);
  await screen.findByText('The full map');
  const { key } = router.state.location.state;
  for (const pins of [['Pin 1'], ['Pin 1', 'Pin 2']]) {
    for (const pin of pins) {
      await press(pin);
      await screen.findByRole('button', { name: `Close /hazard/h${pin.at(-1)}` });
      expect(screen.getByText('Back to the report')).toBeInTheDocument();
    }
    await press(`Close /hazard/h${pins.at(-1)?.at(-1)}`);
    await screen.findByText('The full map');
    expect(router.state.location.state.key).toBe(key);
  }
  router.history.back();
  await screen.findByText('The lake');
  expect(router.state.location.href).toBe('/water/w1?tab=reports');
});

it('a hazard opened from a report over Latest closes to it there, with focus on the link pressed', async () => {
  polyfillAnimate();
  const router = open(['/latest', '/latest?report=r1']);
  const row = () => screen.findByRole('link', { name: 'Open water' });
  fireEvent.click(await row());
  await screen.findByText('Back to the report');
  await press('Close /hazard/h2');
  const again = await row();
  expect(router.state.location.href).toBe('/latest?report=r1');
  await waitFor(() => expect(again).toHaveFocus());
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

it.each([
  ['as it was opened', false],
  ['after its full map and Back', true],
])(
  'an author’s page opened from a report %s starts at its top, not at that report',
  async (_, map) => {
    polyfillAnimate();
    const router = open(['/latest?report=r2']);
    const picture = () => screen.findByRole('link', { name: 'Open the full map of Lake Morey' });
    await picture();
    if (map) {
      fireEvent.click(await picture());
      await screen.findByText('The full map');
      router.history.back();
      await picture();
    }
    fireEvent.click(screen.getByRole('link', { name: 'Noreen' }));
    const theirs = await screen.findByRole('link', { name: 'Their report' });
    await waitFor(() => expect(screen.getByRole('main')).toHaveFocus());
    expect(theirs).not.toHaveFocus();
  },
);

it('and Back from a report opened on that page is to its row there', async () => {
  const router = open(['/u/noreen', '/card/r2']);
  await screen.findByText('A report’s card');
  router.history.back();
  const theirs = await screen.findByRole('link', { name: 'Their report' });
  await waitFor(() => expect(theirs).toHaveFocus());
});
