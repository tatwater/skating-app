import type { FeedCardData, NwsAlert } from '@skating/core';
import {
  COARSE_OUTLINE_TOLERANCE_M,
  coarseOutline,
  type MapOutline,
  NO_KNOWN_HAZARDS,
  UNREPORTED_HAZARDS_POSSIBLE,
} from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { type ReactNode, useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { JUNCTION_TOLERANCE_PX, resolvePx } from '../../kit/measure';
import { Section } from '../../kit/section-slug';
import { expectNotBySafe, must, phoneScreen, realKeyboard } from '../../kit/storyKit';
import { MASCOMA_RINGS, NEARBY_RINGS, type Ring } from '../map/mapStoryData';
import { CARD_KATE_BLOCKED, CARD_PAT, CARD_SARAH } from '../panels/panelFixtures';
import { restoreFocus } from '../panels/panelNavigation';
import { type Mode, SkaterPair } from '../storySupport';
import { IceHistoryView, LinksView, PublicAccessView, TermList } from './AboutTab';
import { AccidentHereView } from './AccidentHere';
import { ActionPane } from './ActionPane';
import { AlertStripView } from './AlertStrip';
import { HazardListView } from './HazardList';
import { InViewListView, rowSilhouette } from './InViewList';
import { LakeHeader, type LakeHeaderProps } from './LakeHeader';
import type { LakeRowModel } from './LakeRow';
import { LakeSidebar, LakeTabs } from './LakeSidebar';
import { LakeSidebarSkeleton, LakeUnavailable, StandingNoticeView } from './LakeStates';
import type { HazardRowInput } from './lakeModel';
import { useEscapeToClose } from './lakeNav';
import type { LakeTab } from './lakeSearch';
import { AccessRulingCardView, ModeratorToolsView } from './ModeratorCard';
import { BountiesLine, ReportsListView, TabStack } from './ReportsTab';

/**
 * The Explore sidebar (row 1: boards 1.1–1.14, and 2.8's loading pattern), on the skater surface
 * in both modes. The sidebar is the real composition built from the same views the pages use; the
 * map beside it is the map's own stories. Real data: Mascoma Lake 1,143 ac, 31 / 79 ft, 748 ft;
 * Crystal Lake, Smith Pond, George Pond (inactive on dev), Halfmile Pond. People, reports, the
 * hazard and the alert are invented; "today" is Saturday 16 January 2027.
 */
const meta = {
  title: 'Skater/Explore sidebar',
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

// ── Fixtures ──────────────────────────────────────────────────────────────────────────────────

const NOW = Date.UTC(2027, 0, 16, 16, 52);
const DAY = 86_400_000;

/**
 * A row's silhouette the way the map hands it over: drawn from the body's **coarse** outline (the
 * one a tile's outlines carry at z6–z10), through the list's own `rowSilhouette`. A body whose
 * outline the map doesn't hold yet (Halfmile here) keeps an empty slot.
 */
const outline = (id: string, rings: readonly Ring[] | undefined) => {
  if (!rings) return null;
  const full: MapOutline = { type: 'Polygon', coordinates: rings as unknown as number[][][] };
  const coarse = coarseOutline(full, COARSE_OUTLINE_TOLERANCE_M) as MapOutline;
  return rowSilhouette({ id, stamp: 's1' }, (_id, _stamp, lod) =>
    lod === 'coarse' ? coarse : undefined,
  );
};

const IN_VIEW: LakeRowModel[] = [
  {
    id: 'mascoma',
    name: 'Mascoma Lake',
    sub: 'Reservoir · 1,143 acres · 79 ft max',
    href: '/water/mascoma',
    favorite: true,
    inactive: false,
    trailing: { kind: 'reports', count: '3 reports', when: 'Today' },
    silhouette: outline('mascoma', MASCOMA_RINGS),
  },
  {
    id: 'crystal',
    name: 'Crystal Lake',
    sub: 'Lake · 390 acres · 55 ft max',
    href: '/water/crystal',
    favorite: false,
    inactive: false,
    trailing: { kind: 'reports', count: '1 report', when: 'Tuesday' },
    silhouette: outline('crystal', NEARBY_RINGS['Crystal Lake']),
  },
  {
    id: 'smith',
    name: 'Smith Pond',
    sub: 'Pond · 67 acres · 35 ft max',
    href: '/water/smith',
    favorite: false,
    inactive: false,
    trailing: { kind: 'note', text: 'No recent reports' },
    silhouette: outline('smith', NEARBY_RINGS['Smith Pond']),
  },
  {
    id: 'halfmile',
    name: 'Halfmile Pond',
    sub: 'Pond · 9 acres · 16 ft max',
    href: '/water/halfmile',
    favorite: false,
    inactive: false,
    trailing: { kind: 'note', text: 'No recent reports' },
    silhouette: null,
  },
  {
    id: 'george',
    name: 'George Pond',
    sub: 'Pond · 47 acres · 11 ft max',
    href: '/water/george',
    favorite: false,
    inactive: true,
    trailing: { kind: 'note', text: 'Inactive' },
    silhouette: outline('george', NEARBY_RINGS['George Pond']),
  },
];

const link = (href: string) => ({
  href,
  onClick: (e: { preventDefault: () => void }) => e.preventDefault(),
});

const MASCOMA_HEADER: LakeHeaderProps = {
  kicker: 'Reservoir · NH',
  name: 'Mascoma Lake',
  facts: [
    { kicker: 'Area', value: '1,143', unit: 'ac' },
    { kicker: 'Depth avg / max', value: '31 / 79', unit: 'ft' },
    { kicker: 'Elevation', value: '748', unit: 'ft' },
  ],
  favorite: { on: false, pending: false, onToggle: fn() },
  newReport: link('/water/mascoma?post=new&postBody=mascoma'),
  reportHazard: link('/water/mascoma?act=hazard'),
  postBounty: link('/water/mascoma?act=bounty'),
  directions: {
    href: 'https://www.google.com/maps/dir/?api=1&destination=43.63,-72.15',
    label: 'Directions to parking',
    onOpen: fn(),
  },
};

const NARROWS: HazardRowInput = {
  _id: 'narrows',
  type: 'open_water',
  freshness: 'fresh',
  provisional: false,
  subAreaName: 'In the Narrows, by Shaker Bridge',
  firstReportedAt: NOW - 2 * DAY,
  createdAt: NOW - 2 * DAY,
  lastConfirmedAt: NOW - 2 * DAY,
  confirmCount: 2,
};

/** The three reports the boards draw, as the Reports tab reads them: cards. */
const REPORTS: FeedCardData[] = [
  {
    ...CARD_PAT,
    reportId: 'pat',
    notesExcerpt:
      'Black ice from the launch to the islands, a skim of new snow past them. Drilled 5″ off the beach and 4″ near the islands.',
  },
  {
    ...CARD_SARAH,
    reportId: 'sarah',
    notesExcerpt: 'Open lead running from the bridge into the north basin. Didn’t go out.',
  },
  {
    ...CARD_KATE_BLOCKED,
    reportId: 'kate',
    blocked: false,
    notesExcerpt: 'Bumpy refrozen slush near the beach, better out past the point.',
  },
];

/** The lake page's sidebar, from its views, beside a stand-in for the map. */
function LakeFrame({
  header,
  alert = null,
  tab = 'reports',
  overlay = null,
  label = 'Mascoma Lake',
  children,
}: {
  header: ReactNode;
  alert?: ReactNode;
  tab?: LakeTab;
  overlay?: ReactNode;
  label?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid h-full grid-cols-[var(--size-sidebar)_minmax(0,1fr)]">
      <LakeSidebar
        label={label}
        header={header}
        body={
          <LakeTabs tab={tab} onTabChange={() => {}} notices={alert} overlay={overlay}>
            {children}
          </LakeTabs>
        }
      />
      <div aria-hidden="true" className="bg-raise" />
    </div>
  );
}

function ReportsBody({
  container,
  empty = false,
  wentThrough = false,
}: {
  container: HTMLElement | null;
  empty?: boolean;
  wentThrough?: boolean;
}) {
  return (
    <TabStack>
      <HazardListView
        hazards={empty ? [] : [NARROWS]}
        features={[]}
        wentThrough={wentThrough}
        now={NOW}
        hrefFor={(id) => `/hazard/${id}`}
        onOpen={(_, e) => e.preventDefault()}
        container={container}
      />
      <ReportsListView
        model={{
          status: 'ready',
          cards: empty ? [] : REPORTS,
          canLoadMore: false,
          loadingMore: false,
        }}
        onOpen={() => {}}
        onLoadMore={() => {}}
        emptyLine="No reports yet this season — be the first."
      />
      {!empty && <BountiesLine count={3} href="/bounty/b1" onOpen={(e) => e.preventDefault()} />}
    </TabStack>
  );
}

const darkQuad = (root: HTMLElement) =>
  must(root.querySelector<HTMLElement>('section[data-mode="dark"]'));

// ── Stories ───────────────────────────────────────────────────────────────────────────────────

/** 1.1 — nothing chosen: the lakes in view. The last row has no rule under it. */
export const NothingChosen: Story = {
  render: () => (
    <SkaterPair height="56rem">
      {() => (
        <div className="grid h-full grid-cols-[var(--size-sidebar)_minmax(0,1fr)]">
          <InViewListView
            model={{ rows: IN_VIEW, hiddenCount: 0 }}
            onOpen={(_, e) => e.preventDefault()}
          />
          <div aria-hidden="true" className="bg-raise" />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const quad = darkQuad(canvasElement);
    const q = within(quad);
    await expect(q.getByRole('heading', { level: 1 })).toHaveTextContent('5 lakes');
    const rows = q.getAllByRole('link');
    await expect(rows).toHaveLength(5);
    await expect(getComputedStyle(rows.at(-1) as HTMLElement).borderBottomWidth).toBe('0px');
    await expect(getComputedStyle(rows[0] as HTMLElement).borderBottomStyle).toBe('dotted');
    // A clickable row keeps the control radius (Review 4).
    await expect(getComputedStyle(rows[0] as HTMLElement).borderTopLeftRadius).toBe('2px');
    // The favorite's star is gold, and the sidebar is `--size-sidebar` — 472 px, widened from the
    // boards' 440 on 2026-11-07 so the lake's four tabs fit their rail (see `app.css`).
    await expect(q.getByLabelText('A favorite')).toBeVisible();
    await expect(q.getByRole('complementary').getBoundingClientRect().width).toBe(472);
    // The keyboard walks the rows in order.
    (rows[0] as HTMLElement).focus();
    await userEvent.tab();
    await expect(rows[1]).toHaveFocus();
  },
};

/** 1.2 — Mascoma chosen, Reports open: known hazards, the reports, the bounties. */
export const LakeReports: Story = {
  render: () => (
    <SkaterPair height="56rem">
      {(_, c) => (
        <LakeFrame header={<LakeHeader {...MASCOMA_HEADER} />}>
          <ReportsBody container={c} />
        </LakeFrame>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const quad = darkQuad(canvasElement);
    const q = within(quad);
    // One primary, the two actions under it, Directions an icon; the keyboard meets them in order.
    const star = q.getByRole('button', { name: 'Add this lake to favorites' });
    star.focus();
    for (const name of [
      'Add a report',
      'Report a hazard',
      'Post a bounty',
      'Directions to parking',
    ]) {
      await userEvent.tab();
      await expect(document.activeElement).toBe(q.getByRole('link', { name }));
    }
    // Then the tabs' scroller (it takes the arrows and Page keys), and the tabs inside it.
    await userEvent.tab();
    await expect(slot(quad, 'scroll-area-viewport')).toHaveFocus();
    await userEvent.tab();
    await expect(q.getByRole('tab', { name: 'Reports' })).toHaveFocus();
    // A populated list carries the (i), and no standing caveat under it (D237).
    await expect(q.getByRole('button', { name: 'About known hazards' })).toBeVisible();
    await expect(quad.textContent).not.toContain(NO_KNOWN_HAZARDS);
    // Bounties are counted, never pointed.
    await expect(q.getByText('3 open bounties')).toBeVisible();
    await expect(quad.textContent).not.toMatch(/\bpts\b|points/i);
    // Cards and badges are square; pressables are 2 px.
    const badge = must(quad.querySelector<HTMLElement>('[data-slot="badge"]'));
    await expect(getComputedStyle(badge).borderTopLeftRadius).toBe('0px');
    await expect(
      getComputedStyle(q.getByRole('link', { name: 'Add a report' })).borderTopLeftRadius,
    ).toBe('2px');
    // The last report has no rule under it.
    const rows = quad.querySelectorAll<HTMLElement>('[data-slot="report-card"]');
    await expect(getComputedStyle(rows[rows.length - 1] as HTMLElement).borderBottomWidth).toBe(
      '0px',
    );
    // No credits in the sidebar: every one, the contours' too, is the map chip's.
    await expect(quad.querySelector('[data-slot="lake-sidebar-foot"]')).toBeNull();
    await expect(quad.textContent).not.toMatch(/OpenStreetMap|contours, surveyed/);
    // **The four tabs fit the column.** At the boards' 27.5 rem they did not: the rail overflowed
    // by 26 px and "Getting there" was clipped, which is why `--size-sidebar` is 29.5 rem. Measured
    // rather than eyeballed, and here rather than in jsdom, because only a layout engine can say.
    const rail = must(quad.querySelector<HTMLElement>('[role="tablist"]'));
    await expect(rail.scrollWidth).toBeLessThanOrEqual(rail.clientWidth);
    // And the pair under the primary has real air between them, not the 7 px they used to.
    const hazard = q.getByRole('link', { name: 'Report a hazard' }).getBoundingClientRect();
    const bounty = q.getByRole('link', { name: 'Post a bounty' }).getBoundingClientRect();
    await expect(bounty.left - hazard.right).toBeGreaterThanOrEqual(8);
  },
};

/** 1.2.1 — the (i) beside Known hazards, its tooltip open: one tooltip style, square. */
export const HazardsTooltip: Story = {
  render: () => (
    <SkaterPair height="40rem">
      {(_, c) => (
        <LakeFrame header={<LakeHeader {...MASCOMA_HEADER} />}>
          <ReportsBody container={c} />
        </LakeFrame>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const quad = darkQuad(canvasElement);
    const info = within(quad).getByRole('button', { name: 'About known hazards' });
    info.focus();
    await userEvent.keyboard('{Shift>}{Tab}{/Shift}{Tab}');
    await expect(info).toHaveFocus();
    const tip = await waitFor(() =>
      must(quad.querySelector<HTMLElement>('[data-slot="tooltip-content"]')),
    );
    await expect(tip).toHaveTextContent(UNREPORTED_HAZARDS_POSSIBLE);
    await expect(getComputedStyle(tip).borderTopLeftRadius).toBe('0px');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(quad.querySelector('[data-slot="tooltip-content"]')).toBeNull());
  },
};

/** An empty list says the whole sentence, and has no (i). */
export const NoKnownHazards: Story = {
  render: () => (
    <SkaterPair height="34rem">
      {(_, c) => (
        <LakeFrame header={<LakeHeader {...MASCOMA_HEADER} name="Smith Pond" kicker="Pond · NH" />}>
          <ReportsBody container={c} empty />
        </LakeFrame>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const q = within(darkQuad(canvasElement));
    const words = must(q.getByText(NO_KNOWN_HAZARDS).closest('p'));
    await expect(words).toBeVisible();
    // At the phones' widths too, less the page's sides.
    for (const phone of [320, 360, 390]) {
      words.style.width = `${phone - 32}px`;
      await expectNotBySafe(words);
    }
    await expect(q.queryByRole('button', { name: 'About known hazards' })).toBeNull();
  },
};

/** With none up where someone went through the ice, it says both, and where to read of it: right over the list. */
export const NoHazardsButSomeoneWentThrough: Story = {
  render: () => (
    <SkaterPair height="38rem">
      {(_, c) => (
        <LakeFrame
          header={<LakeHeader {...MASCOMA_HEADER} />}
          alert={
            <AccidentHereView
              accident={{
                reportId: 'r-accident' as never,
                at: NOW - DAY,
                skateEndTime: NOW - DAY,
                timeZone: 'America/New_York',
              }}
              now={NOW}
              link={{ href: '/report/r-accident', onClick: (e) => e.preventDefault() }}
            />
          }
        >
          <ReportsBody container={c} empty wentThrough />
        </LakeFrame>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const quad = darkQuad(canvasElement);
    const words = within(quad).getByText(
      'No hazards are marked on this lake now, but someone went through the ice. See above.',
    );
    const notice = must(quad.querySelector('[data-slot="lake-accident"]'));
    await expect(notice.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      words.getBoundingClientRect().top,
    );
    await expect(quad.textContent).not.toContain('No known hazards');
  },
};

/** 1.10 — the bay: its own name, star and figures; the lake it's part of, with the lake's star. */
export const Bay: Story = {
  render: () => (
    <SkaterPair height="44rem">
      {(_, c) => (
        <LakeFrame
          label="Mascoma North"
          header={
            <LakeHeader
              {...MASCOMA_HEADER}
              kicker="Bay · NH"
              name="Mascoma North"
              partOf={{ name: 'Mascoma Lake', link: link('/water/mascoma'), favorite: true }}
              facts={[
                { kicker: 'Area', value: '296', unit: 'ac' },
                { kicker: 'Depth max', value: '36', unit: 'ft' },
                { kicker: 'Elevation', value: '748', unit: 'ft' },
              ]}
            />
          }
        >
          <ReportsBody container={c} />
        </LakeFrame>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const q = within(darkQuad(canvasElement));
    await expect(q.getByRole('button', { name: 'Add this bay to favorites' })).toBeVisible();
    await expect(q.getByRole('link', { name: 'Mascoma Lake' })).toHaveAttribute(
      'href',
      '/water/mascoma',
    );
    await expect(q.getByLabelText('Mascoma Lake is a favorite')).toBeVisible();
  },
};

/** 1.12 — an NWS warning, above the tabs. */
export const WeatherAlert: Story = {
  render: () => (
    <SkaterPair height="48rem">
      {(_, c) => (
        <LakeFrame
          header={
            <LakeHeader
              {...MASCOMA_HEADER}
              favorite={{ on: true, pending: false, onToggle: fn() }}
            />
          }
          alert={
            <AlertStripView
              alerts={[
                {
                  id: 'a1',
                  event: 'Winter Storm Warning',
                  severity: 'Severe',
                  headline:
                    'Winter Storm Warning issued January 16 at 3:42AM EST until January 17 at 7:00AM EST by NWS Gray ME',
                  zones: [],
                  states: [],
                },
              ]}
            />
          }
        >
          <ReportsBody container={c} />
        </LakeFrame>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const quad = darkQuad(canvasElement);
    const alerts = within(quad).getByRole('region', { name: 'National Weather Service alerts' });
    await expect(alerts).toHaveTextContent('Winter Storm Warning');
    // Its words fit their two lines, so there is nothing more to press. Asked of a real layout,
    // in the face itself: its letters stand a pixel over their line, which is not a cut.
    await document.fonts.ready;
    await waitFor(() => expect(within(alerts).queryByRole('button')).toBeNull());
    // Above the tabs: the alert comes before the tab row in the document.
    const tabs = within(quad).getByRole('tablist');
    await expect(
      alerts.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // A favorite's star is gold.
    const star = within(quad).getByRole('button', { name: 'Remove this lake from favorites' });
    await expect(star).toHaveAttribute('aria-pressed', 'true');
  },
};

/**
 * A wet week, as the Weather Service wrote it on 23 December 2026: five alerts on one lake, the
 * first naming thirty-odd forecast zones. Whole, this strip was taller than the column.
 */
const FLOOD_ALERTS: NwsAlert[] = [
  {
    id: 'f1',
    event: 'Flood Watch',
    severity: 'Severe',
    areaDesc:
      'Northern Oxford; Northern Franklin; Central Somerset; Southern Oxford; Southern Franklin; Southern Somerset; Interior York; Central Interior Cumberland; Androscoggin; Kennebec; Interior Waldo; Coastal York; Coastal Cumberland; Sagadahoc; Lincoln; Knox; Coastal Waldo; Interior Cumberland Highlands; Northern Coos; Southern Coos; Northern Grafton; Northern Carroll; Southern Grafton; Southern Carroll; Sullivan; Merrimack; Belknap; Strafford; Cheshire; Eastern Hillsborough; Interior Rockingham; Coastal Rockingham; Western And Central Hillsborough',
    headline:
      'Flood Watch issued December 23 at 2:41PM EST until December 25 at 7:00PM EST by NWS Gray ME',
    zones: [],
    states: [],
  },
  {
    id: 'f2',
    event: 'Flood Warning',
    severity: 'Severe',
    areaDesc: 'Grafton, NH',
    headline:
      'Flood Warning issued December 23 at 10:51PM EST until December 25 at 11:16PM EST by NWS Gray ME',
    zones: [],
    states: [],
  },
  {
    id: 'f3',
    event: 'Flood Warning',
    severity: 'Severe',
    areaDesc: 'Belknap, NH; Grafton, NH',
    headline:
      'Flood Warning issued December 23 at 10:53PM EST until December 26 at 6:45AM EST by NWS Gray ME',
    zones: [],
    states: [],
  },
  {
    id: 'f4',
    event: 'Flood Warning',
    severity: 'Severe',
    areaDesc: 'Cumberland, ME; Oxford, ME; Carroll, NH',
    headline:
      'Flood Warning issued December 23 at 10:50PM EST until December 26 at 12:04PM EST by NWS Gray ME',
    zones: [],
    states: [],
  },
  {
    id: 'f5',
    event: 'Coastal Flood Advisory',
    severity: 'Minor',
    areaDesc:
      'Coastal York; Coastal Cumberland; Sagadahoc; Lincoln; Knox; Coastal Waldo; Coastal Rockingham',
    headline:
      'Coastal Flood Advisory issued December 23 at 2:48PM EST until December 24 at 1:00PM EST by NWS Gray ME',
    zones: [],
    states: [],
  },
];

const alertsRegion = (quad: HTMLElement) =>
  within(quad).getByRole('region', { name: 'National Weather Service alerts' });
const slot = (quad: HTMLElement, name: string) =>
  must(quad.querySelector<HTMLElement>(`[data-slot="${name}"]`));

/**
 * 1.12, many — five alerts and a thirty-zone watch: the strip draws the two most severe, each line
 * cut to two lines, and the rest wait behind one button that opens every alert in full.
 */
export const WeatherAlertsMany: Story = {
  name: 'Weather alerts, many',
  render: () => (
    <SkaterPair height="48rem">
      {(_, c) => (
        <LakeFrame
          header={<LakeHeader {...MASCOMA_HEADER} />}
          alert={<AlertStripView alerts={FLOOD_ALERTS} container={c} />}
        >
          <ReportsBody container={c} />
        </LakeFrame>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const quad = darkQuad(canvasElement);
    const alerts = alertsRegion(quad);
    await expect(within(alerts).getAllByRole('listitem')).toHaveLength(2);
    // The watch's zones are cut to two lines, by the browser's own clamp.
    const line = must(alerts.querySelector<HTMLElement>('strong[data-clamp]'));
    await waitFor(() => expect(line.scrollHeight).toBeGreaterThan(line.clientHeight + 1));
    const lineHeight = Number.parseFloat(getComputedStyle(line).lineHeight);
    await expect(line.clientHeight).toBeLessThanOrEqual(2 * lineHeight + 1);
    // They stand in the tabs' scroller, not the header: the header holds only what stays.
    const head = slot(quad, 'lake-sidebar-head');
    await expect(head.contains(alerts)).toBe(false);
    await expect(slot(quad, 'scroll-area-viewport').contains(alerts)).toBe(true);
    await expect(head.scrollHeight).toBeLessThanOrEqual(head.clientHeight);
    // Every alert, whole, a press away.
    const more = within(alerts).getByRole('button', { name: 'Read all 5 alerts' });
    await userEvent.click(more);
    const dialog = await within(quad).findByRole('dialog', { name: 'Weather alerts' });
    await expect(within(dialog).getAllByRole('listitem')).toHaveLength(5);
    const whole = within(dialog).getByText(/^Flood Watch — Northern Oxford/);
    await expect(whole).toHaveTextContent(/Western And Central Hillsborough$/);
    await expect(whole.scrollHeight).toBeLessThanOrEqual(whole.clientHeight + 1);
    await expect(within(dialog).getByText(/^Coastal Flood Advisory issued/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(within(quad).queryByRole('dialog')).toBeNull());
    // And the reader is back on the button they pressed.
    await waitFor(() => expect(more).toHaveFocus());
  },
};

/** A lake's tabs with a place to go: Reports runs long, About is one line. */
function TwoTabs({ container }: { container: HTMLElement | null }) {
  const [tab, setTab] = useState<LakeTab>('reports');
  return (
    <div className="grid h-full grid-cols-[var(--size-sidebar)_minmax(0,1fr)]">
      <LakeSidebar
        label="Mascoma Lake"
        header={<LakeHeader {...MASCOMA_HEADER} />}
        body={
          <LakeTabs
            tab={tab}
            onTabChange={setTab}
            notices={<AlertStripView alerts={FLOOD_ALERTS} container={container} />}
          >
            {tab === 'reports' ? (
              <ReportsBody container={container} />
            ) : (
              <p className="m-0 text-body text-fg1">One line about the lake.</p>
            )}
          </LakeTabs>
        }
      />
      <div aria-hidden="true" className="bg-raise" />
    </div>
  );
}

/**
 * The alerts scroll away. A lake opens with them under its header; scrolled, they leave over the
 * tabs, the tab row sticks under the header, and the tab being read has the column's whole height
 * under it. A tab with one line in it leaves the row where it stuck, and the top of the scroll has
 * the alerts again.
 */
export const AlertsScrollAway: Story = {
  name: 'Weather alerts scroll away',
  render: () => <SkaterPair height="44rem">{(_, c) => <TwoTabs container={c} />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    const quad = darkQuad(canvasElement);
    const alerts = alertsRegion(quad);
    const sidebar = slot(quad, 'lake-sidebar');
    const head = slot(quad, 'lake-sidebar-head');
    const strip = slot(quad, 'lake-tab-strip');
    const viewport = slot(quad, 'scroll-area-viewport');
    const top = (el: HTMLElement) => el.getBoundingClientRect().top;
    const bottom = (el: HTMLElement) => el.getBoundingClientRect().bottom;
    // A scroll offset is a whole pixel; the boxes it moves need not be.
    const near = (a: number, b: number) => Math.abs(a - b) <= 1;
    // What's measured here is kept and compared later: the faces are in first, or a line that
    // rewraps under the test moves every box below it.
    await document.fonts.ready;
    // As the lake opens: the header, the alerts under it, the tabs under them.
    const under = bottom(head);
    await waitFor(() => expect(near(top(alerts), under)).toBe(true));
    await expect(top(strip)).toBeGreaterThanOrEqual(bottom(alerts) - 1);
    const away = top(strip) - under;
    // Scrolled: the alerts are gone above, the tab row is stuck under a header that hasn't moved.
    viewport.scrollTop = viewport.scrollHeight;
    await waitFor(() => expect(near(top(strip), under)).toBe(true));
    await expect(bottom(alerts)).toBeLessThanOrEqual(under + 1);
    await expect(bottom(head)).toBe(under);
    await expect(getComputedStyle(head).overflowY).toBe('auto');
    await expect(head.scrollTop).toBe(0);
    // What scrolls is everything under the header, to the column's end.
    await expect(near(viewport.clientHeight, bottom(sidebar) - under)).toBe(true);
    // The focus is never behind the stuck row: a link half under it comes clear of it, and a tab
    // in the row takes the focus without the scroller moving.
    const link = must(within(slot(quad, 'lake-tab-panel')).getAllByRole('link')[0]);
    viewport.scrollTop += top(link) - bottom(strip) + 10;
    await waitFor(() => expect(top(link)).toBeLessThan(bottom(strip)));
    link.focus();
    await waitFor(() => expect(top(link)).toBeGreaterThanOrEqual(bottom(strip) - 1));
    await expect(near(top(strip), under)).toBe(true);
    const held = viewport.scrollTop;
    within(quad).getByRole('tab', { name: 'Reports' }).focus();
    await expect(viewport.scrollTop).toBe(held);
    // A tab with one line in it: the row stays stuck, the alerts stay away.
    await userEvent.click(within(quad).getByRole('tab', { name: 'About' }));
    await expect(within(quad).getByText('One line about the lake.')).toBeVisible();
    await waitFor(() => expect(near(viewport.scrollTop, away)).toBe(true));
    await expect(near(top(strip), under)).toBe(true);
    await expect(near(viewport.scrollHeight - viewport.clientHeight, away)).toBe(true);
    // And they're back at the top of the scroll.
    viewport.scrollTop = 0;
    await waitFor(() => expect(near(top(alerts), under)).toBe(true));
    await expect(within(alerts).getByRole('button', { name: 'Read all 5 alerts' })).toBeVisible();
  },
};

/**
 * The column takes the focus when a hazard closes and its row is gone, and draws no ring for it: nobody
 * went there. Somebody who reaches it with Tab, to scroll it with the arrows, sees where they are.
 */
export const ARingOnlyWhenTabbedTo: Story = {
  name: 'The column’s ring is for Tab',
  tags: ['!dev'],
  render: () => (
    <div className="h-[20rem]">
      <LakeSidebar
        label="Mascoma Lake"
        body={<p className="m-0 h-[60rem] text-body text-fg1">Nothing here to press.</p>}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await phoneScreen();
    const column = slot(canvasElement, 'lake-sidebar');
    await realKeyboard().press('{Tab}');
    await waitFor(() => expect(column).toHaveFocus());
    await expect(getComputedStyle(column).outlineStyle).not.toBe('none');
    column.blur();
    restoreFocus({ opener: null, key: 'hazard:gone' });
    await waitFor(() => expect(column).toHaveFocus());
    await expect(column.matches(':focus-visible')).toBe(true);
    await expect(getComputedStyle(column).outlineStyle).toBe('none');
  },
};

/**
 * A short window: the header can't fit above the body's least height, so the header scrolls in its
 * own box and the body keeps that height and still scrolls: the alerts first, then the tabs, which
 * stick. Before, the body had no height at all and nothing in the column scrolled.
 */
export const ShortWindow: Story = {
  name: 'Short window',
  render: () => (
    <SkaterPair height="22rem">
      {(_, c) => (
        <LakeFrame
          header={<LakeHeader {...MASCOMA_HEADER} />}
          alert={<AlertStripView alerts={FLOOD_ALERTS} container={c} />}
        >
          <ReportsBody container={c} />
        </LakeFrame>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const quad = darkQuad(canvasElement);
    const sidebar = slot(quad, 'lake-sidebar');
    const head = slot(quad, 'lake-sidebar-head');
    const main = slot(quad, 'lake-sidebar-main');
    // The body keeps exactly its least height, and ends where the column ends.
    const least = resolvePx(quad, '10rem');
    await waitFor(() =>
      expect(Math.abs(main.getBoundingClientRect().height - least)).toBeLessThanOrEqual(
        JUNCTION_TOLERANCE_PX,
      ),
    );
    await expect(
      Math.abs(main.getBoundingClientRect().bottom - sidebar.getBoundingClientRect().bottom),
    ).toBeLessThanOrEqual(JUNCTION_TOLERANCE_PX);
    // The header gave way, and scrolls to its end: its last action comes into view.
    await expect(head.scrollHeight).toBeGreaterThan(head.clientHeight);
    await expect(getComputedStyle(head).overflowY).toBe('auto');
    const last = within(quad).getByRole('link', { name: 'Directions to parking' });
    last.scrollIntoView({ block: 'nearest' });
    await waitFor(() => expect(head.scrollTop).toBeGreaterThan(0));
    await expect(last.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      head.getBoundingClientRect().bottom + JUNCTION_TOLERANCE_PX,
    );
    // And the body scrolls under it: past the alerts, to the tabs.
    const viewport = must(main.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]'));
    await expect(viewport.scrollHeight).toBeGreaterThan(viewport.clientHeight);
    viewport.scrollTop = viewport.scrollHeight;
    const strip = slot(quad, 'lake-tab-strip');
    await waitFor(() =>
      expect(
        Math.abs(strip.getBoundingClientRect().top - viewport.getBoundingClientRect().top),
      ).toBeLessThanOrEqual(JUNCTION_TOLERANCE_PX),
    );
    await expect(within(quad).getByRole('tablist')).toBeVisible();
  },
};

/** 1.13 — an inactive pond: gray, the notice under the facts, no bounty. */
export const Inactive: Story = {
  render: () => (
    <SkaterPair height="44rem">
      {(_, c) => (
        <LakeFrame
          label="George Pond"
          header={
            <LakeHeader
              {...MASCOMA_HEADER}
              kicker="Pond · NH"
              name="George Pond"
              inactive
              facts={[
                { kicker: 'Area', value: '47', unit: 'ac' },
                { kicker: 'Depth max', value: '11', unit: 'ft' },
              ]}
              standing={
                <StandingNoticeView
                  standing={{ standing: 'dormant', since: 1, reason: 'inactive' }}
                />
              }
              postBounty={null}
              directions={null}
            />
          }
        >
          <ReportsBody container={c} empty />
        </LakeFrame>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const q = within(darkQuad(canvasElement));
    await expect(q.getByText('Inactive')).toBeVisible();
    await expect(q.queryByRole('link', { name: 'Post a bounty' })).toBeNull();
    await expect(q.getByRole('banner')).toHaveAttribute('data-inactive', '');
  },
};

/** 1.9 / 1.14 — About, as a moderator sees it: the ruling, the shape, history, links, the tools. */
export const AboutModerator: Story = {
  render: () => (
    <SkaterPair height="72rem">
      {() => (
        <LakeFrame header={<LakeHeader {...MASCOMA_HEADER} />} tab="about">
          <TabStack>
            <PublicAccessView
              access={{ verdict: 'open', decidedAt: NOW - 35 * DAY, decidedByUserId: 'm' }}
              pendingCount={0}
              alreadyReported={false}
              onReport={null}
              moderator={
                <AccessRulingCardView
                  verdict="open"
                  pendingCount={0}
                  busy={false}
                  error={null}
                  onRule={fn()}
                />
              }
            />
            <Section title="Shape" level={2}>
              <TermList
                rows={[
                  { term: 'Shoreline', value: '11.4 mi' },
                  { term: 'Length', value: '4.1 mi, northwest to southeast' },
                  { term: 'Width', value: '0.8 mi at its widest' },
                ]}
              />
            </Section>
            <IceHistoryView
              lines={[
                'Skaters have reported a pressure ridge near Mascoma North in 3 of the last 5 winters.',
              ]}
            />
            <LinksView
              links={[
                {
                  id: 'stored:0',
                  label: 'Mascoma Lake Association',
                  url: 'https://www.mascomalake.org/',
                  note: 'The lake association — water levels, the dam, events on the ice',
                },
                {
                  id: 'community',
                  label: 'Upper Valley Nordic skating',
                  url: 'https://groups.google.com/g/uvnordic',
                  note: 'A regional skaters’ group',
                },
              ]}
            />
            <ModeratorToolsView
              consoleHref="/admin/body/k17mascomalakeaaaaaaaaaaaaaaaaa"
              pendingReview={false}
              busy={false}
              onApprove={fn()}
              onReject={fn()}
            />
          </TabStack>
        </LakeFrame>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const quad = darkQuad(canvasElement);
    const q = within(quad);
    await expect(q.getByRole('tab', { name: 'About' })).toHaveAttribute('aria-selected', 'true');
    // App links leave in a new tab; the moderator cards are dashed hairlines, square.
    for (const a of q.getAllByRole('link', {
      name: /Association|Nordic|Open in the Body console/,
    })) {
      await expect(a).toHaveAttribute('target', '_blank');
    }
    // The tools card leads to the lake's Body console, never the old editor.
    await expect(
      q.getByRole('link', { name: /Open in the Body console/ }).getAttribute('href'),
    ).toMatch(/^\/admin\/body\//);
    const card = q.getByRole('region', { name: 'Moderator tools' });
    await expect(getComputedStyle(card).borderTopStyle).toBe('dashed');
    await expect(getComputedStyle(card).borderTopLeftRadius).toBe('0px');
    await expect(q.getByText(/Ice history/i)).toBeVisible();
  },
};

const back = fn();

function ActionStory({ mode }: { mode: Mode }) {
  useEscapeToClose(mode === 'dark', back);
  return (
    <LakeFrame
      header={<LakeHeader {...MASCOMA_HEADER} />}
      overlay={
        <ActionPane act="hazard" backTo="Mascoma Lake" onBack={back} autoFocus={mode === 'dark'} />
      }
    >
      <ReportsBody container={null} />
    </LakeFrame>
  );
}

/** An action over the sidebar (row 3): focus moves into it, Esc leaves it — one Esc per screen. */
export const Action: Story = {
  render: () => <SkaterPair height="40rem">{(mode) => <ActionStory mode={mode} />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    back.mockClear();
    const quad = darkQuad(canvasElement);
    const pane = within(quad).getByRole('region', { name: 'Report a hazard' });
    await waitFor(() =>
      expect(within(pane).getByRole('button', { name: 'Back to Mascoma Lake' })).toHaveFocus(),
    );
    // The tab under it is dimmed and out of reach.
    await expect(must(quad.querySelector('[data-slot="lake-tab-panel"]'))).toHaveAttribute('inert');
    await userEvent.keyboard('{Escape}');
    await expect(back).toHaveBeenCalledTimes(1);
  },
};

/** 2.8 — the sidebar loading: the header's runs and the body's blocks, each the size it holds. */
export const Loading: Story = {
  render: () => (
    <SkaterPair height="40rem">
      {() => (
        <div className="grid h-full grid-cols-[var(--size-sidebar)_minmax(0,1fr)]">
          <LakeSidebarSkeleton />
          <div aria-hidden="true" className="bg-raise" />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const region = within(darkQuad(canvasElement)).getByRole('complementary', {
      name: 'Loading the lake',
    });
    await expect(region).toHaveAttribute('aria-busy', 'true');
  },
};

/** A broken link: said plainly, with the way back. */
export const NotFound: Story = {
  render: () => (
    <SkaterPair height="30rem">
      {() => (
        <div className="grid h-full grid-cols-[var(--size-sidebar)_minmax(0,1fr)]">
          <LakeUnavailable kind="not-found" explore={link('/')} />
          <div aria-hidden="true" className="bg-raise" />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const q = within(darkQuad(canvasElement));
    await expect(q.getByRole('heading', { name: 'Lake not found' })).toBeVisible();
    await userEvent.tab();
    await expect(q.getByRole('link', { name: 'Back to Explore' })).toHaveFocus();
  },
};
