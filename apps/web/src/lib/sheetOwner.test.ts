import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tabsHub } from '@/test/tabsHub';
import { accountScoped, resetAccountOwnerForTests } from './accountScoped';
import { rememberReturnPath, takeReturnPath, takeSigningOut } from './returnPath';
import { useSheetOwnerBinding, useSignOut } from './sheetOwner';
import { askOtherTabs, setUnsavedChannelForTests } from './unsavedElsewhere';

const auth = vi.hoisted(() => ({
  isLoaded: true,
  isSignedIn: true as boolean,
  userId: 'user_a' as string | null,
  sessionId: 'sess_a' as string | null,
  signOut: vi.fn(async () => {}),
}));
vi.mock('@clerk/tanstack-react-start', () => ({ useAuth: () => auth }));

const store = vi.hoisted(() => ({
  bindSheetOwner: vi.fn(),
  forgetSheet: vi.fn(),
  sheet: null as unknown,
  getSheet: () => store.sheet,
  getSheetAttempt: () => null,
}));
vi.mock('./sheetStore', () => store);

const here = vi.hoisted(() => ({
  hearTabsSigningOut: vi.fn(() => () => {}),
  tellTabsSigningOut: vi.fn(),
  tellTabsStillHere: vi.fn(),
  bootAsSignedOut: vi.fn(),
  sayStillSignedIn: vi.fn(),
}));
vi.mock('./signedOutHere', () => here);
vi.mock('./boot', () => here);

const afresh = vi.hoisted(() => ({
  startSigningOut: vi.fn(),
  startAfresh: vi.fn(),
  notSignedOut: vi.fn(),
  noWayToSignOut: vi.fn(() => false),
}));
vi.mock('./startAfresh', () => afresh);

beforeEach(() => {
  Object.assign(auth, { isLoaded: true, isSignedIn: true, userId: 'user_a', sessionId: 'sess_a' });
});

/** A registered in-memory store (as a ticket's drafts are): how often it was forgotten. */
const scoped = vi.hoisted(() => ({ forgotten: 0 }));

afterEach(() => {
  vi.clearAllMocks();
  resetAccountOwnerForTests();
  scoped.forgotten = 0;
  store.sheet = null;
  setUnsavedChannelForTests(undefined);
});

accountScoped(() => {
  scoped.forgotten++;
});

describe('useSheetOwnerBinding', () => {
  it('forgets the person’s in-memory stores when the signed-in person changes, never on a page load', () => {
    const { rerender } = renderHook(() => useSheetOwnerBinding());
    // The first binding is a page load, not a change of person.
    expect(scoped.forgotten).toBe(0);
    rerender();
    expect(scoped.forgotten).toBe(0);
    // Another person signs in at the same tab: the last one's unsent words go.
    Object.assign(auth, { userId: 'user_b' });
    rerender();
    expect(scoped.forgotten).toBe(1);
    // Signed out (a session that expired): gone too.
    Object.assign(auth, { isSignedIn: false, userId: null });
    rerender();
    expect(scoped.forgotten).toBe(2);
  });

  it('binds the signed-in user, and no one once signed out', () => {
    const { rerender } = renderHook(() => useSheetOwnerBinding());
    expect(store.bindSheetOwner).toHaveBeenLastCalledWith('user_a');
    Object.assign(auth, { isSignedIn: false, userId: null });
    rerender();
    expect(store.bindSheetOwner).toHaveBeenLastCalledWith(null);
  });

  it('binds nothing while Clerk is loading, so a page load never reads as a sign-out', () => {
    Object.assign(auth, { isLoaded: false, isSignedIn: false, userId: null });
    renderHook(() => useSheetOwnerBinding());
    expect(store.bindSheetOwner).not.toHaveBeenCalled();
  });
});

describe('the tab answers another tab’s Sign out', () => {
  it('says it holds work while its sheet holds an unsent edit, and nothing once it’s gone', async () => {
    const hub = tabsHub();
    setUnsavedChannelForTests(hub.make, 0);
    // An edit of a published report: written in, never stored — only this tab can say so.
    store.sheet = { mode: { kind: 'edit', reportId: 'r1' }, dirty: true };
    const { unmount } = renderHook(() => useSheetOwnerBinding());
    await expect(askOtherTabs('the-asking-tab')).resolves.toBe('held');
    store.sheet = { mode: { kind: 'edit', reportId: 'r1' }, dirty: false };
    await expect(askOtherTabs('the-asking-tab')).resolves.toBe('none');
    // A closed tab answers nothing and leaves nothing listening.
    store.sheet = { mode: { kind: 'create' }, dirty: true };
    unmount();
    await expect(askOtherTabs('the-asking-tab')).resolves.toBe('none');
    expect(hub.open.size).toBe(0);
  });
});

