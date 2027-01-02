import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConvexError } from 'convex/values';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { useSkaterMapStore } from '@/stores/skaterMapStore';
import { loadPhotosAtOnce, photosIn } from '@/test/loadedPhotos';

import { fakes, resetFakes } from '../testMocks';
import {
  convexWithActions,
  panelFakes,
  panelRouter,
  polyfillAnimate,
  resetPanelFakes,
  stubPhone,
} from './panelTestMocks';

const m = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@/components/kit/toast', async (load) => ({
  ...(await load<typeof import('@/components/kit/toast')>()),
  toast: m.toast,
}));
vi.mock('convex/react', () => convexWithActions);
vi.mock('@tanstack/react-router', () => panelRouter);
vi.mock('@/lib/analytics', async (load) => ({
  ...(await load<typeof import('@/lib/analytics')>()),
  useAnalytics: () => ({ capture: fakes.capture }),
}));

import { PANEL_LOADING_SPEC } from '../map/mapSpec';
import { BountyPanel, wantersFor } from './BountyPanel';
import { BountyPanelView, wantLine } from './BountyPanelView';
import { InsetCard, PanelColumn } from './InsetCard';
import { openOverLake } from './openOverLake';
import { BOUNTY_MINE, BOUNTY_NORTH } from './panelFixtures';
import { panelLinkState } from './panelNavigation';
import { cardFit } from './panelPhoneFit';

const now = Date.now();
const DETAIL = {
  _id: 'b1',
  status: 'open',
  rewardPoints: 20,
  createdAt: now - 3_600_000,
  expiresAt: now + 2 * 86_400_000,
  waterBody: { _id: 'w1', name: 'Mascoma Lake' },
  subArea: { _id: 's1', name: 'Mascoma North' },
  requester: { userId: 'u1', displayName: 'Rob Tremblay', username: 'rtremblay' },
  isRequester: false,
  fulfillingReports: [
    {
      _id: 'r2',
      skateEndTime: now - 86_400_000,
      author: { displayName: 'Sarah Berman', profileImageUrl: 'https://img/s.jpg' },
      authorName: 'Sarah Berman',
      authorTrustClass: null,
      isOwn: false,
    },
    {
      _id: 'r3',
      skateEndTime: now - 3_600_000,
      skateQuality: 'fair',
      author: { displayName: 'Ana Morales' },
      authorName: 'Ana Morales',
      authorTrustClass: null,
      isOwn: false,
    },
  ],
};
const OPEN = [
  { subAreaName: 'Mascoma North', requester: { displayName: 'Matt Ochs', username: 'mochs' } },
  {
    subAreaName: 'Mascoma North',
    requester: {
      displayName: 'Ana Morales',
      username: 'amorales',
      profileImageUrl: 'https://img/a.jpg',
    },
  },
  { requester: { displayName: 'Kate Donovan', username: 'kdonovan' } },
  {
    subAreaName: 'Mascoma North',
    requester: { displayName: 'Rob Tremblay', username: 'rtremblay' },
  },
];

beforeAll(polyfillAnimate);
beforeEach(() => {
  resetFakes();
  resetPanelFakes();
  useSkaterMapStore.setState({ specs: { view: null, flow: null } });
});

function seed(
  over: Record<string, unknown> = {},
  me: Record<string, unknown> | null = {
    _id: 'u9',
    status: 'active',
    username: 'placasse',
    displayName: 'Pat',
  },
) {
  fakes.queries.set('bounties:getDetail', { ...DETAIL, ...over });
  fakes.queries.set('bounties:listForBody', OPEN);
  fakes.queries.set('ratings:summaryForTarget', { helpful: 4, unhelpful: 0, mine: null });
  if (me) fakes.queries.set('profiles:current', me);
}

const renderPanel = () =>
  render(
    <PanelColumn>
      <BountyPanel bountyId="b1" />
    </PanelColumn>,
  );

describe('the ask, in people', () => {
  it('says "3 want a report" only here, and yours as yours', () => {
    const three = [{ displayName: 'A' }, { displayName: 'B' }, { displayName: 'C' }];
    expect(wantLine(three, false)).toBe('3 want a report');
    expect(wantLine([{ displayName: 'Rob Tremblay' }], false)).toBe('Rob Tremblay wants a report');
    expect(wantLine([{ displayName: 'Kate' }], true)).toBe('You want a report');
    expect(wantLine(three.slice(0, 2), true)).toBe('You and 1 other want a report');
    expect(wantLine(three, true)).toBe('You and 2 others want a report');
  });

  it('gathers the asks on the same target, and falls back to the requester', () => {
    const rob = { displayName: 'Rob Tremblay' };
    expect(wantersFor(OPEN, 'Mascoma North', rob).map((w) => w.displayName)).toEqual([
      'Matt Ochs',
      'Ana Morales',
      'Rob Tremblay',
    ]);
    expect(wantersFor(OPEN, null, rob).map((w) => w.displayName)).toEqual(['Kate Donovan']);
    expect(wantersFor(undefined, null, rob)).toEqual([rob]);
    expect(wantersFor([], 'Mascoma North', rob)).toEqual([rob]);
  });
});

