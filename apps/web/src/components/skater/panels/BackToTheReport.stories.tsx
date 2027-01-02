import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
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
import { HazardPanelView } from './HazardPanelView';
import { InsetCard, PanelColumn, PanelLoading } from './InsetCard';
import { HAZARD_LEAD, REPORT_PAT } from './panelFixtures';
import { panelLinkState, pinLinkState, useClosePanel, useReportBehind } from './panelNavigation';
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
  const close = useClosePanel(LAKE, LAKE);
  return (
    <PanelColumn>
      <InsetCard backTo="Mascoma Lake" onClose={close} returnKey="report:r1" label="Report">
        {data === null ? <PanelLoading /> : <ReportPanelView data={data} />}
      </InsetCard>
    </PanelColumn>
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

function App() {
  const [{ router, stop }] = useState(() => {
    const root = createRootRoute({ component: Region });
    const page = (path: string, component: () => React.ReactNode) =>
      createRoute({ getParentRoute: () => root, path, component });
    const history = createMemoryHistory({ initialEntries: ['/water/w1'] });
    history.push('/report/r1', panelLinkState('water_body', LAKE) as never);
    const made = createRouter({
      routeTree: root.addChildren([
        page('/water/$id', () => <p className="w-fit">The lake’s page</p>),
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
