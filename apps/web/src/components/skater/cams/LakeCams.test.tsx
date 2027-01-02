import { api } from '@skating/convex/api';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PHONE_QUERY } from '@/lib/usePhoneLayout';
import { useSkaterMapStore } from '@/stores/skaterMapStore';
import { BOARD_NOON } from '@/test/boardNow';
import { convexReact, fakes, resetFakes } from '../testMocks';

const check = vi.hoisted(() => vi.fn());
vi.mock('convex/react', () => ({ ...convexReact, useAction: () => check }));
vi.mock('@tanstack/react-router', () => ({
  useRouter: () => ({
    state: {},
    history: { push: fakes.push, replace: fakes.replace, location: {} },
  }),
  useRouterState: ({ select }: { select: (s: unknown) => unknown }) =>
    select({ location: { ...fakes.location, state: {} } }),
  useBlocker: () => {},
}));
vi.mock('@/lib/analytics', async (load) => ({
  ...(await load<typeof import('@/lib/analytics')>()),
  useAnalytics: () => ({ capture: fakes.capture }),
}));
vi.mock('@clerk/tanstack-react-start', () => ({
  useAuth: () => fakes.auth,
  useUser: () => ({ user: { primaryEmailAddress: { emailAddress: 'me@example.org' } } }),
}));

import { LakePage } from '../lake/LakePage';
import { lakeSearchSchema } from '../lake/lakeSearch';
import { MapFloatContext } from '../map/MapFloat';
import { activeMapHandlers } from '../map/useMapSpec';
import {
  camera,
  changed,
  DAY,
  HOUR,
  LAST,
  LINKED,
  LIVE,
  listOf,
  MANY,
  MINUTE,
  OFF,
  OLD,
  OUTLINE,
  ROAD,
  STILL,
} from './camFixtures';
import type { LakeCamView } from './useLakeCams';
import { BEAT_MS } from './useLiveStart';

