import { clerkMiddleware } from '@clerk/tanstack-react-start/server';
import {
  sentryGlobalFunctionMiddleware,
  sentryGlobalRequestMiddleware,
} from '@sentry/tanstackstart-react';
import { createMiddleware, createStart } from '@tanstack/react-start';
import { setResponseHeader } from '@tanstack/react-start/server';
import { isProductionTier, serverTier } from './lib/deploymentTier';
import { env } from './lib/env';
import { contentSecurityPolicy } from './lib/securityHeaders';

/**
 * The per-deployment headers on every page (B07 §5, §7.1): `noindex` on anything that isn't
 * production, decided here from the backend's tier so it's on the response itself, and the
 * report-only Content-Security-Policy built from this deployment's own hosts. The fixed security
 * headers are Nitro route rules (`vite.config.ts`), on files as well as pages.
 */
const pageHeaders = createMiddleware({ type: 'request' }).server(async ({ next, handlerType }) => {
  if (handlerType === 'router') {
    if (!isProductionTier(await serverTier(env.convexUrl))) {
      setResponseHeader('X-Robots-Tag', 'noindex, nofollow');
    }
    setResponseHeader(
      'Content-Security-Policy-Report-Only',
      contentSecurityPolicy({
        clerkPublishableKey: process.env.CLERK_PUBLISHABLE_KEY,
        convexUrl: env.convexUrl,
        sentryDsn: env.sentryDsn,
        posthogHost: env.posthogHost,
        tileUrls: [
          env.pmtilesUrl,
          env.worldPmtilesUrl,
          env.bathymetryPmtilesUrl,
          env.imageryArchiveUrl,
          env.naipPmtilesUrl,
        ],
      }),
    );
  }
  return next();
});

/**
 * Server request middleware (D26/D29). `clerkMiddleware()` reads the Clerk session on every
 * request and makes auth state available server-side (and to `<ClerkProvider>`), reading
 * `CLERK_PUBLISHABLE_KEY` / `CLERK_SECRET_KEY` from the environment.
 *
 * Sentry's global middlewares run *first* so every request (and server function) is isolated
 * into its own Sentry scope and traced end to end — they no-op safely until a DSN is
 * provisioned (see `instrument.server.ts`).
 */
export const startInstance = createStart(() => {
  return {
    requestMiddleware: [sentryGlobalRequestMiddleware, clerkMiddleware(), pageHeaders],
    functionMiddleware: [sentryGlobalFunctionMiddleware],
  };
});
