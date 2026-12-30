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

/** The request's cookies while the server renders (`lib/boot.ts` says why the browser asks first). */
const requestCookies: () => string = createIsomorphicFn()
  .server((): string => getRequestHeader('cookie') ?? '')
  .client((): string => '');

/**
 * The same answer wherever we are: the server reads the request, the browser its own cookies, so
 * the first client render draws what the server did.
 */
export function readLikelySignedIn(): boolean {
  return likelySignedIn(typeof document === 'undefined' ? requestCookies() : document.cookie);
}
