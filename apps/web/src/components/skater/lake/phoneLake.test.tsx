import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PHONE_QUERY } from '@/lib/usePhoneLayout';
import { useChromeStore } from '@/stores/chromeStore';
import { useSkaterMapStore } from '@/stores/skaterMapStore';

import { useMapCover } from '../map/mapCover';
import { convexReact, fakes, resetFakes } from '../testMocks';

const nav = vi.hoisted(() => ({ replace: vi.fn() }));
const guard = vi.hoisted(() => ({
  options: undefined as
    | undefined
    | {
        disabled?: boolean;
        shouldBlockFn: (at: {
          action: string;
          current: { pathname: string };
          next: { pathname: string };
        }) => boolean;
      },
}));

vi.mock('convex/react', () => convexReact);
vi.mock('@tanstack/react-router', () => ({
  useRouter: () => ({ history: { push: fakes.push, replace: nav.replace } }),
  useRouterState: ({ select }: { select: (s: unknown) => unknown }) =>
    select({ location: { state: {}, ...fakes.location } }),
  useBlocker: (options: typeof guard.options) => {
    guard.options = options;
  },
}));
vi.mock('@/lib/analytics', async (load) => ({
  ...(await load<typeof import('@/lib/analytics')>()),
  useAnalytics: () => ({ capture: fakes.capture }),
}));
vi.mock('../sheet/HazardSheetFrame', () => ({ HazardSheetFrame: () => <p>hazard sheet</p> }));
vi.mock('../actions/ImageryPane', () => ({ ImageryPane: () => <p>the passes</p> }));

import { HazardSheetHost } from '../actions/HazardSheetHost';
import { halfPoint, PhoneLakeDrawer } from '../phone/PhoneLakeDrawer';
import { ExplorePage } from './ExplorePage';
import { LakePage } from './LakePage';
import { LakeSidebar, LakeTabs } from './LakeSidebar';
import type { LakeTab } from './lakeSearch';
import { lakeSearchSchema } from './lakeSearch';

const wasMedia = window.matchMedia;
/** A browser these queries match in, and no other. */
const screenThat = (...matching: string[]) => {
  window.matchMedia = ((query: string) => ({
    matches: matching.includes(query),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  })) as unknown as typeof window.matchMedia;
};
beforeEach(() => {
  resetFakes();
  nav.replace = vi.fn();
  // jsdom has no Web Animations; Base UI's scroll area asks for them.
  Element.prototype.getAnimations ??= () => [];
  Element.prototype.animate ??= (() => ({
    cancel: () => {},
    finished: Promise.resolve(),
  })) as never;
  screenThat(PHONE_QUERY);
});
afterEach(() => {
  window.matchMedia = wasMedia;
  vi.restoreAllMocks();
});

const snap = () => useChromeStore.getState().phoneDrawerSnap;

