import { expect, it } from 'vitest';
import { BLOCKED_HOSTS, isBlocked, resolverRules, SIGN_IN_HOSTS } from './hosts';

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
