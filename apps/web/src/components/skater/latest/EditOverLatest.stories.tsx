import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useRouter,
  useRouterState,
} from '@tanstack/react-router';
import { ConvexProvider, ConvexReactClient } from 'convex/react';
import { useEffect, useState } from 'react';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { keepPagePlaces } from '@/lib/pageScroll';
import { Dialog, DialogContent, DialogTitle } from '../../kit/dialog';
import { DOUBLE_PRESS_MS } from '../../kit/double-press';
import { laptopScreen, must, phoneScreen, settled } from '../../kit/storyKit';
import { OwnActions } from '../panels/OwnActions';
import { PanelDrawer } from '../panels/PanelDrawer';
import { REPORT_PAT } from '../panels/panelFixtures';
import { panelLinkState } from '../panels/panelNavigation';
import { ReportPanelView } from '../panels/ReportPanelView';
import { SkaterFrame } from '../SkaterFrame';
import { SHEET_FRAME } from '../sheet/sheetFrame';
import { LatestFrame } from './LatestFrame';

/**
 * *Edit report* from a report open over Latest. The edit's sheet covers the page where it is, and once it's
 * closed the report is still open, where it was read to, over the list where that was.
 */
const meta = {
  title: 'Skater/Latest/Edit over Latest',
  tags: ['!dev'],
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** Never called: nothing here is saved. */
const client = new ConvexReactClient('https://story.invalid');

const useSearch = () =>
  useRouterState({ select: (s) => s.location.search as { report?: string; post?: string } });

function Latest() {
  const { report } = useSearch();
  const router = useRouter();
  return (
    <LatestFrame
      filters={<p>Filters</p>}
      feed={
        <div className="h-[200rem]">
          <p>The feed</p>
        </div>
      }
      aside={<p>Wanted</p>}
      report={
        report !== undefined ? (
          <PanelDrawer
            backTo="Latest"
            label="Report"
            returnKey={`report:${report}`}
            onClose={() => router.history.back()}
            foot={<OwnActions reportId={report} leaves={null} />}
          >
            <ReportPanelView data={REPORT_PAT} />
          </PanelDrawer>
        ) : undefined
      }
    />
  );
}

/** The shell: the page, and beside it the edit's sheet in the frame `ReportSheetHost` gives it, closed as it is. */
function Shell() {
  const { post } = useSearch();
  const router = useRouter();
  return (
    <SkaterFrame page="/latest" topBar={<div className="h-(--size-top) bg-panel" />}>
      <Outlet />
      <Dialog open={post !== undefined} ownsAddress disablePointerDismissal>
        <DialogContent size="viewer" className={SHEET_FRAME} data-slot="report-sheet-frame">
          <DialogTitle>Editing a post</DialogTitle>
          <label>
            Title <input />
          </label>
          <button type="button" onClick={() => router.history.back()}>
            Close the edit
          </button>
        </DialogContent>
      </Dialog>
    </SkaterFrame>
  );
}

function App() {
  const [{ router, stop }] = useState(() => {
    const root = createRootRoute({ component: Shell });
    const made = createRouter({
      routeTree: root.addChildren([
        createRoute({ getParentRoute: () => root, path: '/latest', component: Latest }),
      ]),
      history: createMemoryHistory({ initialEntries: ['/latest'] }),
      scrollRestoration: true,
    });
    return { router: made, stop: keepPagePlaces(made) };
  });
  useEffect(() => stop, [stop]);
  return (
    <ConvexProvider client={client}>
      <button
        type="button"
        className="sr-only"
        onClick={() =>
          void router.navigate({
            to: '/latest',
            search: { report: 'r1' },
            state: panelLinkState('latest'),
            resetScroll: false,
          } as never)
        }
      >
        Open a report
      </button>
      <RouterProvider router={router as never} />
    </ConvexProvider>
  );
}

const page = within(document.body);
const slot = (name: string) => must(document.querySelector<HTMLElement>(`[data-slot="${name}"]`));
const aBeat = () => new Promise((done) => setTimeout(done, DOUBLE_PRESS_MS));

function editOver(screen: () => Promise<void>): Story {
  return {
    render: () => <App />,
    play: async () => {
      await screen();
      await page.findByText('The feed');
      const list = slot('skater-page');
      list.scrollTop = 900;
      await waitFor(() => expect(list.scrollTop).toBe(900));
      await aBeat();
      // Past the frame: what opens it in the app is a card far down the list.
      page.getByText('Open a report').click();
      await page.findByRole('link', { name: 'Pressure ridge' });
      await settled(slot('panel-drawer'));
      const report = slot('panel-drawer-body');
      report.scrollTop = 220;
      await aBeat();
      const places = () => [list.scrollTop, report.scrollTop];
      await expect(places()).toEqual([900, 220]);

      await userEvent.click(page.getByRole('button', { name: 'Edit report' }));
      const title = await page.findByRole('textbox', { name: 'Title' });
      const sheet = slot('report-sheet-frame');
      await settled(sheet);
      // It's over the report, which is where it was, and a press in it is its own.
      const { left, top, width, height } = title.getBoundingClientRect();
      const under = document.elementFromPoint(left + width / 2, top + height / 2);
      await expect(under).toBe(title);
      await expect(places()).toEqual([900, 220]);
      await aBeat();
      await userEvent.type(title, 'North end');
      await expect(title).toHaveValue('North end');
      await expect(report).toBeInTheDocument();

      await userEvent.click(page.getByRole('button', { name: 'Close the edit' }));
      await waitFor(() => expect(page.queryByRole('textbox', { name: 'Title' })).toBeNull());
      await expect(slot('panel-drawer-body')).toBe(report);
      await aBeat();
      await expect(places()).toEqual([900, 220]);
      // And from there back to the list, one step.
      await userEvent.click(page.getByRole('button', { name: /^Back to Latest/ }));
      await waitFor(() => expect(document.querySelector('[data-slot="panel-drawer"]')).toBeNull());
      await expect(list.scrollTop).toBe(900);
    },
  };
}

export const OnALaptop: Story = editOver(() => laptopScreen(1280, 640));
export const OnAPhone: Story = editOver(() => phoneScreen(390, 700));
