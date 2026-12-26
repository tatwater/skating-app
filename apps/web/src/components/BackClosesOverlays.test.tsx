import {
  createBrowserHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const width = vi.hoisted(() => ({ phone: false, touch: false }));
vi.mock('../lib/usePhoneLayout', () => ({ useIsPhone: () => width.phone }));
vi.mock('../lib/useCoarsePointer', () => ({ useCoarsePointer: () => width.touch }));

import { backStackOf } from '../lib/useBackToClose';
import { BackClosesOverlays } from './BackClosesOverlays';
import { Dialog, DialogContent, DialogTitle } from './kit/dialog';

const held = () => (window.history.state as { overlayEntry?: boolean }).overlayEntry === true;
let done = () => {};

/** A page with a dialog up, which is all it takes: no page asks for its Back. */
async function openOn(path: string) {
  window.history.replaceState(null, '', path);
  const history = createBrowserHistory();
  const component = () => (
    <BackClosesOverlays>
      <Dialog open>
        <DialogContent>
          <DialogTitle>Up</DialogTitle>
        </DialogContent>
      </Dialog>
    </BackClosesOverlays>
  );
  const router = createRouter({ routeTree: createRootRoute({ component }), history });
  render(<RouterProvider router={router as never} />);
  await screen.findByText('Up');
  await act(async () => new Promise((r) => setTimeout(r, 20)));
  done = () => {
    backStackOf(router as never).destroy();
    history.destroy();
  };
}

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => {
  done();
  vi.restoreAllMocks();
});

it.each([
  { as: 'a phone', phone: true, touch: true, path: '/latest', closes: true },
  { as: 'a phone on its side', phone: false, touch: true, path: '/latest', closes: true },
  { as: 'a narrow window', phone: true, touch: false, path: '/latest', closes: true },
  { as: 'a laptop', phone: false, touch: false, path: '/latest', closes: false },
  { as: 'the console on a phone', phone: true, touch: true, path: '/admin', closes: false },
])('on $as, Back closing a dialog: $closes', async ({ phone, touch, path, closes }) => {
  Object.assign(width, { phone, touch });
  await openOn(path);
  expect(held()).toBe(closes);
});
