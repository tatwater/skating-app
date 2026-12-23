/**
 * **A webhook's secret goes in the query, wherever someone could copy the address from.** Convex's
 * log prints an HTTP action's whole path and leaves its query out, so the setup steps and the code
 * that builds an address have to agree on the form that stays out of the log
 * (`packages/convex/convex/lib/webhookAddress.ts`).
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../../..');
const read = (path: string) => readFileSync(resolve(ROOT, path), 'utf8');

describe('the address the setup steps give', () => {
  test.each([
    ['plans/backlog/partnerships.md', '/strava/webhook/'],
    ['plans/05-accounts-and-credentials.md', '/strava/webhook/'],
    ['plans/05-accounts-and-credentials.md', '/garmin/notify/'],
    ['docs/deployment-and-release.md', '/garmin/notify/'],
  ])('%s: %s carries its secret as key', (path, route) => {
    const full = read(path).match(
      new RegExp(`https://<[^>]+>\\.convex\\.site${route}[^\\s\`]*`, 'g'),
    );
    expect(full?.length).toBeGreaterThan(0);
    for (const address of full ?? []) expect(address).toMatch(/\/\?key=</);
  });

  test('Strava is subscribed at that form, built in one place', () => {
    expect(read('packages/convex/convex/lib/stravaWebhookRoute.ts')).toMatch(
      /\$\{site\}\$\{STRAVA_WEBHOOK_PREFIX\}\?key=\$\{secret\}`;/,
    );
    expect(read('packages/convex/convex/stravaWebhook.ts')).toContain(
      'const callback = stravaCallback(site, secret);',
    );
  });
});