describe('the drawer', () => {
  it('is half the page, or as much more as its first screen needs, and never all of it', () => {
    expect(halfPoint(800, 300)).toBe(0.5);
    expect(halfPoint(800, 480)).toBeCloseTo(0.6);
    expect(halfPoint(400, 480)).toBeLessThan(0.8);
    // Not laid out yet.
    expect(halfPoint(0, 480)).toBe(0.5);
  });

  it('takes Esc from inside it: full, half, closed', () => {
    const onClose = vi.fn();
    render(
      <PhoneLakeDrawer label="Mascoma Lake" onClose={onClose}>
        <button type="button">Add a report</button>
      </PhoneLakeDrawer>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show more of Mascoma Lake' }));
    const inside = screen.getByRole('button', { name: 'Add a report' });
    inside.focus();
    fireEvent.keyDown(inside, { key: 'Escape' });
    expect(snap()).toBe('half');
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(inside, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
    // Its own way out, not Explore.
    expect(fakes.push).not.toHaveBeenCalled();
  });

  it('tells the map what it covers, until it goes', () => {
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
    const { unmount } = render(
      <PhoneLakeDrawer label="Mascoma Lake">
        <p>the lake</p>
      </PhoneLakeDrawer>,
    );
    expect(useMapCover.getState().bottom).toBe(400);
    unmount();
    expect(useMapCover.getState().bottom).toBe(0);
  });

  it('opens to where a finger can scroll when Back lands it further down', () => {
    screenThat(PHONE_QUERY, '(pointer: coarse)');
    render(
      <PhoneLakeDrawer label="Mascoma Lake">
        <div data-sheet-scroller="" data-testid="scroller" />
      </PhoneLakeDrawer>,
    );
    const scroller = screen.getByTestId('scroller');
    scroller.scrollTop = 300;
    fireEvent.scroll(scroller);
    expect(snap()).toBe('full');
    expect(document.querySelector('[data-slot="phone-sheet-bar"]')).toHaveTextContent(
      'Mascoma Lake',
    );
    // Shut to half, it's back at its top.
    fireEvent.click(screen.getByRole('button', { name: 'Show less of Mascoma Lake' }));
    expect(scroller.scrollTop).toBe(0);
  });
});

describe('a lake still loading', () => {
  it('is the sheet the lake then fills: one that came up again would be under a second tap', () => {
    fakes.location = { pathname: '/water/mascoma', searchStr: '' };
    const page = () => <LakePage id="mascoma" search={lakeSearchSchema.parse({})} />;
    const { rerender } = render(page());
    const sheet = document.querySelector('[data-slot="phone-lake-drawer"]');
    expect(sheet).not.toBeNull();
    fakes.queries.set('waterBodies:get', {
      available: true,
      body: { _id: 'mascoma', name: 'Mascoma Lake', type: 'lakePond', states: ['NH'] },
    });
    rerender(page());
    expect(screen.getByRole('heading', { name: 'Mascoma Lake', level: 1 })).toBeInTheDocument();
    expect(document.querySelector('[data-slot="phone-lake-drawer"]')).toBe(sheet);
  });
});

describe('the next lake, in the same sheet', () => {
  const lake = (id: string, name: string) =>
    fakes.queries.set('waterBodies:get', {
      available: true,
      body: { _id: id, name, type: 'lakePond', states: ['NH'] },
    });
  const page = (id: string, tab: LakeTab = 'reports') => (
    <LakePage id={id} search={lakeSearchSchema.parse({ tab })} />
  );

  it('opens at half with its map showing, whatever height the last was left at', () => {
    fakes.location = { pathname: '/water/mascoma', searchStr: '' };
    lake('mascoma', 'Mascoma Lake');
    const { rerender } = render(page('mascoma'));
    fireEvent.click(screen.getByRole('button', { name: 'Show more of Mascoma Lake' }));
    // The same lake's next tab is the same place, and stays as tall as they made it.
    rerender(page('mascoma', 'about'));
    expect(snap()).toBe('full');
    fakes.queries.delete('waterBodies:get');
    rerender(page('sunapee'));
    expect(snap()).toBe('half');
    lake('sunapee', 'Lake Sunapee');
    rerender(page('sunapee'));
    expect(snap()).toBe('half');
    expect(screen.getByRole('heading', { name: 'Lake Sunapee', level: 1 })).toBeInTheDocument();
  });
});

describe('Back to a lake', () => {
  const at = (key: string, search = '') => {
    fakes.location = {
      pathname: '/water/mascoma',
      searchStr: search,
      state: { __TSR_key: key },
    } as typeof fakes.location;
  };
  const page = (search = '') => (
    <LakePage
      id="mascoma"
      search={lakeSearchSchema.parse(Object.fromEntries(new URLSearchParams(search)))}
    />
  );
  beforeEach(() => {
    fakes.queries.set('waterBodies:get', {
      available: true,
      body: { _id: 'mascoma', name: 'Mascoma Lake', type: 'lakePond', states: ['NH'] },
    });
  });

  it('from a report opened on it has its sheet as tall as it was left; opened afresh, at half', () => {
    at('back-lake');
    const first = render(page());
    fireEvent.click(screen.getByRole('button', { name: 'Show more of Mascoma Lake' }));
    // The report's card is another page, with a sheet of its own at half.
    first.unmount();
    act(() => useChromeStore.getState().setPhoneDrawerSnap('half'));
    // Back. Its read starts over, and the sheet is up at once.
    const lake = fakes.queries.get('waterBodies:get');
    fakes.queries.delete('waterBodies:get');
    const second = render(page());
    expect(snap()).toBe('full');
    fakes.queries.set('waterBodies:get', lake);
    second.rerender(page());
    expect(snap()).toBe('full');
    second.unmount();
    at('pressed-again');
    render(page());
    expect(snap()).toBe('half');
  });

  it('from its imagery, in the same sheet, too; and that opens at half', () => {
    at('imagery-lake');
    const { rerender } = render(page());
    fireEvent.click(screen.getByRole('button', { name: 'Show more of Mascoma Lake' }));
    at('imagery-open', '?act=imagery');
    rerender(page('act=imagery'));
    expect(snap()).toBe('half');
    at('imagery-lake');
    rerender(page());
    expect(snap()).toBe('full');
    // Closed instead, it's a page of its own in the history, and the lake is at half over its map.
    at('imagery-closed');
    rerender(page('act=imagery'));
    at('imagery-closed-lake');
    rerender(page());
    expect(snap()).toBe('half');
  });

  it('keeps its height into a bay of it and out again, and Back to the bay does too', () => {
    fakes.queries.set('subAreas:listForBody', [
      { _id: 'bay1', name: 'Mascoma North', centroid: { lat: 43.64, lng: -72.15 }, removed: false },
    ]);
    at('bays-lake');
    const first = render(page());
    fireEvent.click(screen.getByRole('button', { name: 'Show more of Mascoma Lake' }));
    at('bays-bay', '?sub=bay1');
    first.rerender(page('sub=bay1'));
    expect(screen.getByRole('button', { name: 'Show less of Mascoma North' })).toBeInTheDocument();
    expect(snap()).toBe('full');
    // The "part of" link, which is a page more.
    at('bays-lake-again');
    first.rerender(page());
    expect(screen.getByRole('button', { name: 'Show less of Mascoma Lake' })).toBeInTheDocument();
    expect(snap()).toBe('full');
    first.unmount();
    act(() => useChromeStore.getState().setPhoneDrawerSnap('half'));
    at('bays-bay', '?sub=bay1');
    render(page('sub=bay1'));
    expect(snap()).toBe('full');
  });
});

describe('a lake by the link of one that was merged into it', () => {
  it('stays as tall as it was pulled while it loaded', () => {
    fakes.location = { pathname: '/water/old', searchStr: '' };
    const page = <LakePage id="old" search={lakeSearchSchema.parse({})} />;
    const { rerender } = render(page);
    fireEvent.click(screen.getByRole('button', { name: /^Show more of/ }));
    fakes.queries.set('waterBodies:get', {
      available: true,
      body: { _id: 'survivor', name: 'Mascoma Lake', type: 'lakePond', states: ['NH'] },
    });
    rerender(<LakePage id="old" search={lakeSearchSchema.parse({})} />);
    expect(screen.getByRole('heading', { name: 'Mascoma Lake', level: 1 })).toBeInTheDocument();
    expect(snap()).toBe('full');
  });
});

describe('Explore on a phone', () => {
  it('is the bare map, whatever is in view: no list, and nothing over its foot', () => {
    fakes.location = { pathname: '/', searchStr: '' };
    act(() => useSkaterMapStore.setState({ viewportLakes: [{ name: 'Mascoma Lake' }] as never }));
    const { container } = render(<ExplorePage search={{}} />);
    expect(container).toBeEmptyDOMElement();
    expect(useMapCover.getState().bottom).toBe(0);
  });

  it('keeps the map to press while it asks for a lake', () => {
    fakes.location = { pathname: '/', searchStr: '?act=request' };
    render(<ExplorePage search={{ act: 'request' }} />);
    expect(screen.getByRole('region', { name: 'Request a lake' })).toBeInTheDocument();
    expect(document.querySelector('[data-slot="request-strip"]')).not.toBeNull();
    expect(document.querySelector('[data-slot="phone-lake-drawer"]')).toBeNull();
  });
});

describe('the lake’s imagery on a phone', () => {
  const open = (search: string) => {
    fakes.queries.set('waterBodies:get', {
      available: true,
      body: { _id: 'mascoma', name: 'Mascoma Lake', type: 'lakePond', states: ['NH'] },
    });
    fakes.location = { pathname: '/water/mascoma', searchStr: search };
    return render(
      <LakePage
        id="mascoma"
        search={lakeSearchSchema.parse(Object.fromEntries(new URLSearchParams(search)))}
      />,
    );
  };

  it('is a press from the lake', () => {
    open('?tab=reports');
    fireEvent.click(screen.getByRole('link', { name: 'Latest imagery' }));
    expect(fakes.push).toHaveBeenCalledWith(expect.stringContaining('act=imagery'));
    expect(fakes.capture).toHaveBeenCalledWith('imagery_opened', expect.anything());
  });

  it('is what the drawer holds, and goes back to the lake', () => {
    open('?act=imagery&band=vh');
    const sheet = document.querySelector<HTMLElement>('[data-slot="phone-lake-drawer"]');
    expect(within(sheet as HTMLElement).getByText('the passes')).toBeInTheDocument();
    expect(screen.queryByRole('tablist')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Back to Mascoma Lake/ }));
    expect(nav.replace).toHaveBeenLastCalledWith('/water/mascoma');
    fireEvent.click(screen.getByRole('button', { name: 'Close Latest imagery' }));
    expect(nav.replace).toHaveBeenCalledTimes(2);
    expect(fakes.push).not.toHaveBeenCalled();
  });
});

