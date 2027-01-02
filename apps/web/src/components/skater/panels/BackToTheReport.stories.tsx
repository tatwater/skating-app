import type { Meta, StoryObj } from '@storybook/react-vite';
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
} from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { keepPagePlaces } from '@/lib/pageScroll';
import { DOUBLE_PRESS_MS } from '../../kit/double-press';
import { laptopScreen, must, phoneScreen, settled } from '../../kit/storyKit';
import { LatestFrame } from '../latest/LatestFrame';
import { HazardPanelView } from './HazardPanelView';
import { InsetCard, PanelColumn, PanelLoading } from './InsetCard';
import { PanelDrawer } from './PanelDrawer';
import { HAZARD_LEAD, REPORT_PAT } from './panelFixtures';
import {
  panelLinkState,
  pictureLinkState,
  pinLinkState,
  useClosePanel,
  usePanelOver,
  useReportBehind,
} from './panelNavigation';
import { ReportPanelView } from './ReportPanelView';

/**
 * From a report's card to one of its hazards, by its row or by a pin on the map, and back: the report is
 * where it was read to, and on a phone as high. Each page reads what it shows a beat after it opens, as the
 * app's do, so its place is put back once there's something to scroll.
 */
const meta = {
  title: 'Skater/Panels/Back to the report',
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const LAKE = { bodyId: 'w1' };

/** `null` until what the page shows has come. */
function useRead<T>(data: T): T | null {
  const [read, setRead] = useState<T | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setRead(data), 120);
    return () => clearTimeout(timer);
  }, [data]);
  return read;
}

function ReportPage() {
  const data = useRead(REPORT_PAT);
  const over = usePanelOver();
  const close = useClosePanel(LAKE, LAKE, over);
  return (
    <PanelColumn>
      <InsetCard
        backTo={over ?? 'Mascoma Lake'}
        onClose={close}
        returnKey="report:r1"
        label="Report"
      >
        {data === null ? <PanelLoading /> : <ReportPanelView data={data} />}
      </InsetCard>
    </PanelColumn>
  );
}

/** The same report open over Latest, with the way to its full map at the top of it. */
function LatestPage() {
  return (
    <LatestFrame
      filters={<p>Filters</p>}
      feed={<p>The feed</p>}
      aside={<p>Wanted</p>}
      report={
        <PanelDrawer backTo="Latest" label="Report" returnKey="report:r1" onClose={() => {}}>
          <ReportPanelView
            data={REPORT_PAT}
            picture={
              <Link
                to={'/report/$id' as never}
                params={{ id: 'r1' } as never}
                state={pictureLinkState('Latest')}
                className="sticky top-0 z-(--z-raised) block min-h-11 bg-panel px-(--card-pad)"
              >
                Open the full map
              </Link>
            }
          />
        </PanelDrawer>
      }
    />
  );
}

function HazardPage() {
  const data = useRead(HAZARD_LEAD);
  const close = useClosePanel(LAKE, LAKE);
  return (
    <PanelColumn>
      <InsetCard
        backTo={useReportBehind() ?? 'Mascoma Lake'}
        onClose={close}
        returnKey="hazard:h1"
        label="Hazard"
      >
        {data === null ? (
          <PanelLoading />
        ) : (
          <HazardPanelView data={data} onVerdict={() => {}} confirming={null} confirmError={null} />
        )}
      </InsetCard>
    </PanelColumn>
  );
}

/** The map under every page, with one pin. */
function Region() {
  const navigate = useNavigate();
  const router = useRouter();
  return (
    <div className="relative h-dvh w-full overflow-hidden">
      <div className="absolute inset-0 flex justify-end bg-raise p-(--space-3)">
        <button
          type="button"
          className="h-fit"
          onClick={() =>
            void navigate({
              to: '/hazard/$id',
              params: { id: 'h1' },
              state: pinLinkState(router.latestLocation, LAKE),
            } as never)
          }
        >
          A hazard’s pin
        </button>
      </div>
      <div className="pointer-events-none relative z-(--z-raised) h-full *:pointer-events-auto">
        <Outlet />
      </div>
    </div>
  );
}

/** `over`: the report is open over Latest first, and its map gone to from there. */
function App({ over = false }: { over?: boolean }) {
  const [{ router, stop }] = useState(() => {
    const root = createRootRoute({ component: Region });
    const page = (path: string, component: () => React.ReactNode) =>
      createRoute({ getParentRoute: () => root, path, component });
    const history = createMemoryHistory({ initialEntries: [over ? '/latest' : '/water/w1'] });
    if (!over) history.push('/report/r1', panelLinkState('water_body', LAKE) as never);
    const made = createRouter({
      routeTree: root.addChildren([
        page('/water/$id', () => <p className="w-fit">The lake’s page</p>),
        page('/latest', LatestPage),
        page('/report/$id', ReportPage),
        page('/hazard/$id', HazardPage),
      ]),
      history,
      scrollRestoration: true,
    });
    return { router: made, stop: keepPagePlaces(made) };
  });
  useEffect(() => stop, [stop]);
  return <RouterProvider router={router as never} />;
}

