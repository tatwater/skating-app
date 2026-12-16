import { useAuth } from '@clerk/tanstack-react-start';
import { type ReactNode, useMemo, useRef } from 'react';

import { convexSiteOf } from '@/lib/convexSite';
import { env } from '@/lib/env';
import {
  browserDecode,
  browserTurn,
  type EmailImageSource,
  EmailImageSourceContext,
  fetchFromRoute,
  lazyConvertHeic,
} from './emailImageSource';
import { browserDrawsOrientation } from './orientationProbe';

/**
 * **The console's live image source** (mounted once by `ConsoleLayout`, under Clerk): each kept
 * image is fetched from the deployment's own HTTP origin — `<name>.convex.site`, the twin of the
 * client's `VITE_CONVEX_URL` (`lib/convexSite`) — with the staffer's Convex sign-in token, the same
 * one the Convex client sends (Clerk's `convex` template, or the session token itself when the
 * session is already Convex's). Asked at the press, never held past it. A client URL with no such
 * origin (a custom domain, or the placeholder a checkout without keys boots with) makes a source that
 * is not `available`: its tiles draw their fetches unavailable rather than failing at every press.
 */
export function LiveImageSource({ children }: { children: ReactNode }) {
  const { getToken, sessionClaims } = useAuth();
  // The latest auth, read at the press (a token is never captured with the source).
  const auth = useRef({ getToken, sessionClaims });
  auth.current = { getToken, sessionClaims };
  const source = useMemo<EmailImageSource>(() => {
    const site = convexSiteOf(env.convexUrl);
    return {
      ...(site === null && { available: false }),
      fetchImage: fetchFromRoute({
        site,
        token: async () => {
          const { getToken: get, sessionClaims: claims } = auth.current;
          if (typeof get !== 'function') return null;
          return claims?.aud === 'convex' ? get() : get({ template: 'convex' });
        },
      }),
      convertHeic: lazyConvertHeic,
      decode: browserDecode,
      drawsOrientation: browserDrawsOrientation,
      turn: browserTurn,
    };
  }, []);
  return (
    <EmailImageSourceContext.Provider value={source}>{children}</EmailImageSourceContext.Provider>
  );
}
