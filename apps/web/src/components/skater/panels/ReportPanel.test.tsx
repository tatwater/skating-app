import {
  ACCESS_KEPT_BACK,
  ACCESS_KEPT_BACK_WITH_LINE,
  ACCIDENT_COMMENT_NOTE,
  ACCIDENT_MARK,
  ACCIDENT_OUTCOME_LABELS,
  ACCIDENT_QUESTIONS,
  accidentLead,
  drawnHazardKey,
  sightingKey,
  type Units,
} from '@skating/core';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConvexError } from 'convex/values';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { ACCIDENT_WEB_WORDS } from '@/lib/accidentWords';
import { useSkaterMapStore } from '@/stores/skaterMapStore';

import { takeWaterBodyOpenSource } from '../lake/openSource';
import { PANEL_LOADING_SPEC } from '../map/mapSpec';
import { activeMapHandlers, publishMapInstance } from '../map/useMapSpec';
import { fakes, resetFakes } from '../testMocks';
import {
  convexWithActions,
  panelFakes,
  panelRouter,
  polyfillAnimate,
  resetPanelFakes,
  stubPhone,
} from './panelTestMocks';

vi.mock('convex/react', () => convexWithActions);
vi.mock('@tanstack/react-router', () => panelRouter);
vi.mock('@clerk/tanstack-react-start', () => ({ useAuth: () => fakes.auth }));
vi.mock('@/lib/analytics', async (load) => ({
  ...(await load<typeof import('@/lib/analytics')>()),
  useAnalytics: () => ({ capture: fakes.capture }),
}));

const toasts = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@/components/kit/toast', async (load) => ({
  ...(await load<typeof import('@/components/kit/toast')>()),
  toast: toasts.toast,
}));

import { UnitsProvider } from '@/lib/units';
import { isOverPage } from '../sheet/sheetHostModel';
import { DELETE_OWN_POST_WORDS } from './deleteWords';
import { InsetCard, PanelColumn } from './InsetCard';
import { openOverLake } from './openOverLake';
import { PanelDrawerHost } from './PanelDrawer';
import { REPORT_PAT } from './panelFixtures';
import { panelLinkState, pictureLinkState } from './panelNavigation';
import { cardFit } from './panelPhoneFit';
import {
  PICTURE_DRAWN,
  PICTURE_FEATURES,
  PICTURE_HAZARDS,
  PICTURE_PHOTOS,
  PICTURE_WATER,
} from './pictureFixtures';
import { LOADING_MAP, NOT_ON_THE_MAP } from './pictureModel';
import { ReportPanel } from './ReportPanel';
import { type ReportPanelData, ReportPanelView } from './ReportPanelView';
import { NO_SIGNAL } from './ReportPicture';

const HOUR = 3_600_000;
const end = Date.now() - 8 * HOUR;
/** The skate's day on its lake's clock. */
const DAY_THERE = new Date(end).toLocaleDateString('en-US', {
  timeZone: 'America/New_York',
  month: 'short',
  day: 'numeric',
});
const REPORT = {
  _id: 'r1',
  waterBodyId: 'w-stale',
  authorId: 'u1',
  postId: 'post1',
  photoIds: ['p1', 'p2'],
  moderationStatus: 'visible',
  subAreaName: 'Mascoma South',
  skateEndTime: end,
  skateStartTime: end - 2 * HOUR,
  skateQuality: 'good',
  suitability: 'experienced_only',
  observedFrom: 'shore',
  sightings: [{ type: 'open' }, { type: 'open' }],
  iceTypes: [{ type: 'black_ice' }],
  surfaceTags: [{ type: 'smooth' }],
  iceThickness: { readings: [{ valueCm: 12.7, method: 'drill' }] },
  snow: { coverage: 'dusting' },
  conditions: { airTempC: -8 },
  notes: 'Wind came up around 11.',
  conflicting: true,
  editedAt: end + HOUR,
  bayNames: {},
  point: { lat: 43.64, lng: -72.32 },
};

/** Someone went through on its lake, as another report tells. */
const WENT_THROUGH = {
  reportId: 'r8',
  skateEndTime: end - 24 * HOUR,
  timeZone: 'America/New_York',
};

beforeAll(polyfillAnimate);
beforeEach(() => {
  resetFakes();
  resetPanelFakes();
  fakes.queries.set('moderation:ownReportTakedown', null);
  useSkaterMapStore.setState({ specs: { view: null, flow: null } });
});
afterEach(() => vi.restoreAllMocks());

function seed(over: Record<string, unknown> = {}) {
  fakes.queries.set('reports:get', { ...REPORT, ...over });
  fakes.queries.set('posts:getForReport', {
    title: 'Black ice to the islands',
    body: 'Drilled 5″ off the beach.',
    siblings: [{ reportId: 'r9', bodyName: 'Mascoma North' }],
  });
  fakes.queries.set('waterBodies:get', {
    available: true,
    body: { _id: 'w1', name: 'Mascoma Lake' },
  });
  fakes.queries.set('profiles:publicByIds', {
    u1: {
      displayName: 'Pat Lacasse',
      username: 'placasse',
      profileImageUrl: 'https://img/pat.jpg',
    },
  });
  fakes.queries.set('photos:getUrls', [
    {
      photoId: 'p1',
      url: 'https://img/1.jpg',
      thumbUrl: 'https://img/1-t.jpg',
      coord: { lat: 43.64, lng: -72.32 },
    },
    { photoId: 'p2', url: null, thumbUrl: 'https://img/2-t.jpg', caption: 'The islands' },
  ]);
  fakes.queries.set('gpsActivities:getForReport', {
    path: {
      type: 'LineString',
      coordinates: [
        [-72.33, 43.64],
        [-72.32, 43.65],
      ],
    },
    clipped: true,
  });
  fakes.queries.set('comments:listByReport', []);
  fakes.queries.set('hazardAnswers:inReport', []);
  fakes.queries.set('bodyFeatures:listForBody', []);
}

const renderPanel = ({ units = 'us' }: { units?: Units } = {}) =>
  render(
    <UnitsProvider units={units}>
      <PanelColumn>
        <ReportPanel reportId="r1" />
      </PanelColumn>
    </UnitsProvider>,
  );

