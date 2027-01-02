import { ACCIDENT_READ, accidentPinLine } from '@skating/core';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConvexError } from 'convex/values';
import { beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { ANALYTICS_ENUMS } from '@/lib/analytics';
import { useSkaterMapStore } from '@/stores/skaterMapStore';
import { BOARD_NOON } from '@/test/boardNow';
import { pinBoardClock } from '@/test/pinBoardClock';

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
vi.mock('@clerk/tanstack-react-start', () => ({ useAuth: () => fakes.auth }));
vi.mock('@tanstack/react-router', () => panelRouter);
const toasts = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('../../kit/toast', async (load) => ({
  ...(await load<typeof import('../../kit/toast')>()),
  toast: toasts.toast,
}));
vi.mock('@/lib/analytics', async (load) => ({
  ...(await load<typeof import('@/lib/analytics')>()),
  useAnalytics: () => ({ capture: fakes.capture }),
}));

import { lakeMapSpec, PANEL_LOADING_SPEC, panelMapSpec } from '../map/mapSpec';
import { WAITING_FOR_SIGNAL } from '../StillWaiting';
import { HazardPanel, VERDICT_EVENT } from './HazardPanel';
import { HazardPanelView, healedConfirmLabel, VERDICTS } from './HazardPanelView';
import { InsetCard, PanelColumn } from './InsetCard';
import { openOverLake } from './openOverLake';
import { HAZARD_LEAD, HAZARD_THIN } from './panelFixtures';
import { panelLinkState } from './panelNavigation';
import { cardFit } from './panelPhoneFit';

const DAY = 86_400_000;
const now = BOARD_NOON;
const HAZARD = {
  _id: 'h1',
  waterBodyId: 'w1',
  createdByUserId: 'u1',
  type: 'open_water',
  freshness: 'fresh',
  provisional: false,
  healingState: undefined,
  expired: false,
  status: 'active',
  description: 'Open lead from the bridge pilings into the north basin.',
  subAreaName: 'Mascoma North',
  firstReportedAt: now - 2 * DAY,
  createdAt: now - 2 * DAY,
  lastConfirmedAt: now - DAY,
  confirmCount: 2,
  goneCount: 0,
  snowHidden: true,
  bbox: { minLat: 43.6, maxLat: 43.7, minLng: -72.4, maxLng: -72.3 },
};

pinBoardClock();
beforeAll(polyfillAnimate);
beforeEach(() => {
  resetFakes();
  resetPanelFakes();
  toasts.toast.mockClear();
  useSkaterMapStore.setState({ specs: { view: null, flow: null } });
});

function seed(over: Record<string, unknown> = {}) {
  fakes.queries.set('hazards:get', { ...HAZARD, ...over });
  fakes.queries.set('photos:getHazardUrls', []);
  fakes.queries.set('waterBodies:get', {
    available: true,
    body: { _id: 'w1', name: 'Mascoma Lake' },
  });
  fakes.queries.set('profiles:publicByIds', {
    u1: { displayName: 'Sarah Berman', username: 'sberman' },
  });
  fakes.queries.set('hazards:listClusterMembers', []);
  fakes.queries.set('hazardConfirmations:listForHazard', [
    { verdict: 'still_there', isAuthor: false, displayName: 'Rob Tremblay' },
    { verdict: 'still_there', isAuthor: false, displayName: 'Pat Lacasse' },
    { verdict: 'still_there', isAuthor: true, displayName: 'Sarah Berman' },
    { verdict: 'healing_unsafe', isAuthor: false, displayName: 'Matt Ochs' },
  ]);
  fakes.queries.set('profiles:current', { _id: 'u9', status: 'active', displayName: 'Kate' });
}

const panel = (action?: 'confirm') => (
  <PanelColumn>
    <HazardPanel hazardId="h1" {...(action ? { action } : {})} />
  </PanelColumn>
);
const renderPanel = (action?: 'confirm') => render(panel(action));

describe('the verdict taxonomy', () => {
  it('counts each verdict by a name the taxonomy has', () => {
    for (const verdict of VERDICTS) {
      expect(ANALYTICS_ENUMS.hazard_verdict).toContain(VERDICT_EVENT[verdict]);
    }
    expect(VERDICT_EVENT.never_existed).toBe('never_was');
    expect(VERDICT_EVENT.healing_unsafe).toBe('healing');
  });

  it('words the second confirmation as what a person saw', () => {
    expect(healedConfirmLabel('thin_ice')).toBe('Yes, I don’t see it anymore');
    expect(healedConfirmLabel('ridge_crossing')).toBe('Yes, the crossing is gone');
  });
});

describe('a photo on it', () => {
  it.each([
    ['somebody else’s hazard', { _id: 'u9', status: 'active' }, true],
    ['their own', { _id: 'u1', status: 'active' }, false],
    ['nobody signed in', null, false],
  ])('can be flagged by itself: %s', async (_, me, can) => {
    seed();
    fakes.queries.set('profiles:current', me);
    fakes.queries.set('photos:getHazardUrls', [
      { photoId: 'p1', url: 'https://img/1.jpg', thumbUrl: 'https://img/1-t.jpg' },
    ]);
    renderPanel();
    await userEvent.click(await screen.findByRole('button', { name: 'Open photo' }));
    await screen.findByRole('button', { name: 'Close photo' });
    expect(screen.queryByRole('button', { name: 'Flag this photo' }) !== null).toBe(can);
  });
});

describe('flagging it', () => {
  it('has the form though what was sent before can’t be read', async () => {
    seed();
    fakes.queries.set('profiles:current', { _id: 'u9', status: 'active' });
    fakes.queries.set('contentFlags:mine', new Error('no such function'));
    renderPanel();
    await userEvent.click(await screen.findByRole('button', { name: 'Flag' }));
    await userEvent.click(screen.getByRole('radio', { name: 'Spam' }));
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
  });
});

describe('the reader’s own answer', () => {
  const answered = () => document.querySelector('[data-slot="hazard-own-answer"]')?.textContent;
  const votes = (over: object) =>
    fakes.queries.set('hazardConfirmations:listForHazard', [
      { userId: 'u9', verdict: 'fully_healed', isAuthor: false, createdAt: now, ...over },
    ]);

  it('that it’s gone is said back to them, with what it takes, and to nobody else', async () => {
    seed({ goneCount: 1 });
    votes({});
    renderPanel();
    await waitFor(() =>
      expect(answered()).toBe(
        'You answered “Fully healed” today. It stays on the map until another skater says the same.',
      ),
    );
    cleanup();
    votes({ userId: 'someone' });
    renderPanel();
    await screen.findByText('Recently seen');
    expect(answered()).toBe('');
    // Nothing a reader who didn't say so is told.
    expect(document.body).not.toHaveTextContent('says the same');
  });

  it('from the skater who posted it, says it isn’t counted', async () => {
    seed({ goneCount: 0 });
    fakes.queries.set('profiles:current', { _id: 'u1', status: 'active' });
    votes({ userId: 'u1', isAuthor: true, createdAt: now - DAY });
    renderPanel();
    await waitFor(() =>
      expect(answered()).toBe(
        'You answered “Fully healed” yesterday. You posted this one, so yours isn’t counted. It stays on the map until 2 other skaters say the same.',
      ),
    );
  });
});

describe('what the page says of who saw it, and when', () => {
  it('gives the author’s own “still here” as a later sighting, and nobody’s confirmation', async () => {
    seed({
      firstReportedAt: now - 9 * DAY,
      createdAt: now,
      lastConfirmedAt: now,
      confirmCount: 0,
      seenAgainByReporter: true,
    });
    renderPanel();
    expect(
      await screen.findByText(
        /by Sarah Berman · last seen today by the same skater · nobody else has confirmed it yet/,
      ),
    ).toBeInTheDocument();
  });

  it('says no second day when it was only ever seen on one', async () => {
    seed({ lastConfirmedAt: HAZARD.firstReportedAt, confirmCount: 0 });
    fakes.queries.set('hazardConfirmations:listForHazard', []);
    renderPanel();
    expect(await screen.findByText(/nobody else has confirmed it yet/)).toBeInTheDocument();
    expect(screen.queryByText(/last seen/)).toBeNull();
  });

  it('counts the people behind its outline as the lake’s list does', async () => {
    seed({
      confirmCount: 0,
      clusterReporterCount: 2,
      clusterConfirmCount: 1,
      clusterLastConfirmedAt: now,
    });
    fakes.queries.set('hazardConfirmations:listForHazard', []);
    renderPanel();
    // The later sighting is the other skater's, so it isn't put to this one's name.
    expect(await screen.findByText(/last seen today · marked by 2 skaters$/)).toBeInTheDocument();
    expect(screen.queryByText(/nobody else has confirmed/)).toBeNull();
  });
});

describe('a hazard its author has moved (D565)', () => {
  const HOUR = 3_600_000;
  const line = () => document.querySelector('[data-slot="hazard-moved"]')?.textContent;

  it('says who and when, apart from who saw it and when', async () => {
    seed();
    const { unmount } = renderPanel();
    const byline = (await screen.findByText(/ by Sarah Berman/)).textContent;
    expect(line()).toBeUndefined();
    unmount();
    seed({ movedAt: now - 2 * HOUR, redrawnAt: now - HOUR });
    renderPanel();
    await screen.findByText('Moved by the person who reported it, 2 hours ago');
    // What was said of who saw it hasn't changed by a word.
    expect(screen.getByText(/ by Sarah Berman/)).toHaveTextContent(byline as string);
    expect(byline).not.toMatch(/moved/i);
  });

  it('a day after it was marked and seen again by the same skater, each says its own thing', async () => {
    const seen = { firstReportedAt: now - 9 * DAY, lastConfirmedAt: now - DAY, confirmCount: 0 };
    seed({ ...seen, seenAgainByReporter: true });
    fakes.queries.set('hazardConfirmations:listForHazard', []);
    const { unmount } = renderPanel();
    const sighting = (await screen.findByText(/last seen .* by the same skater/)).textContent;
    unmount();
    // Moved since that look: the last sighting isn't a minute newer for it.
    seed({ ...seen, seenAgainByReporter: true, movedAt: now - 2 * HOUR });
    renderPanel();
    expect((await screen.findByText(/last seen .* by the same skater/)).textContent).toBe(sighting);
    expect(line()).toBe('Moved by the person who reported it, 2 hours ago');
    expect(line()).not.toMatch(/seen|look|confirm|check|found|still/i);
  });

  it('is the author’s own to them, and a spot where someone went in', async () => {
    seed({ movedAt: now - 2 * HOUR });
    fakes.queries.set('profiles:current', { _id: 'u1', status: 'active', displayName: 'Sarah' });
    const { unmount } = renderPanel();
    await screen.findByText('Moved by you, 2 hours ago');
    unmount();
    seed({ movedAt: now - 2 * HOUR, wentThroughAt: now - 5 * HOUR });
    fakes.queries.set('waterBodies:timeZone', 'America/New_York');
    renderPanel();
    await screen.findByText('Spot moved by the person who reported it, 2 hours ago');
  });
});

describe('HazardPanel', () => {
  it('loads in the frame, then says not found without saying it’s gone (D3)', async () => {
    const { unmount } = renderPanel();
    expect(await screen.findByRole('dialog', { name: 'Hazard' })).toBeInTheDocument();
    unmount();
    fakes.queries.set('hazards:get', null);
    fakes.queries.set('profiles:current', null);
    renderPanel();
    expect(await screen.findByRole('dialog', { name: 'Hazard not found' })).toBeInTheDocument();
    expect(screen.getByText(/may have been removed from the map/)).toBeInTheDocument();
    expect(screen.queryByText(/no longer there|cleared|gone/i)).toBeNull();
  });

  it('keeps the lake it opened over on the map while the hazard loads, and lets go when there’s none', () => {
    const held = {
      focus: { bodyId: 'w1' },
      layers: { depth: true, putIns: true, labels: true },
      fit: { kind: 'body', bodyId: 'w1' },
    };
    const drawn = openOverLake(<HazardPanel hazardId="h1" />);
    // Never a map without the lake, however briefly: that clears its depth and draws it again.
    for (const spec of drawn) expect(spec).toMatchObject(held);
    expect(drawn.at(-1)?.id).toBe('panel-loading');
    cleanup();
    fakes.queries.set('hazards:get', null);
    expect(openOverLake(<HazardPanel hazardId="h1" />).at(-1)).toEqual(PANEL_LOADING_SPEC);
  });

  it.each([
    ['read', () => seed()],
    ['still loading', () => fakes.queries.delete('hazards:get')],
    ['gone', () => fakes.queries.set('hazards:get', null)],
  ])('opened from a report and %s, goes back to the report and says so', async (_, as) => {
    seed();
    as();
    panelFakes.canGoBack = true;
    panelFakes.state = {
      ...panelLinkState('map', { bodyId: 'w1' }),
      panelSteps: 3,
      panelReport: 2,
    };
    renderPanel();
    await userEvent.click(await screen.findByRole('button', { name: /^Back to the report/ }));
    expect(panelFakes.back).toHaveBeenCalledExactlyOnceWith(-2);
    expect(panelFakes.navigate).not.toHaveBeenCalled();
  });

  describe('opened from a bay', () => {
    const from = (sub = 's1') => openOverLake(<HazardPanel hazardId="h1" />, 'w1', sub);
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
      fakes.queries.delete('hazards:get');
      from();
      await userEvent.click(await screen.findByRole('button', { name: /^Back/ }));
      expect(panelFakes.back).toHaveBeenCalledOnce();
      expect(panelFakes.navigate).not.toHaveBeenCalled();
    });
  });

  it('holds the camera until its lake’s box is in too, and lets a phone’s card do its own framing', () => {
    const heldFit = () => useSkaterMapStore.getState().specs.view?.fit;
    seed();
    fakes.queries.delete('waterBodies:get');
    useSkaterMapStore.setState({ specs: { view: lakeMapSpec('w9'), flow: null } });
    const { unmount } = renderPanel();
    expect(useSkaterMapStore.getState().specs.view?.focus?.bodyId).toBe('w1');
    expect(heldFit()).toEqual({ kind: 'body', bodyId: 'w9' });
    unmount();
    const restore = stubPhone();
    try {
      useSkaterMapStore.setState({ specs: { view: lakeMapSpec('w9'), flow: null } });
      renderPanel();
      expect(heldFit()).toBeNull();
    } finally {
      restore();
    }
  });

  it('draws the hazard, names confirmers but never the reporter as their own, brackets its mark', async () => {
    seed();
    renderPanel();
    expect(await screen.findByRole('dialog', { name: 'Open water / lead' })).toBeInTheDocument();
    expect(
      screen.getByText(
        /by Sarah Berman · last seen yesterday · confirmed by Rob Tremblay and Pat Lacasse/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Recently seen')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Mascoma Lake' })).toHaveAttribute('href', '/water/w1');
    const spec = useSkaterMapStore.getState().specs.view;
    expect(spec?.focus).toEqual({ bodyId: 'w1', hazardId: 'h1', reveal: true });
    expect(fakes.capture).toHaveBeenCalledWith('hazard_viewed', { source: 'deep_link' });
    expect(panelFakes.actions.get('weather:getWeatherSinceForBody')).toHaveBeenCalledWith({
      hazardId: 'h1',
    });
  });

  it('says it’s by a skater where nobody is named, signed in or out, and only once that’s known', async () => {
    const { createdByUserId: _who, ...unnamed } = HAZARD;
    for (const me of [fakes.queries.get('profiles:current') ?? { _id: 'u9' }, null]) {
      seed();
      fakes.queries.set('hazards:get', unnamed);
      fakes.queries.set('profiles:current', me);
      const { unmount } = renderPanel();
      expect(await screen.findByText(/ by a skater · last seen yesterday/)).toBeInTheDocument();
      unmount();
    }
    // Still being read: who's reading, or whose it is.
    fakes.queries.delete('profiles:current');
    const early = renderPanel();
    await screen.findByText(/last seen yesterday/);
    expect(screen.queryByText(/by a skater/)).toBeNull();
    early.unmount();
    seed();
    fakes.queries.delete('profiles:publicByIds');
    renderPanel();
    await screen.findByText(/last seen yesterday/);
    expect(screen.queryByText(/by a skater/)).toBeNull();
  });

  it('says the same to somebody leaving, of their own, with no face beside it', async () => {
    seed();
    fakes.queries.set('profiles:current', { _id: 'u1', status: 'active', deletionRequestedAt: 1 });
    fakes.queries.set('profiles:publicByIds', {
      u1: { username: '', displayName: 'Deleted skater', trustClass: null, deleted: true },
    });
    renderPanel();
    expect(await screen.findByText(/ by a skater · last seen yesterday/)).toBeInTheDocument();
    expect(screen.queryByText(/Deleted skater/)).toBeNull();
    expect(screen.queryByRole('img', { name: 'Deleted skater' })).toBeNull();
  });

  it('on a phone, frames its lake from a link, and only moves to the mark from the map', async () => {
    const restore = stubPhone();
    try {
      seed();
      const bbox = { minLat: 43.5, maxLat: 43.8, minLng: -72.5, maxLng: -72.2 };
      fakes.queries.set('waterBodies:get', {
        available: true,
        body: { _id: 'w1', name: 'Mascoma Lake', bbox },
      });
      const framedAs = () => useSkaterMapStore.getState().specs.view?.fit;
      const { unmount } = renderPanel();
      await screen.findByRole('dialog', { name: 'Open water / lead' });
      expect(framedAs()).toEqual(cardFit('hazard:h1', bbox));
      unmount();
      panelFakes.state = { panelSource: 'map' };
      renderPanel();
      await screen.findByRole('dialog', { name: 'Open water / lead' });
      expect(framedAs()).toMatchObject({ kind: 'point', key: 'card:hazard:h1' });
      // And it's kept in view as the card's sheet comes up over it.
      expect(useSkaterMapStore.getState().specs.view?.focus).toMatchObject({ reveal: true });
    } finally {
      restore();
    }
  });

  describe('whether the map is asked to go to its mark', () => {
    const shown = () => useSkaterMapStore.getState().specs.view;
    /** Opens the hazard over its lake's own map, by `panelSource`; a report's door says nothing. */
    const openFrom = async (panelSource?: string) => {
      seed();
      if (panelSource !== undefined) panelFakes.state = { panelSource };
      openOverLake(<HazardPanel hazardId="h1" />);
      await screen.findByRole('dialog', { name: 'Open water / lead' });
      return shown()?.focus?.reveal ?? false;
    };

    it.each([
      [undefined, true],
      ['water_body', true],
      // Pressed on the map, it was seen to be pressed.
      ['map', false],
    ])('beside a column, opened by %s: %s', async (from, asked) => {
      expect(await openFrom(from)).toBe(asked);
    });

    it.each([undefined, 'map', 'water_body'])(
      'always on a phone, whose card comes up over the mark: %s',
      async (from) => {
        onTestFinished(stubPhone());
        expect(await openFrom(from)).toBe(true);
        // From a report the lake is framed already.
        if (from === undefined) expect(shown()?.fit).toBeNull();
      },
    );
  });

  describe('opened over a report that went in to its part of the lake', () => {
    const near = {
      kind: 'bounds' as const,
      key: 'card:report:r1',
      bounds: [
        [-72.16, 43.63],
        [-72.15, 43.64],
      ] as [[number, number], [number, number]],
    };
    const over = async (spec: ReturnType<typeof panelMapSpec>, panelSource?: string) => {
      seed();
      if (panelSource !== undefined) panelFakes.state = { panelSource };
      const drawn = openOverLake(<HazardPanel hazardId="h1" />, 'w1', undefined, spec);
      await screen.findByRole('dialog', { name: 'Open water / lead' });
      expect(drawn.at(-1)?.focus?.hazardId).toBe('h1');
      return drawn.map(({ fit }) => fit);
    };

    it.each([undefined, 'map'])(
      'keeps that frame beside a column, by a row or a pin: %s',
      async (from) => {
        for (const fit of await over(panelMapSpec('w1', { fit: near }), from))
          expect(fit).toEqual(near);
      },
    );

    it('has the lake’s over one that didn’t, and over another lake', async () => {
      const lake = { kind: 'body', bodyId: 'w1' };
      expect((await over(panelMapSpec('w1', {}))).at(-1)).toEqual(lake);
      cleanup();
      expect((await over(panelMapSpec('w2', { fit: near }))).at(-1)).toEqual(lake);
    });
  });

  it('takes a verdict, and counts it by the taxonomy’s name', async () => {
    seed();
    renderPanel();
    await userEvent.click(await screen.findByRole('button', { name: /Healing — still unsafe/ }));
    expect(fakes.mutations.get('hazardConfirmations:confirm')).toHaveBeenCalledWith({
      hazardId: 'h1',
      verdict: 'healing_unsafe',
      via: 'app_open_nearby',
    });
    await waitFor(() =>
      expect(fakes.capture).toHaveBeenCalledWith('hazard_verdict_submitted', {
        verdict: 'healing',
      }),
    );
  });

  it('closed and opened again with an answer on its way, doesn’t take another', async () => {
    seed();
    let land = () => {};
    const landed = new Promise<void>((resolve) => {
      land = resolve;
    });
    fakes.mutations.set(
      'hazardConfirmations:confirm',
      vi.fn(() => landed),
    );
    const first = renderPanel();
    await userEvent.click(await screen.findByRole('button', { name: /Healing — still unsafe/ }));
    first.unmount();
    renderPanel();
    const answer = await screen.findByRole('button', { name: /Healing — still unsafe/ });
    expect(answer).toBeDisabled();
    land();
    await waitFor(() => expect(answer).toBeEnabled());
  });

  it('asks twice before Fully healed, in ice; Esc disarms without closing the card', async () => {
    seed();
    renderPanel();
    await userEvent.click(await screen.findByRole('button', { name: /^Fully healed/ }));
    const confirm = document.querySelector('[data-slot="healed-confirm"]') as HTMLElement;
    expect(confirm).toHaveClass('border-acc', 'bg-acc-wash');
    expect(confirm.className).not.toMatch(/bad/);
    expect(fakes.mutations.get('hazardConfirmations:confirm')).not.toHaveBeenCalled();
    await userEvent.keyboard('{Escape}');
    expect(document.querySelector('[data-slot="healed-confirm"]')).toBeNull();
    expect(panelFakes.navigate).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: /^Fully healed/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(document.querySelector('[data-slot="healed-confirm"]')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: /^Fully healed/ }));
    // The second of two quick presses was meant for what was there before.
    await userEvent.click(screen.getByRole('button', { name: 'Yes, I don’t see it anymore' }));
    expect(fakes.mutations.get('hazardConfirmations:confirm')).not.toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, I don’t see it anymore' }));
    expect(fakes.mutations.get('hazardConfirmations:confirm')).toHaveBeenCalledWith(
      expect.objectContaining({ verdict: 'fully_healed' }),
    );
    await waitFor(() =>
      expect(fakes.capture).toHaveBeenCalledWith('hazard_verdict_submitted', {
        verdict: 'fully_healed',
      }),
    );
  });

  it('counts “never was” only once it lands, and says when a verdict didn’t land', async () => {
    seed();
    fakes.mutations.set(
      'hazardConfirmations:confirm',
      vi
        .fn()
        .mockRejectedValueOnce(new ConvexError('Too far away'))
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValue(null),
    );
    renderPanel();
    await userEvent.click(await screen.findByRole('button', { name: /Nothing here — never was/ }));
    // The server's reason is a toast; the line in the sheet is for one that never got there.
    await waitFor(() =>
      expect(toasts.toast).toHaveBeenLastCalledWith({ title: 'Too far away', tone: 'bad' }),
    );
    expect(screen.queryByRole('alert')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /Nothing here — never was/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Check your connection');
    expect(fakes.capture).not.toHaveBeenCalledWith('hazard_verdict_submitted', expect.anything());
    await userEvent.click(screen.getByRole('button', { name: /Nothing here — never was/ }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(fakes.capture).toHaveBeenCalledWith('hazard_verdict_submitted', {
      verdict: 'never_was',
    });
  });

  it('opens on the verdicts for ?action=confirm, and never pre-arms Fully healed', async () => {
    seed();
    renderPanel('confirm');
    const group = await screen.findByRole('group', { name: 'Seen this recently?' });
    await waitFor(() => expect(group).toHaveFocus());
    expect(document.querySelector('[data-slot="healed-confirm"]')).toBeNull();
  });

  it('takes no verdicts on a retired marker, and writes the notes that keep an old one from reading clear', async () => {
    seed({
      status: 'archived',
      freshness: 'aging',
      provisional: true,
      healingState: 'disputed',
      type: 'ridge_crossing',
      expired: true,
      promotedFeatureType: 'pressure_ridge',
      firstReportedAt: new Date(2020, 0, 5).getTime(),
      confirmCount: 0,
    });
    fakes.queries.set('hazards:listClusterMembers', [{ hazardId: 'h1' }, { hazardId: 'h7' }]);
    fakes.queries.set('hazardConfirmations:listForHazard', []);
    fakes.queries.set('profiles:publicByIds', {});
    renderPanel();
    await screen.findByRole('dialog');
    expect(screen.queryByRole('group')).toBeNull();
    for (const badge of [
      'Unconfirmed',
      'Disputed',
      'Crossing point',
      'Aged off the map',
      'Retired',
    ]) {
      expect(screen.getByText(badge)).toBeInTheDocument();
    }
    expect(screen.getByText(/season\. It isn’t on the map this winter/)).toBeInTheDocument();
    expect(screen.getByText(/2 skaters have marked this spot separately/)).toBeInTheDocument();
    expect(screen.getByText(/nobody else has confirmed it yet/)).toBeInTheDocument();
    // An archived marker fetches no weather.
    expect(panelFakes.actions.get('weather:getWeatherSinceForBody')).toBeUndefined();
  });

  it('says someone went in here, first, with the way to the report that tells it (D503)', async () => {
    fakes.queries.set('waterBodies:timeZone', 'America/New_York');
    seed({
      wentThroughAt: now - 2 * DAY,
      wentThroughReportId: 'r-told',
      originReportId: 'r-other',
    });
    renderPanel();
    expect(
      await screen.findByText(accidentPinLine(now - 2 * DAY, 'America/New_York', now)),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: ACCIDENT_READ })).toHaveAttribute(
      'href',
      '/report/r-told',
    );
  });

  it('says it with no link when the pin went up without a report, and nothing on any other pin', async () => {
    fakes.queries.set('waterBodies:timeZone', null);
    seed({ wentThroughAt: now - 2 * DAY });
    const { unmount } = renderPanel();
    expect(await screen.findByText(/^Someone went through the ice here/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: ACCIDENT_READ })).toBeNull();
    unmount();
    seed();
    renderPanel();
    await screen.findByRole('dialog', { name: 'Open water / lead' });
    expect(screen.queryByText(/went through/)).toBeNull();
  });

  it('counts the people who marked the spot, not one person’s two pins', async () => {
    const pins = [{ hazardId: 'h1' }, { hazardId: 'h7' }, { hazardId: 'h8' }];
    seed({ clusterReporterCount: 2 });
    fakes.queries.set('hazards:listClusterMembers', pins);
    const { unmount } = renderPanel();
    expect(await screen.findByText(/^2 skaters have marked this spot/)).toBeInTheDocument();
    unmount();
    seed({ clusterReporterCount: 1 });
    fakes.queries.set('hazards:listClusterMembers', pins.slice(1));
    renderPanel();
    expect(await screen.findByText(/^1 skater has marked this spot twice/)).toBeInTheDocument();
  });

  it('doesn’t name someone who marked the spot as confirming it', async () => {
    seed({ clusterReporterCount: 2, clusterConfirmCount: 2, confirmCount: 2 });
    fakes.queries.set('hazards:listClusterMembers', [
      { hazardId: 'h1', reporterName: 'Sarah Berman' },
      { hazardId: 'h7', reporterName: 'Alex R.' },
    ]);
    const says = { verdict: 'still_there', isAuthor: false, createdAt: now, via: 'manual' };
    fakes.queries.set('hazardConfirmations:listForHazard', [
      { _id: 'c1', ...says, displayName: 'Alex R.' },
      { _id: 'c2', ...says, displayName: 'Sam K.' },
    ]);
    renderPanel();
    expect(
      await screen.findByText(/marked by 2 skaters · confirmed by Sam K\./),
    ).toBeInTheDocument();
  });

  it('says when it was seen as well as when it was posted, if those are different days', async () => {
    seed({ createdAt: now });
    renderPanel();
    expect(await screen.findByText(/^Seen .+, posted .+ by Sarah Berman · /)).toBeInTheDocument();
  });

  it('says the healing note for a healing hazard', async () => {
    seed({ healingState: 'healing_unsafe', type: 'thin_ice' });
    renderPanel();
    expect(
      await screen.findByText(/Reported healing, but still called unsafe/),
    ).toBeInTheDocument();
  });

  it('says a crossing somebody called dicey is dicey, and never that it’s healing', async () => {
    seed({ healingState: 'healing_unsafe', type: 'ridge_crossing' });
    renderPanel();
    expect(
      await screen.findByText(
        'Reported dicey: the last skater who looked says this crossing has gotten worse.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Reported dicey')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/healing/i);
  });
});

