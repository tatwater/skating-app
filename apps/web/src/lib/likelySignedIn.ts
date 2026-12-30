import { createIsomorphicFn } from '@tanstack/react-start';
import { getRequestHeader } from '@tanstack/react-start/server';

import { readBootZoneFromCookie } from './boot';

/**
 * Whether a browser is probably signed in, from its cookies alone: the boot cookie's last zone
 * (anything but `auth`), or Clerk's `__client_uat`, a sign-in time that is `0` when signed out.
 */
export function likelySignedIn(cookies: string): boolean {
  const zone = readBootZoneFromCookie(cookies);
  if (zone !== null) return zone !== 'auth';
  const uat = cookies.match(/(?:^|;\s*)__client_uat=(\d+)/)?.[1];
  return uat !== undefined && Number(uat) > 0;
}

/**
 * Whether **either** cookie says someone is signed in. The boot cookie can still say `auth` after a
 * sign-in it never saw settle, and Clerk's own knows better. For what a signed-in page must never
 * do, where a wrong guess about a visitor costs little; what a load holds on goes by
 * `likelySignedIn`. Clerk may write its cookie with the instance's suffix as well as without.
 */
export function maybeSignedIn(cookies: string): boolean {
  return likelySignedIn(cookies) || /(?:^|;\s*)__client_uat(?:_[\w-]+)?=0*[1-9]/.test(cookies);
}

/** The request's cookies while the server renders (`lib/boot.ts` says why the browser asks first). */
const requestCookies: () => string = createIsomorphicFn()
  .server((): string => getRequestHeader('cookie') ?? '')
  .client((): string => '');

/**
 * The same cookies wherever we are: the server reads the request, the browser its own, so the first
 * client render draws what the server did.
 */
const cookiesHere = () => (typeof document === 'undefined' ? requestCookies() : document.cookie);

export const readLikelySignedIn = (): boolean => likelySignedIn(cookiesHere());
export const readMaybeSignedIn = (): boolean => maybeSignedIn(cookiesHere());