describe('ReportPanel', () => {
  it('loads inside the card frame, the map holding still', async () => {
    renderPanel();
    expect(await screen.findByRole('dialog', { name: 'Report' })).toBeInTheDocument();
    expect(document.querySelector('[data-slot="panel-loading"]')).not.toBeNull();
    expect(screen.getByRole('button', { name: /^Back/ })).toHaveTextContent('Back');
    expect(useSkaterMapStore.getState().specs.view).toEqual(PANEL_LOADING_SPEC);
    expect(fakes.capture).toHaveBeenCalledWith('report_viewed', { source: 'deep_link' });
  });

  it('names the hazards it filed, each the way to its own page, and says nothing with none', async () => {
    seed();
    const { unmount } = renderPanel();
    await screen.findByText('Ice types');
    expect(document.querySelector('[data-slot="report-hazards"]')).toBeNull();
    expect(screen.queryByText('Hazards')).toBeNull();
    unmount();
    const row = {
      type: 'pressure_ridge',
      placeLine: 'The Narrows',
      firstReportedAt: Date.now(),
      createdAt: Date.now(),
      retired: false,
      expired: false,
      mayTakeBack: true,
    };
    fakes.queries.set('hazards:listForReport', [
      { ...row, id: 'h1', words: 'We went around by the east shore.' },
      { ...row, id: 'h2', type: 'open_water', retired: true },
    ]);
    renderPanel();
    const list = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-slot="report-hazards"]');
      if (found === null) throw new Error('no hazards listed');
      return found;
    });
    expect(within(list).getByRole('link', { name: 'Pressure ridge' })).toHaveAttribute(
      'href',
      '/hazard/h1',
    );
    expect([...list.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'Pressure ridgeThe Narrows · Reported todayWe went around by the east shore.',
      'Open water / leadThe Narrows · Reported today · Retired',
    ]);
  });

  it('says so of one filed with the form, which no answer of the report’s has', async () => {
    seed({ sightings: [], movedThenTakenBack: [drawnHazardKey('pressure_ridge')] });
    fakes.queries.set('hazards:listForReport', []);
    fakes.queries.set('profiles:current', { _id: 'u1', status: 'active', displayName: 'Sam' });
    renderPanel();
    const words = 'You moved this one, and then took it off the map';
    expect((await screen.findByText(words)).closest('li')).toHaveTextContent(
      `Pressure ridge${words}`,
    );
  });

  it.each([
    ['u1', 'member'],
    ['u2', 'member'],
    // What staff are served carries the move. This page is the same one everybody reads.
    ['u3', 'moderator'],
  ])(
    'says one was moved and then taken off the map to its author alone, and never where it was (%s)',
    async (viewer, role) => {
      const open = { type: 'open' as const, where: { sector: 'N' as const } };
      const key = sightingKey(open);
      seed({
        observedFrom: 'shore',
        sightings: [open],
        movedSightings: [key],
        movedThenTakenBack: [key],
      });
      fakes.queries.set('hazards:listForReport', []);
      fakes.queries.set('profiles:current', {
        _id: viewer,
        status: 'active',
        displayName: 'Sam',
        role,
      });
      renderPanel();
      expect(await screen.findByText('Open water, part of the lake')).toBeInTheDocument();
      expect(document.body).not.toHaveTextContent(/north end/i);
      if (viewer !== 'u1') {
        expect(document.querySelector('[data-slot="report-hazards"]')).toBeNull();
        expect(document.body).not.toHaveTextContent(/moved|off the map/i);
        return;
      }
      const words = 'You moved this one, and then took it off the map';
      const row = screen.getByText(words).closest('li') as HTMLElement;
      expect(row).toHaveTextContent(`Open water / lead${words}`);
      // There's no page of it to open.
      expect(within(row).queryByRole('link')).toBeNull();
    },
  );

  it('lists a hazard it answered about, with what it said, linked to the hazard', async () => {
    seed();
    fakes.queries.set('hazards:listForReport', []);
    fakes.queries.set('hazardAnswers:inReport', [
      {
        id: 'h5',
        type: 'open_water',
        placeLine: 'The Narrows',
        firstReportedAt: Date.now(),
        createdAt: Date.now(),
        retired: false,
        expired: false,
        verdict: 'still_there',
      },
    ]);
    renderPanel();
    expect(await screen.findByText(/said it was still there/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open water / lead' })).toHaveAttribute(
      'href',
      '/hazard/h5',
    );
  });

  it('says how far off the nearest place a hazard is, without loading the lake’s own', async () => {
    seed();
    const one = {
      id: 'h6',
      type: 'open_water',
      fromLandmark: { name: 'Fox Point', meters: 499, way: 'south' },
      firstReportedAt: Date.now(),
      createdAt: Date.now(),
      retired: false,
      expired: false,
    };
    fakes.queries.set('hazards:listForReport', [one]);
    const loads = () =>
      fakes.calls.some((c) => c.name === 'landmarks:listForBody' && c.args !== 'skip');
    renderPanel();
    expect(await screen.findByText(/About 1,650 ft south of Fox Point/)).toBeInTheDocument();
    expect(loads()).toBe(false);
  });

  it('says which part of the lake a hazard is in when nothing with a name is near', async () => {
    seed();
    const square = [
      [-72.2, 43.6],
      [-72.1, 43.6],
      [-72.1, 43.7],
      [-72.2, 43.7],
      [-72.2, 43.6],
    ];
    fakes.queries.set('waterBodies:get', {
      available: true,
      body: {
        _id: 'w1',
        name: 'Mascoma Lake',
        polygon: { type: 'Polygon', coordinates: [square] },
      },
    });
    fakes.queries.set('hazards:listForReport', [
      {
        id: 'h6',
        type: 'open_water',
        coord: { lat: 43.65, lng: -72.11 },
        firstReportedAt: Date.now(),
        createdAt: Date.now(),
        retired: false,
        expired: false,
      },
    ]);
    renderPanel();
    expect(await screen.findByText(/Toward the east/)).toBeInTheDocument();
  });

  describe('what its lake has besides what it filed', () => {
    const mark = (id: string, over: object = {}) => ({
      id,
      type: 'pressure_ridge',
      placeLine: 'The Narrows',
      firstReportedAt: Date.now(),
      createdAt: Date.now(),
      retired: false,
      expired: false,
      mayTakeBack: false,
      ...over,
    });
    const around = (over: object = {}) =>
      fakes.queries.set('hazards:aroundReport', {
        also: [],
        thinIceMarked: false,
        markedToo: [],
        onLake: [],
        ...over,
      });
    const viewer = (id: string) =>
      fakes.queries.set('profiles:current', {
        _id: id,
        status: 'active',
        displayName: 'Sam',
        role: 'member',
      });
    const section = (slot: string) => document.querySelector<HTMLElement>(`[data-slot="${slot}"]`);
    beforeEach(() => {
      seed({ iceThickness: undefined });
      viewer('u2');
      fakes.queries.set('blocks:blockedUserIds', []);
      fakes.queries.set('hazards:listForReport', [mark('h1')]);
    });

    it('lists what its author marked there that day, apart, under their name', async () => {
      around({
        also: [
          mark('h1'),
          mark('h2', {
            type: 'thin_ice',
            placeLine: undefined,
            fromLandmark: { name: 'Fox Point', meters: 499, way: 'south' },
          }),
        ],
        thinIceMarked: true,
        markedToo: [{ hazardId: 'h2', names: ['Noreen'], others: 0 }],
        onLake: ['h1', 'h2', 'h3', 'h4'],
      });
      renderPanel();
      await screen.findByRole('heading', { name: 'Also marked by Pat Lacasse' });
      const also = section('report-also-marked') as HTMLElement;
      // Once, under the first of the lists it's on.
      expect(
        within(also)
          .getAllByRole('link')
          .map((a) => a.getAttribute('href')),
      ).toEqual(['/hazard/h2']);
      expect(also).toHaveTextContent('Noreen marked it too');
      // Where it is comes with it, and the lake's named places aren't loaded to say it.
      expect(also).toHaveTextContent('About 1,650 ft south of Fox Point');
      expect(fakes.calls.some((c) => c.name === 'landmarks:listForBody')).toBe(false);
      expect(screen.getByText('Thin ice marked by Pat Lacasse.')).toBeInTheDocument();
      expect(document.querySelector('[data-attr="thin-ice-banner"]')).not.toHaveTextContent(/\d/);

      // The rest are the lake's, in a place of their own, and lead there.
      const lake = section('report-lake') as HTMLElement;
      expect(
        within(lake).getByRole('link', { name: '2 more known hazards on Mascoma Lake' }),
      ).toHaveAttribute('href', '/water/w1');
      expect(lake).not.toHaveTextContent('Pat');
    });

    it('shows the report when what’s around it can’t be read, and never as if the lake had no more', async () => {
      seed({
        observedFrom: 'on_ice',
        iceThickness: { readings: [{ valueCm: 3.81, method: 'measured', supportable: true }] },
      });
      fakes.queries.set('waterBodies:timeZone', 'America/New_York');
      fakes.queries.set('profiles:current', null);
      fakes.queries.set('hazards:listForReport', [mark('h1', { type: 'pressure_ridge' })]);
      fakes.queries.set('hazardAnswers:inReport', []);
      // As from a server that doesn't have it yet.
      fakes.queries.set('hazards:aroundReport', new Error('Could not find public function'));
      renderPanel();
      expect(await screen.findByText('Black ice to the islands')).toBeInTheDocument();
      expect(screen.getByRole('note')).toHaveTextContent(/^Thin ice reported: 1\.5″/);
      expect(section('report-hazards')).toHaveTextContent('Pressure ridge');
      expect(screen.getByText(`1.5″ (measured), held Pat on ${DAY_THERE}`)).toBeInTheDocument();
      expect(
        screen.getByRole('link', { name: 'There may be more known hazards on Mascoma Lake' }),
      ).toHaveAttribute('href', '/water/w1');
      expect(section('report-also-marked')).toBeNull();
      expect(fakes.unstableQueries).toBe(0);
    });

    it('says “you” to its author, and no name across a block or for an account that’s gone', async () => {
      around({ also: [mark('h2', { type: 'thin_ice' })], thinIceMarked: true });
      viewer('u1');
      const own = renderPanel();
      expect(await screen.findByText('Also marked by you')).toBeInTheDocument();
      expect(screen.getByText('Thin ice marked by you.')).toBeInTheDocument();
      own.unmount();

      viewer('u2');
      fakes.queries.delete('blocks:blockedUserIds');
      // Not before it's known who may be named.
      const early = renderPanel();
      await screen.findByText('Ice types');
      expect(screen.queryByText(/^Also marked/)).toBeNull();
      early.unmount();

      fakes.queries.set('blocks:blockedUserIds', ['u1']);
      const blocked = renderPanel();
      expect(await screen.findByText('Also marked that day')).toBeInTheDocument();
      expect(screen.getByText('Thin ice marked that day.')).toBeInTheDocument();
      blocked.unmount();

      // Staff are told, whoever they've blocked, and still see that they blocked them.
      const before = fakes.queries.get('profiles:current') as object;
      fakes.queries.set('profiles:current', { ...before, role: 'moderator' });
      const staff = renderPanel();
      expect(await screen.findByText('Also marked by Pat Lacasse')).toBeInTheDocument();
      expect(screen.getByText('Thin ice marked by Pat Lacasse.')).toBeInTheDocument();
      staff.unmount();
      fakes.queries.set('profiles:current', before);

      fakes.queries.set('blocks:blockedUserIds', []);
      fakes.queries.set('profiles:publicByIds', {
        u1: { displayName: 'Deleted skater', username: '', deleted: true },
      });
      renderPanel();
      expect(await screen.findByText('Also marked that day')).toBeInTheDocument();
    });

    it('says “marked”, and not “also”, with nothing of the report’s above them', async () => {
      fakes.queries.set('hazards:listForReport', []);
      around({ also: [mark('h2')] });
      const alone = renderPanel();
      expect(await screen.findByText('Marked by Pat Lacasse')).toBeInTheDocument();
      alone.unmount();

      // One it answered about is above them, and isn't its author's: its line says whose.
      fakes.queries.set('hazardAnswers:inReport', [
        { ...mark('h5'), verdict: 'still_there', seenBy: { name: 'Noreen' } },
      ]);
      const answered = renderPanel();
      expect(await screen.findByText('Also marked by Pat Lacasse')).toBeInTheDocument();
      expect(section('report-hazards')).toHaveTextContent(/ by Noreen/);
      answered.unmount();

      // Until the ones above are known, neither is said.
      fakes.queries.delete('hazardAnswers:inReport');
      renderPanel();
      await screen.findByText('Ice types');
      expect(screen.queryByText(/marked by/i)).toBeNull();
    });

    it('leads with the reading where there is one', async () => {
      seed({ iceThickness: { readings: [{ valueCm: 3.81, method: 'measured' }] } });
      around({ also: [mark('h2', { type: 'thin_ice' })], thinIceMarked: true });
      renderPanel();
      await screen.findByText('Also marked by Pat Lacasse');
      expect(screen.getByText(/^Thin ice reported/)).toHaveTextContent('1.5″');
      expect(screen.queryByText(/^Thin ice marked/)).toBeNull();
    });

    it('tells of an accident there, without a name, and leads to it', async () => {
      around({
        accident: {
          reportId: 'r7',
          skateEndTime: Date.now() - HOUR,
          timeZone: 'America/New_York',
        },
      });
      renderPanel();
      const line = await screen.findByText(/^Someone went through the ice on Mascoma Lake on /);
      const note = line.closest('[role="note"]') as HTMLElement;
      expect(within(note).getByRole('link', { name: 'Read what happened' })).toHaveAttribute(
        'href',
        '/report/r7',
      );
    });

    it('with none, says nothing at all, and nothing while it’s being read', async () => {
      fakes.queries.set('hazards:listForReport', []);
      const { unmount } = renderPanel();
      await screen.findByText('Ice types');
      expect(document.body).not.toHaveTextContent(/hazard/i);
      unmount();
      around();
      renderPanel();
      await screen.findByText('Ice types');
      expect(document.body).not.toHaveTextContent(/hazard/i);
      expect(document.body).not.toHaveTextContent(/thin ice/i);
    });
  });

  it('leads on to its lake: by its name, and by what’s there at its foot', async () => {
    const bay = { subAreaId: 's1', subAreaName: 'Mascoma South' };
    seed(bay);
    const one = renderPanel();
    const name = await screen.findByRole('link', { name: 'Mascoma South · Mascoma Lake' });
    expect(name).toHaveAttribute('href', '/water/w1');
    expect(name).toHaveAttribute('data-search', '{"sub":"s1"}');
    const row = () => screen.getByRole('navigation', { name: 'More about this lake' });
    const links = () => within(row()).getAllByRole('link');
    expect(links().map((a) => [a.textContent, a.dataset.search])).toEqual([
      ['Open lake detail', '{"sub":"s1"}'],
      ['More reports', '{"tab":"reports","sub":"s1"}'],
      ['Weather', '{"tab":"weather","sub":"s1"}'],
      ['Getting there', '{"tab":"access","sub":"s1"}'],
    ]);
    await userEvent.click(within(row()).getByRole('link', { name: 'Weather' }));
    expect(takeWaterBodyOpenSource('/water/w1')).toBe('report');
    one.unmount();

    // In two bays, it's about neither: the whole lake.
    seed({ ...bay, subAreaIds: ['s1', 's2'], subAreaNames: ['Mascoma South', 'Mascoma North'] });
    renderPanel();
    await screen.findByRole('navigation', { name: 'More about this lake' });
    expect(links().map((a) => a.dataset.search)).toEqual([
      '{}',
      '{"tab":"reports"}',
      '{"tab":"weather"}',
      '{"tab":"access"}',
    ]);
  });

  it('keeps the lake it opened over on the map while the report loads, and lets go when there’s none', () => {
    const held = {
      focus: { bodyId: 'w1' },
      layers: { depth: true, putIns: true, labels: true },
      fit: { kind: 'body', bodyId: 'w1' },
    };
    const drawn = openOverLake(<ReportPanel reportId="r1" />);
    // Never a map without the lake, however briefly: that clears its depth and draws it again.
    for (const spec of drawn) expect(spec).toMatchObject(held);
    expect(drawn.at(-1)?.id).toBe('panel-loading');
    cleanup();
    fakes.queries.set('reports:get', null);
    expect(openOverLake(<ReportPanel reportId="r1" />).at(-1)).toEqual(PANEL_LOADING_SPEC);
  });

  describe('opened from a bay', () => {
    const from = (sub = 's1') => openOverLake(<ReportPanel reportId="r1" />, 'w1', sub);
    beforeEach(() => {
      seed();
      fakes.queries.set('subAreas:listForBody', [
        { _id: 's1', name: 'Mascoma North', removed: false },
      ]);
      panelFakes.canGoBack = true;
      panelFakes.state = { panelSource: 'water_body' };
    });

    it('keeps the bay shaded and named, and steps back to it', async () => {
      for (const spec of from()) expect(spec.focus?.subAreaId).toBe('s1');
      await userEvent.click(await screen.findByRole('button', { name: /^Back to Mascoma North/ }));
      expect(panelFakes.back).toHaveBeenCalledOnce();
    });

    it('names no lake in the bay’s place while the bay is read', async () => {
      fakes.queries.delete('subAreas:listForBody');
      from();
      expect(await screen.findByRole('button', { name: /^Back/ })).not.toHaveTextContent('Mascoma');
    });

    it('lets go of a bay that’s gone', async () => {
      expect(from('s9').at(-1)?.focus?.subAreaId).toBeUndefined();
      expect(
        await screen.findByRole('button', { name: /^Back to Mascoma Lake/ }),
      ).toBeInTheDocument();
    });

    it('knows the bay from its door when the map has nothing: after a reload, or a profile', async () => {
      panelFakes.state = panelLinkState('water_body', { bodyId: 'w1', subAreaId: 's1' });
      renderPanel();
      await userEvent.click(await screen.findByRole('button', { name: /^Back to Mascoma North/ }));
      expect(useSkaterMapStore.getState().specs.view?.focus?.subAreaId).toBe('s1');
      expect(panelFakes.back).toHaveBeenCalledOnce();
    });

    it('goes back to it while still loading, never to Explore', async () => {
      fakes.queries.delete('reports:get');
      from();
      await userEvent.click(await screen.findByRole('button', { name: /^Back/ }));
      expect(panelFakes.back).toHaveBeenCalledOnce();
      expect(panelFakes.navigate).not.toHaveBeenCalled();
    });
  });

  it('says so inside the card when the report isn’t there, and goes back to Explore', async () => {
    fakes.queries.set('profiles:current', null);
    fakes.queries.set('reports:get', null);
    renderPanel();
    expect(await screen.findByRole('dialog', { name: 'Report not available' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Back to Explore/ }));
    expect(panelFakes.navigate).toHaveBeenCalledWith({ to: '/', replace: true });
  });

  it('opens hosted (Latest) as the page’s drawer: back to the host, the host closes, no map', async () => {
    seed();
    const onClose = vi.fn();
    const { unmount } = render(
      <PanelDrawerHost drawer={<ReportPanel reportId="r1" host={{ backTo: 'Latest', onClose }} />}>
        <p>the feed</p>
      </PanelDrawerHost>,
    );
    const back = await screen.findByRole('button', { name: /Back to Latest/ });
    const drawer = back.closest('[data-slot="panel-drawer"]') as HTMLElement;
    expect(drawer).not.toBeNull();
    // Portaled into the page it covers, not the body.
    expect(drawer.closest('[data-slot="panel-drawer-host"]')).not.toBeNull();
    // The kind is said once: on the drawer's head, not again over the title.
    expect(within(drawer).getAllByText('Report')).toHaveLength(1);
    expect(drawer.querySelector('[data-slot="panel-drawer-body"]')).toHaveClass('ph-no-capture');
    await userEvent.click(back);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(panelFakes.navigate).not.toHaveBeenCalled();
    expect(useSkaterMapStore.getState().specs.view?.visible).toBe(false);
    unmount();
  });

  it('keeps the host’s name on the head while loading and when the report is gone', async () => {
    const host = { backTo: 'Latest', onClose: vi.fn() };
    const { unmount } = render(
      <PanelDrawerHost drawer={<ReportPanel reportId="r1" host={host} />}>
        <p>the feed</p>
      </PanelDrawerHost>,
    );
    expect(await screen.findByRole('button', { name: /Back to Latest/ })).toBeInTheDocument();
    unmount();
    fakes.queries.set('reports:get', null);
    render(
      <PanelDrawerHost drawer={<ReportPanel reportId="r1" host={host} />}>
        <p>the feed</p>
      </PanelDrawerHost>,
    );
    expect(await screen.findByRole('button', { name: /Back to Latest/ })).toBeInTheDocument();
  });

  it('says a pond has no name, in its title, its way back and a sibling’s: never a blank', async () => {
    seed({ subAreaName: undefined });
    fakes.queries.set('hazards:aroundReport', {
      also: [],
      thinIceMarked: false,
      markedToo: [],
      onLake: ['h7'],
    });
    fakes.queries.set('hazards:listForReport', []);
    fakes.queries.set('hazardAnswers:inReport', []);
    fakes.queries.set('waterBodies:get', { available: true, body: { _id: 'w1', name: '' } });
    fakes.queries.set('posts:getForReport', { siblings: [{ reportId: 'r9', bodyName: '' }] });
    renderPanel();
    await screen.findByRole('dialog', { name: 'Unnamed water' });
    expect(screen.getByRole('button', { name: 'Back to Unnamed water' })).toBeInTheDocument();
    expect(
      screen.getAllByRole('link', { name: 'Unnamed water' }).map((a) => a.getAttribute('href')),
    ).toEqual(['/water/w1', '/report/r9']);
    // In a sentence it's *this lake*, as it is on the phone.
    expect(screen.getByRole('link', { name: /known hazard on this lake$/ })).toBeInTheDocument();
  });

  describe('beside its lake’s map', () => {
    /** A lake as wide as `across` degrees, around where the report was. */
    const onLake = (across: number) => {
      const [west, south, east, north] = [-72.33, 43.64, -72.33 + across, 43.64 + across];
      const outline = [
        [west, south],
        [east, south],
        [east, north],
        [west, north],
        [west, south],
      ];
      fakes.queries.set('waterBodies:get', {
        available: true,
        body: {
          _id: 'w1',
          name: 'Mascoma Lake',
          bbox: { minLng: west, maxLng: east, minLat: south, maxLat: north },
          polygon: { type: 'Polygon', coordinates: [outline] },
        },
      });
    };
    const AROUND = { also: [], thinIceMarked: false, markedToo: [], onLake: [] };
    const view = () => useSkaterMapStore.getState().specs.view;
    const open = async () => {
      const shown = renderPanel();
      await screen.findByRole('dialog', { name: 'Mascoma South · Mascoma Lake' });
      return shown;
    };
    beforeEach(() => {
      seed();
      onLake(1);
      fakes.queries.set('hazards:listForReport', []);
      fakes.queries.set('hazards:listForBody', []);
      fakes.queries.set('hazards:aroundReport', AROUND);
    });

    it('goes to the part of a big lake it’s about, and no nearer than the hazards it lists', async () => {
      const first = await open();
      const close = view()?.fit;
      expect(close).toMatchObject({ kind: 'bounds', key: 'card:report:r1' });
      const width = (fit: typeof close) =>
        fit?.kind === 'bounds' ? fit.bounds[1][0] - fit.bounds[0][0] : Number.NaN;
      expect(width(close)).toBeLessThan(0.05);
      first.unmount();
      fakes.queries.set('hazards:aroundReport', { ...AROUND, also: [{ id: 'h1' }] });
      fakes.queries.set('hazards:listForBody', [
        { _id: 'h1', bbox: { minLng: -72.25, maxLng: -72.24, minLat: 43.7, maxLat: 43.71 } },
        { _id: 'else', bbox: { minLng: -71.5, maxLng: -71.4, minLat: 44.5, maxLat: 44.6 } },
      ]);
      await open();
      expect(width(view()?.fit)).toBeGreaterThan(0.09);
      expect(width(view()?.fit)).toBeLessThan(0.5);
    });

    it('goes no wider for a photo taken at home', async () => {
      const first = await open();
      const fit = view()?.fit;
      first.unmount();
      fakes.queries.set('photos:getUrls', [
        { photoId: 'p1', url: 'a', thumbUrl: 'a', coord: { lat: 41.5, lng: -70 } },
      ]);
      await open();
      expect(view()?.fit).toEqual(fit);
    });

    it('stays on a small one, framed as its lake’s page has it', async () => {
      onLake(0.02);
      await open();
      expect(view()?.fit).toEqual({ kind: 'body', bodyId: 'w1' });
    });

    it.each(['hazards:listForBody', 'hazards:aroundReport', 'hazards:listForReport'])(
      'stays where it is until all it frames is read: %s',
      async (read) => {
        fakes.queries.delete(read);
        await open();
        expect(view()?.fit).toBeNull();
        expect(view()?.hazardWords).toBe(LOADING_MAP);
      },
    );

    it('says what its picture does with no hazard on the map, and nothing with one', async () => {
      // It tells of open water, with no mark for it.
      const first = await open();
      expect(view()?.hazardWords).toBe('This report has hazards that aren’t on the map.');
      first.unmount();

      fakes.queries.set('reports:get', { ...REPORT, sightings: [] });
      const second = await open();
      expect(view()?.hazardWords).toBe(
        'No known hazards on this lake. That does not mean the ice is safe.',
      );
      second.unmount();

      fakes.queries.set('hazards:aroundReport', new Error('Could not find public function'));
      const third = await open();
      expect(view()?.hazardWords).toBe('There may be known hazards');
      third.unmount();

      fakes.queries.set('hazards:aroundReport', AROUND);
      fakes.queries.set('hazards:listForBody', new Error('Refused'));
      const fourth = await open();
      expect(view()?.hazardWords).toBe('There may be known hazards');
      fourth.unmount();

      fakes.queries.set('hazards:listForBody', [
        { _id: 'else', bbox: { minLng: -71.5, maxLng: -71.4, minLat: 44.5, maxLat: 44.6 } },
      ]);
      await open();
      expect(view()?.hazardWords).toBeNull();
      // The map counts them itself, where none is in what it went to.
      expect(view()?.countsHazards).toBe(true);
    });
  });

  describe('with no hazard on a phone’s full map, which has no words over it', () => {
    const NONE = 'No known hazards on this lake. That does not mean the ice is safe.';
    const around = (over = {}) =>
      fakes.queries.set('hazards:aroundReport', {
        also: [],
        thinIceMarked: false,
        markedToo: [],
        onLake: [],
        ...over,
      });
    const ridge = {
      id: 'h1',
      type: 'pressure_ridge',
      placeLine: 'The Narrows',
      firstReportedAt: Date.now(),
      createdAt: Date.now(),
      retired: true,
      expired: false,
    };
    const lake = () => document.querySelector<HTMLElement>('[data-slot="report-lake"]');
    /** As it's read: the spaces that keep a "not" with its "safe" are spaces. */
    const said = () => lake()?.textContent.replaceAll('\u00A0', ' ') ?? null;
    const open = async () => {
      const view = renderPanel();
      await screen.findByText('Black ice to the islands');
      await waitFor(() =>
        expect([null, LOADING_MAP]).not.toContain(
          useSkaterMapStore.getState().specs.view?.hazardWords ?? null,
        ),
      );
      return view;
    };
    beforeEach(() => {
      onTestFinished(stubPhone());
      seed({ sightings: [] });
      fakes.queries.set('profiles:current', { _id: 'u2', status: 'active', displayName: 'Sam' });
      fakes.queries.set('blocks:blockedUserIds', []);
      fakes.queries.set('hazards:listForReport', []);
      fakes.queries.set('hazards:listForBody', []);
      around();
    });

    it('says it once in the card, quietly, under its author’s words', async () => {
      await open();
      expect(said()).toBe(NONE);
      const words = screen.getByText('Drilled 5″ off the beach.');
      expect(
        words.compareDocumentPosition(lake() as HTMLElement) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(lake()).toHaveClass('text-fg2');
      expect(screen.queryByText('Hazards')).toBeNull();
    });

    it('doesn’t say it where someone went through the ice lately, which the page says at its head', async () => {
      around({ accident: WENT_THROUGH });
      renderPanel();
      await screen.findByText(/^Someone went through the ice on Mascoma Lake/);
      await waitFor(() =>
        expect(useSkaterMapStore.getState().specs.view?.hazardWords ?? null).toBeNull(),
      );
      expect(lake()).toBeNull();
      expect(screen.queryByText(/No known hazards/)).toBeNull();
    });

    it('says what the lake is known for, or that there may be some, by the same rule', async () => {
      fakes.queries.set('bodyFeatures:listForBody', PICTURE_FEATURES);
      const first = await open();
      expect(said()).toBe('Weak every season: spring / current, bridge narrows');
      first.unmount();
      fakes.queries.set('bodyFeatures:listForBody', new Error('Could not find public function'));
      await open();
      expect(said()).toBe('There may be known hazards');
    });

    it('says the report has some of its own where it lists none, and nothing where it does', async () => {
      seed({ sightings: [{ type: 'open' }] });
      const first = await open();
      expect(said()).toBe(NOT_ON_THE_MAP);
      first.unmount();
      fakes.queries.set('hazards:listForReport', [ridge]);
      await open();
      expect(await screen.findByText('Hazards')).toBeInTheDocument();
      expect(lake()).toBeNull();
    });

    it('leaves it to the count where there are others, or there may be', async () => {
      around({ onLake: ['h7'] });
      const first = await open();
      expect(said()).toBe('1 known hazard on Mascoma Lake');
      first.unmount();
      fakes.queries.set('hazards:aroundReport', new Error('Could not find public function'));
      await open();
      expect(said()).toBe('There may be known hazards on Mascoma Lake');
    });

    it('says nothing until it’s read, nor over Latest, where its small map does', async () => {
      fakes.queries.delete('hazards:listForBody');
      const first = renderPanel();
      await screen.findByText('Black ice to the islands');
      expect(lake()).toBeNull();
      first.unmount();
      fakes.queries.set('hazards:listForBody', []);
      fakes.queries.set('waterBodies:get', {
        available: true,
        body: { _id: 'w1', name: 'Mascoma Lake', polygon: PICTURE_WATER },
      });
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(360);
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(168);
      render(
        <PanelDrawerHost
          drawer={<ReportPanel reportId="r1" host={{ onClose: vi.fn(), backTo: 'Latest' }} />}
        >
          <p>Latest</p>
        </PanelDrawerHost>,
      );
      await waitFor(() =>
        expect(document.querySelector('[data-slot="report-picture-none"]')).not.toBeNull(),
      );
      expect(lake()).toBeNull();
    });
  });

  it('leaves it to the map’s key beside a column', async () => {
    seed({ sightings: [] });
    fakes.queries.set('hazards:listForReport', []);
    fakes.queries.set('hazards:listForBody', []);
    fakes.queries.set('hazards:aroundReport', {
      also: [],
      thinIceMarked: false,
      markedToo: [],
      onLake: [],
    });
    renderPanel();
    await waitFor(() =>
      expect(useSkaterMapStore.getState().specs.view?.hazardWords).toMatch(/^No known hazards/),
    );
    await screen.findByText('Black ice to the islands');
    expect(document.querySelector('[data-slot="report-lake"]')).toBeNull();
  });

  it('on a phone, frames the track and the pins once everything is read, else the lake', async () => {
    const restore = stubPhone();
    try {
      seed({ photoIds: ['p1'] });
      fakes.queries.set('hazards:listForReport', []);
      fakes.queries.set('hazards:listForBody', []);
      fakes.queries.set('hazards:aroundReport', new Error('Could not find public function'));
      const bbox = { minLat: 43.5, maxLat: 43.7, minLng: -72.5, maxLng: -72.3 };
      fakes.queries.set('waterBodies:get', {
        available: true,
        body: { _id: 'w1', name: 'Mascoma Lake', bbox },
      });
      const photos = fakes.queries.get('photos:getUrls');
      fakes.queries.delete('photos:getUrls');
      const first = renderPanel();
      await screen.findByRole('dialog');
      const framedAs = () => useSkaterMapStore.getState().specs.view?.fit;
      // Not to the lake first and the track a moment after.
      expect(framedAs()).toBeNull();
      first.unmount();

      fakes.queries.set('photos:getUrls', photos);
      const second = renderPanel();
      await screen.findByRole('dialog');
      expect(framedAs()).toMatchObject({ kind: 'bounds', key: 'card:report:r1' });
      const framed = framedAs();
      second.unmount();

      fakes.queries.set('gpsActivities:getForReport', null);
      fakes.queries.set('photos:getUrls', []);
      renderPanel();
      await screen.findByRole('dialog');
      expect(framedAs()).toEqual(cardFit('report:r1', bbox));
      expect(framedAs()).not.toEqual(framed);
    } finally {
      restore();
    }
  });

  it('says how long someone who was out there was on the ice', async () => {
    seed({ observedFrom: 'on_ice' });
    renderPanel();
    await screen.findByRole('dialog', { name: 'Mascoma South · Mascoma Lake' });
    expect(document.querySelector('[data-slot="card-head"]')).toHaveTextContent(
      /off the ice .* · on the ice 2h · edited/,
    );
  });

  it('draws the report from the reader’s side, frames the survivor lake with the path and pins', async () => {
    seed();
    fakes.queries.set('profiles:current', { _id: 'u2', status: 'active', displayName: 'Kate' });
    fakes.queries.set('blocks:blockedUserIds', []);
    renderPanel();
    expect(
      await screen.findByRole('dialog', { name: 'Mascoma South · Mascoma Lake' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Back to Mascoma Lake/ })).toBeInTheDocument();
    const head = document.querySelector('[data-slot="card-head"]') as HTMLElement;
    // Seen from shore: the time is when they looked, and never time on the ice or off it.
    expect(head).toHaveTextContent(/ · seen \d{1,2}:\d{2}.* · edited/);
    expect(head).not.toHaveTextContent('off the ice');
    expect(head).not.toHaveTextContent('on the ice');
    expect(screen.getByText('Black ice to the islands')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Conflicting reports' })).toBeInTheDocument();
    // A word that needs it can be pressed for what it means (D661); *Smooth* explains itself.
    expect(screen.getByRole('button', { name: 'Black ice' })).toBeInTheDocument();
    expect(screen.getByText('Smooth').closest('button')).toBeNull();
    expect(screen.getByText('From shore')).toBeInTheDocument();
    // Two sightings that read the same are said once.
    expect(screen.getAllByText('Open water')).toHaveLength(1);
    expect(screen.getByText(/hidden: the skater didn’t share their put-in/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Mascoma North' })).toHaveAttribute(
      'href',
      '/report/r9',
    );
    expect(
      screen.getByRole('button', { name: 'Open photo 2 of 2: The islands' }),
    ).toBeInTheDocument();

    const spec = useSkaterMapStore.getState().specs.view;
    expect(spec?.id).toBe('panel');
    expect(spec?.focus).toEqual({ bodyId: 'w1' });
    expect(spec?.overlays.track?.key).toBe('track:r1:2');
    expect(spec?.overlays.photos?.key).toBe('photos:r1:p1');

    // Somebody else's: thumbs and a flag in the foot.
    const foot = document.querySelector('[data-slot="inset-card-foot"]') as HTMLElement;
    expect(within(foot).getByRole('button', { name: /Helpful/ })).toBeInTheDocument();
    expect(within(foot).getByRole('button', { name: 'Flag' })).toBeInTheDocument();
  });

  it('can be flagged, and so can its photos, though what was sent before can’t be read', async () => {
    seed();
    fakes.queries.set('profiles:current', { _id: 'u2', status: 'active', displayName: 'Kate' });
    fakes.queries.set('blocks:blockedUserIds', []);
    fakes.queries.set('contentFlags:mine', new Error('no such function'));
    renderPanel();
    const foot = document.querySelector('[data-slot="inset-card-foot"]') as HTMLElement;
    await userEvent.click(within(foot).getByRole('button', { name: 'Flag' }));
    expect(screen.getByRole('radio', { name: 'Spam' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await userEvent.click(await screen.findByRole('button', { name: /^Open photo 2 of 2/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Flag this photo' }));
    expect(screen.getByRole('radio', { name: 'Not their photo' })).toBeInTheDocument();
  });

  it.each([
    ['somebody else’s report', 'u2', true],
    ['their own', 'u1', false],
  ])('a photo on %s can be flagged by itself: %s is %s', async (_, me, can) => {
    seed();
    fakes.queries.set('profiles:current', { _id: me, status: 'active', displayName: 'Kate' });
    fakes.queries.set('blocks:blockedUserIds', []);
    renderPanel();
    await userEvent.click(await screen.findByRole('button', { name: /^Open photo 2 of 2/ }));
    await screen.findByRole('button', { name: 'Close photo' });
    expect(screen.queryByRole('button', { name: 'Flag this photo' }) !== null).toBe(can);
  });

  it('is read in the reader’s own units, and as it was typed by an author who shares them', async () => {
    seed({
      iceThickness: {
        readings: [
          { valueCm: 4, method: 'measured', asTyped: { unit: 'cm', low: '4' } },
          {
            valueCm: 3.25 * 2.54,
            method: 'estimated',
            asTyped: { unit: 'in', low: '3 1/4' },
          },
        ],
      },
    });
    const { unmount } = renderPanel();
    expect(await screen.findByRole('note')).toHaveTextContent(/^Thin ice reported: 1\.5″/);
    expect(screen.getByText('1.5″ (measured)')).toBeInTheDocument();
    expect(screen.getByText('about 3 1/4″ (estimated)')).toBeInTheDocument();
    unmount();
    renderPanel({ units: 'metric' });
    expect(await screen.findByRole('note')).toHaveTextContent(/^Thin ice reported: 4 cm/);
    expect(screen.getByText('4 cm (measured)')).toBeInTheDocument();
    expect(screen.getByText('about 8 cm (estimated)')).toBeInTheDocument();
  });

  it('says a figure as the card it was opened from does, and plainly on its own page (D715)', async () => {
    // 3″, for somebody who reads in centimeters and asked for at least 8 of them.
    seed({
      iceThickness: {
        readings: [{ valueCm: 3 * 2.54, method: 'measured', asTyped: { unit: 'in', low: '3' } }],
      },
    });
    const { unmount } = renderPanel({ units: 'metric' });
    expect(await screen.findByText('8 cm (measured)')).toBeInTheDocument();
    unmount();
    const host = { onClose: vi.fn(), backTo: 'Latest', askedCm: 8 };
    render(
      <UnitsProvider units="metric">
        <PanelDrawerHost drawer={<ReportPanel reportId="r1" host={host} />}>
          <p>Latest</p>
        </PanelDrawerHost>
      </UnitsProvider>,
    );
    expect(await screen.findByText('just under 8 cm (measured)')).toBeInTheDocument();
  });

  it('warns of thin ice under the title and over the author’s words, with where each reading was and how they were set up', async () => {
    seed({
      iceThickness: {
        readings: [
          { valueCm: 3.175, method: 'measured', where: { sector: 'N' } },
          { supportable: false, method: 'estimated', where: { subAreaId: 'gone' } },
        ],
      },
      thinIceContext: { reach: 'near_shore', company: 'with_others' },
    });
    fakes.queries.set('profiles:current', null);
    fakes.queries.set('waterBodies:timeZone', 'America/New_York');
    renderPanel();
    const banner = await screen.findByRole('note');
    expect(banner).toHaveTextContent(/^Thin ice reported: 1\.25″/);
    const title = screen.getByText('Black ice to the islands');
    expect(banner.compareDocumentPosition(title)).toBe(Node.DOCUMENT_POSITION_PRECEDING);
    const claims = document.querySelector('[data-slot="claim-badges"]') as HTMLElement;
    expect(banner.compareDocumentPosition(claims)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.getByText('1.25″ (measured), north end')).toBeInTheDocument();
    expect(
      screen.getByText(`Didn’t hold Pat on ${DAY_THERE}, part of the lake`),
    ).toBeInTheDocument();
    expect(document.querySelector('[data-slot="thickness-tested"]')).toHaveTextContent(
      /^1 measurement, 1 spot$/,
    );
    expect(document.querySelector('[data-slot="thin-ice-context"]')).toHaveTextContent(
      'Stayed near shore · with others',
    );
  });

  it('says whom a spot held and when: “you” to its author, no name across a block, and nothing early', async () => {
    seed({
      observedFrom: 'on_ice',
      iceThickness: { readings: [{ valueCm: 3.81, method: 'measured', supportable: true }] },
    });
    const viewer = (id: string) =>
      fakes.queries.set('profiles:current', {
        _id: id,
        status: 'active',
        displayName: 'Sam',
        role: 'member',
      });
    viewer('u2');
    fakes.queries.set('blocks:blockedUserIds', ['u1']);
    // The lake's clock is still being read.
    const early = renderPanel();
    await screen.findByText('Ice types');
    expect(screen.queryByText(/^1\.5″/)).toBeNull();
    expect(screen.getByRole('note')).toHaveTextContent(/^Thin ice reported: 1\.5″/);
    early.unmount();

    fakes.queries.set('waterBodies:timeZone', 'America/New_York');
    const blocked = renderPanel();
    expect(
      await screen.findByText(`1.5″ (measured), held the skater on ${DAY_THERE}`),
    ).toBeInTheDocument();
    blocked.unmount();

    viewer('u1');
    renderPanel();
    expect(
      await screen.findByText(`1.5″ (measured), held you on ${DAY_THERE}`),
    ).toBeInTheDocument();
  });

  it('from off the ice shows what they measured, and nothing about it holding anyone (D728)', async () => {
    fakes.queries.set('profiles:current', null);
    fakes.queries.set('waterBodies:timeZone', 'America/New_York');
    for (const observedFrom of ['shore', 'secondhand']) {
      // As a report from before the rule has it.
      seed({
        observedFrom,
        iceThickness: {
          readings: [{ valueCm: 3.81, method: 'measured', supportable: true }],
          scope: 'everywhere_tested',
        },
      });
      const shown = renderPanel();
      expect(await screen.findByText('1.5″ (measured)')).toBeInTheDocument();
      expect(screen.getByRole('note')).toHaveTextContent(/^Thin ice reported: 1\.5″/);
      expect(screen.queryByText(/held|everywhere/i)).toBeNull();
      shown.unmount();
    }
  });

  it('tells the day it held them by the server’s clock, never the reader’s, where the lake’s isn’t known', async () => {
    // 3 AM UTC on the 24th: still the 23rd at the lake, and in the group email.
    seed({
      skateEndTime: Date.UTC(2025, 11, 24, 3),
      observedFrom: 'on_ice',
      iceThickness: { readings: [{ valueCm: 3.81, method: 'measured', supportable: true }] },
    });
    fakes.queries.set('profiles:current', null);
    fakes.queries.set('waterBodies:timeZone', null);
    renderPanel();
    expect(
      await screen.findByText('1.5″ (measured), held Pat on Dec 23, 2025'),
    ).toBeInTheDocument();
  });

  it('says what was found at the lot, and nothing about it when nothing was said', async () => {
    seed();
    fakes.queries.set('accessAlerts:forReport', {
      places: [{ name: 'Church lot', reasons: ['icy_lot', 'snowed_in'] }],
      notes: ['Spikes help from the road down.'],
    });
    const { unmount } = renderPanel();
    expect(await screen.findByText('Icy lot · Snowed in')).toHaveTextContent(
      'Church lot: Icy lot · Snowed in',
    );
    expect(screen.getByText('Spikes help from the road down.')).toBeInTheDocument();
    unmount();
    // A lot they said nothing of: where they parked, and nothing that reads as "it was clear".
    fakes.queries.set('accessAlerts:forReport', {
      places: [],
      notes: [],
      parkedAt: { name: 'Church lot' },
    });
    const parked = renderPanel();
    await screen.findByText('Parked at Church lot');
    expect(document.querySelector('[data-slot="access-found"]')).toHaveTextContent(
      /^Parked at Church lot$/,
    );
    parked.unmount();
    // Where they got on comes first; kept to themselves, it says who that leaves.
    fakes.queries.set('accessAlerts:forReport', {
      places: [{ name: 'State launch', reasons: ['plank_needed'] }],
      notes: [],
      gotOnAt: { name: 'State launch' },
      hidden: true,
    });
    const gotOn = renderPanel();
    await screen.findByText('Got on at State launch');
    expect(document.querySelector('[data-slot="access-found"]')).toHaveTextContent(
      /^Got on at State launchState launch: Plank neededThe skater keeps this off their report\. Only staff see it\.$/,
    );
    gotOn.unmount();
    // A spot they placed themselves: their own line, and nothing it stands at (D742).
    fakes.queries.set('accessAlerts:forReport', { places: [], notes: ['Park at the bend.'] });
    const placed = renderPanel();
    await screen.findByText('Park at the bend.');
    expect(document.querySelector('[data-slot="access-found"]')).toHaveTextContent(
      /^Park at the bend\.$/,
    );
    placed.unmount();
    fakes.queries.set('accessAlerts:forReport', null);
    renderPanel();
    await screen.findByText('Black ice to the islands');
    expect(document.querySelector('[data-slot="access-found"]')).toBeNull();
  });

  it('stays up, and says they parked, when its lake’s named places can’t be read', async () => {
    seed();
    fakes.queries.set('accessAlerts:forReport', {
      places: [],
      notes: [],
      parkedAt: { id: 'lot1', name: null },
    });
    fakes.queries.set('landmarks:listForBody', new Error('Could not find public function'));
    renderPanel();
    expect(await screen.findByText(/^Parked at /)).toBeInTheDocument();
    expect(screen.getByText('Black ice to the islands')).toBeInTheDocument();
  });

  it('tells its author, and only them, that others aren’t shown where they got on or parked', async () => {
    const view = async (me: string | null, showPutIn?: boolean) => {
      seed(showPutIn === undefined ? {} : { showPutIn });
      fakes.queries.set('profiles:current', me === null ? null : { _id: me });
      const { unmount } = renderPanel();
      await screen.findByText('Black ice to the islands');
      const said = screen.queryByText(ACCESS_KEPT_BACK) !== null;
      unmount();
      return said;
    };
    expect(await view('u1', false)).toBe(true);
    expect(await view('u1')).toBe(false);
    expect(await view('mod', false)).toBe(false);
    expect(await view(null, false)).toBe(false);
  });

  it.each([
    ['u1', 'Only you and our moderators see what you found there.'],
    ['mod', 'Only the skater who found this and staff see it.'],
  ])('says who else sees what was found at a launch since hidden: %s (D770)', async (me, words) => {
    seed();
    fakes.queries.set('profiles:current', { _id: me });
    fakes.queries.set('accessAlerts:forReport', {
      places: [
        { name: 'The launch', reasons: ['plank_needed'], hidden: true },
        { name: 'Church lot', reasons: ['icy_lot'] },
      ],
      notes: [],
    });
    renderPanel();
    const launch = (await screen.findByText(`A moderator has hidden this spot. ${words}`)).closest(
      'li',
    );
    expect(launch).toHaveTextContent(/^The launch: Plank needed/);
    expect(screen.getByText('Icy lot').closest('li')).toHaveTextContent(/^Church lot: Icy lot$/);
  });

  it('tells its author that the line they wrote is kept back too', async () => {
    seed({ showPutIn: false });
    fakes.queries.set('profiles:current', { _id: 'u1' });
    fakes.queries.set('accessAlerts:forReport', {
      places: [],
      notes: ['The pull-off past the bridge.'],
      hidden: true,
    });
    renderPanel();
    expect(await screen.findByText('The pull-off past the bridge.')).toBeInTheDocument();
    expect(screen.getByText(ACCESS_KEPT_BACK_WITH_LINE)).toBeInTheDocument();
    expect(screen.queryByText(ACCESS_KEPT_BACK)).toBeNull();
  });

  it('warns of one thin spot on a thicker lake, whoever its author says it is for', async () => {
    seed({
      observedFrom: 'on_ice',
      suitability: 'beginner_friendly',
      iceThickness: {
        readings: [
          { valueCm: 12.7, method: 'measured' },
          { valueCm: 2.54, method: 'measured', where: { sector: 'N' } },
        ],
      },
    });
    renderPanel();
    expect(await screen.findByRole('note')).toHaveTextContent(/^Thin ice reported: 1″/);
    expect(screen.getByText('Beginner-friendly')).toBeInTheDocument();
    expect(screen.getByText('5″ (measured)')).toBeInTheDocument();
    expect(screen.getByText('1″ (measured), north end')).toBeInTheDocument();
  });

  it('shows no audience but Don’t go on one seen from shore, kept from before that was so', async () => {
    seed({ observedFrom: 'shore', suitability: 'experienced_only' });
    renderPanel();
    expect(await screen.findByText('From shore')).toBeInTheDocument();
    expect(screen.queryByText('Experienced only')).toBeNull();
    cleanup();
    seed({ observedFrom: 'shore', suitability: 'dont_go' });
    renderPanel();
    expect(await screen.findByText("Don't go")).toBeInTheDocument();
  });

  it('has no warning on a thicker reading, and says nothing in its place', async () => {
    seed();
    renderPanel();
    expect(await screen.findByText('Black ice to the islands')).toBeInTheDocument();
    expect(document.querySelector('[data-attr="thin-ice-banner"]')).toBeNull();
    expect(document.querySelector('[data-slot="thin-ice-context"]')).toBeNull();
  });

  it('dims a blocked author and says so, and never hides the report (D3)', async () => {
    seed();
    fakes.queries.set('profiles:current', { _id: 'u2', status: 'active', displayName: 'Kate' });
    fakes.queries.set('blocks:blockedUserIds', ['u1']);
    renderPanel();
    const byline = await waitFor(() => {
      const el = document.querySelector('[data-slot="report-byline"]');
      if (el === null) throw new Error('no byline');
      return el as HTMLElement;
    });
    expect(byline).toHaveAttribute('data-blocked');
    expect(within(byline).getByText('Blocked')).toBeInTheDocument();
    expect(screen.getByText('Black ice to the islands')).toBeInTheDocument();
  });

  it('gives the author edit and a delete that asks, then arms red, then acts', async () => {
    seed();
    fakes.queries.set('profiles:current', { _id: 'u1', status: 'active', displayName: 'Pat' });
    fakes.queries.set('bounties:answeredByMyReport', 2);
    fakes.queries.set('accessAlerts:leftByReport', { count: 0, kept: 0 });
    fakes.queries.set('hazards:listForReport', []);
    const remove = vi
      .fn()
      .mockRejectedValueOnce(new ConvexError('Already removed'))
      .mockResolvedValue(null);
    fakes.mutations.set('reports:remove', remove);
    renderPanel();
    expect(
      await screen.findByText(/At least 2 skaters were looking forward to it/),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Edit report' }));
    const edit = panelFakes.navigate.mock.calls[0]?.[0];
    // Over whatever the report is open on, so closing the form comes back to it.
    expect(edit).toMatchObject({ to: '.', resetScroll: false });
    expect(isOverPage(edit.state({}))).toBe(true);
    expect(edit.search({ postBody: undefined })).toEqual({ postBody: undefined, post: 'r1' });

    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const action = await screen.findByRole('button', { name: /Delete report/ });
    // The founder's words, the same a comment's delete uses (Ma281).
    expect(screen.getByRole('alertdialog')).toHaveTextContent(DELETE_OWN_POST_WORDS);
    await userEvent.click(action);
    expect(remove).not.toHaveBeenCalled(); // the first press only arms it
    await userEvent.click(screen.getByRole('button', { name: /Delete report/ }));
    // Refused, it says why in a toast, and the dialog stays to try again.
    await waitFor(() =>
      expect(toasts.toast).toHaveBeenLastCalledWith({ title: 'Already removed', tone: 'bad' }),
    );
    expect(screen.queryByText('Not deleted.')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /Delete report/ }));
    await userEvent.click(screen.getByRole('button', { name: /Delete report/ }));
    await waitFor(() => expect(remove).toHaveBeenCalledTimes(2));
    expect(remove).toHaveBeenCalledWith({ reportId: 'r1' });
  });

  describe('once it’s deleted', () => {
    const deleteIt = async (panel: () => ReactNode, meanwhile = () => {}) => {
      seed();
      fakes.queries.set('profiles:current', {
        _id: 'u1',
        status: 'active',
        displayName: 'Pat',
        username: 'placasse',
      });
      fakes.queries.set('accessAlerts:leftByReport', { count: 0, kept: 0 });
      fakes.queries.set('hazards:listForReport', []);
      let gone = () => {};
      fakes.mutations.set(
        'reports:remove',
        vi.fn(async () => {
          // What the page reads is gone before the answer is in, as on the real server.
          fakes.queries.set('reports:get', null);
          gone();
          meanwhile();
        }),
      );
      const { rerender } = render(panel());
      gone = () => rerender(panel());
      await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));
      await userEvent.click(await screen.findByRole('button', { name: /Delete report/ }));
      await userEvent.click(screen.getByRole('button', { name: /Delete report/ }));
      await waitFor(() =>
        expect(toasts.toast).toHaveBeenCalledWith({ title: 'Your report is deleted.' }),
      );
      expect(screen.queryByText('Report not available')).toBeNull();
    };
    const card = () => (
      <PanelColumn>
        <ReportPanel reportId="r1" />
      </PanelColumn>
    );
    beforeEach(() => toasts.toast.mockClear());

    it('says so and goes to the lake, never to a page that says it isn’t there', async () => {
      await deleteIt(card);
      expect(panelFakes.navigate).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ to: '/water/$id', params: { id: 'w1' } }),
      );
    });

    it('goes back to their own list when it was opened from there', async () => {
      panelFakes.canGoBack = true;
      panelFakes.state = panelLinkState('profile');
      await deleteIt(card);
      expect(panelFakes.navigate).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ to: '/u/$username', params: { username: 'placasse' } }),
      );
    });

    it('goes to Latest when it was opened from its picture there, not back to a report that’s gone', async () => {
      panelFakes.canGoBack = true;
      panelFakes.state = pictureLinkState('Latest');
      await deleteIt(card);
      expect(panelFakes.navigate).toHaveBeenCalledExactlyOnceWith({ to: '/latest', replace: true });
      expect(panelFakes.back).not.toHaveBeenCalled();
    });

    it('goes past that report to the list it was opened from, in one', async () => {
      panelFakes.canGoBack = true;
      panelFakes.state = pictureLinkState('Latest', true);
      await deleteIt(card);
      expect(panelFakes.back).toHaveBeenCalledExactlyOnceWith(-2);
      expect(panelFakes.navigate).not.toHaveBeenCalled();
    });

    it('leaves them where they went while it was being deleted', async () => {
      await deleteIt(card, () => cleanup());
      expect(panelFakes.navigate).not.toHaveBeenCalled();
    });

    it('closes the drawer it was opened in over Latest', async () => {
      const onClose = vi.fn();
      await deleteIt(() => (
        <PanelDrawerHost
          drawer={<ReportPanel reportId="r1" host={{ backTo: 'Latest', onClose }} />}
        >
          <p>the feed</p>
        </PanelDrawerHost>
      ));
      expect(onClose).toHaveBeenCalledOnce();
      expect(panelFakes.navigate).not.toHaveBeenCalled();
    });
  });

  it('holds the delete until it can say what stays up', async () => {
    seed();
    fakes.queries.set('profiles:current', { _id: 'u1', status: 'active', displayName: 'Pat' });
    fakes.queries.set('hazards:listForReport', []);
    fakes.queries.delete('accessAlerts:leftByReport');
    const remove = vi.fn().mockResolvedValue(null);
    fakes.mutations.set('reports:remove', remove);
    renderPanel();
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    const action = await screen.findByRole('button', { name: /Delete report/ });
    expect(action).toBeDisabled();
    await userEvent.click(action);
    await userEvent.click(action);
    expect(remove).not.toHaveBeenCalled();
  });

  it('says what stays up when the author deletes it: what it found at the launch, and a hazard still on the map', async () => {
    seed();
    const pin = {
      id: 'h1',
      type: 'open_water',
      firstReportedAt: Date.now() - 3_600_000,
      createdAt: Date.now(),
      retired: false,
      expired: false,
      mayTakeBack: true,
    };
    fakes.queries.set('profiles:current', { _id: 'u1', status: 'active', displayName: 'Pat' });
    fakes.queries.set('accessAlerts:leftByReport', { count: 1, kept: 0 });
    fakes.queries.set('hazardAnswers:inReport', [
      { id: 'a1', type: 'open_water', verdict: 'still_there', firstReportedAt: Date.now() },
      { id: 'a2', type: 'thin_ice', verdict: 'still_there', retired: true },
      // Answered about again since, somewhere else: this report's answer isn't there to stay.
      {
        id: 'a3',
        type: 'overflow',
        verdict: 'fully_healed',
        againAt: Date.now(),
        firstReportedAt: Date.now(),
      },
      // Folded into the one it put up: that one's said to stay, and it isn't another.
      { id: 'h1', type: 'open_water', verdict: 'still_there', firstReportedAt: Date.now() },
    ]);
    fakes.queries.set('hazards:listForReport', [
      pin,
      { ...pin, id: 'h2', retired: true },
      { ...pin, id: 'h3', expired: true },
      { ...pin, id: 'h4', ridgeGone: true },
    ]);
    renderPanel();
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent(DELETE_OWN_POST_WORDS);
    // The one that's off the map has no page to change an answer on.
    expect(dialog).toHaveTextContent(
      'You answered “Still there” about another hazard, and that answer stays. Change it on that hazard’s own page.',
    );
    expect(dialog).toHaveTextContent('What you said about getting on stays on the lake’s page');
    // The three that are off the map already have nothing to stay on.
    expect(dialog).toHaveTextContent('The hazard from this report stays on the map');
  });

  it('offers the author a share to their skating group, above the comments; nobody else', async () => {
    seed();
    fakes.queries.set('groupShares:forPost', {
      share: null,
      offer: {
        groups: [{ id: 'g1', name: 'NHNordicSkating' }],
        states: ['NH'],
        left: 3,
        replyTo: 'pat@example.test',
        allowed: true,
      },
      lakes: 2,
    });
    fakes.queries.set('profiles:current', { _id: 'u1', status: 'active', displayName: 'Pat' });
    const { unmount } = renderPanel();
    expect(await screen.findByText('Share to a skating group')).toBeInTheDocument();
    expect(fakes.calls).toContainEqual({
      name: 'groupShares:forPost',
      args: { postId: 'post1', day: expect.any(Number) },
    });
    unmount();
    fakes.calls = [];
    fakes.queries.set('profiles:current', { _id: 'u2', status: 'active', displayName: 'Kate' });
    renderPanel();
    await screen.findByRole('dialog', { name: 'Mascoma South · Mascoma Lake' });
    expect(screen.queryByText('Share to a skating group')).toBeNull();
    expect(fakes.calls.some((c) => c.name === 'groupShares:forPost')).toBe(false);
  });

  it('keeps a moderated report’s author from editing it', async () => {
    seed({ moderationStatus: 'hidden' });
    fakes.queries.set('profiles:current', { _id: 'u1', status: 'active', displayName: 'Pat' });
    renderPanel();
    await screen.findByRole('dialog', { name: 'Mascoma South · Mascoma Lake' });
    expect(screen.queryByRole('button', { name: 'Edit report' })).toBeNull();
    expect(document.querySelector('[data-slot="inset-card-foot"]')).toBeNull();
  });

  it('has its own readings on its map, those with a spot, and takes them with it when it goes', async () => {
    seed({
      iceThickness: {
        readings: [
          {
            valueCm: 2.54 * 4,
            method: 'measured',
            where: { point: { coord: { lat: 43.65, lng: -72.15 }, radiusMeters: 20 } },
          },
          { valueCm: 2.54 * 3, method: 'measured', where: { sector: 'N' } },
        ],
      },
    });
    const drawn = () =>
      useSkaterMapStore.getState().specs.view?.overlays.readings?.data.features ?? [];
    const { unmount } = render(
      <PanelColumn>
        <ReportPanel reportId="r1" />
      </PanelColumn>,
    );
    await waitFor(() => expect(drawn()).toHaveLength(1));
    expect(drawn()[0]?.properties).toMatchObject({ letter: 'A', text: '4″' });
    unmount();
    expect(drawn()).toEqual([]);
  });

  it('has no mark for a spot that only held, said from shore, and no word of holding on another’s', async () => {
    seed({
      observedFrom: 'shore',
      iceThickness: {
        scope: 'everywhere_tested',
        readings: [
          {
            valueCm: 12.7,
            method: 'measured',
            supportable: true,
            coord: { lat: 43.6095, lng: -72.1262 },
          },
          { supportable: true, method: 'estimated', coord: { lat: 43.611, lng: -72.13 } },
        ],
      },
    });
    const drawn = () =>
      useSkaterMapStore.getState().specs.view?.overlays.readings?.data.features ?? [];
    render(
      <PanelColumn>
        <ReportPanel reportId="r1" />
      </PanelColumn>,
    );
    await waitFor(() => expect(drawn()).toHaveLength(1));
    expect(drawn()[0]?.properties).toMatchObject({
      letter: 'A',
      text: '5″',
      said: '5″ (measured)',
    });
  });

  describe('the map’s key', () => {
    /** What the panel tells the region map to key the track with. */
    const key = () => useSkaterMapStore.getState().specs.view?.trackKey ?? null;
    const panel = (
      <PanelColumn>
        <ReportPanel reportId="r1" />
      </PanelColumn>
    );
    const someoneElse = { _id: 'u2', status: 'active', displayName: 'Sam' };

    it('names the author’s track and the device the server credits for it', async () => {
      seed();
      fakes.queries.set('profiles:current', someoneElse);
      fakes.queries.set('gpsActivities:getForReport', {
        ...(fakes.queries.get('gpsActivities:getForReport') as object),
        clipped: false,
        credit: 'Garmin fēnix 8',
      });
      render(panel);
      await screen.findByRole('dialog', { name: 'Mascoma South · Mascoma Lake' });
      await waitFor(() =>
        expect(key()).toEqual({ title: 'Pat’s track', credit: 'Garmin fēnix 8' }),
      );
    });

    it('names the viewer’s own track as theirs, and a track with no device alone', async () => {
      seed();
      fakes.queries.set('profiles:current', { _id: 'u1', status: 'active', displayName: 'Pat' });
      fakes.queries.set('gpsActivities:getForReport', {
        ...(fakes.queries.get('gpsActivities:getForReport') as object),
        clipped: false,
      });
      render(panel);
      await screen.findByRole('dialog', { name: 'Mascoma South · Mascoma Lake' });
      await waitFor(() => expect(key()).toEqual({ title: 'Your track' }));
    });

    it('says the track’s ends are hidden where the put-in was kept back, as the picture of it does', async () => {
      seed();
      fakes.queries.set('profiles:current', someoneElse);
      fakes.queries.set('gpsActivities:getForReport', {
        ...(fakes.queries.get('gpsActivities:getForReport') as object),
        clipped: true,
      });
      render(panel);
      await screen.findByRole('dialog', { name: 'Mascoma South · Mascoma Lake' });
      await waitFor(() => expect(key()).toEqual({ title: 'Pat’s track · ends hidden' }));
    });

    it('waits to know who is looking, so an author’s own track never first reads as another’s', async () => {
      seed();
      render(panel);
      await screen.findByRole('dialog', { name: 'Mascoma South · Mascoma Lake' });
      expect(key()).toBeNull();
    });

    it('waits for the author’s name too', async () => {
      seed();
      fakes.queries.set('profiles:current', someoneElse);
      fakes.queries.delete('profiles:publicByIds');
      render(panel);
      await screen.findByRole('dialog', { name: /Mascoma South/ });
      expect(key()).toBeNull();
    });

    it('draws no key for a report with no track', async () => {
      seed();
      fakes.queries.set('profiles:current', someoneElse);
      fakes.queries.delete('gpsActivities:getForReport');
      render(panel);
      await screen.findByRole('dialog', { name: 'Mascoma South · Mascoma Lake' });
      expect(key()).toBeNull();
    });

    it('draws no key when hosted in a drawer, where the map isn’t its own', async () => {
      seed();
      fakes.queries.set('profiles:current', someoneElse);
      render(
        <PanelDrawerHost
          drawer={<ReportPanel reportId="r1" host={{ backTo: 'Latest', onClose: vi.fn() }} />}
        >
          <p>the feed</p>
        </PanelDrawerHost>,
      );
      await screen.findByRole('button', { name: /Back to Latest/ });
      expect(key()).toBeNull();
    });
  });

  it('says which day the weather since runs from', async () => {
    seed({ skateEndTime: Date.now() - 3 * 24 * HOUR });
    panelFakes.actions.set(
      'weather:getWeatherSinceForBody',
      vi.fn().mockResolvedValue({ hours: 72, peakTempC: -2, minTempC: -9, snowfallCm: 0 }),
    );
    renderPanel();
    // A bare "9:06 AM" reads as this morning's.
    expect(await screen.findByText(/^Since \w+day, \d+:\d\d [AP]M$/)).toBeVisible();
  });

  it('asks for the weather since again when an edit moves the day, and shows none of the last', async () => {
    const strip = (peakTempC: number) => ({ peakTempC, minTempC: null, snowfallCm: 0 });
    let answer = (_: unknown) => {};
    const get = vi
      .fn()
      .mockResolvedValueOnce(strip(-2))
      .mockImplementationOnce(() => new Promise((ok) => (answer = ok)));
    panelFakes.actions.set('weather:getWeatherSinceForBody', get);
    seed({ skateEndTime: Date.now() - 3 * 24 * HOUR });
    const { rerender } = renderPanel();
    await screen.findByText(/peak 28°/);
    seed({ skateEndTime: Date.now() - 5 * 24 * HOUR });
    rerender(
      <UnitsProvider units="us">
        <PanelColumn>
          <ReportPanel reportId="r1" />
        </PanelColumn>
      </UnitsProvider>,
    );
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/peak 28°/)).toBeNull();
    await act(async () => answer(strip(3)));
    expect(screen.getByText(/peak 37°/)).toBeVisible();
  });

  it('frames the stored lake when the body hasn’t resolved, and shows the weather since', async () => {
    seed({ photoIds: [] });
    fakes.queries.delete('waterBodies:get');
    fakes.queries.delete('gpsActivities:getForReport');
    panelFakes.actions.set('weather:getWeatherSinceForBody', vi.fn().mockResolvedValue(null));
    renderPanel();
    await screen.findByRole('dialog', { name: 'Mascoma South · Report' });
    expect(useSkaterMapStore.getState().specs.view?.focus).toEqual({ bodyId: 'w-stale' });
    expect(panelFakes.actions.get('weather:getWeatherSinceForBody')).toHaveBeenCalledWith({
      reportId: 'r1',
    });
  });
});