const page = within(document.body);
const card = () => must(document.querySelector<HTMLElement>('[data-slot="inset-card-body"]'));
const ridge = () => page.findByRole('link', { name: 'Pressure ridge' });
/** Past the moment in which a press on what has just opened is taken for the press that opened it. */
const aBeat = () => new Promise((done) => setTimeout(done, DOUBLE_PRESS_MS));

/** Read down to the report's hazards: how far that is. */
async function readDown(): Promise<number> {
  const row = await ridge();
  const body = card();
  body.scrollTop = row.offsetTop - 60;
  await waitFor(() => expect(body.scrollTop).toBeGreaterThan(100));
  await aBeat();
  return body.scrollTop;
}

async function backToTheReport(readTo: number) {
  await page.findByText('Open water / lead');
  await expect(card().scrollTop).toBe(0);
  await aBeat();
  await userEvent.click(page.getByRole('button', { name: /^Back to the report/ }));
  await ridge();
  await waitFor(() => expect(card().scrollTop).toBe(readTo));
  // And it's left there, whatever else the card does as it opens.
  await aBeat();
  await expect(card().scrollTop).toBe(readTo);
}

export const BesideTheLake: Story = {
  tags: ['!dev'],
  render: () => <App />,
  play: async () => {
    await laptopScreen(1280, 640);
    const readTo = await readDown();
    await userEvent.click(await ridge());
    await backToTheReport(readTo);
    // The row that led there has the focus, so a keyboard goes on from it.
    await expect(await ridge()).toHaveFocus();
    await userEvent.click(page.getByRole('button', { name: 'A hazard’s pin' }));
    await backToTheReport(readTo);
    // From the report, as ever, to its lake.
    await userEvent.click(page.getByRole('button', { name: /^Back to Mascoma Lake/ }));
    await expect(await page.findByText('The lake’s page')).toBeVisible();
  },
};

export const OverTheLakeOnAPhone: Story = {
  tags: ['!dev'],
  render: () => <App />,
  play: async () => {
    await phoneScreen(390, 700);
    const sheet = () =>
      must(document.querySelector<HTMLElement>('[data-slot="phone-lake-drawer"]'));
    await ridge();
    await expect(sheet().dataset.snap).toBe('half');
    await aBeat();
    await userEvent.click(page.getByRole('button', { name: 'Show more of Report' }));
    await settled(sheet());
    // Raised, and not read any further: it's as high when they come back.
    const tops = sheet().getBoundingClientRect().top;
    await userEvent.click(await ridge());
    await backToTheReport(0);
    await expect(sheet().dataset.snap).toBe('full');
    await settled(sheet());
    await expect(Math.abs(sheet().getBoundingClientRect().top - tops)).toBeLessThan(1);
    const readTo = await readDown();
    await userEvent.click(await ridge());
    await waitFor(() => expect(sheet().dataset.snap).toBe('half'));
    await backToTheReport(readTo);
    await expect(sheet().dataset.snap).toBe('full');
  },
};

/**
 * Over Latest and over its lake are two places, each kept. However far down it was read over Latest, its full
 * map is a map: the card at its top, and on a phone at half. The first hazard gone to from there comes back
 * to the card, and the card to Latest, each as it was left.
 */
function fromLatest(phone: boolean): Story {
  return {
    tags: ['!dev'],
    render: () => <App over />,
    play: async () => {
      await (phone ? phoneScreen(390, 700) : laptopScreen(1280, 640));
      const sheet = () =>
        must(document.querySelector<HTMLElement>('[data-slot="phone-lake-drawer"]'));
      const drawer = () =>
        must(document.querySelector<HTMLElement>('[data-slot="panel-drawer-body"]'));
      await ridge();
      await settled(must(drawer().closest<HTMLElement>('[data-slot="panel-drawer"]')));
      drawer().scrollTop = 130;
      await aBeat();
      await expect(drawer().scrollTop).toBe(130);

      await userEvent.click(page.getByRole('link', { name: 'Open the full map' }));
      await waitFor(() => expect(card()).toBeVisible());
      await ridge();
      await aBeat();
      await expect(card().scrollTop).toBe(0);
      if (phone) {
        await expect(sheet().dataset.snap).toBe('half');
        await userEvent.click(page.getByRole('button', { name: 'Show more of Report' }));
        await settled(sheet());
      }

      const readTo = await readDown();
      await userEvent.click(await ridge());
      await backToTheReport(readTo);
      if (phone) {
        await expect(sheet().dataset.snap).toBe('full');
        // Lowered by hand, half is what it was left at: a pin from there, and back, doesn't raise it.
        await userEvent.click(page.getByRole('button', { name: 'Show less of Report' }));
        await settled(sheet());
        await expect(card().scrollTop).toBe(0);
        await userEvent.click(page.getByRole('button', { name: 'A hazard’s pin' }));
        await backToTheReport(0);
        await expect(sheet().dataset.snap).toBe('half');
      }

      await userEvent.click(
        phone
          ? page.getByRole('button', { name: /^Close/ })
          : page.getByRole('button', { name: /^Back to Latest/ }),
      );
      await page.findByText('The feed');
      await waitFor(() => expect(drawer().scrollTop).toBe(130));
      await aBeat();
      await expect(drawer().scrollTop).toBe(130);
    },
  };
}

export const FromLatestOnALaptop: Story = fromLatest(false);
export const FromLatestOnAPhone: Story = fromLatest(true);
