import {
  createBrowserHistory,
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { createContext, type ReactNode, useContext, useState } from 'react';

import { hearBackFirst } from '@/lib/backStack';
import { BackToCloseProvider } from '@/lib/useBackToClose';

/**
 * A memory router around a story (story-only; nothing in the app imports it). The panels' views
 * render router `Link`s — the lake, an author, a sibling report — and a `Link` needs a router above
 * it. The story's own tree rides in a context, so re-renders reach it without rebuilding the router.
 */
const Slot = createContext<ReactNode>(null);

function SlotOutlet() {
  return <>{useContext(Slot)}</>;
}

/** Back, pressed by a person. The page's own `history.back()` is the app leaving, overlays and all. */
export const pressBack = () => History.prototype.go.call(window.history, -1);

/**
 * How far in the browser is, for a story that presses Back: the same afterwards means it closed what
 * was open, and one less that it left the page.
 */
export const pagesIn = (): number => window.history.state.__TSR_index;

/** The browser's own history, one page in, at the story's own address. */
function storyHistory() {
  hearBackFirst();
  const history = createBrowserHistory();
  history.push(history.location.href);
  return history;
}

export function StoryRouter({
  children,
  back = false,
}: {
  children: ReactNode;
  /** Back closes what's open, as it does on a phone (`BackClosesOverlays`), for a story that presses it. */
  back?: boolean;
}) {
  const [router] = useState(() =>
    createRouter({
      routeTree: createRootRoute({ component: SlotOutlet }),
      history: back ? storyHistory() : createMemoryHistory({ initialEntries: ['/'] }),
    }),
  );
  return (
    <Slot.Provider
      value={back ? <BackToCloseProvider overlays>{children}</BackToCloseProvider> : children}
    >
      <RouterProvider router={router} />
    </Slot.Provider>
  );
}