function InCard({ children }: { children: React.ReactNode }) {
  return (
    <PanelColumn>
      <InsetCard backTo="Mascoma Lake" onClose={vi.fn()} returnKey="report:r1" label="Report">
        {children}
      </InsetCard>
    </PanelColumn>
  );
}

describe('a photo’s pin on the map', () => {
  it('opens that photo in the report’s viewer, and comes back to the pin with the report as it was', async () => {
    seed();
    renderPanel();
    await screen.findByRole('button', { name: /^Open photo 1/ });
    const pin = document.createElement('button');
    document.body.append(pin);
    onTestFinished(() => pin.remove());
    act(() => activeMapHandlers().onOpenPhoto?.('p2', pin));
    const viewer = await screen.findByRole('dialog', { name: /Photo 2 of 2/ });
    expect(within(viewer).getByText('The islands')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(pin).toHaveFocus());
    expect(screen.getByText('Black ice to the islands')).toBeInTheDocument();
    expect(panelFakes.navigate).not.toHaveBeenCalled();
    // One that has been taken down since opens nothing.
    act(() => activeMapHandlers().onOpenPhoto?.('gone', pin));
    expect(screen.queryByRole('dialog', { name: /Photo \d/ })).toBeNull();
  });
});

describe('the photos’ numbers', () => {
  // Nothing here draws on it: the card only asks whether there is one.
  const map = {} as Parameters<typeof publishMapInstance>[0];
  afterEach(() => act(() => publishMapInstance(null, false)));
  const coord = { lat: 43.64, lng: -72.32 };
  const three = () => {
    seed({ photoIds: ['p0', 'p1', 'p2'] });
    fakes.queries.set('photos:getUrls', [
      { photoId: 'p0', url: null, thumbUrl: 'https://img/0-t.jpg' },
      { photoId: 'p1', url: null, thumbUrl: 'https://img/1-t.jpg', coord },
      { photoId: 'p2', url: null, thumbUrl: 'https://img/2-t.jpg', coord },
    ]);
  };
  const names = () =>
    screen.getAllByRole('button', { name: /^Open photo/ }).map((b) => b.getAttribute('aria-label'));

  it('are their pins’, skip one with no place, and go when the map does', async () => {
    three();
    act(() => publishMapInstance(map, true));
    renderPanel();
    await screen.findByRole('button', { name: /^Open photo 1/ });
    expect(names()).toEqual([
      'Open photo 1 of 3',
      'Open photo 2 of 3, number 1 on the map',
      'Open photo 3 of 3, number 2 on the map',
    ]);
    act(() => publishMapInstance(null, false));
    expect(names()).toEqual(['Open photo 1 of 3', 'Open photo 2 of 3', 'Open photo 3 of 3']);
  });

  /** As the server sends one near a hidden launch (D746): no spot, so nothing here can say it has one. */
  it('skip one held back near a hidden launch, on the map, its thumbnail and in the viewer', async () => {
    seed({ photoIds: ['held', 'p1'], showPutIn: false });
    fakes.queries.set('photos:getUrls', [
      { photoId: 'held', url: null, thumbUrl: 'https://img/0-t.jpg', placeOnMap: false },
      { photoId: 'p1', url: null, thumbUrl: 'https://img/1-t.jpg', placeOnMap: true, coord },
    ]);
    fakes.queries.set('landmarks:listForBody', [
      { name: 'Shaker Bridge', point: { lat: 43.641, lng: -72.32 } },
    ]);
    act(() => publishMapInstance(map, true));
    renderPanel();
    await screen.findByRole('button', { name: /^Open photo 1/ });
    expect(names()).toEqual(['Open photo 1 of 2', 'Open photo 2 of 2, number 1 on the map']);
    const pins = useSkaterMapStore.getState().specs.view?.overlays.photos;
    expect(pins?.data.features.map((f) => f.properties)).toEqual([{ photoId: 'p1', n: 1 }]);
    await userEvent.click(screen.getByRole('button', { name: 'Open photo 1 of 2' }));
    const viewer = await screen.findByRole('dialog', { name: /Photo 1 of 2/ });
    expect(viewer).not.toHaveTextContent(/on the map|near/);
  });

  it('come with what each is near, in the viewer, where the lake has a place with a name there', async () => {
    three();
    fakes.queries.set('landmarks:listForBody', [
      { name: 'Shaker Bridge', point: { lat: 43.641, lng: -72.32 } },
    ]);
    renderPanel();
    const second = await screen.findByRole('button', { name: /^Open photo 2/ });
    // Only the viewer says it, so the lake's named places are read once one is open.
    const loads = () => fakes.calls.some((c) => c.name === 'landmarks:listForBody');
    expect(loads()).toBe(false);
    await userEvent.click(second);
    expect(loads()).toBe(true);
    const viewer = await screen.findByRole('dialog', { name: /Photo 2 of 3/ });
    expect(viewer).toHaveTextContent('Photo by Pat Lacasse · near Shaker Bridge');
    // The one before it says nothing of where it was taken.
    await waitFor(() => expect(viewer).toContainElement(document.activeElement as HTMLElement));
    await userEvent.keyboard('{ArrowLeft}');
    expect(await screen.findByRole('dialog', { name: /Photo 1 of 3/ })).not.toHaveTextContent(
      'near',
    );
  });

  it('aren’t on one over Latest whose lake has no outline to draw a picture of', async () => {
    three();
    act(() => publishMapInstance(map, true));
    const host = { onClose: vi.fn(), backTo: 'Latest' };
    render(
      <PanelDrawerHost drawer={<ReportPanel reportId="r1" host={host} />}>
        <p>Latest</p>
      </PanelDrawerHost>,
    );
    await screen.findByRole('button', { name: /^Open photo 1/ });
    expect(names()).toEqual(['Open photo 1 of 3', 'Open photo 2 of 3', 'Open photo 3 of 3']);
  });
});