describe('taking back your own hazard', () => {
  const mine = (over: Record<string, unknown> = {}) => {
    seed(over);
    fakes.queries.set('hazardWithdrawal:offer', { open: true, crossings: 0 });
    fakes.queries.set('profiles:current', { _id: 'u1', status: 'active', displayName: 'Sarah' });
  };
  const ask = async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Take this hazard back' }));
    const question = await screen.findByRole('alertdialog', {
      name: 'Remove the hazard you posted?',
    });
    expect(question).toHaveTextContent('Use this if you marked it by mistake.');
    return question;
  };
  const remove = async () => {
    // Red on the first press, gone on the second, as every delete is.
    const action = screen.getByRole('button', { name: 'Remove hazard' });
    await userEvent.click(action);
    await userEvent.click(action);
  };

  it('is offered to its author alone, in place of the verdict that did nothing for them', async () => {
    mine();
    const { unmount } = renderPanel();
    await screen.findByRole('button', { name: 'Take this hazard back' });
    expect(screen.queryByRole('button', { name: /Nothing here — never was/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Healing — still unsafe/ })).toBeInTheDocument();
    unmount();
    seed();
    renderPanel();
    await screen.findByRole('button', { name: /Nothing here — never was/ });
    expect(screen.queryByRole('button', { name: 'Take this hazard back' })).toBeNull();
  });

  it('once somebody has confirmed it there’s no button to be refused by, and it says why', async () => {
    mine();
    fakes.queries.set('hazardWithdrawal:offer', {
      open: false,
      why: 'confirmed',
      said: 'still_there',
    });
    const view = renderPanel();
    expect(
      await screen.findByText('Another skater has said it’s there, so it stays on the map.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Take this hazard back' })).toBeNull();
    // Nor is the verdict that does nothing for them back in its place.
    expect(screen.queryByRole('button', { name: /Nothing here — never was/ })).toBeNull();
    // Nothing at all until the server has said which.
    fakes.queries.delete('hazardWithdrawal:offer');
    view.rerender(panel());
    expect(screen.queryByText(/so it stays on the map/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Take this hazard back' })).toBeNull();
  });

  it('confirmed while they’re being asked, the question stays, and the no is a toast', async () => {
    mine();
    const refused = vi.fn().mockRejectedValue(new ConvexError('Another skater has reported it.'));
    fakes.mutations.set('hazardWithdrawal:withdraw', refused);
    const view = renderPanel();
    await ask();
    fakes.queries.set('hazardWithdrawal:offer', {
      open: false,
      why: 'confirmed',
      said: 'still_there',
    });
    view.rerender(panel());
    await remove();
    await waitFor(() =>
      expect(toasts.toast).toHaveBeenCalledExactlyOnceWith({
        title: 'Another skater has reported it.',
        tone: 'bad',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.getByText(/so it stays on the map/)).toBeInTheDocument();
  });

  it('asks first, then removes it, closes its page, and says nothing about the ice (D3)', async () => {
    mine();
    const withdraw = vi.fn().mockResolvedValue(null);
    fakes.mutations.set('hazardWithdrawal:withdraw', withdraw);
    renderPanel();
    await ask();
    expect(withdraw).not.toHaveBeenCalled();
    await remove();
    await waitFor(() => expect(withdraw).toHaveBeenCalledExactlyOnceWith({ hazardId: 'h1' }));
    await waitFor(() => expect(panelFakes.navigate).toHaveBeenCalled());
    expect(toasts.toast).toHaveBeenCalledExactlyOnceWith({ title: 'Your hazard is off the map.' });
  });

  it('never says the hazard isn’t found between its going and the page closing', async () => {
    mine();
    let answer = () => {};
    const withdraw = vi.fn().mockReturnValue(
      new Promise<null>((done) => {
        answer = () => done(null);
      }),
    );
    fakes.mutations.set('hazardWithdrawal:withdraw', withdraw);
    const view = renderPanel();
    await ask();
    await remove();
    await waitFor(() => expect(withdraw).toHaveBeenCalledOnce());
    // The live read has it gone before the server's answer is in.
    fakes.queries.set('hazards:get', null);
    view.rerender(panel());
    expect(screen.queryByText('Hazard not found')).toBeNull();
    answer();
    await waitFor(() => expect(panelFakes.navigate).toHaveBeenCalled());
    expect(toasts.toast).toHaveBeenCalledExactlyOnceWith({ title: 'Your hazard is off the map.' });
  });

  it('a refusal is the server’s own words in a toast, and the page stays', async () => {
    mine();
    const words = 'Another skater has reported this hazard is there, so it stays up.';
    fakes.mutations.set(
      'hazardWithdrawal:withdraw',
      vi.fn().mockRejectedValue(new ConvexError(words)),
    );
    renderPanel();
    await ask();
    await remove();
    await waitFor(() =>
      expect(toasts.toast).toHaveBeenCalledExactlyOnceWith({ title: words, tone: 'bad' }),
    );
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(panelFakes.navigate).not.toHaveBeenCalled();
  });

  it('one that never got there says so, and leaves the question up to try again', async () => {
    mine();
    fakes.mutations.set(
      'hazardWithdrawal:withdraw',
      vi.fn().mockRejectedValue(new Error('offline')),
    );
    renderPanel();
    await ask();
    await remove();
    await waitFor(() =>
      expect(toasts.toast).toHaveBeenCalledExactlyOnceWith({
        title: 'Not removed. Check your connection and try again.',
        tone: 'bad',
      }),
    );
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  });
});

describe('a hazard its author can change (D543)', () => {
  const mine = (over: Record<string, unknown> = {}) => {
    seed(over);
    fakes.queries.set('profiles:current', { _id: 'u1', status: 'active', displayName: 'Sarah' });
    fakes.queries.set('hazardReshape:offer', { open: false, why: 'answered' });
  };
  const LINE = 'Someone else has answered on this one, so its shape stays put.';

  it('says on its page how that stands, to its author and nobody else', async () => {
    mine();
    const { unmount } = renderPanel();
    expect(await screen.findByText(LINE)).toBeInTheDocument();
    unmount();
    fakes.calls = [];
    fakes.queries.set('profiles:current', { _id: 'u9', status: 'active', displayName: 'Kate' });
    renderPanel();
    await screen.findByRole('button', { name: /Nothing here — never was/ });
    expect(screen.queryByText(LINE)).toBeNull();
    expect(fakes.calls.map((c) => c.name)).not.toContain('hazardReshape:offer');
  });

  it('isn’t offered to an account on its way out', async () => {
    mine();
    fakes.queries.set('profiles:current', {
      _id: 'u1',
      status: 'active',
      deletionRequestedAt: now,
      displayName: 'Sarah',
    });
    renderPanel();
    await screen.findByRole('dialog');
    expect(screen.queryByText(LINE)).toBeNull();
  });

  it('a ridge with crossings marked on it says they go with it', async () => {
    mine({ type: 'pressure_ridge' });
    fakes.queries.set('hazardWithdrawal:offer', { open: true, crossings: 1 });
    const { unmount } = renderPanel();
    const press = async () =>
      userEvent.click(await screen.findByRole('button', { name: 'Take this hazard back' }));
    await press();
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
      'Use this if you marked it by mistake. The crossing you marked on it comes off the map with it.',
    );
    unmount();
    fakes.queries.set('hazardWithdrawal:offer', { open: true, crossings: 3 });
    renderPanel();
    await press();
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
      'The crossings you marked on it come off the map with it.',
    );
  });
});

