import {
  createBrowserHistory,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useNavigate,
  useParams,
  useRouter,
  useRouterState,
} from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState, useSyncExternalStore } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LatestFrame } from '@/components/skater/latest/LatestFrame';
import { usePagePlace } from '@/components/skater/pageArea';
import { InsetCard, PanelColumn } from '@/components/skater/panels/InsetCard';
import { PanelDrawer } from '@/components/skater/panels/PanelDrawer';
import { polyfillAnimate, stubPhone } from '@/components/skater/panels/panelTestMocks';
import { SkaterFrame } from '@/components/skater/SkaterFrame';
import { useChromeStore } from '@/stores/chromeStore';

import { GIVE_UP_MS, keepPagePlaces, PAGE_TAKEN, SETTLED_MS } from './pageScroll';

/**
 * Through the real router, restoring scroll as the app has it do, over the app's own frame. The feed
 * is what a page streams in: it's drawn when the test says its data has come.
 */
let arrived = true;
const watchers = new Set<() => void>();
const feedArrives = (next: boolean) =>
  act(async () => {
    arrived = next;
    for (const tell of watchers) tell();
  });

function Latest() {
  const drawn = useSyncExternalStore(
    (tell) => {
      watchers.add(tell);
      return () => watchers.delete(tell);
    },
    () => arrived,
  );
  return drawn ? <div data-testid="feed" data-scroll-restoration-id="latest-feed" /> : null;
}

/** Latest's own columns, whose feed lists what `?q=` asks for. */
function Listing() {
  const q = useRouterState({ select: (s) => (s.location.search as { q?: string }).q });
  return <LatestFrame filters="Filters" aside="Wanted" feed="Posts" listing={q ? `q=${q}` : ''} />;
}

/** A report loaded at its own address, over the list its card is far down. */
function ReportAtItsAddress() {
  const navigate = useNavigate();
  const open = useRouterState({ select: (s) => 'report' in (s.location.search as object) });
  return (
    <LatestFrame
      filters="Filters"
      aside="Wanted"
      feed={<button type="button" data-panel-trigger="report:r1" />}
      report={
        open ? (
          <PanelDrawer
            label="Report"
            backTo="Latest"
            returnKey="report:r1"
            onClose={() =>
              void navigate({
                to: '/opened',
                search: {},
                replace: true,
                resetScroll: false,
              } as never)
            }
          >
            The report
          </PanelDrawer>
        ) : undefined
      }
    />
  );
}

/** Latest with reports over it, each open at `?report=`, closed by the step back it was opened by. */
function Reports() {
  const router = useRouter();
  const id = useRouterState({ select: (s) => (s.location.search as { report?: string }).report });
  return (
    <LatestFrame
      filters="Filters"
      aside="Wanted"
      feed={['r1', 'r2'].map((each) => (
        <button key={each} type="button" data-panel-trigger={`report:${each}`} />
      ))}
      report={
        id ? (
          <PanelDrawer
            key={id}
            label="Report"
            backTo="Latest"
            returnKey={`report:${id}`}
            onClose={() => router.history.back()}
          >
            {`Report ${id}`}
          </PanelDrawer>
        ) : undefined
      }
    />
  );
}

/** A report or a hazard as a card over its lake, each on its own page, its words arriving as the feed's do. */
function CardPage() {
  // Its own address, as a page of the app knows it: still this one while the next is on its way.
  const { id } = useParams({ strict: false });
  const pathname = `/card/${id}`;
  return (
    <PanelColumn>
      <InsetCard
        key={pathname}
        label="Card"
        backTo={null}
        returnKey={pathname}
        onClose={() => {}}
        foot={<textarea aria-label={`Words on ${pathname}`} />}
      >
        <Latest />
      </InsetCard>
    </PanelColumn>
  );
}

/** Latest with that report open over it, before its full map is gone to. */
function ReportInADrawer() {
  return (
    <LatestFrame
      filters="Filters"
      aside="Wanted"
      feed="Posts"
      report={
        <PanelDrawer label="Report" backTo="Latest" returnKey="/card/report" onClose={() => {}}>
          The report
        </PanelDrawer>
      }
    />
  );
}

/** A page that says which of its columns is up only once it has drawn, as Latest does on a phone. */
let showColumn = (_: string) => {};
function Columns() {
  const [column, setColumn] = useState('');
  showColumn = setColumn;
  usePagePlace(column);
  return <p>Columns</p>;
}

/** The slow page's data, held until the test lets it go. */
let letSlowIn = () => {};

