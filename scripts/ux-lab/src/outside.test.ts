import { describe, expect, it } from 'vitest';
import {
  frameMayShow,
  leftWords,
  needsTheApp,
  notTheApp,
  pageMayGo,
  placeOf,
  shownPlace,
} from './outside';

const HOME = 'http://localhost:4310';
const CLERK = 'https://some-name-12.clerk.accounts.dev';

describe('what is the app', () => {
  it('is its own origin, and nothing that only looks like it', () => {
    for (const url of [`${HOME}/`, `${HOME}/water/x?tab=reports#y`, `blob:${HOME}/1-2`]) {
      expect(placeOf(url, HOME)).toBe('app');
    }
    for (const url of [
      'http://localhost:4311/',
      // A branch's server beside it: a run on one never wanders to the other.
      'http://localhost:4320/',
      'https://localhost:4310/',
      'http://localhost:4310.evil.example/',
      'http://localhost:4310@evil.example/',
      'https://accounts.google.com/',
      'blob:https://evil.example/1',
      'data:text/html,hello',
      'file:///etc/hosts',
      'nonsense',
    ]) {
      expect(placeOf(url, HOME), url).toBe('outside');
    }
    expect(placeOf('about:blank', HOME)).toBe('blank');
    expect(placeOf('', HOME)).toBe('blank');
    expect(placeOf('chrome-error://chromewebdata/', HOME)).toBe('broken');
  });

  it('lets a page through Clerk’s two hops of signing in, and to nothing else of Clerk’s', () => {
    expect(pageMayGo(`${HOME}/sign-in`, HOME)).toBe(true);
    expect(pageMayGo(`${CLERK}/v1/client/handshake?redirect_url=x`, HOME)).toBe(true);
    expect(pageMayGo(`${CLERK}/v1/client/touch?redirect_url=x`, HOME)).toBe(true);
    for (const url of [
      `${CLERK}/sign-in`,
      `${CLERK}/v1/client/handshake/more`,
      `${CLERK.replace('https', 'http')}/v1/client/handshake`,
      'https://clerk.accounts.dev.evil.example/v1/client/handshake',
      'https://evil.example/v1/client/handshake',
      'nonsense',
    ]) {
      expect(pageMayGo(url, HOME), url).toBe(false);
    }
  });

  it('draws only the sign-in form’s bot check inside its page', () => {
    for (const url of [
      `${HOME}/x`,
      'about:srcdoc',
      'data:text/html,x',
      'https://challenges.cloudflare.com/turnstile',
      'https://a.protect.clerk.com/x',
    ]) {
      expect(frameMayShow(url, HOME), url).toBe(true);
    }
    for (const url of [
      'https://accounts.google.com/gsi',
      'http://challenges.cloudflare.com/',
      'https://protect.clerk.com.evil.example/',
      'nonsense',
    ]) {
      expect(frameMayShow(url, HOME), url).toBe(false);
    }
  });
});

describe('what a tester is told', () => {
  it('names where the step was going and what was done, once each', () => {
    const google = 'https://accounts.google.com/o/oauth2/v2/auth?state=secret';
    expect(shownPlace(google)).toBe('accounts.google.com/o/oauth2/v2/auth');
    expect(leftWords([{ to: shownPlace(google), did: 'closed' }], 'now')).toBe(
      'This step tried to leave the app, for accounts.google.com/o/oauth2/v2/auth. The lab closed the tab it opened, and the step counts as refused. look before the next step.',
    );
    expect(
      leftWords(
        [
          { to: 'a.example/', did: 'kept' },
          { to: 'a.example/', did: 'kept' },
          { to: 'b.example/', did: 'stopped' },
        ],
        'since',
      ),
    ).toBe(
      'Since the last step the app tried to leave for a.example/ and b.example/. The lab kept the page where it was. The lab stopped it, and this step wasn’t done. look, then decide.',
    );
    for (const url of [undefined, '', 'about:blank', 'chrome-error://chromewebdata/']) {
      expect(shownPlace(url)).toBe('a new window that never said where it was going');
    }
  });

  it('says why nothing was done while something else is in front, and the way back', () => {
    expect(notTheApp('https://evil.example/x?y', HOME, 2)).toBe(
      'The page in front isn’t the app’s (evil.example/x), so nothing was done. close-tab goes back to the app.',
    );
    expect(notTheApp('about:blank', HOME, 1)).toMatch(/\(blank\).*open \/ goes back/);
    expect(notTheApp('chrome-error://chromewebdata/', HOME, 1)).toMatch(/didn’t load/);
  });

  it('refuses every step that presses, moves, types or hands over', () => {
    const inputs =
      'tap click doubletap doubleclick longpress hover rightclick drag swipe scroll zoom type key files drop reload taptwo turn crash';
    for (const kind of inputs.split(' ')) expect(needsTheApp(kind), kind).toBe(true);
    for (const kind of [
      'look',
      'wait',
      'back',
      'forward',
      'open',
      'close-tab',
      'offline',
      'block',
    ]) {
      expect(needsTheApp(kind), kind).toBe(false);
    }
  });
});
