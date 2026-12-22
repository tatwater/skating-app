import { afterEach, describe, expect, it } from 'vitest';

import {
  BOOT_COOKIE,
  bootAsSignedOut,
  bootCookieString,
  isBootZone,
  readBootZone,
  readBootZoneFromCookie,
  wasSignedInLastLoad,
} from './boot';

function clearBootCookie() {
  // biome-ignore lint/suspicious/noDocumentCookie: jsdom has no Cookie Store API; this module reads document.cookie
  document.cookie = `${BOOT_COOKIE}=; path=/; max-age=0`;
}

afterEach(clearBootCookie);

describe('isBootZone', () => {
  it.each(['auth', 'receipt', 'account', 'terms', 'questions', 'welcome', 'app'])(
    'accepts the settled zone %s',
    (zone) => {
      expect(isBootZone(zone)).toBe(true);
    },
  );

  it.each([undefined, '', 'loading', 'App', 'admin'])('rejects %s', (value) => {
    // `loading` is rejected on purpose: it is the absence of an answer, so it can never be stored.
    expect(isBootZone(value)).toBe(false);
  });

  it.each(['onboarding', 'reack'])(
    'reads the retired zone %s as no zone at all — an old cookie is a cold start',
    (value) => {
      expect(isBootZone(value)).toBe(false);
    },
  );
});

describe('readBootZoneFromCookie', () => {
  it('reads the zone out of a lone cookie', () => {
    expect(readBootZoneFromCookie('gli-boot=app')).toBe('app');
  });

  it('reads it from among other cookies, whatever the spacing', () => {
    expect(readBootZoneFromCookie('gli-theme=dark; gli-boot=auth; __session=x')).toBe('auth');
    expect(readBootZoneFromCookie('a=1;gli-boot=terms;b=2')).toBe('terms');
  });

  it('is null when there is no cookie — which is the cold start', () => {
    expect(readBootZoneFromCookie('')).toBeNull();
    expect(readBootZoneFromCookie('gli-theme=dark')).toBeNull();
  });

  it('is null for a value that is not a zone, rather than trusting it', () => {
    expect(readBootZoneFromCookie('gli-boot=loading')).toBeNull();
    expect(readBootZoneFromCookie('gli-boot=%3Cscript%3E')).toBeNull();
  });

  it('does not match a cookie whose name merely ends in the boot cookie’s', () => {
    expect(readBootZoneFromCookie('not-gli-boot=app')).toBeNull();
  });
});

describe('bootCookieString', () => {
  it('writes a session cookie on the whole site: no max-age, so it dies with the session', () => {
    const written = bootCookieString('app');
    expect(written).toBe('gli-boot=app; path=/; samesite=lax');
    expect(written).not.toMatch(/max-age|expires/i);
  });

  it('round-trips through the document', () => {
    // biome-ignore lint/suspicious/noDocumentCookie: jsdom has no Cookie Store API; this module reads document.cookie
    document.cookie = bootCookieString('account');
    expect(readBootZoneFromCookie(document.cookie)).toBe('account');
  });
});

describe('readBootZone', () => {
  it('reads the document’s cookie in a browser', () => {
    // biome-ignore lint/suspicious/noDocumentCookie: jsdom has no Cookie Store API; this module reads document.cookie
    document.cookie = bootCookieString('app');
    expect(readBootZone()).toBe('app');
  });

  it('is null with nothing stored', () => {
    clearBootCookie();
    expect(readBootZone()).toBeNull();
  });
});

describe('a Sign out', () => {
  it('makes the next load a signed-out one from the press, and is undone when Clerk doesn’t answer', () => {
    // biome-ignore lint/suspicious/noDocumentCookie: jsdom has no Cookie Store API; this module reads document.cookie
    document.cookie = bootCookieString('app');
    const undo = bootAsSignedOut();
    expect(readBootZone()).toBe('auth');
    undo();
    expect(readBootZone()).toBe('app');
  });

  it('writes nothing where nothing said signed in', () => {
    bootAsSignedOut()();
    expect(readBootZone()).toBeNull();
  });
});

describe('wasSignedInLastLoad', () => {
  it('reads any zone but sign-in as signed in, a step of the way in included', () => {
    expect(wasSignedInLastLoad('app')).toBe(true);
    expect(wasSignedInLastLoad('terms')).toBe(true);
    expect(wasSignedInLastLoad('auth')).toBe(false);
    expect(wasSignedInLastLoad(null)).toBe(false);
  });
});