describe('with no hazard on the lake’s map, where someone went through the ice lately', () => {
  const head = () => document.querySelector('[data-attr="accident-line"]');
  const keyed = () => useSkaterMapStore.getState().specs.view?.hazardWords ?? null;
  beforeEach(() => {
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(360);
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(168);
    seed({ sightings: [] });
    fakes.queries.set('profiles:current', { _id: 'u2', status: 'active', displayName: 'Sam' });
    fakes.queries.set('blocks:blockedUserIds', []);
    fakes.queries.set('waterBodies:get', {
      available: true,
      body: { _id: 'w1', name: 'Mascoma Lake', polygon: PICTURE_WATER },
    });
    fakes.queries.set('hazards:listForBody', []);
    fakes.queries.set('hazards:listForReport', []);
    fakes.queries.set('hazards:aroundReport', {
      also: [],
      thinIceMarked: false,
      markedToo: [],
      onLake: [],
      accident: WENT_THROUGH,
    });
  });

  it('the key beside a column never says that none is known', async () => {
    renderPanel();
    await waitFor(() => expect(head()).not.toBeNull());
    await waitFor(() => expect(keyed()).toBeNull());
    expect(head()).toHaveTextContent(/^Someone went through the ice on Mascoma Lake/);
  });

  it('nor does the small map over Latest, which that’s right over, and whose name says it', async () => {
    render(
      <PanelDrawerHost
        drawer={<ReportPanel reportId="r1" host={{ onClose: vi.fn(), backTo: 'Latest' }} />}
      >
        <p>Latest</p>
      </PanelDrawerHost>,
    );
    await waitFor(() =>
      expect(document.querySelector('[data-slot="picture-water"]')).not.toBeNull(),
    );
    expect(document.querySelector('[data-slot="report-picture-none"]')).toBeNull();
    const picture = screen.getByRole('link', { name: /^Map of Mascoma Lake/ });
    expect(picture).toHaveAccessibleName(
      /\. Someone went through the ice on Mascoma Lake [^.]+\. Open the full map$/,
    );
    expect(head()?.nextElementSibling).toBe(picture);
    expect(screen.queryByText(/No known hazards/)).toBeNull();
  });
});