describe('useSignOut', () => {
  it('forgets the sheet before Clerk signs the author out', async () => {
    const order: string[] = [];
    store.forgetSheet.mockImplementation(() => order.push('forget'));
    auth.signOut.mockImplementation(async () => {
      order.push('signOut');
    });
    const { result } = renderHook(() => useSignOut());
    await result.current();
    expect(order).toEqual(['forget', 'signOut']);
  });

  it('forgets every in-memory store the person owns (a ticket’s unsent reply) before signing out', async () => {
    const order: string[] = [];
    auth.signOut.mockImplementation(async () => {
      order.push(`signOut after ${scoped.forgotten} forgets`);
    });
    const { result } = renderHook(() => useSignOut());
    await result.current();
    expect(order).toEqual(['signOut after 1 forgets']);
  });

  it('forgets the page the person was on their way to before signing out (Settings’ Sign out)', async () => {
    rememberReturnPath('/report/r1', 'user_a');
    let kept: string | null = 'unread';
    auth.signOut.mockImplementation(async () => {
      kept = takeReturnPath('user_a');
    });
    const { result } = renderHook(() => useSignOut());
    await result.current();
    expect(kept).toBeNull();
  });

  it('tells the gate the session ending is someone leaving, and takes it back when Clerk fails', async () => {
    auth.signOut.mockImplementation(async () => {});
    const { result } = renderHook(() => useSignOut());
    await result.current();
    expect(takeSigningOut()).toBe(true);
    auth.signOut.mockImplementation(async () => {
      throw new Error('offline');
    });
    await expect(result.current()).rejects.toThrow('offline');
    expect(takeSigningOut()).toBe(false);
  });

  it('tells the other tabs and the next load before asking Clerk, and the tabs again when it fails', async () => {
    const told: string[] = [];
    here.tellTabsSigningOut.mockImplementation((s: string) => told.push(`leaving ${s}`));
    here.tellTabsStillHere.mockImplementation((s: string) => told.push(`still here ${s}`));
    here.bootAsSignedOut.mockImplementation(() => told.push('boot signed out'));
    auth.signOut.mockImplementation(async () => {
      told.push('Clerk');
    });
    const { result } = renderHook(() => useSignOut());
    await result.current();
    expect(told).toEqual(['boot signed out', 'leaving sess_a', 'Clerk']);
    told.length = 0;
    auth.signOut.mockRejectedValueOnce(new Error('offline'));
    await expect(result.current()).rejects.toThrow('offline');
    expect(told).toEqual(['boot signed out', 'leaving sess_a', 'still here sess_a']);
  });

  it('closes the connection before asking Clerk, and starts the page afresh once it has answered', async () => {
    const order: string[] = [];
    afresh.startSigningOut.mockImplementation((who: string) => order.push(`hang up for ${who}`));
    afresh.startAfresh.mockImplementation(() => order.push('afresh'));
    afresh.notSignedOut.mockImplementation(() => order.push('not signed out'));
    auth.signOut.mockImplementation(async () => {
      order.push('asked');
      await Promise.resolve();
      order.push('answered');
    });
    const { result } = renderHook(() => useSignOut());
    await result.current();
    expect(order).toEqual(['hang up for user_a', 'asked', 'answered', 'afresh']);
    order.length = 0;
    auth.signOut.mockRejectedValueOnce(new Error('offline'));
    await expect(result.current()).rejects.toThrow('offline');
    expect(order).toEqual(['hang up for user_a', 'not signed out']);
  });

  it('with no connection begins none of it: it says that they’re still signed in', async () => {
    afresh.noWayToSignOut.mockReturnValueOnce(true);
    rememberReturnPath('/report/r1', 'user_a');
    const { result } = renderHook(() => useSignOut());
    await result.current();
    expect(here.sayStillSignedIn).toHaveBeenCalledExactlyOnceWith('offline');
    for (const begun of [
      auth.signOut,
      afresh.startSigningOut,
      afresh.startAfresh,
      store.forgetSheet,
      here.bootAsSignedOut,
      here.tellTabsSigningOut,
    ]) {
      expect(begun).not.toHaveBeenCalled();
    }
    expect(scoped.forgotten).toBe(0);
    expect(takeSigningOut()).toBe(false);
    expect(takeReturnPath('user_a')).toBe('/report/r1');
    await result.current();
    expect(afresh.startSigningOut).toHaveBeenCalledExactlyOnceWith('user_a', 'sess_a');
  });

  it('names no session when Clerk has none to name', async () => {
    auth.sessionId = null;
    auth.signOut.mockRejectedValueOnce(new Error('offline'));
    const { result } = renderHook(() => useSignOut());
    await expect(result.current()).rejects.toThrow('offline');
    expect(here.tellTabsSigningOut).not.toHaveBeenCalled();
    expect(here.tellTabsStillHere).not.toHaveBeenCalled();
  });
});
