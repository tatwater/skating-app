import { expect, it } from 'vitest';
import {
  BLOCKED_HOSTS,
  blockPatterns,
  isBlocked,
  isService,
  resolverRules,
  SERVICES,
  SIGN_IN_HOSTS,
  serviceOf,
} from './hosts';

it('blocks each host that would be told of a session, and everything under it', () => {
  for (const host of BLOCKED_HOSTS) {
    expect(isBlocked(`https://${host}/x`)).toBe(true);
    expect(isBlocked(`https://us.i.${host}/x`)).toBe(true);
    expect(resolverRules()).toContain(`MAP ${host} ~NOTFOUND,MAP *.${host} ~NOTFOUND`);
  }
});

it('leaves every other address alone', () => {
  expect(isBlocked('http://localhost:4310/')).toBe(false);
  expect(isBlocked('https://notsentry.io/')).toBe(false);
  expect(isBlocked('nonsense')).toBe(false);
});

it('blocks where the app sends a person to sign in to something else, and no more of it', () => {
  for (const url of [
    'https://accounts.google.com/o/oauth2/v2/auth?client_id=x',
    'https://photos.google.com/picker/abc',
    'https://appleid.apple.com/auth/authorize',
    'https://www.strava.com/oauth/authorize',
    'https://www.garmin.com/',
  ]) {
    expect(isBlocked(url), url).toBe(true);
  }
  expect(SIGN_IN_HOSTS.every((h) => BLOCKED_HOSTS.includes(h))).toBe(true);
  // A picture the app shows, and the test account's own sign-in.
  expect(isBlocked('https://lh3.googleusercontent.com/a')).toBe(false);
  expect(isBlocked('https://some-name-12.clerk.accounts.dev/v1/client/handshake')).toBe(false);
});

it('knows the sign-in service and the data server by their addresses', () => {
  for (const [url, service] of [
    ['https://some-name-12.clerk.accounts.dev/v1/client', 'signin'],
    ['https://img.clerk.com/a', 'signin'],
    ['wss://some-name-12.convex.cloud/api/1.50.0/sync', 'data'],
    ['https://some-name-12.convex.site/x', 'data'],
    ['http://localhost:4310/sign-in?to=https://x.convex.cloud/', undefined],
    ['https://convex.cloud.evil.example/', undefined],
    ['nonsense', undefined],
  ] as const) {
    expect(serviceOf(url), url).toBe(service);
  }
  // Neither is ever blocked for good: nothing would work.
  for (const host of Object.values(SERVICES).flat())
    expect(isBlocked(`https://${host}/`)).toBe(false);
  expect(['signin', 'data', 'toString', 'map', undefined].map(isService)).toEqual([
    true,
    true,
    false,
    false,
    false,
  ]);
});

it('names a blocked service’s hosts, and everything under them, as Chrome takes them', () => {
  expect(blockPatterns([])).toEqual([]);
  expect(blockPatterns(['data'])).toEqual(
    expect.arrayContaining(['*://{*.}?convex.cloud:*/*', '*://{*.}?convex.site:*/*']),
  );
  expect(blockPatterns(['data']).join()).not.toContain('accounts.dev');
  expect(blockPatterns(new Set(['signin', 'data'])).join()).toContain('*://{*.}?accounts.dev:*/*');
});