describe('BountyPanel', () => {
  describe('with photos', () => {
    loadPhotosAtOnce();
    it('draws each candidate’s author by their photo, initials without one', async () => {
      seed();
      renderPanel();
      await screen.findByText(/Sarah Berman/);
      const rows = [...document.querySelectorAll('[data-slot="bounty-candidate"]')];
      expect(rows.flatMap((row) => photosIn(row))).toEqual(['https://img/s.jpg', null]);
    });
  });

  it('says when it runs out as Latest does: whole days left, never rounded up', async () => {
    seed({ expiresAt: Date.now() + 25.6 * 86_400_000, subArea: null });
    renderPanel();
    expect(await screen.findByText(/^Open · expires in 25 days/)).toBeInTheDocument();
  });

  it('loads in the frame, then says when the bounty isn’t there', async () => {
    const { unmount } = renderPanel();
    expect(await screen.findByRole('dialog', { name: 'Bounty' })).toBeInTheDocument();
    unmount();
    fakes.queries.set('bounties:getDetail', null);
    renderPanel();
    expect(await screen.findByRole('dialog', { name: 'Bounty not available' })).toBeInTheDocument();
  });

  it('keeps the lake it opened over on the map while the bounty loads, and lets go when there’s none', () => {
    const held = {
      focus: { bodyId: 'w1' },
      layers: { depth: true, putIns: true, labels: true },
      fit: { kind: 'body', bodyId: 'w1' },
    };
    const drawn = openOverLake(<BountyPanel bountyId="b1" />);
    // Never a map without the lake, however briefly: that clears its depth and draws it again.
    for (const spec of drawn) expect(spec).toMatchObject(held);
    expect(drawn.at(-1)?.id).toBe('panel-loading');
    cleanup();
    fakes.queries.set('bounties:getDetail', null);
    expect(openOverLake(<BountyPanel bountyId="b1" />).at(-1)).toEqual(PANEL_LOADING_SPEC);
  });

  it('for a bay: marks it, and leaves the map framed as it was opened over', () => {
    seed();
    panelFakes.state = { panelSource: 'water_body' };
    const over = openOverLake(<BountyPanel bountyId="b1" />).at(-1);
    expect(over?.focus).toEqual({ bodyId: 'w1', subAreaId: 's1' });
    expect(over?.fit).toEqual({ kind: 'body', bodyId: 'w1' });
    cleanup();
    // Over nothing, from a link, there's no frame to keep: the bay's own.
    useSkaterMapStore.setState({ specs: { view: null, flow: null } });
    panelFakes.state = {};
    renderPanel();
    expect(useSkaterMapStore.getState().specs.view?.fit).toEqual({
      kind: 'body',
      bodyId: 'w1',
      subAreaId: 's1',
    });
  });

  describe('for the whole lake, opened from a bay', () => {
    const from = (sub = 's1') => openOverLake(<BountyPanel bountyId="b1" />, 'w1', sub);
    beforeEach(() => {
      seed({ subArea: null });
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
      fakes.queries.delete('bounties:getDetail');
      from();
      await userEvent.click(await screen.findByRole('button', { name: /^Back/ }));
      expect(panelFakes.back).toHaveBeenCalledOnce();
      expect(panelFakes.navigate).not.toHaveBeenCalled();
    });

    it('is still an ask for the whole lake: “I want this too” asks for no bay', async () => {
      const create = vi.fn().mockResolvedValue({ bountyId: 'b9' });
      panelFakes.actions.set('bounties:create', create);
      from();
      await userEvent.click(await screen.findByRole('button', { name: /want this too/ }));
      expect(create).toHaveBeenCalledWith({ waterBodyId: 'w1' });
    });

    it('goes to the bay a bounty is for, from the lake’s own page', async () => {
      seed();
      openOverLake(<BountyPanel bountyId="b1" />);
      await userEvent.click(await screen.findByRole('button', { name: /^Back to Mascoma North/ }));
      expect(panelFakes.back).not.toHaveBeenCalled();
      expect(panelFakes.navigate).toHaveBeenCalledWith(
        expect.objectContaining({ params: { id: 'w1' }, search: { sub: 's1' }, replace: true }),
      );
    });

    it('goes to Explore when it isn’t there, as its bar says', async () => {
      fakes.queries.set('bounties:getDetail', null);
      from();
      await userEvent.click(await screen.findByRole('button', { name: /^Back to Explore/ }));
      expect(panelFakes.navigate).toHaveBeenCalledWith({ to: '/', replace: true });
    });
  });

  it('draws board 2.6: three want a report, no points, back to the bay', async () => {
    seed();
    renderPanel();
    expect(await screen.findByRole('dialog', { name: 'Mascoma North' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Back to Mascoma North/ })).toBeInTheDocument();
    expect(screen.getByText('3 want a report')).toBeInTheDocument();
    expect(screen.getByText('Rob Tremblay asked first')).toBeInTheDocument();
    expect(screen.getByText(/only a report from this bay fulfills it/)).toBeInTheDocument();
    expect(screen.queryByText(/pts|points/i)).toBeNull();
    expect(useSkaterMapStore.getState().specs.view?.focus).toEqual({
      bodyId: 'w1',
      subAreaId: 's1',
    });
    expect(fakes.capture).toHaveBeenCalledWith('bounty_viewed', { source: 'deep_link' });
    // Candidates: the thumbs show their count; only the requester gets Not helpful.
    const rows = document.querySelectorAll('[data-slot="bounty-candidate"]');
    expect(rows).toHaveLength(2);
    expect(within(rows[1] as HTMLElement).getByText('Fair')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Not helpful' })).toBeNull();
  });

  it('on a phone, frames the lake above its sheet, holding the camera until it knows where', async () => {
    const restore = stubPhone();
    try {
      seed();
      const { unmount } = renderPanel();
      await screen.findByRole('dialog', { name: 'Mascoma North' });
      const framedAs = () => useSkaterMapStore.getState().specs.view?.fit;
      expect(framedAs()).toBeNull();
      unmount();
      const bbox = { minLat: 43.6, maxLat: 43.7, minLng: -72.4, maxLng: -72.3 };
      fakes.queries.set('waterBodies:get', {
        available: true,
        body: { _id: 'w1', name: 'Mascoma Lake', bbox },
      });
      renderPanel();
      await screen.findByRole('dialog', { name: 'Mascoma North' });
      expect(framedAs()).toEqual(cardFit('bounty:b1', bbox));
    } finally {
      restore();
    }
  });

  it('marks a candidate whose readings carry the thin-ice warning', async () => {
    seed({
      fulfillingReports: [
        {
          ...DETAIL.fulfillingReports[0],
          thinIce: { underTwo: true, throughout: true, found: '1.5″' },
        },
        DETAIL.fulfillingReports[1],
      ],
    });
    renderPanel();
    await screen.findByRole('dialog', { name: 'Mascoma North' });
    const rows = document.querySelectorAll('[data-slot="bounty-candidate"]');
    expect(within(rows[0] as HTMLElement).getByText('Thin ice: 1.5″')).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).queryByText(/thin ice/i)).toBeNull();
  });

  it('names what a candidate’s author marked there that day', async () => {
    const [first, second] = DETAIL.fulfillingReports;
    seed({
      fulfillingReports: [
        { ...first, skateQuality: undefined, hazardTypes: ['wet_crack', 'open_water'] },
        second,
      ],
    });
    renderPanel();
    await screen.findByRole('dialog', { name: 'Mascoma North' });
    const marks = [...document.querySelectorAll('[data-slot="bounty-candidate"]')].map((row) =>
      [...row.querySelectorAll('[data-attr="hazard-mark"]')].map((mark) => mark.textContent),
    );
    expect(marks).toEqual([['Open water / lead', 'Wet / working crack'], []]);
  });

  it('marks a candidate where someone went through', async () => {
    seed({
      fulfillingReports: [
        { ...DETAIL.fulfillingReports[0], wentThrough: true },
        DETAIL.fulfillingReports[1],
      ],
    });
    renderPanel();
    await screen.findByRole('dialog', { name: 'Mascoma North' });
    const rows = document.querySelectorAll('[data-slot="bounty-candidate"]');
    expect(within(rows[0] as HTMLElement).getByText('Went through the ice')).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).queryByText('Went through the ice')).toBeNull();
  });

  it('opens the report sheet over the card, and asks on your behalf', async () => {
    seed();
    const create = vi
      .fn()
      .mockRejectedValueOnce(new ConvexError('There’s a fresh report already'))
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValue('b2');
    panelFakes.actions.set('bounties:create', create);
    fakes.location = { pathname: '/bounty/b1', searchStr: '' };
    panelFakes.state = panelLinkState('map');
    renderPanel();
    await userEvent.click(await screen.findByRole('button', { name: /Add a report/ }));
    // Closed, it's the step back to the card, which still knows what it was opened from.
    expect(fakes.push).toHaveBeenCalledWith('/bounty/b1?post=new&postBody=w1', {
      ...panelLinkState('map'),
      reportSheetOverPage: true,
    });

    await userEvent.click(screen.getByRole('button', { name: /I want this too/ }));
    await waitFor(() =>
      expect(m.toast).toHaveBeenLastCalledWith({
        title: 'There’s a fresh report already',
        tone: 'bad',
      }),
    );
    await userEvent.click(screen.getByRole('button', { name: /I want this too/ }));
    await waitFor(() =>
      expect(m.toast).toHaveBeenLastCalledWith({
        title: 'Not sent. Check your connection and try again.',
        tone: 'bad',
      }),
    );
    expect(screen.queryByRole('alert')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /I want this too/ }));
    expect(create).toHaveBeenLastCalledWith({ waterBodyId: 'w1', subAreaId: 's1' });
    await waitFor(() =>
      expect(fakes.capture).toHaveBeenCalledWith('bounty_posted', { scoped_to_sub_area: true }),
    );
  });

  it('doesn’t offer "I want this too" to someone who already asked', async () => {
    seed({}, { _id: 'u5', status: 'active', username: 'mochs', displayName: 'Matt' });
    renderPanel();
    await screen.findByRole('button', { name: /Add a report/ });
    expect(screen.queryByRole('button', { name: /I want this too/ })).toBeNull();
  });

  it('gives the requester the fulfilling thumbs and a cancel that asks, arms red, and acts', async () => {
    seed({ isRequester: true, subArea: null, fulfillingReports: [DETAIL.fulfillingReports[1]] });
    const cancel = vi
      .fn()
      .mockRejectedValueOnce(new ConvexError('Bounty is not open'))
      .mockResolvedValue(null);
    fakes.mutations.set('bounties:cancel', cancel);
    renderPanel();
    expect(await screen.findByText('You want a report')).toBeInTheDocument();
    // A lake-wide bounty frames the lake, no bay.
    expect(useSkaterMapStore.getState().specs.view?.focus).toEqual({ bodyId: 'w1' });
    expect(screen.getByText('A helpful thumb from you fulfills the bounty.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Helpful, 4' }));
    expect(fakes.mutations.get('ratings:rate')).toHaveBeenCalledWith(
      expect.objectContaining({ targetId: 'r3', verdict: 'helpful', bountyId: 'b1' }),
    );

    const trigger = screen.getByRole('button', { name: 'Cancel bounty' });
    expect(trigger).toHaveClass('text-bad');
    await userEvent.click(trigger);
    await screen.findByRole('alertdialog');
    const action = () =>
      within(screen.getByRole('alertdialog')).getByRole('button', { name: /Cancel bounty/ });
    await userEvent.click(action()); // arms
    expect(cancel).not.toHaveBeenCalled();
    await userEvent.click(action()); // acts
    // Refused, it says why in a toast, and the dialog stays to try again.
    await waitFor(() =>
      expect(m.toast).toHaveBeenLastCalledWith({ title: 'Bounty is not open', tone: 'bad' }),
    );
    expect(screen.queryByText('Not canceled.')).toBeNull();
    await userEvent.click(action());
    await userEvent.click(action());
    await waitFor(() => expect(cancel).toHaveBeenCalledTimes(2));
    expect(cancel).toHaveBeenCalledWith({ bountyId: 'b1' });
  });

  it('offers nothing in the foot once it’s closed', async () => {
    seed({ status: 'fulfilled', fulfillingReports: [] });
    renderPanel();
    expect(await screen.findByText(/^Fulfilled$/)).toBeInTheDocument();
    expect(document.querySelector('[data-slot="inset-card-foot"]')).toBeNull();
    expect(screen.getByText(/No reports yet/)).toBeInTheDocument();
  });
});

describe('BountyPanelView', () => {
  const inCard = (node: React.ReactNode) => (
    <PanelColumn>
      <InsetCard backTo="Mascoma Lake" onClose={vi.fn()} returnKey="bounty:b1" label="Bounty">
        {node}
      </InsetCard>
    </PanelColumn>
  );

  it('draws 2.6 and 2.7 from the fixtures', async () => {
    const { unmount } = render(inCard(<BountyPanelView data={BOUNTY_NORTH} />));
    expect(await screen.findByText('3 want a report')).toBeInTheDocument();
    expect(screen.getByText('3 open bounties')).toBeInTheDocument();
    unmount();
    render(
      inCard(<BountyPanelView data={BOUNTY_MINE} rateCandidate={() => <span>thumbs</span>} />),
    );
    expect(await screen.findByText('Any part of Mascoma Lake')).toBeInTheDocument();
    expect(screen.getByText('1 open bounty')).toBeInTheDocument();
    expect(screen.getByText('thumbs')).toBeInTheDocument();
  });
});
