/**
 * **The website's production host is the backend's** (B07 §5). Without an answer from its backend,
 * the website reads its tier off the Convex URL it talks to: exactly production's own host is
 * production, every other host is marked as dev (`apps/web/src/lib/deploymentTier.ts`,
 * `isProductionHost`). The backend names that host in `lib/deployment.ts` (`PROD_DEPLOYMENT`,
 * `PROD_HOST`, `isProdHost`). Web can't import the backend's file, so it keeps its own copy, and
 * this holds the two together: the same host, and, where the backend has its own check, one table
 * of look-alikes that both must answer alike.
 *
 * In `@skating/guards`: it reads two packages' sources, which no Turbo input glob of either
 * package's own test task would hash for this check (D236).
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { isProductionHost, PRODUCTION_CONVEX_HOST } from '../../../apps/web/src/lib/deploymentTier';
import * as deployment from '../../convex/convex/lib/deployment';

const DEPLOYMENT_FILE = fileURLToPath(
  new URL('../../convex/convex/lib/deployment.ts', import.meta.url),
);

/**
 * Production's deployment name as the backend's file gives it: the `PROD_DEPLOYMENT` constant, or,
 * in a file from before it, the comment that registers it (`prod (`name`) has never been
 * initialized`).
 */
function backendProductionName(): string | undefined {
  const source = readFileSync(DEPLOYMENT_FILE, 'utf8');
  return (
    /export const PROD_DEPLOYMENT = '([a-z0-9-]+)'/.exec(source)?.[1] ??
    /prod \(`([a-z0-9-]+)`\)/.exec(source)?.[1]
  );
}

/** Production's host and every near miss of it. */
const LOOK_ALIKES: ReadonlyArray<string | undefined> = [
  `https://${PRODUCTION_CONVEX_HOST}`,
  `https://${PRODUCTION_CONVEX_HOST}/`,
  `https://${PRODUCTION_CONVEX_HOST.toUpperCase()}`,
  `https://${PRODUCTION_CONVEX_HOST}:443`,
  `http://${PRODUCTION_CONVEX_HOST}`,
  `https://${PRODUCTION_CONVEX_HOST}:8443`,
  `https://x${PRODUCTION_CONVEX_HOST}`,
  `https://${PRODUCTION_CONVEX_HOST.replace('.convex.cloud', '0.convex.cloud')}`,
  `https://${PRODUCTION_CONVEX_HOST.replace('.cloud', '.site')}`,
  `https://${PRODUCTION_CONVEX_HOST}.evil.example`,
  `https://evil.example/${PRODUCTION_CONVEX_HOST}`,
  `https://evil.example/?u=https://${PRODUCTION_CONVEX_HOST}`,
  `https://${PRODUCTION_CONVEX_HOST}@evil.example`,
  PRODUCTION_CONVEX_HOST,
  'https://agile-bee-397.convex.cloud',
  'http://127.0.0.1:3210',
  '',
  undefined,
  'not a url',
];

describe('one production host for the website and the backend', () => {
  test('the backend names production’s deployment', () => {
    expect(backendProductionName()).toMatch(/^[a-z0-9-]+$/);
  });

  test('the website’s production host is that deployment’s own host', () => {
    expect(PRODUCTION_CONVEX_HOST).toBe(`${backendProductionName()}.convex.cloud`);
  });

  test('the backend’s own constant agrees, where it has one', () => {
    const prodHost = (deployment as Record<string, unknown>).PROD_HOST;
    if (prodHost === undefined) return;
    expect(prodHost).toBe(PRODUCTION_CONVEX_HOST);
  });

  test('only the exact host passes the website’s check', () => {
    expect(LOOK_ALIKES.filter(isProductionHost)).toEqual([
      `https://${PRODUCTION_CONVEX_HOST}`,
      `https://${PRODUCTION_CONVEX_HOST}/`,
      `https://${PRODUCTION_CONVEX_HOST.toUpperCase()}`,
      `https://${PRODUCTION_CONVEX_HOST}:443`,
    ]);
  });

  test('the website and the backend answer every look-alike alike, where the backend checks', () => {
    const isProdHost = (deployment as Record<string, unknown>).isProdHost;
    if (typeof isProdHost !== 'function') return;
    for (const url of LOOK_ALIKES) {
      expect({ url, backend: isProdHost(url) }).toEqual({ url, backend: isProductionHost(url) });
    }
  });
});