function app() {
  const root = createRootRoute({
    component: function Frame() {
      const page = useRouterState({ select: (s) => s.matches.at(-1)?.pathname });
      return (
        <SkaterFrame topBar={null} page={page}>
          <Outlet />
        </SkaterFrame>
      );
    },
  });
  const page = (path: string, component: () => React.ReactNode, loader?: () => Promise<void>) =>
    createRoute({ getParentRoute: () => root, path, component, loader });
  const router = createRouter({
    routeTree: root.addChildren([
      page('/latest', Latest),
      page('/about', () => <p>About</p>),
      page('/listing', Listing),
      page('/opened', ReportAtItsAddress),
      page('/reports', Reports),
      page('/columns', Columns),
      page('/card/$id', CardPage),
      page('/over', ReportInADrawer),
      // A card on its own address, with the page it was opened from drawn again behind it.
      page('/report', () => (
        <section>
          <Latest />
        </section>
      )),
      page(
        '/slow',
        () => <p>Slow</p>,
        () =>
          new Promise<void>((done) => {
            letSlowIn = done;
          }),
      ),
    ]),
    history: createMemoryHistory({ initialEntries: ['/latest'] }),
    scrollRestoration: true,
    defaultPendingMs: 60_000,
  });
  const stop = keepPagePlaces(router);
  return { router, stop };
}

let current: ReturnType<typeof app>;
const main = () => document.querySelector('main') as HTMLElement;
const feed = () => document.querySelector<HTMLElement>('[data-testid="feed"]');

/** The skater scrolls: the browser says so, which is how the router knows. */
function scroll(el: HTMLElement | null, top: number) {
  if (el === null) throw new Error('nothing to scroll');
  el.dispatchEvent(new Event('wheel', { bubbles: true }));
  el.scrollTop = top;
  el.dispatchEvent(new Event('scroll'));
}
const go = async (href: string) => {
  await act(async () => current.router.history.push(href));
  await waitFor(() => expect(current.router.state.status).toBe('idle'));
};
const step = async (by: number) => {
  await act(async () => current.router.history.go(by));
  await waitFor(() => expect(current.router.state.status).toBe('idle'));
};

