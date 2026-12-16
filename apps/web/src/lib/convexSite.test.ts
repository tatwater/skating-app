import { expect, test } from 'vitest';
import { convexSiteOf } from './convexSite';

test('a cloud deployment’s routes are on its .convex.site twin', () => {
  expect(convexSiteOf('https://happy-otter-123.convex.cloud')).toBe(
    'https://happy-otter-123.convex.site',
  );
  // A trailing slash or a path changes nothing.
  expect(convexSiteOf('https://happy-otter-123.convex.cloud/')).toBe(
    'https://happy-otter-123.convex.site',
  );
});

test('a local backend’s routes are on the next port up', () => {
  expect(convexSiteOf('http://127.0.0.1:3210')).toBe('http://127.0.0.1:3211');
  expect(convexSiteOf('http://localhost:3210')).toBe('http://localhost:3211');
});

test('anything else has no known routes origin', () => {
  for (const url of [
    'https://placeholder.convex.cloud',
    'http://happy-otter-123.convex.cloud',
    'https://convex.example.com',
    'http://127.0.0.1:8000',
    'https://127.0.0.1:3210',
    'not a url',
    '',
  ]) {
    expect(convexSiteOf(url)).toBeNull();
  }
});