describe('a ridge another skater marked a crossing on', () => {
  it('says why it stays, where the button would be', async () => {
    seed({ type: 'pressure_ridge' });
    fakes.queries.set('profiles:current', { _id: 'u1', status: 'active', displayName: 'Sarah' });
    fakes.queries.set('hazardWithdrawal:offer', { open: false, why: 'crossed' });
    renderPanel();
    expect(
      await screen.findByText(
        'Another skater marked where they got across it, so it stays on the map.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Take this hazard back' })).toBeNull();
  });
});

describe('a crossing another skater called dicey', () => {
  it('tells its author what was said, and never that somebody vouched for it', async () => {
    seed({ type: 'ridge_crossing', healingState: 'healing_unsafe' });
    fakes.queries.set('profiles:current', { _id: 'u1', status: 'active', displayName: 'Sarah' });
    fakes.queries.set('hazardReshape:offer', { open: false, why: 'answered' });
    fakes.queries.set('hazardWithdrawal:offer', {
      open: false,
      why: 'confirmed',
      said: 'healing_unsafe',
    });
    renderPanel();
    expect(
      await screen.findByText(
        'Another skater answered “Crossing looks dicey now” on this crossing, so it stays on the map.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Someone else has answered on this crossing, so it stays where it is.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/it’s there/)).toBeNull();
  });

  it('and the ridge it’s on says it was the crossing that was answered', async () => {
    seed({ type: 'pressure_ridge' });
    fakes.queries.set('profiles:current', { _id: 'u1', status: 'active', displayName: 'Sarah' });
    fakes.queries.set('hazardReshape:offer', { open: false, why: 'answered', onCrossing: true });
    renderPanel();
    expect(
      await screen.findByText(
        'Someone else has answered on the crossing you marked on this one, so neither can be moved now.',
      ),
    ).toBeInTheDocument();
  });
});

describe('a crossing whose ridge is off the map (D546)', () => {
  it('says so, says it’s no word on the ice, and takes no answers', async () => {
    seed({ type: 'ridge_crossing', expired: true, ridgeGone: true });
    renderPanel();
    expect(await screen.findByText('Off the map')).toBeInTheDocument();
    expect(screen.queryByText('Aged off the map')).toBeNull();
    expect(
      screen.getByText(/That doesn’t mean there’s nothing there now, or that anyone can still/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Been through here?' })).toBeNull();
  });
});

describe('HazardPanelView', () => {
  const inCard = (node: React.ReactNode) => (
    <PanelColumn>
      <InsetCard backTo="Mascoma Lake" onClose={vi.fn()} returnKey="hazard:h1" label="Hazard">
        {node}
      </InsetCard>
    </PanelColumn>
  );

  it('with no signal, says what the answer is waiting on', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const view = (confirming: 'still_there' | null) =>
      inCard(<HazardPanelView data={HAZARD_THIN} onVerdict={vi.fn()} confirming={confirming} />);
    const { rerender } = render(view(null));
    await screen.findByRole('group');
    expect(screen.queryByText(WAITING_FOR_SIGNAL)).toBeNull();
    rerender(view('still_there'));
    expect(
      screen.getByText(`You answered “Still here”. ${WAITING_FOR_SIGNAL}`),
    ).toBeInTheDocument();
    online.mockRestore();
  });

  it('draws board 2.3’s notes and asks about a crossing differently', async () => {
    render(
      inCard(
        <HazardPanelView
          data={{
            ...HAZARD_THIN,
            type: 'ridge_crossing',
            photos: [{ photoId: 'p', thumbUrl: 'https://img/h.jpg' }],
          }}
          onVerdict={vi.fn()}
          confirming="still_there"
        />,
      ),
    );
    expect(await screen.findByRole('group', { name: 'Been through here?' })).toBeInTheDocument();
    for (const note of HAZARD_THIN.notes) expect(screen.getByText(note)).toBeInTheDocument();
    for (const button of screen.getAllByRole('button', { name: /crossing|Ridge|dicey/i })) {
      expect(button).toBeDisabled();
    }
    expect(screen.getByRole('button', { name: 'Open photo' })).toBeInTheDocument();
  });

  it('says where the pin is by its landmark when the server names one', async () => {
    seed({ placeLine: 'In Mascoma North, by Shaker Bridge' });
    renderPanel();
    expect(await screen.findByText(/In Mascoma North, by Shaker Bridge/)).toBeInTheDocument();
  });

  it('says how far off the nearest landmark is when it’s too far to be by it', async () => {
    seed({ fromLandmark: { name: 'Glen Falls Brook', meters: 499, way: 'east' } });
    renderPanel();
    expect(
      await screen.findByText(/^In .+, about 1,650 ft east of Glen Falls Brook/),
    ).toBeVisible();
  });

  it('says which part of the lake it’s in when nothing with a name is near', async () => {
    seed({ subAreaName: undefined });
    fakes.queries.set('waterBodies:get', {
      available: true,
      body: {
        _id: 'w1',
        name: 'Mascoma Lake',
        // The pin is in the north of it.
        polygon: {
          type: 'Polygon',
          coordinates: [
            [
              [-72.4, 43.3],
              [-72.3, 43.3],
              [-72.3, 43.7],
              [-72.4, 43.7],
              [-72.4, 43.3],
            ],
          ],
        },
      },
    });
    renderPanel();
    expect(await screen.findByText(/^Toward the north/)).toBeVisible();
  });

  it('draws without a lake name or reporter', async () => {
    render(inCard(<HazardPanelView data={{ ...HAZARD_LEAD, bodyName: null, reporter: null }} />));
    await screen.findByRole('dialog');
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByRole('group')).toBeNull();
  });
});