const wasMedia = window.matchMedia;
const mediaIs = (...matching: string[]) => {
  window.matchMedia = ((query: string) => ({
    ...wasMedia(query),
    matches: matching.includes(query),
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as typeof window.matchMedia;
};
const onAPhone = () => mediaIs(PHONE_QUERY);

/** How much of a player's place is in view, and what lies over the middle of it. */
const sight = { ratio: 1, over: null as Element | null, tell: new Set<() => void>() };
class Sight {
  tell: () => void;
  constructor(heard: (entries: { intersectionRatio: number }[]) => void) {
    this.tell = () => heard([{ intersectionRatio: sight.ratio }]);
  }
  observe() {
    sight.tell.add(this.tell);
    setTimeout(() => sight.tell.has(this.tell) && this.tell());
  }
  disconnect() {
    sight.tell.delete(this.tell);
  }
}
const inView = (ratio: number) =>
  act(() => {
    sight.ratio = ratio;
    for (const tell of sight.tell) tell();
  });

beforeEach(() => {
  resetFakes();
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.getAnimations ??= () => [];
  Element.prototype.animate ??= (() => ({
    cancel: () => {},
    finished: Promise.resolve(),
  })) as never;
  vi.useFakeTimers({ now: BOARD_NOON });
  Object.assign(sight, { ratio: 1, over: null });
  vi.stubGlobal('IntersectionObserver', Sight);
  // The full screen's own, where that's open.
  document.elementFromPoint = () =>
    sight.over ?? [...document.querySelectorAll('[data-slot="cam-stage"] > *')].at(-1) ?? null;
  useSkaterMapStore.setState({ specs: { view: null, flow: null } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.matchMedia = wasMedia;
  useSkaterMapStore.setState({ specs: { view: null, flow: null } });
});

const serve = (cams: readonly LakeCamView[], servedAt?: number) =>
  fakes.queries.set('lakeCams:listForBody', listOf(cams, servedAt));

/** The lake's page at an address that moves as the app's would, with the map's float layer over it. */
function open(cams: readonly LakeCamView[], query = 'act=cams') {
  serve(cams);
  for (const [name, value] of Object.entries({
    'waterBodies:get': {
      available: true,
      body: {
        _id: 'mascoma',
        name: 'Mascoma Lake',
        type: 'reservoir',
        states: ['NH'],
        source: 'osm',
        dedupStatus: 'clean',
        centroid: { lat: 43.62, lng: -72.13 },
        polygon: OUTLINE,
        surfaceAreaSqM: 4.6e6,
      },
    },
    'subAreas:listForBody': [],
    'hazards:listForBody': [],
    'bodyFeatures:listForBody': [],
    'weatherAlerts:listForBody': [],
    'accessPoints:accessForBody': { putIns: [], parking: [], blockedIds: [], alerts: [] },
  }))
    fakes.queries.set(name, value);
  /** What the route was given: as the router's own, a render behind the address. */
  let matched = '';
  function Page() {
    const [float, setFloat] = useState<HTMLElement | null>(null);
    const search = lakeSearchSchema.parse(Object.fromEntries(new URLSearchParams(matched)));
    return (
      <MapFloatContext.Provider value={float}>
        <LakePage id="mascoma" search={search} />
        <div ref={setFloat} />
      </MapFloatContext.Provider>
    );
  }
  fakes.location = { pathname: '/water/mascoma', searchStr: query && `?${query}` };
  matched = fakes.location.searchStr;
  const view = render(<Page />);
  const again = () => {
    matched = fakes.location.searchStr;
    view.rerender(<Page />);
  };
  const go = (href: string) => {
    fakes.location = { pathname: '/water/mascoma', searchStr: href.replace(/^[^?]*/, '') };
    view.rerender(<Page />);
    again();
  };
  fakes.push.mockImplementation(go);
  fakes.replace.mockImplementation(go);
  again();
  return { ...view, again, go };
}

const pane = () => screen.getByRole('region', { name: 'Lake cams' });
const inPane = (name: string | RegExp) => within(pane()).getByRole('button', { name });
const press = (name: string | RegExp) => fireEvent.click(inPane(name));
const later = (ms: number) =>
  act(() => {
    vi.setSystemTime(BOARD_NOON + ms);
    vi.advanceTimersByTime(MINUTE);
  });
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
/** Long enough on a live camera for it to start. */
const beat = () => wait(BEAT_MS);
/** The form that's open. */
const question = () => document.querySelector('[data-slot="inset-card"], [data-slot="phone-card"]');
const player = () => document.querySelector('iframe');

describe('a live camera', () => {
  /** Anything on the page, its head included, that would take a browser to YouTube. */
  const reaches = () =>
    [
      ...document.querySelectorAll('iframe, script, link, img, source, video, [style*="url("]'),
    ].filter((el) => /youtube|ytimg|googlevideo|google/i.test(el.outerHTML));

  const TOWN_DOCK = camera({
    ...LIVE,
    _id: 'cam9',
    name: 'Town Dock',
    shows: { as: 'video', videoId: 'zzzzzzzzzzz', confirmedAt: BOARD_NOON },
  });

  it('starts by itself when it’s opened, and sends nothing to YouTube before the beat', () => {
    open([LIVE]);
    expect(within(pane()).queryByRole('button', { name: 'Watch live' })).toBeNull();
    // What's said of it doesn't change as it starts.
    expect(pane()).toHaveTextContent('It starts live. From North Dock Marina, on YouTube.');
    wait(BEAT_MS - 1);
    expect(reaches()).toEqual([]);
    // Nor the picture YouTube keeps for it.
    expect(within(pane()).queryByRole('img')).toBeNull();
    wait(1);
    expect(reaches()).toHaveLength(1);
    expect(pane()).toHaveTextContent('It starts live. From North Dock Marina, on YouTube.');
  });

  it('beside its player we say how it starts, and never that what’s on is live', () => {
    /** All we write, and all a screen reader hears that isn't written. */
    const said = () =>
      [
        document.body.textContent,
        ...[...document.querySelectorAll('[aria-label], [title], [alt]')].flatMap((el) =>
          ['aria-label', 'title', 'alt'].map((name) => el.getAttribute(name)),
        ),
      ]
        .join(' | ')
        .replace(/starts live/gi, '');
    open([STILL, LIVE], 'act=cams&cam=cam2');
    beat();
    expect(player()).not.toBeNull();
    expect(said()).not.toMatch(/\blive\b/i);
    press('Full screen');
    beat();
    const full = screen.getByRole('dialog');
    expect(full).toContainElement(player());
    expect(full).toHaveTextContent('It starts live.');
    fireEvent.click(within(full).getByRole('button', { name: /Choose a camera/ }));
    expect(said()).not.toMatch(/\blive\b/i);
    // Its row in the menu says *Live* again once another camera is open.
    fireEvent.click(within(full).getByRole('button', { name: 'Previous camera' }));
    expect(player()).toBeNull();
    expect(within(full).getByRole('button', { name: /^Sunset Cam.*Live$/ })).toBeInTheDocument();
  });

  it('sends nothing while no more than half of it is in view, or while it’s on its way', () => {
    sight.ratio = 0.5;
    open([LIVE]);
    expect(within(pane()).queryByRole('button', { name: 'Watch live' })).toBeNull();
    wait(MINUTE);
    expect(reaches()).toEqual([]);
    // Resting there, it's theirs to start, till it can by itself.
    expect(inPane('Watch live')).toBeInTheDocument();
    inView(0.8);
    expect(within(pane()).queryByRole('button', { name: 'Watch live' })).toBeNull();
    wait(BEAT_MS - 1);
    inView(0.3);
    wait(MINUTE);
    expect(reaches()).toEqual([]);
    inView(0.8);
    beat();
    expect(reaches()).toHaveLength(1);
    // Scrolled past, one that's playing is left alone.
    inView(0);
    wait(MINUTE);
    expect(player()).not.toBeNull();
  });

  it('starts on a press where it can’t be half in view, as on a phone on its side', () => {
    sight.ratio = 0.3;
    open([LIVE]);
    beat();
    press('Watch live');
    expect(reaches()).toHaveLength(1);
  });

  it('sends nothing from under something of ours, or from a tab nobody is looking at', () => {
    sight.over = document.body;
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    open([LIVE]);
    wait(MINUTE);
    expect(reaches()).toEqual([]);
    sight.over = null;
    hidden.mockReturnValue(true);
    fireEvent(document, new Event('visibilitychange'));
    wait(MINUTE);
    expect(reaches()).toEqual([]);
    hidden.mockReturnValue(false);
    fireEvent(document, new Event('visibilitychange'));
    beat();
    expect(reaches()).toHaveLength(1);
    hidden.mockRestore();
  });

  it('sends nothing from the lake’s page, the list, or a camera that isn’t live', () => {
    const { go } = open([STILL, LIVE, LINKED, OFF], '');
    wait(MINUTE);
    for (const query of ['', '&cam=cam1', '&cam=cam3', '&cam=cam4']) {
      go(`/water/mascoma?act=cams${query}`);
      expect(pane()).toBeInTheDocument();
      wait(MINUTE);
      expect(reaches()).toEqual([]);
    }
  });

  it('gone past with the arrows loads nothing; the one they stop on starts, alone', () => {
    const third = { ...TOWN_DOCK, _id: 'cam8' as never, name: 'Boathouse' };
    open([LIVE, TOWN_DOCK, third], 'act=cams&cam=cam2');
    wait(BEAT_MS - 100);
    press('Next camera');
    wait(BEAT_MS - 100);
    press('Next camera');
    wait(BEAT_MS - 100);
    press('Previous camera');
    expect(reaches()).toEqual([]);
    beat();
    expect(screen.getByRole('heading', { name: 'Town Dock' })).toBeInTheDocument();
    expect(document.querySelectorAll('iframe')).toHaveLength(1);
    expect(player()?.src).toContain('/embed/zzzzzzzzzzz');
  });

  it('plays from the no-cookie address without sound, telling it our site and nothing of the lake or the viewer', () => {
    open([LIVE]);
    beat();
    const src = new URL(player()?.src ?? '');
    expect(src.origin).toBe('https://www.youtube-nocookie.com');
    expect(src.pathname).toBe('/embed/abcdefghijk');
    expect(Object.fromEntries(src.searchParams)).toEqual({
      autoplay: '1',
      mute: '1',
      playsinline: '1',
      rel: '0',
    });
    expect(player()).toHaveAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    expect(player()).toHaveAccessibleName('Sunset Cam, on YouTube');
  });

  it('has nothing of ours in the player’s box', () => {
    open([LIVE, STILL], 'act=cams&cam=cam2');
    beat();
    const stage = player()?.closest('[data-slot="cam-stage"]');
    expect(stage?.querySelectorAll('*')).toHaveLength(2);
    expect(stage).toHaveTextContent(/^$/);
  });

  it('goes when it’s left, for another, for the list or with the plate, and starts again on coming back', () => {
    const { go } = open([LIVE, STILL], 'act=cams&cam=cam2');
    beat();
    press('Next camera');
    expect(player()).toBeNull();
    press('Previous camera');
    expect(player()).toBeNull();
    beat();
    expect(player()).not.toBeNull();
    press(/^1 of 2/);
    expect(player()).toBeNull();
    go('/water/mascoma?act=cams&cam=cam2');
    beat();
    expect(player()).not.toBeNull();
    press('Close lake cams');
    wait(MINUTE);
    expect(reaches()).toEqual([]);
  });

  it('starts again when its stream goes off and comes back', () => {
    const { again } = open([LIVE]);
    beat();
    serve([{ ...LIVE, shows: OFF.shows }]);
    again();
    expect(player()).toBeNull();
    serve([LIVE]);
    again();
    expect(player()).toBeNull();
    beat();
    expect(player()).not.toBeNull();
  });

  it('a new stream starts in its place, and a new answer about the same one keeps it playing', () => {
    const { again } = open([LIVE]);
    beat();
    const playing = player();
    serve([{ ...LIVE, shows: { as: 'video', videoId: 'abcdefghijk', confirmedAt: BOARD_NOON } }]);
    again();
    expect(player()).toBe(playing);
    serve([{ ...LIVE, shows: { as: 'video', videoId: 'newstream00', confirmedAt: BOARD_NOON } }]);
    again();
    expect(player()).toBeNull();
    beat();
    expect(player()?.src).toContain('/embed/newstream00');
  });

  describe('where the browser asks for less', () => {
    const asksForLess: [string, () => void][] = [
      ['motion', () => mediaIs('(prefers-reduced-motion: reduce)')],
      ['data', () => mediaIs('(prefers-reduced-data: reduce)')],
      [
        'data, by its own saver',
        () =>
          Object.defineProperty(navigator, 'connection', {
            value: Object.assign(new EventTarget(), { saveData: true }),
            configurable: true,
          }),
      ],
      [
        'nothing, but can’t say what’s in view',
        () => vi.stubGlobal('IntersectionObserver', undefined),
      ],
    ];
    afterEach(() => void Reflect.deleteProperty(navigator, 'connection'));

    it.each(asksForLess)('%s: waits for a press, each time', (_, ask) => {
      ask();
      open([LIVE, TOWN_DOCK], 'act=cams&cam=cam2');
      expect(pane()).toHaveTextContent('Live when we checked at 11:57 AM. Plays from YouTube.');
      wait(MINUTE);
      expect(reaches()).toEqual([]);
      press('Watch live');
      expect(reaches()).toHaveLength(1);
      expect(pane()).toHaveTextContent('It starts live. From North Dock Marina, on YouTube.');
      press('Next camera');
      press('Previous camera');
      wait(MINUTE);
      expect(reaches()).toEqual([]);
      expect(inPane('Watch live')).toBeInTheDocument();
    });
  });

  it('goes off the page, playing or not, once nobody has seen it live for three hours', () => {
    open([LIVE]);
    beat();
    later(3 * HOUR);
    expect(player()).toBeNull();
    expect(pane()).toHaveTextContent('This camera is off. Last seen today.');
  });
});

describe('a picture', () => {
  const age = () => document.querySelector('[data-slot="cam-age"]');

  it('always says how old it is, to a reader too', () => {
    open([STILL]);
    expect(age()).toHaveTextContent('Picture changed 11:56 AM4 min ago');
    expect(screen.getByRole('img', { name: /^The view from Shaker Landing/ })).toHaveAccessibleName(
      /4 min ago/,
    );
  });

  it('turns amber, then red, then goes, on a page nobody touches', () => {
    open([camera({ shows: changed(0) })]);
    later(6 * HOUR - 5 * MINUTE);
    expect(age()).toHaveAttribute('data-age', 'fresh');
    later(6 * HOUR);
    expect(age()).toHaveClass('text-warn');
    expect(pane()).toHaveTextContent('The camera may be off.');
    later(DAY);
    expect(age()).toHaveClass('text-bad');
    expect(pane()).toHaveTextContent('the lake may have changed');
    later(3 * DAY);
    expect(age()).toBeNull();
    expect(within(pane()).queryByRole('img')).toBeNull();
    expect(pane()).toHaveTextContent('This camera is off.');
  });

  it('that won’t load says so, in place of a broken one', () => {
    open([STILL]);
    fireEvent.error(screen.getByRole('img', { name: /^The view/ }));
    expect(pane()).toHaveTextContent('The picture didn’t load.');
    expect(age()).toBeNull();
  });
});

describe('a camera we only link to', () => {
  it('opens its owner’s site in a tab of its own, and nobody else’s', () => {
    open([LINKED]);
    const link = within(pane()).getByRole('link', { name: /^Open tradingpost\.example/ });
    expect(link).toHaveAttribute('href', 'https://tradingpost.example/cam');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link).toHaveAccessibleName(/opens in a new tab/);
    expect(pane()).toHaveTextContent(
      'You can see this one on the owner’s site. It opens in a new tab.',
    );
  });

  it('has the owner’s site beside a picture too', () => {
    open([STILL]);
    expect(within(pane()).getByRole('link')).toHaveAccessibleName(
      /shakerlanding\.example.*opens in a new tab/,
    );
  });
});

describe('a camera that’s off', () => {
  it('is still listed, marked off, and says when it was last seen', () => {
    open([STILL, OFF]);
    const row = within(pane()).getByRole('link', { name: /Town Beach/ });
    expect(row).toHaveTextContent('Off');
    fireEvent.click(row);
    expect(pane()).toHaveTextContent('This camera is off. Last seen December 28.');
    expect(pane()).not.toHaveTextContent('One view');
  });

  it('that we never look at isn’t said to come back by itself', () => {
    open([{ ...OFF, kind: 'youtube', checked: false }]);
    expect(pane()).toHaveTextContent(
      'We can’t check this one ourselves. If it’s back, let us know.',
    );
    expect(pane()).not.toHaveTextContent(/keep checking|by itself/);
  });

  it('only until its first picture can be dated is new, and nowhere called off', () => {
    const shows = { as: 'off', lastSeenAt: null, newUntil: BOARD_NOON + 60_000 } as const;
    open([STILL, { ...OFF, pin: STILL.pin, shows }]);
    const row = within(pane()).getByRole('link', { name: /Town Beach/ });
    expect(row).toHaveTextContent(/New$/);
    expect(row.querySelector('[data-off]')).toBeNull();
    fireEvent.click(row);
    press('Full screen');
    const full = screen.getByRole('dialog');
    expect(full).toHaveTextContent('New');
    expect(full).toHaveTextContent('We’ve just added this one.');
    fireEvent.click(within(full).getByRole('button', { name: /Choose a camera/ }));
    expect(within(full).getByRole('button', { name: /Town Beach.*New$/ })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/\boff\b/i);
  });
});

describe('a camera taken down while it’s open', () => {
  it('goes at once, with its player and its question, and leads to the others', () => {
    const { again } = open([STILL, LIVE], 'act=cams&cam=cam2');
    beat();
    press(/Something’s wrong/);
    serve([STILL]);
    again();
    expect(player()).toBeNull();
    expect(question()).toBeNull();
    // And the address lets go of it, so it isn't there again if the camera comes back.
    expect(fakes.location.searchStr).toBe('?act=cams&cam=cam2');
    expect(pane()).toHaveFocus();
    expect(within(pane()).getByRole('status')).toHaveTextContent(
      'We don’t show this camera any more.',
    );
    expect(pane()).not.toHaveTextContent('Sunset Cam');
    press('See the other one');
    expect(screen.getByRole('heading', { name: 'Shaker Landing' })).toBeInTheDocument();
  });

  it('that was the lake’s only one leaves nothing of it, large picture and all', () => {
    const { again } = open([STILL], 'act=cams&cam=cam1');
    press('Full screen');
    serve([]);
    again();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('img', { name: /The view/ })).toBeNull();
    expect(pane()).toHaveTextContent('We don’t show this camera any more.');
    expect(within(pane()).queryByRole('button', { name: /See the other/ })).toBeNull();
  });

  it('a link to a lake with none says so', () => {
    open([]);
    expect(pane()).toHaveTextContent('No cameras on Mascoma Lake right now.');
  });
});

describe('several', () => {
  it('are a list, each row with its name, its place and how old it is', () => {
    open([STILL, LIVE, LINKED, { ...OLD, _id: 'old' as never }, OFF]);
    expect(pane()).toHaveTextContent('5 on Mascoma Lake');
    const rows = within(pane()).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      'Shaker LandingEnfield, NH4 min ago',
      'Sunset CamEnfield, NHLive',
      'The Trading PostEnfield, NHOn the owner’s site',
      'Shaker LandingEnfield, NH1 day ago',
      'Town BeachEnfield, NHOff',
    ]);
    expect(rows[3]?.querySelector('[data-age]')).toHaveClass('text-bad');
  });

  it('a row whose picture won’t load has the lake’s drawing', () => {
    open([STILL, OFF]);
    const row = within(pane()).getAllByRole('listitem')[0] as HTMLElement;
    fireEvent.error(row.querySelector('img') as HTMLImageElement);
    expect(row.querySelector('img')).toBeNull();
    expect(row.querySelector('[data-slot="cam-drawing"]')).not.toBeNull();
  });

  it('go round by previous and next without filling the way back, and say which one it is', () => {
    open(MANY, 'act=cams&cam=cam1');
    expect(inPane(/^1 of 5/)).toBeInTheDocument();
    press('Previous camera');
    expect(fakes.replace).toHaveBeenLastCalledWith('/water/mascoma?act=cams&cam=cam4');
    expect(within(pane()).getByRole('status')).toHaveTextContent('Town Beach');
    press('Next camera');
    press('Next camera');
    expect(inPane(/^2 of 5/)).toBeInTheDocument();
    expect(fakes.push).not.toHaveBeenCalled();
    press(/^2 of 5/);
    expect(within(pane()).getAllByRole('listitem')).toHaveLength(5);
  });

  it('on one spot are those alone, with a way to the rest', () => {
    open(MANY, 'act=cams&spot=cam1,cam5');
    expect(pane()).toHaveTextContent('2 here');
    press('See all 5');
    expect(pane()).toHaveTextContent('5 on Mascoma Lake');
  });
});

describe('full screen', () => {
  const large = () => document.querySelector<HTMLElement>('[data-slot="cam-full-screen"]');
  const inLarge = (name: string | RegExp) =>
    within(large() as HTMLElement).getByRole('button', { name });
  const pressLarge = (name: string | RegExp) => fireEvent.click(inLarge(name));
  const key = (name: string, on: Element | null = large()) =>
    fireEvent.keyDown(on as Element, { key: name });
  const at = (id: string) => `?act=cams&cam=${id}`;

  it('takes every kind, from one to the next, and closes on the card of the last one seen', () => {
    open(MANY, 'act=cams&cam=cam1');
    press('Full screen');
    expect(large()).toHaveAccessibleName('Shaker Landing');
    expect(within(large() as HTMLElement).getByRole('img')).toHaveAccessibleName(/^The view/);
    pressLarge('Next camera');
    expect(large()).toHaveAccessibleName('Sunset Cam');
    expect(large()).toHaveTextContent('It starts live. From North Dock Marina, on YouTube.');
    beat();
    expect(large()).toContainElement(player());
    pressLarge('Next camera');
    expect(player()).toBeNull();
    expect(
      within(large() as HTMLElement).getByRole('link', { name: /^Open tradingpost/ }),
    ).toHaveAttribute('target', '_blank');
    pressLarge('Next camera');
    pressLarge('Next camera');
    expect(large()).toHaveAccessibleName('Town Beach');
    expect(large()).toHaveTextContent('This camera is off. Last seen December 28.');
    expect(large()).not.toHaveTextContent('One view');
    pressLarge('Close full screen');
    expect(large()).toBeNull();
    expect(fakes.location.searchStr).toBe(at('cam4'));
    expect(screen.getByRole('heading', { name: 'Town Beach' })).toBeInTheDocument();
    expect(fakes.push).not.toHaveBeenCalled();
  });

  it('opens a menu of them all in place, and a pick goes there, still full screen', () => {
    open(MANY, 'act=cams&cam=cam2');
    press('Full screen');
    beat();
    const playing = player();
    pressLarge(/^2 of 5/);
    const rows = within(large() as HTMLElement).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      'Shaker LandingEnfield, NH4 min ago',
      'Sunset CamEnfield, NHStarts live',
      'The Trading PostEnfield, NHOn the owner’s site',
      'Route 4 bridge, looking east over the narrowsEnfield, NH12 min ago',
      'Town BeachEnfield, NHOff',
    ]);
    expect(within(rows[1] as HTMLElement).getByRole('button')).toHaveFocus();
    // Beside the player, not in its box, and it plays on.
    expect(player()).toBe(playing);
    expect(player()?.closest('[data-slot="cam-stage"]')?.querySelectorAll('*')).toHaveLength(2);
    // The one that's open is only put away.
    fireEvent.click(within(rows[1] as HTMLElement).getByRole('button'));
    expect(player()).toBe(playing);
    pressLarge(/^2 of 5/);
    // The arrows take the focus along the menu.
    key('ArrowRight');
    expect(inLarge(/^The Trading Post/)).toHaveFocus();
    pressLarge(/^Town Beach/);
    expect(large()).toHaveAccessibleName('Town Beach');
    expect(within(large() as HTMLElement).queryByRole('list')).toBeNull();
    expect(inLarge(/^5 of 5/)).toHaveFocus();
    expect(fakes.location.searchStr).toBe(at('cam4'));
  });

  it('steps on the arrow keys, and Esc closes the menu first', () => {
    open(MANY, 'act=cams&cam=cam1');
    press('Full screen');
    key('ArrowRight');
    expect(large()).toHaveAccessibleName('Sunset Cam');
    key('ArrowLeft');
    key('ArrowLeft');
    expect(large()).toHaveAccessibleName('Town Beach');
    // The browser's own, by Alt: Back.
    fireEvent.keyDown(large() as Element, { key: 'ArrowLeft', altKey: true });
    key('ArrowDown');
    // Nor does one held down race through them, each counted as opened.
    fireEvent.keyDown(large() as Element, { key: 'ArrowLeft', repeat: true });
    expect(large()).toHaveAccessibleName('Town Beach');
    pressLarge(/^5 of 5/);
    key('Escape');
    expect(within(large() as HTMLElement).queryByRole('list')).toBeNull();
    expect(inLarge(/^5 of 5/)).toHaveFocus();
    key('Escape');
    expect(large()).toBeNull();
    expect(pane()).toBeInTheDocument();
  });

  it('stays through a phone turned on its side, which draws the page’s other layout', () => {
    onAPhone();
    const { go, again, unmount } = open(MANY, 'act=cams&cam=cam1');
    press('Full screen');
    pressLarge('Next camera');
    mediaIs();
    again();
    expect(large()).toHaveAccessibleName('Sunset Cam');
    // And not past the cameras themselves.
    go('/water/mascoma');
    go(`/water/mascoma${at('cam1')}`);
    expect(large()).toBeNull();
    unmount();
  });

  it('has the one player on the page, which starts again in it and out of it', () => {
    open([LIVE]);
    beat();
    press('Full screen');
    expect(player()).toBeNull();
    beat();
    expect(document.querySelectorAll('iframe')).toHaveLength(1);
    expect(large()).toContainElement(player());
    // With no others, there's no way to them.
    expect(within(large() as HTMLElement).getAllByRole('button')).toHaveLength(1);
    key('ArrowRight');
    expect(large()).toHaveAccessibleName('Sunset Cam');
    pressLarge('Close full screen');
    expect(player()).toBeNull();
    beat();
    expect(pane()).toContainElement(player());
  });

  it('gone past with the arrows loads nothing, as on the card', () => {
    open([STILL, LIVE, ROAD], 'act=cams&cam=cam1');
    press('Full screen');
    key('ArrowRight');
    wait(BEAT_MS - 1);
    key('ArrowRight');
    wait(MINUTE);
    expect(player()).toBeNull();
  });

  it('waits for a press where the browser asks for less, and one pressed already plays on into it', () => {
    mediaIs('(prefers-reduced-motion: reduce)');
    open([LIVE, STILL], 'act=cams&cam=cam2');
    press('Full screen');
    wait(MINUTE);
    expect(player()).toBeNull();
    pressLarge('Watch live');
    expect(large()).toContainElement(player());
    pressLarge('Close full screen');
    expect(pane()).toContainElement(player());
  });

  it('still says how old a picture is, whose it is, and goes on when the picture does', () => {
    open([{ ...ROAD, shows: LAST.shows }]);
    press('Full screen');
    expect(large()).toHaveTextContent('Last picture, 5:00 AM7 hours ago');
    expect(large()).toHaveTextContent('can’t show how thick');
    expect(large()).toHaveTextContent(ROAD.credit as string);
    expect(large()).toHaveTextContent('Enfield, NH · from State road cameras');
    fireEvent.error(within(large() as HTMLElement).getByRole('img'));
    expect(large()).toHaveTextContent('The picture didn’t load.');
    expect(large()).not.toHaveTextContent('5:00 AM');
    later(3 * DAY);
    expect(large()).toHaveTextContent('This camera is off.');
  });

  it.each(['wrong', 'suggest'])('goes as a form opens under it: %s', (ask) => {
    const { go } = open([STILL, LIVE], 'act=cams&cam=cam1');
    press('Full screen');
    expect(large()).not.toBeNull();
    // By the browser's own forward button: nothing under the full screen can be pressed.
    go(`/water/mascoma${at('cam1')}&ask=${ask}`);
    expect(large()).toBeNull();
    expect(question()).not.toBeNull();
    go(`/water/mascoma${at('cam1')}`);
    expect(large()).toBeNull();
    expect(pane()).toHaveTextContent(STILL.name);
  });

  it('a phone turned on its side stays on the earlier picture somebody went back to', async () => {
    vi.stubGlobal(
      'Image',
      class {
        onload = () => {};
        set src(_: string) {
          queueMicrotask(() => this.onload());
        }
      },
    );
    convexReact.useMutation(api.lakeCams.openEarlier).mockResolvedValue({
      url: 'https://files.example/nine',
      changedAt: BOARD_NOON - 3 * HOUR,
    });
    fakes.queries.set('lakeCams:listEarlier', [
      { _id: 'nine', changedAt: BOARD_NOON - 3 * HOUR, gotAt: BOARD_NOON - 3 * HOUR },
    ]);
    onAPhone();
    const { again } = open([STILL]);
    press('Earlier picture');
    await act(async () => void (await vi.advanceTimersByTimeAsync(1_000)));
    expect(pane()).toHaveTextContent('Earlier today, 9:00 AM3 hours ago');
    mediaIs();
    again();
    expect(pane()).toHaveTextContent('Earlier today, 9:00 AM3 hours ago');
    expect(within(pane()).getByRole('img', { name: /An earlier view/ })).toHaveAttribute(
      'src',
      'https://files.example/nine',
    );
    // What somebody went back to is in no address and no event.
    expect(JSON.stringify([fakes.push.mock.calls, fakes.replace.mock.calls])).not.toContain('nine');
    expect(JSON.stringify(fakes.capture.mock.calls)).not.toContain('nine');
  });

  it('is there for every camera on the card, so its arrows never move', () => {
    open(MANY, 'act=cams&cam=cam1');
    for (const _ of MANY) {
      expect(inPane('Full screen')).toBeInTheDocument();
      press('Next camera');
    }
  });
});

