import { render } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { type EmailImageSource, useEmailImageSource } from './emailImageSource';

/**
 * **The console's live image source**: each fetch asks the deployment's own HTTP origin (the
 * `.convex.site` twin of the client's URL) with the staffer's Convex token, read at the press —
 * Clerk's `convex` template, or the session token itself when the session is already Convex's — and
 * asks nothing when there is no sign-in.
 */

const auth = vi.hoisted(() => ({
  getToken: undefined as unknown,
  sessionClaims: undefined as { aud?: string } | undefined,
  convexUrl: 'https://happy-otter-123.convex.cloud',
}));
vi.mock('@clerk/tanstack-react-start', () => ({
  useAuth: () => ({ getToken: auth.getToken, sessionClaims: auth.sessionClaims }),
}));
vi.mock('@/lib/env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/env')>();
  return {
    ...actual,
    env: new Proxy(actual.env, {
      get: (target, key) => (key === 'convexUrl' ? auth.convexUrl : Reflect.get(target, key)),
    }),
  };
});

const { LiveImageSource } = await import('./LiveImageSource');

const fetched = vi.fn<(input: string, init: RequestInit) => Promise<Response>>();
beforeEach(() => {
  fetched.mockReset();
  fetched.mockImplementation(
    async () => new Response('x', { headers: { 'Content-Type': 'image/png' } }),
  );
  vi.stubGlobal('fetch', fetched);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function mount(): { source: EmailImageSource; rerender: () => void } {
  let got: EmailImageSource | null = null;
  function Grab() {
    got = useEmailImageSource();
    return null;
  }
  const tree = () => (
    <LiveImageSource>
      <Grab />
    </LiveImageSource>
  );
  const view = render(tree());
  if (got === null) throw new Error('no source');
  return { source: got, rerender: () => view.rerender(tree()) };
}
const sourceOf = () => mount().source;
const PNG = { imageId: 'img_1', type: 'png' };

const headersOf = (n: number) =>
  new Headers(fetched.mock.calls[n]?.[1]?.headers).get('Authorization');

test('asks the deployment’s site with the Convex template’s token', async () => {
  const getToken = vi.fn(async (o?: { template?: string }) =>
    o?.template === 'convex' ? 'convex-jwt' : 'session-jwt',
  );
  auth.getToken = getToken;
  auth.sessionClaims = { aud: 'web' };
  const got = await sourceOf().fetchImage(PNG, new AbortController().signal);
  expect(got.ok).toBe(true);
  expect(fetched.mock.calls[0]?.[0]).toBe(
    'https://happy-otter-123.convex.site/email-image?id=img_1',
  );
  expect(headersOf(0)).toBe('Bearer convex-jwt');
  expect(getToken).toHaveBeenCalledWith({ template: 'convex' });
});

test('a session that is already Convex’s sends its own token', async () => {
  const getToken = vi.fn(async (o?: { template?: string }) =>
    o?.template === 'convex' ? 'convex-jwt' : 'session-jwt',
  );
  auth.getToken = getToken;
  auth.sessionClaims = { aud: 'convex' };
  await sourceOf().fetchImage(PNG, new AbortController().signal);
  expect(headersOf(0)).toBe('Bearer session-jwt');
  expect(getToken).toHaveBeenCalledWith();
});

test('no sign-in: failed, and nothing is asked', async () => {
  auth.getToken = undefined;
  auth.sessionClaims = undefined;
  const got = await sourceOf().fetchImage(PNG, new AbortController().signal);
  expect(got).toEqual({ ok: false, why: 'failed' });
  expect(fetched).not.toHaveBeenCalled();
});

test('the token is read at the press, from the latest sign-in, never the first render’s', async () => {
  auth.getToken = vi.fn(async () => 'first-jwt');
  auth.sessionClaims = { aud: 'web' };
  const { source, rerender } = mount();
  // The sign-in changes (a refreshed session, another account) and the page draws again; the source
  // is the same object, so a token captured with it would be the first one.
  auth.getToken = vi.fn(async () => 'latest-jwt');
  rerender();
  await source.fetchImage(PNG, new AbortController().signal);
  expect(headersOf(0)).toBe('Bearer latest-jwt');
});

test('a client URL with no deployment origin: a source that isn’t available, and nothing is asked', async () => {
  auth.getToken = vi.fn(async () => 'convex-jwt');
  auth.sessionClaims = { aud: 'convex' };
  expect(sourceOf().available).toBeUndefined();
  for (const url of ['https://api.example.test', 'https://placeholder.convex.cloud']) {
    auth.convexUrl = url;
    const source = sourceOf();
    expect(source.available).toBe(false);
    expect(await source.fetchImage(PNG, new AbortController().signal)).toEqual({
      ok: false,
      why: 'failed',
    });
  }
  expect(fetched).not.toHaveBeenCalled();
  auth.convexUrl = 'https://happy-otter-123.convex.cloud';
});
