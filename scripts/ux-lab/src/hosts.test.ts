import { expect, it } from 'vitest';
import { BLOCKED_HOSTS, isBlocked, resolverRules } from './hosts';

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