describe('with no hazard on the lake’s map, under a report that lists one', () => {
  const ROW = {
    id: 'h1',
    type: 'pressure_ridge',
    placeLine: 'The Narrows',
    firstReportedAt: Date.now(),
    createdAt: Date.now(),
    retired: false,
    expired: false,
  };
  const AROUND = { also: [], thinIceMarked: false, markedToo: [], onLake: [] };
  const own = { _id: 'u1', status: 'active', displayName: 'Pat Lacasse' };
  const fullMap = async () => {
    renderPanel();
    await waitFor(() =>
      expect([null, LOADING_MAP]).not.toContain(
        useSkaterMapStore.getState().specs.view?.hazardWords ?? null,
      ),
    );
    return useSkaterMapStore.getState().specs.view?.hazardWords;
  };
  const smallMap = async () => {
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(360);
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(168);
    render(
      <PanelDrawerHost
        drawer={<ReportPanel reportId="r1" host={{ onClose: vi.fn(), backTo: 'Latest' }} />}
      >
        <p>Latest</p>
      </PanelDrawerHost>,
    );
    const words = () => document.querySelector('[data-slot="report-picture-none"]');
    await waitFor(() => expect(words()).not.toBeNull());
    // As it's read: the spaces that keep a "not" with its "safe" are spaces.
    return words()?.textContent.replaceAll('\u00A0', ' ');
  };
  beforeEach(() => {
    seed({ sightings: [] });
    fakes.queries.set('profiles:current', { ...own, _id: 'u2' });
    fakes.queries.set('blocks:blockedUserIds', []);
    fakes.queries.set('waterBodies:get', {
      available: true,
      body: { _id: 'w1', name: 'Mascoma Lake', polygon: PICTURE_WATER },
    });
    fakes.queries.set('hazards:listForBody', []);
    fakes.queries.set('hazards:listForReport', []);
    fakes.queries.set('hazards:aroundReport', AROUND);
  });

  describe.each([
    ['its full map', fullMap],
    ['its small map', smallMap],
  ])('%s', (_, said) => {
    it.each<[string, () => void]>([
      ['up as far as the report knows', () => fakes.queries.set('hazards:listForReport', [ROW])],
      [
        'taken off the map since',
        () => fakes.queries.set('hazards:listForReport', [{ ...ROW, retired: true }]),
      ],
      [
        'expired since',
        () => fakes.queries.set('hazards:listForReport', [{ ...ROW, expired: true }]),
      ],
      [
        'somebody else’s, that it answered about',
        () => fakes.queries.set('hazardAnswers:inReport', [{ ...ROW, verdict: 'still_there' }]),
      ],
      [
        'that its author marked there apart from it',
        () => fakes.queries.set('hazards:aroundReport', { ...AROUND, also: [ROW] }),
      ],
      [
        'that its author moved and then took back',
        () => {
          fakes.queries.set('profiles:current', own);
          seed({ sightings: [], movedThenTakenBack: [drawnHazardKey('pressure_ridge')] });
          fakes.queries.set('waterBodies:get', {
            available: true,
            body: { _id: 'w1', name: 'Mascoma Lake', polygon: PICTURE_WATER },
          });
        },
      ],
    ])('says it isn’t on the map, and never that none is known: one %s', async (_why, given) => {
      given();
      expect(await said()).toBe(NOT_ON_THE_MAP);
      expect((await screen.findByText('Hazards')).closest('section')).toHaveTextContent(
        'Pressure ridge',
      );
      expect(screen.queryByText(/No known hazards/)).toBeNull();
    });

    it('with something the lake is known for, says that, and never that none is known', async () => {
      fakes.queries.set('bodyFeatures:listForBody', PICTURE_FEATURES);
      expect(await said()).toBe('Weak every season: spring / current, bridge narrows');
      expect(screen.queryByText(/No known hazards/)).toBeNull();
    });

    it('says none is known only where the report lists none either', async () => {
      expect(await said()).toBe(
        'No known hazards on this lake. That does not mean the ice is safe.',
      );
      expect(screen.queryByText('Hazards')).toBeNull();
    });
  });
});

