import { useAuth } from '@clerk/tanstack-react-start';
import { useRouter, useRouterState } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { warmSkater } from '../lib/skaterChunks';

/**
 * Warms every skater route's code once the first page has settled, so moving between pages costs
 * no download at all.
 *
 * The router already preloads on intent (`defaultPreload: 'intent'` in `router.tsx`), which covers
 * a link the pointer rests on; it does not cover a link pressed straight away, the bell's jump to
 * a hazard, a keyboard navigation, or the back button. Those are the ones that stutter, and the
 * stutter is a chunk fetch, so fetching the chunks while nothing else is happening removes it.
 *
 * **Chunks only, never data.** `loadRouteChunk` loads a route's component module and nothing
 * else — no match, no loader, no subscription. Prefetching *data* would mean opening Convex
 * subscriptions for pages nobody is looking at, which is a corpus-wide read nobody asked for and
 * the opposite of how this app is supposed to treat the deployment.
 *
 * **The console is skipped.** `/admin` is a different app for a handful of people; its chunks are
 * large, and a skater must not pay for them.
 *
 * **Nothing is warmed for a visitor who isn't signed in** (B07 §7.1): the public home page, the
 * notice and the sign-in screens are all they can reach, and the skater app's code is the weight a
 * first visit must not carry. Signing in starts the warm-up then.
 */

/** Routes under these ids stay unwarmed. */
const SKIP_PREFIX = '/admin';

/** When no browser idle callback exists (Safari), warm on this delay instead. */
export const PREFETCH_FALLBACK_MS = 1_000;

export function RoutePrefetch() {
  const router = useRouter();
  const { isSignedIn } = useAuth();
  // "The first page is done": the router has finished its work and nothing is in flight.
  const settled = useRouterState({ select: (s) => s.status === 'idle' && !s.isLoading });
  const done = useRef(false);

  useEffect(() => {
    if (!settled || done.current || isSignedIn !== true) return;

    const warm = () => {
      // Marked done **here**, not when the wait is scheduled. A navigation inside the first second
      // flips `settled` back to false, which runs this effect's cleanup and cancels the pending
      // wait — so a flag set on scheduling would leave the effect refusing to try again and
      // nothing would ever be warmed.
      done.current = true;
      // The skater layout and Explore are loaded on demand rather than as routes' own code.
      warmSkater();
      for (const [id, route] of Object.entries(router.routesById)) {
        if (id.startsWith(SKIP_PREFIX)) continue;
        // A chunk that fails to load is not this component's problem: the navigation that needs it
        // will ask again and report it properly.
        void router.loadRouteChunk(route)?.catch(() => {});
      }
    };

    // `requestIdleCallback` so the warm-up never competes with the page that just arrived.
    const idle = typeof window !== 'undefined' ? window.requestIdleCallback : undefined;
    if (idle) {
      const handle = idle(warm, { timeout: 2_000 });
      return () => window.cancelIdleCallback?.(handle);
    }
    const timer = setTimeout(warm, PREFETCH_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, [settled, isSignedIn, router]);

  return null;
}
