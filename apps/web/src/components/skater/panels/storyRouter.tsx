import {
  createBrowserHistory,
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';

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

/** Whether the browser is on the entry an open thing holds over its page (`backStack`). */
export const onHeldEntry = (): boolean => window.history.state?.overlayEntry === true;

/** The browser's own history, one page in, at the story's own address. */
function storyHistory() {
  hearBackFirst();
  const history = createBrowserHistory();
  history.push(history.location.href);
  return history;
}

interface StoryRouterProps {
  children: ReactNode;
  /** Back closes what's open, as it does on a phone (`BackClosesOverlays`), for a story that presses it. */
  back?: boolean;
}

export function StoryRouter(props: StoryRouterProps) {
  const ready = useLastStoryGone(props.back === true);
  return ready ? <StoryPage {...props} /> : null;
}

/** Past `backStack`'s own wait for a step the browser lost: that entry is this story's to clear. */
const GONE_MS = 4000;

/**
 * A story that ended with something open is still stepping off the entry that held when the next one
 * draws, and they share the browser's history. Started then, the next one steps off it as well, and
 * its own Back is a third step where there was room for two: off the test page, which ends the run.
 */
function useLastStoryGone(back: boolean): boolean {
  const [ready, setReady] = useState(() => !back || !onHeldEntry());
  useEffect(() => {
    if (ready) return;
    // Asked, not listened for: the last story's stack keeps that step from everyone after it.
    const since = performance.now();
    const asking = window.setInterval(() => {
      if (!onHeldEntry() || performance.now() - since > GONE_MS) setReady(true);
    }, 10);
    return () => window.clearInterval(asking);
  }, [ready]);
  return ready;
}

function StoryPage({ children, back = false }: StoryRouterProps) {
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