describe('with no hazard on the lake’s map, until what it’s known for is known', () => {
  const AROUND = { also: [], thinIceMarked: false, markedToo: [], onLake: [] };
  const latest = () => (
    <PanelDrawerHost
      drawer={<ReportPanel reportId="r1" host={{ onClose: vi.fn(), backTo: 'Latest' }} />}
    >
      <p>Latest</p>
    </PanelDrawerHost>
  );
  const picture = () => document.querySelector('[data-slot="report-picture"]');
  const known = () => useSkaterMapStore.getState().specs.view?.hazardWords ?? null;
  beforeEach(() => {
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(360);
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(168);
    seed({ sightings: [] });
    fakes.queries.set('profiles:current', { _id: 'u2', status: 'active', displayName: 'Sam' });
    fakes.queries.set('waterBodies:get', {
      available: true,
      body: { _id: 'w1', name: 'Mascoma Lake', polygon: PICTURE_WATER },
    });
    fakes.queries.set('hazards:listForBody', []);
    fakes.queries.set('hazards:listForReport', []);
    fakes.queries.set('hazards:aroundReport', AROUND);
  });

  it('both say they’re loading while it’s being read', async () => {
    fakes.queries.delete('bodyFeatures:listForBody');
    const full = renderPanel();
    await screen.findByText('Black ice to the islands');
    expect(known()).toBe(LOADING_MAP);
    full.unmount();
    render(latest());
    await screen.findByText('Black ice to the islands');
    expect(picture()).toHaveTextContent(LOADING_MAP);
    expect(screen.queryByText(/No known hazards/)).toBeNull();
  });

  it('both say there may be some where it can’t be', async () => {
    fakes.queries.set('bodyFeatures:listForBody', new Error('Could not find public function'));
    const full = renderPanel();
    await waitFor(() => expect(known()).toBe('There may be known hazards'));
    full.unmount();
    render(latest());
    await waitFor(() => expect(picture()).toHaveTextContent('There may be known hazards'));
    expect(screen.queryByText(/No known hazards/)).toBeNull();
  });
});

