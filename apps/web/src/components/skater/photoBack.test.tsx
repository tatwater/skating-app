import {
  createBrowserHistory,
  createRootRoute,
  createRouter,
  type RouterHistory,
  RouterProvider,
  useRouterState,
} from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { hearBackFirst } from '@/lib/backStack';
import { BackToCloseProvider, backStackOf } from '@/lib/useBackToClose';
import { AccessPhotoStrip } from './lake/access/AccessViews';
import { CardPhotos } from './panels/CardPhotos';
import { polyfillAnimate } from './panels/panelTestMocks';

/**
 * A lake with a launch's photos, and a report's card with photos of its own over it, which on a
 * laptop leaves the lake where it was. Back closes a photo there too, off a phone; this walks in and
 * out of each with the browser's own history (jsdom's), a Back at every step.
 */
let history: RouterHistory;

const photo = (id: string) => ({
  url: `https://x/${id}.jpg`,
  thumbUrl: `https://x/${id}-t.jpg`,
  canRemove: false,
});

function Page() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  if (!path.startsWith('/water') && !path.startsWith('/report')) return <p>Before</p>;
  return (
    <>
      <AccessPhotoStrip
        name="Boat Launch"
        photos={[
          { id: 'l1', ...photo('l1') },
          { id: 'l2', ...photo('l2') },
        ]}
        uploading={false}
        error={null}
        onAdd={null}
        onRemove={null}
      />
      {/* A second launch's, looking on: a lake has a strip for each. */}
      <AccessPhotoStrip
        name="Shakoma Beach"
        photos={[{ id: 's1', ...photo('s1') }]}
        uploading={false}
        error={null}
        onAdd={null}
        onRemove={null}
      />
      {path.startsWith('/report') && (
        <article aria-label="Report">
          <CardPhotos
            photos={[
              { photoId: 'r1', ...photo('r1') },
              { photoId: 'r2', ...photo('r2') },
            ]}
            by="Pat Lacasse"
          />
        </article>
      )}
    </>
  );
}

const depth = () => (window.history.state as { __TSR_index: number }).__TSR_index;
const held = () => (window.history.state as { overlayEntry?: boolean }).overlayEntry === true;
/** The person's own: past the app's `history`. */
const back = () => act(async () => History.prototype.back.call(window.history));
const landed = () => act(async () => new Promise((r) => setTimeout(r, 60)));

beforeAll(polyfillAnimate);
beforeEach(() => {
  window.history.replaceState(null, '', '/before');
  hearBackFirst();
  history = createBrowserHistory();
});
afterEach(() => history.destroy());

/** Opens the photo; it stays open, holding one entry over the page. Back puts it, alone, away. */
async function inAndOut(thumb: () => HTMLElement, path: string) {
  const under = depth();
  const button = thumb();
  const steps = vi.spyOn(History.prototype, 'go');
  fireEvent.click(button);
  await landed();
  // Nothing asked to step off the entry it had just taken (jsdom would swallow the step itself).
  expect(steps).not.toHaveBeenCalled();
  steps.mockRestore();
  expect(screen.getByRole('dialog', { name: /^Photo/ })).toBeInTheDocument();
  expect([depth(), held()]).toEqual([under, true]);
  await back();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect([window.location.pathname, depth(), held()]).toEqual([path, under, false]);
  expect(button).toHaveFocus();

  // Closed by its own button, it leaves nothing for a later Back to land on.
  fireEvent.click(button);
  fireEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name: 'Close photo' }),
  );
  await waitFor(() => expect([depth(), held()]).toEqual([under, false]));
}

it('opens and closes the lake’s photos and the card’s over them, one Back each', async () => {
  const component = () => (
    <BackToCloseProvider overlays={false}>
      <Page />
    </BackToCloseProvider>
  );
  const router = createRouter({ routeTree: createRootRoute({ component }), history });
  render(<RouterProvider router={router as never} />);
  await screen.findByText('Before');
  await act(async () => history.push('/water/mascoma'));

  const launch = () => screen.getByRole('button', { name: 'Open photo 2 of 2: Boat Launch' });
  const beach = () => screen.getByRole('button', { name: 'Open photo: Shakoma Beach' });
  const cards = () =>
    within(screen.getByRole('article', { name: 'Report' })).getByRole('button', {
      name: 'Open photo 1 of 2',
    });
  await waitFor(launch);
  await inAndOut(launch, '/water/mascoma');
  await inAndOut(beach, '/water/mascoma');

  await act(async () => history.push('/report/r1'));
  await waitFor(cards);
  await inAndOut(cards, '/report/r1');
  // The lake's own, with the card still up.
  await inAndOut(launch, '/report/r1');
  await inAndOut(cards, '/report/r1');

  // Out the way we came: the card, then the lake, a press each.
  await back();
  await waitFor(() => expect(screen.queryByRole('article')).toBeNull());
  expect(window.location.pathname).toBe('/water/mascoma');
  await inAndOut(launch, '/water/mascoma');
  await back();
  await screen.findByText('Before');
  expect(window.location.pathname).toBe('/before');
  backStackOf(router as never).destroy();
});