describe('the tabs', () => {
  const tabs = (tab: LakeTab, page = 'mascoma') => (
    <LakeSidebar
      label="Mascoma Lake"
      body={
        <LakeTabs page={page} tab={tab} onTabChange={() => {}}>
          <p>{tab}</p>
        </LakeTabs>
      }
    />
  );

  it('each open at their top, whatever the last one was scrolled to', () => {
    const { rerender } = render(tabs('reports'));
    const body = document.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]');
    const column = document.querySelector<HTMLElement>('[data-slot="lake-sidebar"]');
    if (!body || !column) throw new Error('no scrollers');
    // Named by the tab: the router carries a scroller's place to the next page by name.
    expect(column.dataset.scrollRestorationId).toContain('reports');
    body.scrollTop = 900;
    column.scrollTop = 900;
    rerender(tabs('about'));
    expect(body.scrollTop).toBe(0);
    expect(column.scrollTop).toBe(0);
    expect(column.dataset.scrollRestorationId).toContain('about');
    expect(body.dataset.scrollRestorationId).not.toBe(column.dataset.scrollRestorationId);
  });

  it('another lake opens at its top too, on the same tab', () => {
    const { rerender } = render(tabs('reports'));
    const body = document.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]');
    const column = document.querySelector<HTMLElement>('[data-slot="lake-sidebar"]');
    if (!body || !column) throw new Error('no scrollers');
    const first = column.dataset.scrollRestorationId;
    body.scrollTop = 900;
    column.scrollTop = 900;
    rerender(tabs('reports', 'sunapee'));
    expect([body.scrollTop, column.scrollTop]).toEqual([0, 0]);
    expect(column.dataset.scrollRestorationId).not.toBe(first);
  });

  it('hold the lake’s notices in their own scroller, above a tab row that is the sheet’s first too', () => {
    const { rerender } = render(
      <LakeSidebar
        label="Mascoma Lake"
        header={<h2>Mascoma Lake</h2>}
        body={
          <LakeTabs tab="reports" onTabChange={() => {}} notices={<p>Flood Watch</p>}>
            <p>reports</p>
          </LakeTabs>
        }
      />,
    );
    const slot = (name: string) => document.querySelector<HTMLElement>(`[data-slot="${name}"]`);
    const notices = slot('lake-sidebar-notices');
    expect(notices).toHaveTextContent('Flood Watch');
    // Not the header's: what scrolls them away is the tabs' scroller, and they come before the row.
    expect(slot('lake-sidebar-head')?.contains(notices)).toBe(false);
    expect(slot('scroll-area-viewport')?.contains(notices)).toBe(true);
    const row = slot('lake-tab-strip');
    expect(
      (notices as HTMLElement).compareDocumentPosition(row as HTMLElement) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // The phone's sheet sizes its half by these, so a late alert makes room for itself.
    expect(notices).toHaveAttribute('data-sheet-first');
    expect(row).toHaveAttribute('data-sheet-first');
    rerender(tabs('reports'));
    expect(slot('lake-sidebar-notices')).toBeNull();
  });

  it('open the next one with the row stuck where the notices were, never further back', () => {
    const { rerender } = render(tabs('reports'));
    const slot = (name: string) =>
      document.querySelector<HTMLElement>(`[data-slot="${name}"]`) as HTMLElement;
    const body = slot('scroll-area-viewport');
    const column = slot('lake-sidebar');
    const root = slot('scroll-area');
    const tabsMain = slot('lake-tabs-main');
    // A layout: the tabs start 180 px down their scroll area (the notices), which starts 240 px
    // down the column (the header). jsdom has none of its own.
    const place = (el: HTMLElement, top: number, parent: HTMLElement | null) => {
      Object.defineProperty(el, 'offsetTop', { configurable: true, value: top });
      Object.defineProperty(el, 'offsetParent', { configurable: true, value: parent });
    };
    place(tabsMain, 180, root);
    place(root, 240, column);
    place(column, 0, null);
    // Scrolled deep into a tab: the next opens with the row just stuck, in whichever box scrolls.
    body.scrollTop = 900;
    column.scrollTop = 900;
    rerender(tabs('weather'));
    expect([body.scrollTop, column.scrollTop]).toEqual([180, 420]);
    // Reading the notices still: nothing moves.
    body.scrollTop = 40;
    column.scrollTop = 100;
    rerender(tabs('about'));
    expect([body.scrollTop, column.scrollTop]).toEqual([40, 100]);
    // Another lake is at the top of everything.
    rerender(tabs('about', 'sunapee'));
    expect([body.scrollTop, column.scrollTop]).toEqual([0, 0]);
  });

  it('another lake has its header at the top too, where the header scrolls in its own box', () => {
    const under = (tab: LakeTab, page: string) => (
      <LakeSidebar
        label="Mascoma Lake"
        header={<h2>{page}</h2>}
        body={
          <LakeTabs page={page} tab={tab} onTabChange={() => {}}>
            <p>{tab}</p>
          </LakeTabs>
        }
      />
    );
    const { rerender } = render(under('reports', 'mascoma'));
    const head = document.querySelector<HTMLElement>('[data-slot="lake-sidebar-head"]');
    if (!head) throw new Error('no header');
    // Another tab of the same lake: the header is the same one, read to the same place.
    head.scrollTop = 80;
    rerender(under('about', 'mascoma'));
    expect(head.scrollTop).toBe(80);
    rerender(under('about', 'sunapee'));
    expect(head.scrollTop).toBe(0);
  });

  it('drawn outside a sidebar, still open each tab at its top', () => {
    const alone = (tab: LakeTab) => (
      <LakeTabs tab={tab} onTabChange={() => {}}>
        <p>{tab}</p>
      </LakeTabs>
    );
    const { rerender } = render(alone('reports'));
    const body = document.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]');
    if (!body) throw new Error('no scroller');
    body.scrollTop = 900;
    rerender(alone('about'));
    expect(body.scrollTop).toBe(0);
    expect(body.dataset.scrollRestorationId).toBeUndefined();
  });

  it('a sidebar with none is named too, so its place isn’t carried to a lake', () => {
    render(<LakeSidebar label="Lakes in view" body={<p>32 lakes</p>} />);
    const column = document.querySelector<HTMLElement>('[data-slot="lake-sidebar"]');
    expect(column?.dataset.scrollRestorationId).toBe('Lakes in view-lake-sidebar');
  });
});

describe('Back, over the hazard sheet', () => {
  const at = (action: string, from: string, to: string) =>
    guard.options?.shouldBlockFn({
      action,
      current: { pathname: from },
      next: { pathname: to },
    });

  it('closes the sheet and keeps the lake it was opened over', () => {
    const onClose = vi.fn();
    render(<HazardSheetHost waterBodyId="mascoma" reportOpen={false} onClose={onClose} />);
    // From the lake, the entry before is the lake: Back is already the way out.
    expect(at('BACK', '/water/mascoma', '/water/mascoma')).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
    // From a link straight to the sheet, it would take the lake too.
    expect(at('BACK', '/water/mascoma', '/latest')).toBe(true);
    // Once the browser is back on the lake's own entry, whose address closing rewrites.
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.popState(window);
    expect(onClose).toHaveBeenCalledOnce();
    // Somewhere the skater pressed to go is theirs.
    expect(at('PUSH', '/water/mascoma', '/latest')).toBe(false);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('is the report’s to answer while a report is open over it', () => {
    render(<HazardSheetHost waterBodyId="mascoma" reportOpen onClose={vi.fn()} />);
    expect(guard.options?.disabled).toBe(true);
  });
});
