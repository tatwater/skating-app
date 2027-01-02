import { expect, it } from 'vitest';

import { staffCam } from './camFixtures';
import { standingOf } from './camStanding';

it('plays a picture we may fetch, and only links to one its site keeps from us', () => {
  const still = { kind: 'still', from: 'address', url: 'https://example.com/a.jpg' } as const;
  expect(standingOf(staffCam({ source: still }).camera)).toBe('play');
  expect(standingOf(staffCam({ source: { ...still, robotsDisallowed: true } }).camera)).toBe(
    'link',
  );
  expect(standingOf(staffCam({ source: { kind: 'link' } }).camera)).toBe('link');
});