describe('where its weather came from', () => {
  const open = async (source: 'openmeteo' | 'user') => {
    seed({ conditions: { airTempC: -4, source } });
    renderPanel();
    return screen.findByRole('button', { name: 'Where this weather came from' });
  };
  it.each([
    ['openmeteo', 'Weather from Open-Meteo'],
    ['user', 'Given by the skater.'],
  ] as const)(
    'is behind the (i) by its heading, and nowhere else on the page (%s)',
    async (source, words) => {
      const info = await open(source);
      expect(info.closest('section')).toHaveTextContent(/^ConditionsAir temp/);
      expect(screen.queryByText(words)).toBeNull();
      await userEvent.click(info);
      expect(await screen.findByRole('dialog', { name: /Where this weather/ })).toHaveTextContent(
        words,
      );
    },
  );

  it('opens by a key', async () => {
    const info = await open('openmeteo');
    info.focus();
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByRole('dialog', { name: /Where this weather/ })).toHaveTextContent(
      'Weather from Open-Meteo',
    );
    await userEvent.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: /Where this weather/ })).toBeNull(),
    );
    expect(screen.getByRole('dialog', { name: /Mascoma/ })).toBeInTheDocument();
  });
});

describe('the watch that drew the line', () => {
  const watched = (named: boolean) => {
    seed();
    fakes.queries.set('profiles:current', { _id: 'u2', status: 'active', displayName: 'Sam' });
    if (!named) fakes.queries.set('profiles:publicByIds', {});
    fakes.queries.set('gpsActivities:getForReport', {
      ...(fakes.queries.get('gpsActivities:getForReport') as object),
      credit: 'Garmin fēnix 8',
    });
  };
  const credit = async () =>
    (await screen.findByText('Garmin fēnix 8')).closest('[data-slot="device-credit"]');

  // On a phone the full map has no key, so the card's head is all that says it.
  it.each([
    ['a phone', true],
    ['anything wider', false],
  ])('is in the head of the card on %s, with the author named or not', async (_, phone) => {
    const restore = phone ? stubPhone() : () => {};
    try {
      watched(true);
      const first = renderPanel();
      expect(await credit()).toHaveTextContent('via Garmin fēnix 8');
      first.unmount();
      watched(false);
      renderPanel();
      expect(await credit()).toHaveTextContent('Recorded on Garmin fēnix 8');
      expect((await credit())?.closest('[data-slot="card-head"]')).not.toBeNull();
      expect(useSkaterMapStore.getState().specs.view?.trackKey?.credit).toBe('Garmin fēnix 8');
    } finally {
      restore();
    }
  });
});

