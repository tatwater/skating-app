import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tabsHub } from '@/test/tabsHub';

const tabs = vi.hoisted(() => ({ open: (): unknown => null }));
vi.mock('./tabChannel', () => ({ openTabChannel: () => tabs.open() }));

import { toastManager } from '../components/kit/toast';
import {
  dropSignedOut,
  hearTabsSigningOut,
  LEAVING_MS,
  leftInAnotherTab,
  SIGNED_OUT_WORDS,
  STILL_SIGNED_IN,
  saySignedOut,
  sayStillSignedIn,
  tellTabsSigningOut,
  tellTabsStillHere,
} from './signedOutHere';

let hub: ReturnType<typeof tabsHub>;
beforeEach(() => {
  hub = tabsHub();
  tabs.open = hub.make;
});
afterEach(() => vi.restoreAllMocks());

describe('the toast', () => {
  it('stays until dismissed, under one id, and goes at sign-in', () => {
    const add = vi.spyOn(toastManager, 'add');
    const close = vi.spyOn(toastManager, 'close');
    saySignedOut();
    saySignedOut();
    const [first, second] = add.mock.calls.map(([t]) => t);
    expect(first).toMatchObject({ title: SIGNED_OUT_WORDS, timeout: 0 });
    expect(second?.id).toBe(first?.id);
    dropSignedOut();
    expect(close).toHaveBeenCalledWith(first?.id);
  });

  it('says that a Sign out didn’t happen, until it’s dismissed, and only ever once on screen', () => {
    const add = vi.spyOn(toastManager, 'add');
    sayStillSignedIn('offline');
    sayStillSignedIn('after');
    const [first, second] = add.mock.calls.map(([t]) => t);
    expect(first).toMatchObject({
      title: STILL_SIGNED_IN.title,
      description: STILL_SIGNED_IN.offline,
      timeout: 0,
    });
    expect(second).toMatchObject({ id: first?.id, description: STILL_SIGNED_IN.after });
  });

  it('"no connection to sign you out" goes when there’s one again, and the other stays', () => {
    const close = vi.spyOn(toastManager, 'close');
    const back = () => window.dispatchEvent(new Event('online'));
    sayStillSignedIn('after');
    back();
    expect(close).not.toHaveBeenCalled();
    sayStillSignedIn('offline');
    back();
    expect(close).toHaveBeenCalledExactlyOnceWith('still-signed-in');
  });
});

describe('a sign-out in another tab', () => {
  it('is remembered for the session it named, and taken back when Clerk didn’t do it', () => {
    const stop = hearTabsSigningOut();
    tellTabsSigningOut('sess_1');
    expect(leftInAnotherTab('sess_1')).toBe(true);
    expect(leftInAnotherTab('sess_2')).toBe(false);
    expect(leftInAnotherTab(null)).toBe(false);
    tellTabsStillHere('sess_1');
    expect(leftInAnotherTab('sess_1')).toBe(false);
    stop();
    tellTabsSigningOut('sess_3');
    expect(leftInAnotherTab('sess_3')).toBe(false);
    expect(hub.open.size).toBe(0);
  });

  it('lapses: a session still going minutes later wasn’t signed out', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const stop = hearTabsSigningOut();
      tellTabsSigningOut('sess_6');
      vi.setSystemTime(Date.now() + LEAVING_MS - 1);
      expect(leftInAnotherTab('sess_6')).toBe(true);
      vi.setSystemTime(Date.now() + 1);
      expect(leftInAnotherTab('sess_6')).toBe(false);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('hears nothing it doesn’t know', () => {
    const stop = hearTabsSigningOut();
    const other = hub.make();
    for (const m of [null, 'leaving', { type: 'ask', session: 'sess_4' }, { type: 'leaving' }]) {
      other.post(m);
    }
    expect(leftInAnotherTab('sess_4')).toBe(false);
    stop();
  });

  it('never stands in the way of a sign-out: no channel, or one that throws', () => {
    tabs.open = () => null;
    expect(() => hearTabsSigningOut()()).not.toThrow();
    expect(() => tellTabsSigningOut('sess_5')).not.toThrow();
    const close = vi.fn();
    tabs.open = () => ({
      post: () => {
        throw new Error('closed');
      },
      close,
    });
    expect(() => tellTabsSigningOut('sess_5')).not.toThrow();
    expect(close).toHaveBeenCalled();
  });
});