beforeEach(async () => {
  arrived = true;
  sessionStorage.clear();
  vi.stubGlobal('scrollTo', vi.fn());
  Element.prototype.scrollIntoView = () => {};
  current = app();
  render(<RouterProvider router={current.router as never} />);
  await waitFor(() => expect(feed()).not.toBeNull());
});
afterEach(() => {
  current.stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a page’s place', () => {
  it('starts at the top when it’s opened, and is where it was on Back and Forward', async () => {
    scroll(main(), 118);
    await go('/about');
    expect(main().scrollTop).toBe(0);
    scroll(main(), 300);
    await step(-1);
    expect(main().scrollTop).toBe(118);
    await step(1);
    expect(main().scrollTop).toBe(300);
  });

  it('is kept by an overlay’s entry, a search param, and the way back from each', async () => {
    scroll(main(), 118);
    scroll(feed(), 700);
    const holds = () => expect([main().scrollTop, feed()?.scrollTop]).toEqual([118, 700]);
    await act(async () =>
      current.router.history.push('/latest', { overlayEntry: 'chrome' } as never),
    );
    holds();
    await step(-1);
    holds();
    await go('/latest?report=r1');
    holds();
    await go('/latest?report=r1&post=new');
    holds();
    await step(-2);
    holds();
  });

  it('is the list’s own: a search starts at its top, and Back finds the last list where it was', async () => {
    await go('/listing');
    scroll(main(), 700);
    // Something else in the address lists the same posts, and moves nothing.
    await go('/listing?report=r1');
    expect(main().scrollTop).toBe(700);
    await go('/listing?q=ice');
    expect(main().scrollTop).toBe(0);
    scroll(main(), 250);
    await go('/listing?q=snow');
    expect(main().scrollTop).toBe(0);
    await step(-1);
    expect(main().scrollTop).toBe(250);
    await step(-1);
    expect(main().scrollTop).toBe(700);
  });

  it('is the column’s own, found on Back even by one that comes up with nothing new drawn', async () => {
    await go('/columns');
    await act(async () => showColumn('wanted'));
    scroll(main(), 300);
    await go('/about');
    await step(-1);
    expect(main().scrollTop).toBe(0);
    await act(async () => showColumn('wanted'));
    await waitFor(() => expect(main().scrollTop).toBe(300));
  });

  describe('in a report over Latest', () => {
    const body = () => document.querySelector<HTMLElement>('[data-slot="panel-drawer-body"]');
    /** As Latest opens one: the page under it stays where it is. */
    const openReport = async (id: string, options: object = {}) => {
      await act(async () =>
        current.router.navigate({
          to: '/reports',
          search: { report: id },
          resetScroll: false,
          ...options,
        } as never),
      );
      await screen.findByText(`Report ${id}`);
    };
    /** Open, scroll, close, and it slides away; then open `next`, which starts at its top. */
    const readThenOpen = async (next: string) => {
      await go('/reports');
      await openReport('r1');
      scroll(body(), 480);
      let gone = () => {};
      const finished = new Promise<void>((done) => {
        gone = done;
      });
      Element.prototype.getAnimations = () => [
        { finished, pending: false, playState: 'running' } as never,
      ];
      fireEvent.click(screen.getByRole('button', { name: 'Back to Latest' }));
      await waitFor(() => expect(current.router.state.location.search).toEqual({}));
      await waitFor(() => expect(current.router.state.status).toBe('idle'));
      expect(body()).not.toBeNull();
      Element.prototype.getAnimations = () => [];
      await act(async () => gone());
      await waitFor(() => expect(body()).toBeNull());
      await openReport(next);
      expect(body()?.scrollTop).toBe(0);
    };
    const had = Element.prototype.getAnimations;
    afterEach(() => {
      Element.prototype.getAnimations = had;
    });

    it.each([
      ['another’s', 'r2'],
      ['the same one’s, as it was last read', 'r1'],
    ])('is never %s: Back finds the one that was left at its top', async (_, next) => {
      await readThenOpen(next);
      await go('/about');
      await step(-1);
      await screen.findByText(`Report ${next}`);
      expect(body()?.scrollTop).toBe(0);
    });

    it('is each opening’s own, for one report opened twice', async () => {
      await go('/reports');
      await openReport('r1');
      const first = body()?.dataset.scrollRestorationId;
      fireEvent.click(screen.getByRole('button', { name: 'Back to Latest' }));
      await waitFor(() => expect(body()).toBeNull());
      await openReport('r1');
      expect(body()?.dataset.scrollRestorationId).not.toBe(first);
    });

    it('is where this one was left, on Back', async () => {
      await readThenOpen('r2');
      scroll(body(), 200);
      await go('/about');
      await step(-1);
      await screen.findByText('Report r2');
      await waitFor(() => expect(body()?.scrollTop).toBe(200));
    });

    it('is kept when its entry was replaced, or another made, while it was open', async () => {
      await readThenOpen('r2');
      await openReport('r2', { replace: true });
      await openReport('r2', { state: { overlayEntry: 'chrome' } });
      scroll(body(), 200);
      await go('/about');
      await step(-1);
      await screen.findByText('Report r2');
      await waitFor(() => expect(body()?.scrollTop).toBe(200));
    });
  });

  describe.each([
    ['beside its lake', false],
    ['over its lake on a phone', true],
  ])('in a card %s', (_, phone) => {
    const body = () => document.querySelector<HTMLElement>('[data-slot="inset-card-body"]');
    const snap = () => useChromeStore.getState().phoneDrawerSnap;
    const raise = (to: 'half' | 'full') =>
      act(async () => useChromeStore.getState().setPhoneDrawerSnap(to));
    const openCard = async (id: string) => {
      await go(`/card/${id}`);
      await screen.findByRole('textbox', { name: `Words on /card/${id}` });
    };
    let restore = () => {};
    beforeEach(() => {
      polyfillAnimate();
      if (phone) restore = stubPhone();
      useChromeStore.setState({ phoneDrawerSnap: 'half' });
    });
    afterEach(() => restore());

    it('is where it was read to, and as high, on Back from a hazard pressed in it', async () => {
      await openCard('report');
      await raise('full');
      scroll(body(), 640);
      // The hazard's is its own: at its top, and at half.
      await openCard('hazard');
      expect([body()?.scrollTop, snap()]).toEqual([0, phone ? 'half' : 'full']);
      // What it says comes a beat after the card does.
      arrived = false;
      await step(-1);
      await screen.findByRole('textbox', { name: 'Words on /card/report' });
      expect(snap()).toBe('full');
      if (body()) (body() as HTMLElement).scrollTop = 0;
      await feedArrives(true);
      await waitFor(() => expect(body()?.scrollTop).toBe(640));
      // And Forward finds the hazard as it was.
      await step(1);
      await screen.findByRole('textbox', { name: 'Words on /card/hazard' });
      expect([body()?.scrollTop, snap()]).toEqual([0, phone ? 'half' : 'full']);
    });

    it('is so on the first Back to a report that was open over Latest before it was on its map', async () => {
      await go('/over');
      scroll(document.querySelector('[data-slot="panel-drawer-body"]'), 300);
      await openCard('report');
      // On its map it's opened anew: the drawer's place is the drawer's.
      expect([body()?.scrollTop, snap()]).toEqual([0, 'half']);
      await raise('full');
      scroll(body(), 640);
      await openCard('hazard');
      await step(-1);
      await screen.findByRole('textbox', { name: 'Words on /card/report' });
      expect(snap()).toBe('full');
      await waitFor(() => expect(body()?.scrollTop).toBe(640));
      await step(-1);
      await waitFor(() =>
        expect(document.querySelector('[data-slot="panel-drawer-body"]')?.scrollTop).toBe(300),
      );
    });

    it('is its top, at half, when it’s opened again', async () => {
      await openCard('report');
      await raise('full');
      scroll(body(), 640);
      await openCard('hazard');
      await openCard('report');
      expect([body()?.scrollTop, snap()]).toEqual([0, phone ? 'half' : 'full']);
    });

    it('is at half, at its top, if it was lowered once it had been come back to', async () => {
      await openCard('report');
      await raise('full');
      scroll(body(), 640);
      await openCard('hazard');
      await step(-1);
      await screen.findByRole('textbox', { name: 'Words on /card/report' });
      await waitFor(() => expect([body()?.scrollTop, snap()]).toEqual([640, 'full']));
      fireEvent.pointerDown(document.body);
      await raise('half');
      // A finger can't scroll it there, so what it lowers is back at its top.
      const left = phone ? 0 : 640;
      expect(body()?.scrollTop).toBe(left);
      await openCard('hazard');
      await step(-1);
      await screen.findByRole('textbox', { name: 'Words on /card/report' });
      await waitFor(() => expect([body()?.scrollTop, snap()]).toEqual([left, 'half']));
    });

    it('is at half if that’s where it was left', async () => {
      await openCard('report');
      await raise('full');
      await raise('half');
      await openCard('hazard');
      await raise('full');
      await step(-1);
      await screen.findByRole('textbox', { name: 'Words on /card/report' });
      expect(snap()).toBe(phone ? 'half' : 'full');
    });
  });

  describe('once a report closes', () => {
    const CARD = 706;
    /** Something more drawn: what has the page put back where it was. */
    const more = document.createElement('i');
    /** The card is this far down the page, and jsdom lays nothing out. */
    const layOut = () => {
      const card = () => document.querySelector('[data-panel-trigger]') as HTMLElement;
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: Element,
      ) {
        const top = this === card() ? 1000 - main().scrollTop : 0;
        return new DOMRect(0, top, 600, this === card() ? 100 : 600);
      });
      Element.prototype.scrollIntoView = () => {
        main().scrollTop = CARD;
      };
      return card;
    };
    afterEach(() => {
      more.remove();
      vi.restoreAllMocks();
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    });

    it('is the card’s, when the page was loaded at the report’s address', async () => {
      await go('/opened?report=r1');
      const card = layOut();
      await screen.findByText('The report');
      fireEvent.click(screen.getByRole('button', { name: 'Back to Latest' }));
      await waitFor(() => expect(card()).toHaveFocus());
      await waitFor(() => expect(screen.queryByText('The report')).toBeNull());
      await feedArrives(true);
      await act(async () => {
        document.body.append(more);
      });
      expect(main().scrollTop).toBe(CARD);
    });

    it('is still the one it was left at, for a page that hasn’t filled', async () => {
      await go('/listing');
      scroll(main(), 900);
      await go('/about');
      await step(-1);
      // Cut by a page too short for it as yet, when the focus goes looking for its row.
      main().scrollTop = 200;
      main().dispatchEvent(new CustomEvent(PAGE_TAKEN));
      main().scrollTop = CARD;
      await act(async () => {
        document.body.append(more);
      });
      await waitFor(() => expect(main().scrollTop).toBe(900));
    });
  });

  it('stays put while the next page is still loading', async () => {
    scroll(main(), 118);
    await act(async () => current.router.history.push('/slow'));
    expect(current.router.state.location.pathname).toBe('/slow');
    expect(main().scrollTop).toBe(118);
    await act(async () => letSlowIn());
    await waitFor(() => expect(document.body).toHaveTextContent('Slow'));
    expect(main().scrollTop).toBe(0);
  });

  it('is found again when what it scrolls arrives after the page has drawn', async () => {
    scroll(feed(), 700);
    await go('/about');
    arrived = false;
    await step(-1);
    expect(feed()).toBeNull();
    await feedArrives(true);
    await waitFor(() => expect(feed()?.scrollTop).toBe(700));
  });

  it('is kept behind a card opened from it, which draws the page again', async () => {
    scroll(feed(), 700);
    arrived = false;
    await go('/report');
    expect(feed()).toBeNull();
    await feedArrives(true);
    await waitFor(() => expect(feed()?.scrollTop).toBe(700));
  });

  it('isn’t lost by leaving before the page has filled', async () => {
    scroll(feed(), 700);
    await go('/about');
    arrived = false;
    await step(-1);
    await step(1);
    await step(-1);
    await feedArrives(true);
    await waitFor(() => expect(feed()?.scrollTop).toBe(700));
  });

  it('is the skater’s once they move it, however much is still to come', async () => {
    scroll(main(), 118);
    await go('/about');
    await step(-1);
    scroll(main(), 40);
    await feedArrives(false);
    await feedArrives(true);
    expect(main().scrollTop).toBe(40);
  });

  it.each([
    ['once nothing new has been drawn for a while', SETTLED_MS],
    ['after long enough, though the page never settles', GIVE_UP_MS],
  ])('is let go %s', async (_, ms) => {
    scroll(main(), 118);
    await go('/about');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await act(async () => current.router.history.back());
    await act(async () => {});
    expect(main().scrollTop).toBe(118);
    for (let t = 0; t < ms; t += SETTLED_MS / 2) {
      if (ms === GIVE_UP_MS) await feedArrives(!arrived);
      await act(async () => vi.advanceTimersByTime(SETTLED_MS / 2));
    }
    main().scrollTop = 0;
    await feedArrives(!arrived);
    expect(main().scrollTop).toBe(0);
  });
});

