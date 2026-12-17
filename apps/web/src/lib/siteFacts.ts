import { createServerFn } from '@tanstack/react-start';
import { getRequestUrl } from '@tanstack/react-start/server';

import { serverTier } from './deploymentTier';
import { env } from './env';
import type { SiteFacts } from './pageHead';

/**
 * The root route's loader (B07 §5): this deployment's tier and the address it's served at, asked on
 * the server while the page renders, so the first paint is already marked and the `<head>` already
 * carries `noindex` and the share card's full address. The answer rides the page to the browser,
 * which never asks for it itself.
 */
export const loadSiteFacts = createServerFn({ method: 'GET' }).handler(
  async (): Promise<SiteFacts> => ({
    tier: await serverTier(env.convexUrl),
    origin: getRequestUrl({ xForwardedHost: true, xForwardedProto: true }).origin,
  }),
);