describe('its map as a picture, over Latest', () => {
  const host = { onClose: vi.fn(), backTo: 'Latest' };
  const someoneElse = { _id: 'u2', status: 'active', displayName: 'Sam' };
  const latest = () => (
    <PanelDrawerHost drawer={<ReportPanel reportId="r1" host={host} />}>
      <p>Latest</p>
    </PanelDrawerHost>
  );
  const overLatest = () => render(latest());
  const withLake = (over: Record<string, unknown> = {}) => {
    seed(over);
    fakes.queries.set('profiles:current', someoneElse);
    fakes.queries.set('waterBodies:get', {
      available: true,
      body: { _id: 'w1', name: 'Mascoma Lake', polygon: PICTURE_WATER },
    });
    fakes.queries.set('hazards:listForBody', PICTURE_HAZARDS);
    fakes.queries.set('hazards:listForReport', []);
    fakes.queries.set('hazards:aroundReport', {
      also: [],
      onLake: PICTURE_HAZARDS.map(({ _id }) => _id),
      thinIceMarked: false,
      markedToo: [],
    });
  };
  const picture = () =>
    waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-slot="report-picture"]');
      if (!el) throw new Error('no picture');
      return el;
    });
  const drawn = (el: HTMLElement) => el.querySelector('[data-slot="picture-water"]') !== null;
  // jsdom lays nothing out.
  beforeEach(() => {
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(360);
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(168);
  });

  it('is the way to its full map, says what it shows, and numbers the photos with it', async () => {
    withLake();
    fakes.queries.set('photos:getUrls', PICTURE_PHOTOS);
    fakes.queries.set('gpsActivities:getForReport', {
      path: PICTURE_DRAWN.track?.data.features[0]?.geometry,
      clipped: false,
      credit: 'Garmin fēnix 8',
    });
    overLatest();
    const link = await picture();
    await waitFor(() =>
      expect(link).toHaveAccessibleName(
        'Map of Mascoma Lake: 4 hazards known now, 3 photos, Pat’s track. Open the full map',
      ),
    );
    expect(link).toHaveAttribute('href', '/report/r1');
    // The watch is named once, beside whoever skated it.
    const credit = screen.getByText('Garmin fēnix 8');
    expect(document.querySelector('[data-slot="report-byline"]')).toContainElement(credit);
    expect(
      screen.getByRole('button', { name: 'Open photo 1 of 3, number 1 on the map' }),
    ).toBeInTheDocument();
  });

  it('names the watch in the head when there’s nobody to name it beside, and not again under the map', async () => {
    withLake();
    fakes.queries.set('profiles:publicByIds', {});
    fakes.queries.set('gpsActivities:getForReport', {
      path: PICTURE_DRAWN.track?.data.features[0]?.geometry,
      clipped: false,
      credit: 'Garmin fēnix 8',
    });
    overLatest();
    const link = await picture();
    await waitFor(() => expect(drawn(link)).toBe(true));
    const credit = screen.getByText('Garmin fēnix 8').closest('[data-slot="device-credit"]');
    expect(credit).toHaveTextContent('Recorded on Garmin fēnix 8');
    expect(link).not.toContainElement(credit as HTMLElement);
  });

  it('leaves a photo taken at home out of the picture, and its number off the photo', async () => {
    withLake();
    fakes.queries.set('photos:getUrls', [
      ...PICTURE_PHOTOS,
      { ...PICTURE_PHOTOS[0], photoId: 'home', coord: { lat: 41.5, lng: -70 } },
    ]);
    overLatest();
    const link = await picture();
    await waitFor(() => expect(link).toHaveAccessibleName(/, 3 photos[,.]/));
    expect(screen.getByRole('button', { name: 'Open photo 4 of 4' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Open photo 1 of 4, number 1 on the map' }),
    ).toBeInTheDocument();
  });

  it('has no number, and no count, for a photo held back near a hidden launch', async () => {
    withLake();
    const { photoId, thumbUrl } = PICTURE_PHOTOS[0] as (typeof PICTURE_PHOTOS)[number];
    fakes.queries.set('photos:getUrls', [
      { photoId, thumbUrl, url: null, placeOnMap: false },
      ...PICTURE_PHOTOS.slice(1),
    ]);
    overLatest();
    const link = await picture();
    await waitFor(() => expect(link).toHaveAccessibleName(/[:,] 2 photos[,.]/));
    expect(link.querySelectorAll('[data-slot="photo-pin-mark"]')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Open photo 1 of 3' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Open photo 2 of 3, number 1 on the map' }),
    ).toBeInTheDocument();
  });

  it('says the track’s ends are hidden where the put-in was kept back', async () => {
    withLake();
    fakes.queries.set('gpsActivities:getForReport', {
      path: PICTURE_DRAWN.track?.data.features[0]?.geometry,
      clipped: true,
    });
    overLatest();
    const link = await picture();
    await waitFor(() => expect(within(link).getByText(/ends hidden/)).toBeInTheDocument());
  });

  it.each([
    ['the lake’s hazards', 'hazards:listForBody'],
    ['the ones it lists', 'hazards:aroundReport'],
    ['the ones it answered about', 'hazardAnswers:inReport'],
    ['its track', 'gpsActivities:getForReport'],
    ['its photos', 'photos:getUrls'],
    ['who recorded the track', 'profiles:publicByIds'],
  ])('isn’t drawn until %s are known, so it never looks clear first', async (_, query) => {
    withLake({ photoIds: ['p1'] });
    fakes.queries.set('photos:getUrls', PICTURE_PHOTOS);
    const answer = fakes.queries.get(query);
    fakes.queries.delete(query);
    const { rerender } = overLatest();
    const link = await picture();
    await screen.findByText('Black ice to the islands');
    expect(drawn(link)).toBe(false);
    expect(link).toHaveAccessibleName(`Open the full map of Mascoma Lake. ${LOADING_MAP}`);
    fakes.queries.set(query, answer);
    rerender(latest());
    await waitFor(() => expect(drawn(link)).toBe(true));
  });

  it('never says no hazard is known under a report that tells of one with no mark', async () => {
    withLake({ sightings: [{ type: 'open', where: { extent: 'whole' } }] });
    fakes.queries.set('hazards:listForBody', []);
    overLatest();
    const link = await picture();
    await waitFor(() => expect(link).toHaveTextContent(NOT_ON_THE_MAP));
    expect(screen.getByText('Open water, the whole lake')).toBeInTheDocument();
    expect(screen.queryByText(/No known hazards/)).toBeNull();
  });

  it('is drawn when what’s around it can’t be read, and says there may be more hazards', async () => {
    withLake();
    fakes.queries.set('photos:getUrls', PICTURE_PHOTOS);
    fakes.queries.set('hazards:aroundReport', new Error('Could not find public function'));
    overLatest();
    const link = await picture();
    await waitFor(() => expect(drawn(link)).toBe(true));
    expect(link).toHaveAccessibleName(
      /: 4 hazards known now.*\. There may be more known hazards\./,
    );
    // As its own line on the lake has it.
    expect(
      screen.getByRole('link', { name: 'There may be known hazards on Mascoma Lake' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Wind came up around 11.')).toBeInTheDocument();
  });

  it('stays, and so does an open photo, when the lake’s named places can’t be read', async () => {
    withLake();
    fakes.queries.set('photos:getUrls', PICTURE_PHOTOS);
    fakes.queries.set('landmarks:listForBody', new Error('no'));
    overLatest();
    const link = await picture();
    await waitFor(() => expect(drawn(link)).toBe(true));
    await userEvent.click(await screen.findByRole('button', { name: /^Open photo 1/ }));
    expect(fakes.calls.some((c) => c.name === 'landmarks:listForBody')).toBe(true);
    const viewer = await screen.findByRole('dialog', { name: /Photo 1 of 3/ });
    expect(viewer).toHaveTextContent('Photo by Pat Lacasse');
    expect(viewer).not.toHaveTextContent('near');
    expect(drawn(link)).toBe(true);
  });

  it('comes after the thin-ice warning, which it would push down', async () => {
    withLake({ iceThickness: { readings: [{ valueCm: 3.8, method: 'drill' }] } });
    overLatest();
    const link = await picture();
    const warnings = document.querySelectorAll('[data-attr="thin-ice-banner"]');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.compareDocumentPosition(link)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('is only the link when the lake can’t be drawn or its hazards can’t be read', async () => {
    withLake();
    fakes.queries.set('waterBodies:get', { available: false });
    const { unmount } = overLatest();
    expect(await picture()).toHaveAccessibleName(/^Open the full map of /);
    unmount();
    withLake();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fakes.queries.set('hazards:listForBody', () => {
      throw new Error('no');
    });
    overLatest();
    await waitFor(async () =>
      expect(await picture()).toHaveAccessibleName('Open the full map of Mascoma Lake'),
    );
    expect(screen.getByText('Black ice to the islands')).toBeInTheDocument();
  });

  describe('and its full page, opened from there', () => {
    beforeEach(() => {
      withLake();
      panelFakes.state = pictureLinkState('Latest');
      panelFakes.canGoBack = true;
    });

    it('goes back to the report over Latest, by its name and by a step, never to the lake', async () => {
      renderPanel();
      await userEvent.click(await screen.findByRole('button', { name: /Back to Latest/ }));
      expect(panelFakes.back).toHaveBeenCalledTimes(1);
      expect(panelFakes.navigate).not.toHaveBeenCalled();
    });

    it('goes to its lake where there’s nothing to step back to', async () => {
      panelFakes.canGoBack = false;
      renderPanel();
      expect(await screen.findByRole('button', { name: /Back to Mascoma/ })).toBeInTheDocument();
    });
  });

  it('letters a reading with a spot as its mark is, and says which has none', async () => {
    withLake({
      iceThickness: {
        readings: [
          { valueCm: 12.7, method: 'measured', where: { sector: 'N' } },
          { valueCm: 3.81, method: 'measured', coord: { lat: 43.6095, lng: -72.1262 } },
        ],
      },
    });
    overLatest();
    const line = async (words: RegExp) => (await screen.findByText(words)).closest('li');
    expect(await line(/^5″ \(measured\), north end/)).toHaveTextContent(
      '5″ (measured), north end · not placed on the map',
    );
    const placed = (await line(/^1\.5″ \(measured\)/)) as HTMLElement;
    expect(within(placed).getByRole('img', { name: 'A on the map' })).toBeInTheDocument();
    expect(placed).not.toHaveTextContent('not placed');
    await waitFor(async () => expect(await picture()).toHaveAccessibleName(/1 thickness reading/));
  });

  it('has no letter, mark or count for a spot that only held, said from shore', async () => {
    withLake({
      observedFrom: 'shore',
      iceThickness: {
        scope: 'everywhere_tested',
        readings: [
          {
            valueCm: 12.7,
            method: 'measured',
            supportable: true,
            coord: { lat: 43.6095, lng: -72.1262 },
          },
          { supportable: true, method: 'estimated', coord: { lat: 43.611, lng: -72.13 } },
        ],
      },
    });
    overLatest();
    const link = await picture();
    await waitFor(() => expect(link).toHaveAccessibleName(/, 1 thickness reading[,.]/));
    expect(link.querySelectorAll('[data-slot="reading-dot"]')).toHaveLength(1);
    expect(
      screen.getAllByRole('img', { name: /^[A-Z] on the map$/ }).map((el) => el.textContent),
    ).toEqual(['A']);
    expect(screen.queryByText(/held/i)).toBeNull();
  });

  it('says a reading the same on its plate as on its line, under a filter that asked for more', async () => {
    withLake({
      iceThickness: {
        readings: [{ valueCm: 7.5, method: 'measured', coord: { lat: 43.6095, lng: -72.1262 } }],
      },
    });
    render(
      <PanelDrawerHost drawer={<ReportPanel reportId="r1" host={{ ...host, askedCm: 3 * 2.54 }} />}>
        <p>Latest</p>
      </PanelDrawerHost>,
    );
    expect(await screen.findByText('just under 3″ (measured)')).toBeInTheDocument();
    const link = await picture();
    await waitFor(() =>
      expect(link.querySelector('[data-slot="reading-row"]')).toHaveTextContent('Ajust under 3″'),
    );
  });

  it('numbers and letters nothing once it’s the link alone, with no map left to have them', async () => {
    withLake({
      iceThickness: {
        readings: [
          { valueCm: 12.7, method: 'measured', where: { sector: 'N' } },
          { valueCm: 3.81, method: 'measured', coord: { lat: 43.6095, lng: -72.1262 } },
        ],
      },
    });
    fakes.queries.set('photos:getUrls', PICTURE_PHOTOS);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fakes.queries.set('hazards:listForBody', () => {
      throw new Error('no');
    });
    overLatest();
    expect(await screen.findByRole('button', { name: 'Open photo 1 of 3' })).toBeInTheDocument();
    expect(await picture()).toHaveAccessibleName('Open the full map of Mascoma Lake');
    expect(screen.getByText(/^1\.5″ \(measured\)/)).toBeInTheDocument();
    expect(screen.queryByText(/on the map/)).toBeNull();
    expect(screen.queryByRole('img', { name: /on the map/ })).toBeNull();
  });

  it('numbers nothing while there’s no signal to draw it, and does once there is', async () => {
    withLake();
    fakes.queries.set('photos:getUrls', PICTURE_PHOTOS);
    fakes.queries.delete('hazards:listForBody');
    fakes.connected = false;
    const signal = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    overLatest();
    expect(await screen.findByText(NO_SIGNAL)).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Open photo 1 of 3' })).toBeInTheDocument();

    fakes.connected = true;
    signal.mockReturnValue(true);
    fakes.queries.set('hazards:listForBody', PICTURE_HAZARDS);
    act(() => void window.dispatchEvent(new Event('online')));
    await waitFor(async () => expect(drawn(await picture())).toBe(true));
    expect(screen.queryByText(NO_SIGNAL)).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Open photo 1 of 3, number 1 on the map' }),
    ).toBeInTheDocument();
  });

  it('says nothing of where a reading is with no map beside it', async () => {
    withLake();
    fakes.queries.set('waterBodies:get', { available: false });
    overLatest();
    await screen.findByText('Black ice to the islands');
    expect(screen.queryByText(/not placed on the map/)).toBeNull();
  });

  it('isn’t over the report’s own map', async () => {
    withLake();
    renderPanel();
    await screen.findByText('Black ice to the islands');
    expect(document.querySelector('[data-slot="report-picture"]')).toBeNull();
  });
});

describe('ReportPanelView', () => {
  it('draws board 2.4 from the fixture: sections in order, photos opening in the viewer', async () => {
    render(
      <InCard>
        <ReportPanelView
          data={{
            ...REPORT_PAT,
            photos: [{ photoId: 'p1', url: 'https://img/1.jpg', thumbUrl: 'https://img/1-t.jpg' }],
            trackClipped: false,
            bountiesAnswered: 1,
          }}
          comments={<p>comments</p>}
        />
      </InCard>,
    );
    await screen.findByRole('dialog');
    const labels = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(labels).toEqual([
      'Hazards',
      'Ice types',
      'Surface',
      'Thickness',
      'Snow',
      'Conditions',
      'Getting there',
      'Also in this post',
      'Photos',
    ]);
    // Whose weather that is takes no line of its own.
    expect(document.body).not.toHaveTextContent('Weather from Open-Meteo');
    expect(screen.getByRole('button', { name: 'Open photo' })).toBeInTheDocument();
    expect(screen.getByText(/At least one skater was looking forward to it/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Pat Lacasse' })).toHaveAttribute(
      'href',
      '/u/placasse',
    );
    expect(screen.getByText('comments')).toBeInTheDocument();
  });

  it('reads from the person down: who, their title, the warnings, the map, their words, and the lake last', async () => {
    const view = (over: Partial<ReportPanelData> = {}) => (
      <InCard>
        <ReportPanelView
          data={{
            ...REPORT_PAT,
            thinIce: { underTwo: true, throughout: false, found: '1.5″' },
            lake: {
              bodyId: 'w1',
              others: '2 more known hazards on Mascoma Lake',
              accident: { line: 'Someone went through the ice.', reportId: 'r8' },
            },
            ...over,
          }}
          picture={<div data-slot="report-picture" />}
          comments={<p data-slot="comments">comments</p>}
        />
      </InCard>
    );
    const order = (names: string[]) =>
      [...document.querySelectorAll(names.map((n) => `[data-slot="${n}"]`).join())].map((el) =>
        el.getAttribute('data-slot'),
      );
    const { rerender } = render(view());
    await screen.findByRole('dialog');
    const READ = [
      'report-byline',
      'report-title',
      'report-picture',
      'report-words',
      'claim-badges',
      'report-hazards',
      'report-lake',
      'comments',
      'report-foot',
    ];
    expect(order(READ)).toEqual(READ);
    const map = document.querySelector('[data-slot="report-picture"]') as HTMLElement;
    for (const warning of screen.getAllByRole('note')) {
      expect(warning.compareDocumentPosition(map)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    }
    // One that says to stay off says it before the map.
    const claims = { ...REPORT_PAT.claims, suitabilityLabel: 'Don’t go', isDontGo: true };
    rerender(view({ claims }));
    expect(order(['claim-badges', 'report-picture'])).toEqual(['claim-badges', 'report-picture']);
  });

  it('credits a watch-recorded skate to its device after the author', async () => {
    render(
      <InCard>
        <ReportPanelView data={{ ...REPORT_PAT, credit: 'Garmin fēnix 8' }} comments={null} />
      </InCard>,
    );
    await screen.findByRole('dialog');
    const credit = screen.getByText('Garmin fēnix 8').parentElement;
    expect(credit).toHaveTextContent('via Garmin fēnix 8');
    expect(credit?.parentElement).toHaveTextContent(/^by Pat Lacasse via Garmin fēnix 8$/);
  });

  it('names a departed author without a link', async () => {
    render(
      <InCard>
        <ReportPanelView
          data={{
            ...REPORT_PAT,
            author: { displayName: 'Deleted user', username: '', deleted: true },
          }}
        />
      </InCard>,
    );
    await screen.findByRole('dialog');
    expect(screen.getByText('Deleted user').closest('a')).toBeNull();
  });
});

describe('a report of someone going through (D503)', () => {
  const told = {
    who: ['companion'],
    at: end - HOUR,
    outcome: 'serious',
    whyWeak: ['current'],
    whyNote: 'The brook comes in right there.',
  };
  const rescue = { text: 'Example Fire Department came out.', updatedAt: end + HOUR };
  const seedAccident = (
    accident: Record<string, unknown> = told,
    viewer = 'u2',
    role = 'member',
  ) => {
    seed({ accident, createdAt: end + HOUR, thinIce: undefined });
    fakes.queries.set('profiles:publicByIds', {
      u1: { displayName: 'Pat Example', username: 'pexample' },
    });
    fakes.queries.set('waterBodies:timeZone', 'America/New_York');
    fakes.queries.set('profiles:current', {
      _id: viewer,
      status: 'active',
      displayName: 'Sam',
      role,
    });
  };

  it('tells it over everything else, and never how anyone is', async () => {
    seedAccident({ ...told, rescue });
    renderPanel();
    const story = await waitFor(() => {
      const node = document.querySelector<HTMLElement>('[data-slot="accident-story"]');
      if (node === null) throw new Error('no story yet');
      return node;
    });
    expect(story).toHaveTextContent(accidentLead(['companion'], 'Pat'));
    expect(story).toHaveTextContent('The brook comes in right there.');
    expect(story).toHaveTextContent(/Rescue details added/);
    expect(screen.getByText(ACCIDENT_MARK)).toBeInTheDocument();
    expect(screen.getByText(ACCIDENT_COMMENT_NOTE)).toBeInTheDocument();
    for (const said of Object.values(ACCIDENT_OUTCOME_LABELS))
      expect(document.body.textContent).not.toContain(said);
    // Only its author can say who helped, and only staff have the levers.
    expect(document.querySelector('[data-attr="accident-rescue-edit"]')).toBeNull();
    expect(document.querySelector('[data-slot="accident-staff-actions"]')).toBeNull();
  });

  it('says where it was, shows it on the map, and says what they had with them once', async () => {
    seedAccident();
    fakes.queries.set('reports:get', {
      ...(fakes.queries.get('reports:get') as object),
      thinIceContext: { gear: ['ice_claws'], company: 'with_others' },
    });
    const spot = {
      id: 'h1',
      type: 'thin_ice',
      firstReportedAt: end,
      createdAt: end,
      retired: false,
      expired: false,
      mayTakeBack: false,
      wentThrough: { placeLine: 'North Cove', coord: { lat: 43.9, lng: -72.9 } },
    };
    fakes.queries.set('hazards:listForReport', [spot]);
    const focus = () => useSkaterMapStore.getState().specs.view?.focus;
    const shown = renderPanel();
    const link = await screen.findByRole('link', { name: ACCIDENT_WEB_WORDS.seeSpot });
    expect(link).toHaveAttribute('href', '/hazard/h1');
    expect(document.querySelector('[data-slot="accident-where"]')).toHaveTextContent(
      /^WhereNorth CoveSee the spot on the map$/,
    );
    expect(document.querySelector('[data-slot="accident-story"]')).toHaveTextContent('Ice claws');
    expect(document.querySelector('[data-slot="thin-ice-context"]')?.textContent).toBe(
      'With others',
    );
    expect(focus()).toMatchObject({ bodyId: 'w1', hazardId: 'h1' });
    shown.unmount();

    // Off the map there is nothing to pick out, and the other hazards don't step back for it.
    fakes.queries.set('hazards:listForReport', [{ ...spot, retired: true }]);
    const gone = renderPanel();
    await screen.findByRole('link', { name: ACCIDENT_WEB_WORDS.seeSpot });
    expect(focus()).not.toHaveProperty('hazardId');
    gone.unmount();

    // A phone frames it with the track, and waits to know where it is.
    const restore = stubPhone();
    try {
      const framedAs = () => useSkaterMapStore.getState().specs.view?.fit;
      fakes.queries.set('hazards:listForBody', []);
      fakes.queries.set('hazards:aroundReport', new Error('Could not find public function'));
      fakes.queries.delete('hazards:listForReport');
      const waiting = renderPanel();
      await screen.findByRole('dialog');
      expect(framedAs()).toBeNull();
      waiting.unmount();
      fakes.queries.set('hazards:listForReport', []);
      const without = renderPanel();
      await screen.findByRole('dialog');
      const narrow = framedAs();
      without.unmount();
      fakes.queries.set('hazards:listForReport', [spot]);
      renderPanel();
      await screen.findByRole('dialog');
      expect(framedAs()).toMatchObject({ kind: 'bounds' });
      expect(framedAs()).not.toEqual(narrow);
    } finally {
      restore();
    }
  });

  it('says nothing of accidents on any other report, and asks for no clock', async () => {
    seed();
    renderPanel();
    await screen.findByText('Black ice to the islands');
    expect(document.querySelector('[data-slot="accident-story"]')).toBeNull();
    expect(screen.queryByText(ACCIDENT_COMMENT_NOTE)).toBeNull();
    expect(fakes.calls.some((c) => c.name === 'waterBodies:timeZone')).toBe(false);
  });

  it('lets the author add who helped, change it, and take it back', async () => {
    seedAccident(told, 'u1');
    const { rerender } = renderPanel();
    await userEvent.click(
      await screen.findByRole('button', { name: ACCIDENT_QUESTIONS.rescueLater }),
    );
    const box = screen.getByRole('textbox', { name: ACCIDENT_QUESTIONS.rescue });
    expect(box).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await userEvent.type(box, '  A neighbor with a ladder.  ');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    const setRescue = fakes.mutations.get('accidents:setRescue');
    expect(setRescue).toHaveBeenCalledWith({
      reportId: 'r1',
      rescue: 'A neighbor with a ladder.',
    });
    // Closed, and the keyboard back where it was.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: ACCIDENT_QUESTIONS.rescueLater })).toHaveFocus(),
    );

    seedAccident({ ...told, rescue }, 'u1');
    rerender(
      <PanelColumn>
        <ReportPanel reportId="r1" />
      </PanelColumn>,
    );
    await userEvent.click(
      screen.getByRole('button', { name: `Change it: ${ACCIDENT_QUESTIONS.rescue}` }),
    );
    const again = screen.getByRole('textbox', { name: ACCIDENT_QUESTIONS.rescue });
    expect(again).toHaveValue(rescue.text);
    await userEvent.clear(again);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(setRescue).toHaveBeenLastCalledWith({ reportId: 'r1', rescue: null });
  });

  it('keeps the words when they didn’t save, says so in a toast, and Cancel lets them go', async () => {
    seedAccident(told, 'u1');
    fakes.mutations.set(
      'accidents:setRescue',
      vi
        .fn()
        .mockRejectedValueOnce(new ConvexError('This report has been moderated'))
        .mockRejectedValue(new TypeError('Failed to fetch')),
    );
    renderPanel();
    await userEvent.click(
      await screen.findByRole('button', { name: ACCIDENT_QUESTIONS.rescueLater }),
    );
    await userEvent.type(screen.getByRole('textbox', { name: ACCIDENT_QUESTIONS.rescue }), 'Sam');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(toasts.toast).toHaveBeenCalledWith({
        title: 'This report has been moderated',
        tone: 'bad',
      }),
    );
    expect(screen.getByRole('textbox', { name: ACCIDENT_QUESTIONS.rescue })).toHaveValue('Sam');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(toasts.toast).toHaveBeenLastCalledWith({
        title: ACCIDENT_WEB_WORDS.rescueFailed,
        tone: 'bad',
      }),
    );
    expect(document.querySelector('[role="alert"]')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('textbox', { name: ACCIDENT_QUESTIONS.rescue })).toBeNull();
  });

  it('gives a moderator the levers here too, and still not how anyone is', async () => {
    seedAccident({ ...told, rescue }, 'u2', 'moderator');
    fakes.queries.set('revisions:listForTarget', []);
    fakes.queries.set('accidents:forStaff', {
      accident: { ...told, rescue },
      inStrip: true,
      spotMoves: [
        {
          at: Date.UTC(2027, 0, 16, 19, 5),
          from: { lat: 43.65, lng: -72.15 },
          to: { lat: 43.6509, lng: -72.15 },
          meters: 100,
        },
      ],
    });
    renderPanel();
    const tools = await waitFor(() => {
      const node = document.querySelector<HTMLElement>('[data-slot="accident-staff-actions"]');
      if (node === null) throw new Error('no staff tools yet');
      return node;
    });
    expect(within(tools).getAllByRole('button')).toHaveLength(3);
    expect(document.querySelector('[data-slot="accident-spot-moves"]')).toHaveTextContent(
      /· about 330 ftFrom 43\.65000, -72\.15000 to 43\.65090, -72\.15000$/,
    );
    for (const said of Object.values(ACCIDENT_OUTCOME_LABELS))
      expect(document.body.textContent).not.toContain(said);
  });
});