describe('the page around them', () => {
  const answerCount = () =>
    (fakes.mutations.get('lakeCams:countOpen') as ReturnType<typeof vi.fn>).mock.calls.length;

  it('tells the map which is open, in the lake’s own frame, and has no analytics event of its own', () => {
    fakes.capture.mockClear();
    open([STILL, LIVE], 'act=cams&cam=cam2');
    expect(useSkaterMapStore.getState().specs.flow).toMatchObject({
      focus: { bodyId: 'mascoma', camId: 'cam2' },
      fit: { kind: 'body', bodyId: 'mascoma', keep: true },
    });
    expect(JSON.stringify(fakes.capture.mock.calls)).not.toMatch(/cam/i);
  });

  it.each([
    ['a desktop', () => {}],
    ['a phone', onAPhone],
  ])(
    'on %s, keeps every press on a camera out of analytics, which has the account and the lake',
    (_, size) => {
      size();
      const heard = () =>
        [
          ...document.querySelectorAll('[data-attr^="cam"]'),
          ...(question()?.querySelectorAll('button, a, input, textarea') ?? []),
        ].filter((el) => el.closest('.ph-no-capture') === null);
      const { go } = open(MANY);
      const checks = ['cams-open', 'cams-next', 'cams-choose', 'cam-flag-send', 'cam-its-mine'];
      const seen = new Set<string>();
      const look = () => {
        for (const el of document.querySelectorAll('[data-attr]'))
          seen.add(el.getAttribute('data-attr') ?? '');
        expect(heard()).toEqual([]);
      };
      look();
      for (const cam of MANY) {
        go(`/water/mascoma?act=cams&cam=${cam._id}`);
        look();
      }
      press('Full screen');
      look();
      fireEvent.click(screen.getByRole('button', { name: 'Close full screen' }));
      press(/Something’s wrong/);
      look();
      expect(checks.filter((name) => !seen.has(name))).toEqual([]);
    },
  );

  it('moves into the plate as it opens, and closes on Esc with nothing left in the address', () => {
    const { go } = open([STILL, LIVE], 'tab=about');
    go('/water/mascoma?tab=about&act=cams&cam=cam1');
    expect(pane()).toHaveFocus();
    fireEvent.keyDown(pane(), { key: 'Escape' });
    expect(fakes.replace).toHaveBeenLastCalledWith('/water/mascoma?tab=about');
    expect(screen.queryByRole('region', { name: 'Lake cams' })).toBeNull();
  });

  it('asks what’s wrong beside the camera, which stays as it was, and isn’t counted again', async () => {
    open([LIVE]);
    beat();
    const playing = player();
    press(/Something’s wrong/);
    expect(fakes.push).toHaveBeenLastCalledWith('/water/mascoma?act=cams&cam=cam2&ask=wrong');
    // Over the lake's own sidebar, and nothing it's in is shut off with what it covers.
    expect(question()?.closest('[data-slot="lake-sidebar"]')).not.toBeNull();
    expect(question()?.closest('[inert]')).toBeNull();
    expect(player()).toBe(playing);
    fireEvent.click(screen.getAllByRole('radio')[0] as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await act(async () => {});
    expect(question()).toBeNull();
    expect(player()).toBe(playing);
    expect(answerCount()).toBe(1);
  });

  it('has one way to say anything about it, which an owner’s form is a choice in', () => {
    open([STILL]);
    expect(within(pane()).queryByRole('button', { name: /my camera/ })).toBeNull();
    inPane(/Something’s wrong/).focus();
    press(/Something’s wrong/);
    fireEvent.click(screen.getByRole('button', { name: 'It’s my camera' }));
    expect(question()).toHaveAccessibleName('Is this your camera?');
    // Full screen over the form is the first to go: each Esc closes one thing.
    press('Full screen');
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Shaker Landing' }), { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Shaker Landing' })).toBeNull();
    expect(question()).not.toBeNull();
    fireEvent.keyDown(question() as Element, { key: 'Escape' });
    expect(question()).toBeNull();
    wait(100);
    expect(inPane(/Something’s wrong/)).toHaveFocus();
    fireEvent.keyDown(pane(), { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'Lake cams' })).toBeNull();
  });

  it.each(['Cancel', /^Back to/])('the owner’s form goes back to the camera by %s', (way) => {
    open([STILL]);
    press(/Something’s wrong/);
    fireEvent.click(screen.getByRole('button', { name: 'It’s my camera' }));
    fireEvent.click(within(question() as HTMLElement).getByRole('button', { name: way }));
    expect(question()).toBeNull();
    wait(100);
    expect(inPane(/Something’s wrong/)).toHaveFocus();
    // Asked again, it starts from the choices.
    press(/Something’s wrong/);
    expect(question()).toHaveAccessibleName('What’s wrong?');
  });

  it('an address that asks whose it is still opens the owner’s form', () => {
    open([STILL], 'act=cams&cam=cam1&ask=mine');
    expect(question()).toHaveAccessibleName('Is this your camera?');
    fireEvent.click(within(question() as HTMLElement).getByRole('button', { name: 'Cancel' }));
    expect(fakes.location.searchStr).toBe('?act=cams&cam=cam1');
    wait(100);
    expect(inPane(/Something’s wrong/)).toHaveFocus();
  });

  it('on a phone is what the lake’s sheet holds, and a question takes its place, not the player’s top', () => {
    onAPhone();
    open([LIVE]);
    expect(pane().closest('[data-slot="phone-lake-drawer"]')).not.toBeNull();
    // The sheet has the one ×.
    expect(within(pane()).queryByRole('button', { name: 'Close lake cams' })).toBeNull();
    expect(screen.getAllByRole('button', { name: /^Close/ })).toHaveLength(1);
    beat();
    press(/Something’s wrong/);
    expect(player()).toBeNull();
    expect(question()).not.toBeNull();
    // The frames in which the camera that went looks for somewhere to leave the focus.
    act(() => void vi.advanceTimersByTime(100));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    act(() => void vi.advanceTimersByTime(100));
    expect(question()).toBeNull();
    // A new button, in a sheet that came back, and still the one that was pressed.
    expect(inPane(/Something’s wrong/)).toHaveFocus();
    expect(answerCount()).toBe(1);
  });

  describe('sending in another', () => {
    const form = () => screen.queryByRole('dialog', { name: /^Know a/ });
    const settle = () => act(() => void vi.advanceTimersByTime(100));

    it.each([
      ['a desk', () => {}],
      ['a phone', onAPhone],
    ])('takes the cameras’ place, and closing it gives back the one that was open: %s', (_, on) => {
      on();
      open([STILL, LIVE], 'act=cams&cam=cam2');
      press('Know another one?');
      expect(fakes.push).toHaveBeenLastCalledWith('/water/mascoma?act=cams&cam=cam2&ask=suggest');
      expect(form()).not.toBeNull();
      // Out of the way of the map, where the pin goes.
      expect(screen.queryByRole('region', { name: 'Lake cams' })).toBeNull();
      expect(useSkaterMapStore.getState().specs.flow?.id).not.toBe('cams');
      settle();
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(form()).toBeNull();
      settle();
      expect(inPane('Know another one?')).toHaveFocus();
      expect(pane()).toHaveTextContent(LIVE.name);
      expect(answerCount()).toBe(1);
    });

    it('is in one row with what’s wrong, after it', () => {
      open([STILL]);
      const foot = inPane(/Something’s wrong/).parentElement as HTMLElement;
      expect(
        within(foot)
          .getAllByRole('button')
          .map((b) => b.textContent),
      ).toEqual(['Something’s wrong', 'Know another one?']);
    });

    it('is offered under the list, and where the one in the address is gone', () => {
      const { go } = open(MANY);
      expect(inPane('Know another one?')).toBeInTheDocument();
      go('/water/mascoma?act=cams&cam=taken-down');
      press('Know another one?');
      expect(form()).not.toBeNull();
      fireEvent.keyDown(form() as Element, { key: 'Escape' });
      expect(form()).toBeNull();
      expect(pane()).toHaveTextContent('We don’t show this camera any more.');
    });

    const settled = () => act(async () => void (await vi.advanceTimersByTimeAsync(1_000)));
    const found = (over: object) => {
      check.mockResolvedValue({
        did: 'have_it',
        cameraId: 'cam2',
        waterBodyId: 'mascoma',
        otherLake: null,
        off: null,
        ...over,
      });
      fireEvent.change(screen.getByLabelText('Link to it'), {
        target: { value: 'youtube.com/watch?v=jB4Iwn2GJS4' },
      });
    };

    it('one we have is shown, with the focus moved into it', async () => {
      open([STILL, LIVE], 'act=cams&cam=cam1');
      press('Know another one?');
      found({});
      await settled();
      fireEvent.click(screen.getByRole('button', { name: 'Show me' }));
      expect(fakes.push).toHaveBeenLastCalledWith('/water/mascoma?act=cams&cam=cam2');
      settle();
      expect(pane()).toHaveTextContent(LIVE.name);
      expect(pane()).toHaveFocus();
    });

    it('one we have on another lake is shown there', async () => {
      open([STILL], 'act=cams&cam=cam1');
      press('Know another one?');
      found({ cameraId: 'cam9', waterBodyId: 'placid', otherLake: 'Lake Placid' });
      await settled();
      fireEvent.click(screen.getByRole('button', { name: 'Show me' }));
      expect(fakes.push).toHaveBeenLastCalledWith('/water/placid?act=cams&cam=cam9');
    });

    it('the mark of the camera it was opened from still opens it, and the focus goes in', () => {
      open([STILL, LIVE], 'act=cams&cam=cam2');
      press('Know another one?');
      act(() => activeMapHandlers().onOpenCams?.(['cam2']));
      expect(form()).toBeNull();
      settle();
      expect(pane()).toHaveTextContent(LIVE.name);
      expect(pane()).toHaveFocus();
      // Asked again and only closed, it's the button's once more.
      press('Know another one?');
      settle();
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      settle();
      expect(inPane('Know another one?')).toHaveFocus();
    });

    it('closed before the cameras are in, it still goes back to them', () => {
      const { again } = open([STILL], 'act=cams&ask=suggest');
      fakes.queries.set('lakeCams:listForBody', undefined);
      again();
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(fakes.location.searchStr).toBe('?act=cams');
    });

    it('counts no camera nobody has seen yet', () => {
      open([STILL], 'act=cams&ask=suggest');
      expect(form()).not.toBeNull();
      expect(answerCount()).toBe(0);
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(answerCount()).toBe(1);
    });

    it('from About on a lake with none, and closing it goes back there', () => {
      open([], 'tab=about');
      expect(screen.getByText('We don’t know of a camera on this lake.')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Know a camera here?' }));
      expect(form()).not.toBeNull();
      settle();
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(fakes.replace).toHaveBeenLastCalledWith('/water/mascoma?tab=about');
      settle();
      expect(screen.getByRole('button', { name: 'Know a camera here?' })).toHaveFocus();
    });

    it('isn’t in About where the lake has one, or for somebody whose account is going', () => {
      const { unmount } = open([STILL], 'tab=about');
      expect(screen.queryByRole('button', { name: /^Know a/ })).toBeNull();
      unmount();
      fakes.queries.set('profiles:current', {
        _id: 'me',
        role: 'member',
        deletionRequestedAt: 1,
      });
      const { go } = open([], 'tab=about');
      expect(screen.queryByRole('button', { name: /^Know a/ })).toBeNull();
      go('/water/mascoma?act=cams');
      expect(screen.queryByRole('button', { name: /^Know a/ })).toBeNull();
    });

    it('isn’t offered on a lake taken off the map, where it would be refused', () => {
      const { again, go } = open([], 'tab=about');
      const lake = fakes.queries.get('waterBodies:get') as { body: object };
      fakes.queries.set('waterBodies:get', { ...lake, body: { ...lake.body, removedAt: 1 } });
      again();
      expect(screen.queryByRole('button', { name: /^Know a/ })).toBeNull();
      go('/water/mascoma?act=cams');
      expect(screen.queryByRole('button', { name: /^Know a/ })).toBeNull();
      // Nor by its address.
      go('/water/mascoma?act=cams&ask=suggest');
      expect(form()).toBeNull();
      expect(pane()).toHaveTextContent('No cameras on Mascoma Lake right now.');
    });
  });

  it('opened again after a question, moves into the plate as it did the first time', () => {
    const { go } = open([STILL]);
    press(/Something’s wrong/);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    press('Close lake cams');
    go('/water/mascoma?act=cams');
    expect(pane()).toHaveFocus();
  });

  it('says it’s loading until the cameras are in', () => {
    const { again } = open([STILL]);
    fakes.queries.delete('lakeCams:listForBody');
    again();
    expect(pane()).toHaveTextContent('Loading the cameras');
  });
});
