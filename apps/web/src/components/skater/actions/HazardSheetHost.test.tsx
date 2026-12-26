import {
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  useRouter,
} from '@tanstack/react-router';
import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../sheet/HazardSheetFrame', () => ({
  HazardSheetFrame: () => <div role="dialog" aria-label="Report a hazard" />,
}));

import { HazardSheetHost } from './HazardSheetHost';

const closed = vi.fn();

/** The lake's page, closing its act the way it does: by writing its own address over the entry. */
function Lake() {
  const { act: open } = lake.useSearch();
  const { history } = useRouter();
  return (
    <>
      <h1>Lake</h1>
      {open ? (
        <HazardSheetHost
          waterBodyId="mascoma"
          reportOpen={false}
          onClose={() => {
            closed();
            history.replace('/water');
          }}
        />
      ) : null}
    </>
  );
}
const root = createRootRoute();
const latestPage = createRoute({
  getParentRoute: () => root,
  path: '/latest',
  component: () => <h1>Latest</h1>,
});
const lake = createRoute({
  getParentRoute: () => root,
  path: '/water',
  validateSearch: (s: Record<string, unknown>): { act?: string } =>
    typeof s.act === 'string' ? { act: s.act } : {},
  component: Lake,
});

const address = () => `${window.location.pathname}${window.location.search}`;

beforeEach(() => {
  closed.mockClear();
});

// The browser's own history: what goes wrong is what's written on which of its entries.
describe('Back, on a hazard come to straight from another page', () => {
  it('closes it over its lake, and leaves the page before as it was', async () => {
    window.history.pushState(null, '', '/latest');
    const router = createRouter({
      routeTree: root.addChildren([latestPage, lake]),
      history: createBrowserHistory(),
    });
    render(<RouterProvider router={router as never} />);
    await screen.findByRole('heading', { name: 'Latest' });
    act(() => router.history.push('/water?act=hazard'));
    await screen.findByRole('dialog', { name: 'Report a hazard' });

    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(address()).toBe('/water'));
    expect(screen.getByRole('heading', { name: 'Lake' })).toBeInTheDocument();
    expect(closed).toHaveBeenCalledOnce();

    // One more is the page it was come to from, still there.
    act(() => window.history.back());
    expect(await screen.findByRole('heading', { name: 'Latest' })).toBeInTheDocument();
    expect(address()).toBe('/latest');
  });
});
