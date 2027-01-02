import type { NwsAlert } from '@skating/core';
import { HAZARD_TYPE_LABELS, UNREPORTED_HAZARDS_POSSIBLE } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { type ReactNode, useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { useChromeStore } from '@/stores/chromeStore';
import type { HazardDraft } from '@/stores/hazardDraftStore';

import { Dialog, DialogContent, DialogTitle } from '../../kit/dialog';
import { must, phoneScreen, settled } from '../../kit/storyKit';
import { BountyView } from '../actions/BountyPane';
import { HazardFlowView } from '../actions/HazardFlowView';
import {
  applyMapClick,
  chooseDrawKind,
  chooseType,
  clearType,
  resize,
  startDraft,
  stopPlacing,
  undoPlacement,
} from '../actions/hazardFlowModel';
import { ReshapeFlowView } from '../actions/ReshapeFlowView';
import { StoryRouter } from '../panels/storyRouter';
import { PhoneLakeSheet } from '../phone/PhoneLakeDrawer';
import { HazardSheetChrome } from '../sheet/HazardSheetFrame';
import { StoryRegion } from '../storySupport';
import { AccidentHereView } from './AccidentHere';
import { ALERTS_TITLE, AlertStripView } from './AlertStrip';
import { AccessProblemPopover } from './access/AccessViews';
import { HazardListView } from './HazardList';
import { LakeHeader, type LakeHeaderProps } from './LakeHeader';
import { LakeSidebar, LakeTabs } from './LakeSidebar';
import type { LakeTab } from './lakeSearch';
import { TabStack } from './ReportsTab';
import { WeatherAtSelect } from './weather/WeatherViews';
import { type WeatherPlace, WHOLE_LAKE } from './weather/weatherModel';

/**
 * A lake on a phone's own screen: the drawer over the map, and everything a skater opens from it.
 * What only a layout engine and a finger's pointer can say is asserted here: what is on the screen,
 * what sticks, and that a press lands on what it's aimed at (a popup that opened from the drawer
 * once took no touch at all, and passed every other test).
 */
const meta = {
  title: 'Skater/Lake on a phone',
  tags: ['!dev'],
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

// ── Fixtures (invented) ───────────────────────────────────────────────────────────────────────

const link = (href: string) => ({
  href,
  onClick: (e: { preventDefault: () => void }) => e.preventDefault(),
});

const HEADER: LakeHeaderProps = {
  kicker: 'Reservoir · NH',
  name: 'Mascoma Lake',
  facts: [
    { kicker: 'Area', value: '1,143', unit: 'ac' },
    { kicker: 'Depth avg / max', value: '31 / 79', unit: 'ft' },
    { kicker: 'Elevation', value: '748', unit: 'ft' },
  ],
  favorite: { on: false, pending: false, onToggle: fn() },
  newReport: link('/water/mascoma?post=new'),
  reportHazard: link('/water/mascoma?act=hazard'),
  postBounty: link('/water/mascoma?act=bounty'),
  imagery: link('/water/mascoma?act=imagery'),
  directions: { href: 'https://maps.google.com', label: 'Directions to parking', onOpen: fn() },
};

const ALERTS: NwsAlert[] = ['Flood Warning', 'Winter Storm Watch'].map((event, i) => ({
  id: `a${i}`,
  event,
  severity: 'Severe',
  areaDesc: 'Northern Grafton; Southern Grafton; Sullivan; Merrimack; Belknap; Carroll',
  headline: `${event} issued January 16 at 3:42AM EST until January 17 at 7:00AM EST by NWS Gray ME`,
  zones: [],
  states: ['NH'],
}));

const PLACES: WeatherPlace[] = [
  WHOLE_LAKE,
  { id: 'north', name: 'Mascoma North' },
  { id: 'south', name: 'Mascoma South' },
];

const NOW = Date.UTC(2027, 0, 16, 16, 52);
const DAY = 86_400_000;

// ── The screen ────────────────────────────────────────────────────────────────────────────────

/** The page area between the bars, a phone's: the map, and the drawer over it. */
function Page({ children }: { children: ReactNode }) {
  return (
    <StoryRouter>
      <div data-slot="phone-page" className="fixed inset-x-0 top-13 bottom-16 overflow-hidden">
        <StoryRegion className="size-full object-cover" />
        {children}
      </div>
    </StoryRouter>
  );
}

const picked = fn();

function Lake({
  over,
  wentThrough = false,
}: {
  over?: (close: () => void) => ReactNode;
  /** Someone went through the ice here lately, and no hazard is up. */
  wentThrough?: boolean;
}) {
  const [tab, setTab] = useState<LakeTab>('reports');
  const [opened, setOpened] = useState(false);
  return (
    <Page>
      <PhoneLakeSheet label="Mascoma Lake" escapes={!opened} onClose={() => {}}>
        <LakeSidebar
          label="Mascoma Lake"
          header={<LakeHeader {...HEADER} />}
          body={
            <LakeTabs
              tab={tab}
              onTabChange={setTab}
              notices={
                wentThrough ? (
                  <AccidentHereView
                    accident={{
                      reportId: 'r-accident' as never,
                      at: NOW - DAY,
                      skateEndTime: NOW - DAY,
                      timeZone: 'America/New_York',
                    }}
                    now={NOW}
                    link={link('/report/r-accident')}
                  />
                ) : (
                  <AlertStripView alerts={ALERTS} />
                )
              }
            >
              <TabStack>
                {/* What only the presses need. */}
                {!wentThrough && (
                  <>
                    <button type="button" onClick={() => setOpened(true)}>
                      Open the action
                    </button>
                    <WeatherAtSelect places={PLACES} selected={WHOLE_LAKE} onSelect={picked} />
                    <AccessProblemPopover putInName="the town beach" onPost={null} />
                  </>
                )}
                <HazardListView
                  hazards={
                    wentThrough
                      ? []
                      : [
                          {
                            _id: 'narrows',
                            type: 'open_water',
                            freshness: 'fresh',
                            provisional: false,
                            subAreaName: 'The Narrows',
                            firstReportedAt: NOW,
                            createdAt: NOW,
                            lastConfirmedAt: NOW,
                            confirmCount: 2,
                          },
                        ]
                  }
                  features={[]}
                  wentThrough={wentThrough}
                  now={NOW}
                  hrefFor={(id) => `/hazard/${id}`}
                  onOpen={(_, e) => e.preventDefault()}
                />
                {Array.from({ length: 12 }, (_, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: placeholder rows
                  <p key={i} className="m-0 min-h-20 text-body text-fg1">
                    Report {i + 1}
                  </p>
                ))}
              </TabStack>
            </LakeTabs>
          }
        />
        {opened && over?.(() => setOpened(false))}
      </PhoneLakeSheet>
    </Page>
  );
}

const slot = (name: string) => must(document.querySelector<HTMLElement>(`[data-slot="${name}"]`));
const box = (name: string) => slot(name).getBoundingClientRect();
const drawerAt = (snap: 'half' | 'full') =>
  waitFor(async () => {
    const drawer = slot('phone-lake-drawer');
    expect(drawer.dataset.snap).toBe(snap);
    await settled(drawer);
  });

/** Presses what a finger would land on: the middle of it has to be it, not something over it. */
async function tap(find: () => HTMLElement): Promise<void> {
  const landed = await waitFor(() => {
    const el = find();
    const { left, top, width, height } = el.getBoundingClientRect();
    const hit = document.elementFromPoint(left + width / 2, top + height / 2);
    expect(el.contains(hit), `${el.textContent} is under ${hit?.outerHTML.slice(0, 80)}`).toBe(
      true,
    );
    return must(hit);
  });
  await userEvent.click(landed);
}

const onScreen = (el: Element) => {
  const { left, right, top, bottom } = el.getBoundingClientRect();
  expect(left).toBeGreaterThanOrEqual(0);
  expect(right).toBeLessThanOrEqual(window.innerWidth);
  expect(top).toBeGreaterThanOrEqual(0);
  expect(bottom).toBeLessThanOrEqual(window.innerHeight);
};

const body = within(document.body);

// ── One scroller, and what is on the first screen ─────────────────────────────────────────────

/** At half, with alerts out: the alert says so in a line and the four tabs are on the screen. */
export const FirstScreen: Story = {
  render: () => <Lake />,
  play: async () => {
    await phoneScreen(390, 844);
    useChromeStore.setState({ phoneDrawerSnap: 'half' });
    await drawerAt('half');
    await waitFor(() => expect(box('lake-tab-strip').bottom).toBeLessThanOrEqual(844 - 64));
    // Obvious, attributed for a screen reader, and one line of it.
    await expect(slot('lake-alerts')).toHaveTextContent('Flood Warning');
    await expect(box('lake-alerts').height).toBeLessThan(64);
    await expect(body.getByRole('button', { name: 'Read all 2' })).toBeVisible();
    // The map keeps the rest.
    await waitFor(() => expect(box('phone-lake-drawer').top).toBeGreaterThan(52 + 150));
    // The tabs fit across, on the narrowest phone too.
    await phoneScreen(320, 568);
    const tabs = body.getByRole('tablist');
    await waitFor(() => expect(tabs.getBoundingClientRect().width).toBeLessThan(320));
    await expect(tabs.scrollWidth).toBeLessThanOrEqual(tabs.clientWidth);
    // (i) is a hover; the words stand in the list instead (D3).
    await expect(body.queryByRole('button', { name: 'About known hazards' })).toBeNull();
    await expect(slot('hazard-caveat')).toHaveTextContent(UNREPORTED_HAZARDS_POSSIBLE);
    await expect(getComputedStyle(slot('hazard-caveat')).display).toBe('block');
  },
};

/** Full: the head scrolls away with the body, the tabs stick, and a tab opens at its top. */
export const OneScroller: Story = {
  render: () => <Lake />,
  play: async () => {
    await phoneScreen(390, 844);
    await drawerAt('half');
    const column = slot('lake-sidebar');
    // At half a finger moves the sheet, so nothing in it takes the drag.
    await expect(getComputedStyle(column).overflowY).toBe('hidden');
    await tap(() => body.getByRole('button', { name: 'Show more of Mascoma Lake' }));
    await drawerAt('full');
    await waitFor(() => expect(getComputedStyle(column).overflowY).toBe('auto'));
    // Nothing inside it scrolls on its own.
    await expect(getComputedStyle(slot('scroll-area-viewport')).overflowY).toBe('visible');
    column.scrollTop = 700;
    const stuck = () => box('lake-tab-strip').top - box('phone-lake-drawer').top;
    await waitFor(() => expect(stuck()).toBeLessThan(48));
    await expect(box('lake-sidebar-head').bottom).toBeLessThan(box('phone-lake-drawer').top);
    await tap(() => body.getByRole('tab', { name: 'About' }));
    await waitFor(() => expect(column.scrollTop).toBeLessThan(700));
    await expect(stuck()).toBeLessThan(48);
    // Back at half it is back at its top.
    await tap(() => body.getByRole('button', { name: 'Show less of Mascoma Lake' }));
    await waitFor(() => expect(column.scrollTop).toBe(0));
  },
};

/** A phone on its side has the laptop's column and no height for a header that stays. */
export const OnItsSide: Story = {
  render: () => (
    <StoryRouter>
      <div className="h-[18rem] w-(--size-sidebar)">
        <LakeSidebar
          label="Mascoma Lake"
          header={<LakeHeader {...HEADER} />}
          body={
            <LakeTabs
              tab="reports"
              onTabChange={() => {}}
              notices={<AlertStripView alerts={ALERTS} />}
            >
              <p className="m-0 h-[60rem]">Reports</p>
            </LakeTabs>
          }
        />
      </div>
    </StoryRouter>
  ),
  play: async () => {
    await phoneScreen(844, 390);
    const column = slot('lake-sidebar');
    await waitFor(() => expect(getComputedStyle(column).overflowY).toBe('auto'));
    column.scrollTop = 500;
    await waitFor(() => expect(box('lake-tab-strip').top).toBeCloseTo(box('lake-sidebar').top, 0));
    await expect(box('lake-sidebar-head').bottom).toBeLessThanOrEqual(box('lake-sidebar').top);
  },
};

/** Nobody has marked a hazard and someone went through: the list says both, with the notice over it on one screen. */
export const SomeoneWentThroughAndNoneMarked: Story = {
  render: () => <Lake wentThrough />,
  play: async () => {
    await phoneScreen(390, 844);
    useChromeStore.setState({ phoneDrawerSnap: 'full' });
    await drawerAt('full');
    const words = body.getByText(
      'No hazards are marked on this lake now, but someone went through the ice. See above.',
    );
    await waitFor(() => onScreen(words));
    onScreen(slot('lake-accident'));
    await expect(box('lake-accident').bottom).toBeLessThanOrEqual(
      words.getBoundingClientRect().top,
    );
    await expect(document.body).not.toHaveTextContent('No known hazards');
  },
};

// ── What opens from the drawer takes a touch ──────────────────────────────────────────────────

/** Every popup a lake opens on a phone, pressed, and something in it pressed. */
export const PopupsTakeATouch: Story = {
  render: () => <Lake />,
  play: async () => {
    await phoneScreen(390, 844);
    await drawerAt('half');
    // The alerts, in full: the whole strip is the button.
    await tap(() => slot('lake-alerts'));
    const alerts = await body.findByRole('dialog', { name: ALERTS_TITLE });
    await tap(() => within(alerts).getByRole('button', { name: 'Close' }));
    await waitFor(() =>
      expect(document.querySelector('[data-slot="lake-alerts-dialog"]')).toBeNull(),
    );

    await tap(() => body.getByRole('button', { name: 'Show more of Mascoma Lake' }));
    await drawerAt('full');
    // The bay the weather is for.
    await tap(() => body.getByRole('combobox', { name: /Which part of the lake/ }));
    await tap(() => body.getByRole('option', { name: 'Mascoma North' }));
    await waitFor(() => expect(picked).toHaveBeenCalledWith('north'));
  },
};

/** An access problem's quick path: the reason picked, the note written. */
export const AccessProblemTakesATouch: Story = {
  render: () => (
    <Page>
      <PhoneLakeSheet label="Mascoma Lake" onClose={() => {}}>
        <div data-sheet-first="" className="h-60 shrink-0 p-(--space-5) pt-(--space-9)">
          <AccessProblemPopover putInName="the town beach" onPost={async () => {}} />
        </div>
      </PhoneLakeSheet>
    </Page>
  ),
  play: async () => {
    await phoneScreen(320, 568);
    await drawerAt('half');
    await tap(() => body.getByRole('button', { name: /Report an access problem at/ }));
    const card = await body.findByRole('dialog', { name: 'Report an access problem' });
    await tap(() => within(card).getByRole('textbox'));
    await expect(within(card).getByRole('textbox')).toHaveFocus();
    await waitFor(() => onScreen(card));
    // The card is as tall as the room it has, and scrolls to its foot.
    within(card).getByRole('button', { name: 'Cancel' }).scrollIntoView();
    await tap(() => within(card).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(body.queryByRole('dialog', { name: 'Report an access problem' })).toBeNull(),
    );
  },
};

function Bounty({ onClose }: { onClose: () => void }) {
  const [choice, setChoice] = useState('');
  return (
    <BountyView
      lakeName="Mascoma Lake"
      bays={[{ id: 'north', name: 'Mascoma North' }]}
      choice={choice}
      onChoose={setChoice}
      limit={{ limit: 3, used: 0, restricted: false }}
      refusal={null}
      pending={false}
      onPost={fn()}
      onClose={onClose}
    />
  );
}

export const BountyTakesATouch: Story = {
  render: () => <Lake over={(close) => <Bounty onClose={close} />} />,
  play: async () => {
    await phoneScreen(320, 568);
    await drawerAt('half');
    await userEvent.click(body.getByRole('button', { name: 'Open the action' }));
    await body.findByRole('dialog', { name: /Post a bounty/ });
    await tap(() => body.getByRole('radio', { name: 'Mascoma North' }));
    await expect(body.getByRole('radio', { name: 'Mascoma North' })).toBeChecked();
    onScreen(body.getByRole('button', { name: 'Post bounty' }));
    await tap(() => body.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(body.queryByRole('dialog', { name: /Post a bounty/ })).toBeNull());
  },
};

// ── The hazard form ───────────────────────────────────────────────────────────────────────────

const POLY = {
  type: 'Polygon' as const,
  coordinates: [
    [
      [-72.2, 43.6],
      [-72.1, 43.6],
      [-72.1, 43.7],
      [-72.2, 43.7],
      [-72.2, 43.6],
    ],
  ],
};

/** The hazard sheet's drawing over the lake's drawer, its map a button that places a point. */
function Hazard({ onClose }: { onClose: () => void }) {
  const [draft, setDraft] = useState<HazardDraft>(() => startDraft('mascoma', false));
  const change = (f: (d: HazardDraft) => HazardDraft) => setDraft((d) => f(d));
  return (
    <Dialog open disablePointerDismissal>
      <DialogContent
        size="viewer"
        data-slot="hazard-sheet"
        className="inset-0 overflow-hidden bg-bg"
      >
        <DialogTitle className="sr-only">Report a hazard</DialogTitle>
        <HazardSheetChrome
          name="Lake Winnipesaukee"
          placing={draft.placing}
          onClose={onClose}
          map={
            <button
              type="button"
              aria-label="The map"
              className="absolute inset-0"
              onClick={() =>
                change((d) =>
                  applyMapClick(
                    d,
                    { lat: 43.65 + (d.shape ? 0.001 : 0), lng: -72.15 + Math.random() / 100 },
                    POLY,
                  ),
                )
              }
            />
          }
        >
          <HazardFlowView
            draft={draft}
            photos={[]}
            lostPhotos={0}
            nudge={null}
            error={null}
            submitting={false}
            onChooseType={(t) => change((d) => chooseType(d, t))}
            onClearType={() => change(clearType)}
            onChooseDrawKind={(k) => change((d) => chooseDrawKind(d, k))}
            onStopPlacing={() => change(stopPlacing)}
            undoable
            redoable={false}
            onUndo={() => change(undoPlacement)}
            onRedo={fn()}
            onFlipShore={fn()}
            onResize={(dir) => change((d) => resize(d, dir, POLY))}
            onNoteChange={(note) => change((d) => ({ ...d, note }))}
            onAddPhotos={fn()}
            onRemovePhoto={fn()}
            onConfirmNearby={fn()}
            onFileDistinct={fn()}
            onPost={fn()}
            onCancel={onClose}
          />
        </HazardSheetChrome>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The whole form by finger on the smallest phone: why Post is asleep is on the screen, a line is
 * drawn and finished with buttons that are too, and nothing scrolls up through the foot.
 */
export const HazardForm: Story = {
  render: () => <Lake over={(close) => <Hazard onClose={close} />} />,
  play: async () => {
    await phoneScreen(320, 568);
    await drawerAt('half');
    await userEvent.click(body.getByRole('button', { name: 'Open the action' }));
    await body.findByRole('dialog', { name: 'Report a hazard' });
    const foot = () => slot('hazard-flow-foot');
    await expect(foot()).toHaveTextContent('Pick what you saw, then place it on the map.');
    onScreen(within(foot()).getByRole('button', { name: 'Post hazard' }));
    // The lake's name, whole, over the map and clear of its buttons' corner; a finger on it is on the map.
    const name = within(slot('instrument-head')).getByRole('heading', {
      name: 'Lake Winnipesaukee',
    });
    await expect(name.scrollWidth).toBeLessThanOrEqual(name.clientWidth);
    const { left, right, top, bottom } = name.getBoundingClientRect();
    // A finger's button, 44 px, 10 px in from the edge.
    await expect(right).toBeLessThanOrEqual(320 - 54);
    await expect(document.elementFromPoint((left + right) / 2, (top + bottom) / 2)).toBe(
      body.getByRole('button', { name: 'The map' }),
    );

    await tap(() => body.getByRole('button', { name: 'Pressure ridge' }));
    // Drawing: the question being answered is at the top of the strip, Done and Undo in the foot.
    await waitFor(() => expect(within(foot()).getByRole('button', { name: 'Done' })).toBeVisible());
    await waitFor(() => onScreen(body.getByText('Not placed yet.')));
    await expect(within(foot()).queryByRole('button', { name: 'Cancel' })).toBeNull();
    // Opaque: what scrolls behind it doesn't show through.
    await expect(getComputedStyle(foot()).opacity).toBe('1');
    await expect(getComputedStyle(foot()).backgroundColor).not.toMatch(/, 0\)$|transparent/);
    await tap(() => body.getByRole('button', { name: 'The map' }));
    await tap(() => body.getByRole('button', { name: 'The map' }));
    await expect(slot('hazard-where')).toHaveTextContent(
      /^About [\d,]+ ft long, through 2 points\.$/,
    );
    await tap(() => within(foot()).getByRole('button', { name: 'Undo' }));
    await expect(slot('hazard-where')).toHaveTextContent('1 point');
    await tap(() => body.getByRole('button', { name: 'The map' }));
    await tap(() => within(foot()).getByRole('button', { name: 'Done' }));
    await waitFor(() =>
      expect(
        within(foot()).getByRole('button', { name: 'Post pressure ridge' }),
      ).not.toHaveAttribute('aria-disabled'),
    );
    // Rows a finger can land on.
    for (const chip of ['A spot', 'A line', 'An area']) {
      await expect(
        body.getByRole('button', { name: chip }).getBoundingClientRect().height,
      ).toBeGreaterThanOrEqual(44);
    }
    await tap(() => within(foot()).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(document.querySelector('[data-slot="hazard-sheet"]')).toBeNull());
  },
};

/** What Save takes off the map is said beside Save, on the screen with it, before the form's been scrolled. */
export const HazardMoveTakesCrossingsOff: Story = {
  render: () => (
    <Dialog open disablePointerDismissal>
      <DialogContent size="viewer" data-slot="hazard-sheet" className="inset-0 bg-bg">
        <DialogTitle className="sr-only">Move or redraw it</DialogTitle>
        <HazardSheetChrome name="Lake Winnipesaukee" placing={false} onClose={fn()} map={null}>
          <ReshapeFlowView
            draft={stopPlacing(
              [43.65, 43.651, 43.652].reduce(
                (d, lat) => applyMapClick(d, { lat, lng: -72.15 }, POLY),
                chooseType(startDraft('mascoma', false), 'pressure_ridge'),
              ),
            )}
            crossings={{ along: 1, far: 1, ashore: 1 }}
            blocker={null}
            saving={false}
            undoable
            redoable={false}
            onUndo={fn()}
            onRedo={fn()}
            onStopPlacing={fn()}
            onChooseDrawKind={fn()}
            onFlipShore={fn()}
            onResize={fn()}
            onSave={fn()}
            onCancel={fn()}
          />
        </HazardSheetChrome>
      </DialogContent>
    </Dialog>
  ),
  play: async () => {
    for (const [width, height] of [
      [390, 844],
      [320, 568],
    ] as const) {
      await phoneScreen(width, height);
      await waitFor(() => onScreen(body.getByRole('button', { name: 'Save' })));
      onScreen(body.getByText(/is too far from it now, and comes off the map when you save\.$/));
      onScreen(body.getByText(/would end up on land, and comes off the map when you save\.$/));
    }
  },
};

/** Post names the kind it puts up: the longest there is, whole on the screen at either width. */
export const HazardPostNamesTheKind: Story = {
  render: () => <Lake over={(close) => <Hazard onClose={close} />} />,
  play: async () => {
    await phoneScreen(390, 844);
    await drawerAt('half');
    await userEvent.click(body.getByRole('button', { name: 'Open the action' }));
    await body.findByRole('dialog', { name: 'Report a hazard' });
    const longest = Object.values(HAZARD_TYPE_LABELS).reduce((a, b) =>
      b.length > a.length ? b : a,
    );
    const kind = body.getByRole('button', { name: longest });
    kind.scrollIntoView({ block: 'center' });
    await tap(() => kind);
    await tap(() => body.getByRole('button', { name: 'The map' }));
    const foot = () => within(slot('hazard-flow-foot'));
    const post = () => foot().getByRole('button', { name: `Post ${longest.toLowerCase()}` });
    await waitFor(() => expect(post()).not.toHaveAttribute('aria-disabled'));
    for (const [width, height] of [
      [390, 844],
      [320, 568],
    ] as const) {
      await phoneScreen(width, height);
      await waitFor(() => onScreen(post()));
      const cancel = foot().getByRole('button', { name: 'Cancel' });
      onScreen(cancel);
      // A pixel for the rounding of a label that isn't a whole number of them wide.
      await expect(post().scrollWidth).toBeLessThanOrEqual(post().clientWidth + 1);
      // Too long to sit beside Cancel, it stays at the side Post is always on.
      await expect(post().getBoundingClientRect().right).toBeGreaterThan(width - 24);
    }
  },
};
