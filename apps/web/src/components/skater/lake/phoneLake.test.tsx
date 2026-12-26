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
    select({ location: fakes.location }),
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