/**
 * On a real browser history, where a press on `<a href="#…">` makes the entry itself: no key of the
 * router's, so each visit to it is one never seen before.
 */
describe('a link to a page’s own section', () => {
  const SECTION = 900;

  async function open(onStage: boolean) {
    window.history.replaceState(null, '', '/notice');
    const root = createRootRoute({ component: Outlet });
    const notice = createRoute({
      getParentRoute: () => root,
      path: '/notice',
      component: () => (
        <div data-slot={onStage ? 'signed-out-stage' : undefined}>
          <div data-testid="column" data-scroll-restoration-id="page:/notice">
            <a href="#kept">What we keep</a>
            <h2 id="kept">Kept</h2>
          </div>
        </div>
      ),
    });
    const router = createRouter({
      routeTree: root.addChildren([notice]),
      history: createBrowserHistory(),
      scrollRestoration: true,
    });
    const stop = keepPagePlaces(router);
    const view = render(<RouterProvider router={router as never} />);
    await waitFor(() => expect(view.queryByTestId('column')).not.toBeNull());
    const column = view.getByTestId('column');
    // jsdom lays nothing out: a section is this far down.
    Element.prototype.scrollIntoView = () => {
      column.scrollTop = SECTION;
    };
    const arrive = async (move: () => void, hash: string) => {
      await act(async () => {
        const moved = new Promise((done) =>
          window.addEventListener('popstate', done, { once: true }),
        );
        move();
        await moved;
      });
      await waitFor(() => expect(router.state.resolvedLocation?.hash).toBe(hash));
      await waitFor(() => expect(router.state.status).toBe('idle'));
    };
    return {
      column,
      arrive,
      close: () => {
        stop();
        view.unmount();
        router.history.destroy();
        window.history.replaceState(null, '', '/');
        Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
      },
    };
  }

  it.each([
    ['on the stage, lands on the section again', true, SECTION],
    ['on the app’s own pages, stays where Back left it, as it always has', false, 120],
  ])('pressed, then Back, then Forward: %s', async (_, onStage, there) => {
    const { column, arrive, close } = await open(onStage);
    scroll(column, 120);
    await arrive(() => {
      window.location.hash = '#kept';
    }, 'kept');
    scroll(column, SECTION);
    await arrive(() => window.history.back(), '');
    expect(column.scrollTop).toBe(120);
    await arrive(() => window.history.forward(), 'kept');
    expect(column.scrollTop).toBe(there);
    close();
  });
});
