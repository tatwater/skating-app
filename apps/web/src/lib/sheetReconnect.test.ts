import {
  HELD_WAKE_SLACK_MS,
  type LimitRefusal,
  type PostDraft,
  type PostSheet,
} from '@skating/core';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { endGpxRun, type GpxRun, startGpxRun } from './gpxRuns';
import { whenSheetPhotosSettled } from './sheetPhotos';
import { useResendOnReconnect } from './sheetReconnect';
import {
  bindSheetOwner,
  getSheet,
  getSheetHeld,
  getSheetResend,
  resetSheetStoreForTests,
  type SheetSender,
  type SheetSendOutcome,
  sendSheet,
  setSheet,
  updateSheet,
} from './sheetStore';
import { installFakeStore, openSheet, stubObjectUrls } from './sheetStore.fixtures';
import type { ConnectionStatus } from './useConnection';

vi.mock('../components/photoPipeline', () => import('./sheetPhotoPipeline.fake'));

const connection = vi.hoisted(() => ({ status: 'online' as ConnectionStatus }));
vi.mock('./useConnection', () => ({ useConnection: () => ({ status: connection.status }) }));

function attemptAt(post: PostSheet, patch: Partial<PostDraft> = {}): PostDraft {
  return {
    kind: 'post',
    id: post.draftId,
    idempotencyKey: post.idempotencyKey,
    status: 'pending',
    reports: [],
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  };
}

const POSTED: SheetSendOutcome = { kind: 'posted', postId: 'post-1', reportId: 'report-1' };

/** *Post* pressed while the network was gone: the send itself answers a transient failure. */
async function pressPostOffline(): Promise<PostSheet> {
  const post = openSheet();
  setSheet(post);
  await sendSheet(async (p) => ({
    kind: 'refused',
    message: 'No connection.',
    draft: attemptAt(p),
  }));
  return post;
}

function mount(send: ReturnType<typeof vi.fn>, onResult = vi.fn()) {
  const view = renderHook(() => useResendOnReconnect(send as never, onResult));
  const go = (status: ConnectionStatus) => {
    connection.status = status;
    act(() => view.rerender());
  };
  return { ...view, go, onResult };
}

beforeEach(async () => {
  await whenSheetPhotosSettled();
  stubObjectUrls();
  installFakeStore();
  bindSheetOwner('user_a');
  connection.status = 'online';
});

afterEach(() => {
  resetSheetStoreForTests();
  window.localStorage.clear();
});

describe('resending on reconnect', () => {
  it('an unedited Post that failed offline goes out when the connection comes back', async () => {
    const post = await pressPostOffline();
    expect(getSheetResend()).toBe('waiting');
    const send = vi.fn(async (_post: PostSheet, _attempt: PostDraft | null) => POSTED);
    const { go, onResult } = mount(send);
    go('offline');
    expect(send).not.toHaveBeenCalled();
    go('online');
    await waitFor(() => expect(onResult).toHaveBeenCalledWith({ ...POSTED, stillOpen: true }));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]).toEqual(post);
    expect(getSheetResend()).toBe('none');
  });

  it('a Post edited after the failure stays put: *Post* is the author’s again', async () => {
    await pressPostOffline();
    updateSheet((p) => ({ ...p, title: 'Changed my mind' }));
    const send = vi.fn(async () => POSTED);
    const { go, onResult } = mount(send);
    go('connecting');
    go('online');
    await Promise.resolve();
    expect(send).not.toHaveBeenCalled();
    expect(onResult).not.toHaveBeenCalled();
  });

  it('sends nothing on mount while already online — only the way into online fires it', async () => {
    await pressPostOffline();
    const send = vi.fn(async () => POSTED);
    const { go } = mount(send);
    go('online');
    await Promise.resolve();
    expect(send).not.toHaveBeenCalled();
    expect(getSheetResend()).toBe('waiting');
  });

  it('a resend that fails transiently again reports it and keeps waiting for the next return', async () => {
    const post = await pressPostOffline();
    const send = vi.fn(async () => ({
      kind: 'refused' as const,
      message: 'Still no connection.',
      draft: attemptAt(post, { status: 'creating' }),
    }));
    const { go, onResult } = mount(send);
    go('offline');
    go('online');
    await waitFor(() =>
      expect(onResult).toHaveBeenCalledWith({ kind: 'refused', message: 'Still no connection.' }),
    );
    expect(getSheetResend()).toBe('waiting');
  });

  describe('an answer that comes back after the author moved on', () => {
    function held() {
      let answer: (outcome: SheetSendOutcome) => void = () => {};
      const send = vi.fn(
        () =>
          new Promise<SheetSendOutcome>((resolve) => {
            answer = resolve;
          }),
      );
      return { send, answer: (outcome: SheetSendOutcome) => answer(outcome) };
    }

    it('a landed resend for a sheet since replaced is not handed on — the new draft stays', async () => {
      await pressPostOffline();
      const { send, answer } = held();
      const { go, onResult } = mount(send);
      go('offline');
      go('online');
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      const next = { ...openSheet(), title: 'The new one' };
      setSheet(next);
      await act(async () => answer(POSTED));
      await whenSheetPhotosSettled();
      expect(onResult).not.toHaveBeenCalled();
      expect(getSheet()?.draftId).toBe(next.draftId);
    });

    it('a refused resend for a sheet since replaced is not handed on either', async () => {
      const post = await pressPostOffline();
      const { send, answer } = held();
      const { go, onResult } = mount(send);
      go('offline');
      go('online');
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      setSheet(openSheet());
      await act(async () =>
        answer({ kind: 'refused', message: 'No connection.', draft: attemptAt(post) }),
      );
      expect(onResult).not.toHaveBeenCalled();
    });

    it('a resend that lands after the console unmounted reaches no one', async () => {
      await pressPostOffline();
      const { send, answer } = held();
      const { go, onResult, unmount } = mount(send);
      go('offline');
      go('online');
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      unmount();
      await act(async () => answer(POSTED));
      expect(onResult).not.toHaveBeenCalled();
      expect(getSheet()).toBeNull();
    });

    it('nothing goes, when they leave the sheet while the resend waits for a file', async () => {
      const post = await pressPostOffline();
      const run = startGpxRun(post.draftId, 'r', new File([''], 'a.gpx')) as GpxRun;
      const send = vi.fn(async () => POSTED);
      const { go, unmount } = mount(send);
      go('offline');
      go('online');
      unmount();
      endGpxRun(run);
      await act(() => new Promise((r) => setTimeout(r, 0)));
      expect(send).not.toHaveBeenCalled();
      expect(getSheetResend()).toBe('waiting');
    });

    it('nothing goes when the connection drops again while it waits, and the next return sends it', async () => {
      const post = await pressPostOffline();
      const run = startGpxRun(post.draftId, 'r', new File([''], 'a.gpx')) as GpxRun;
      const send = vi.fn(async () => POSTED);
      const { go, onResult } = mount(send);
      go('offline');
      go('online');
      go('offline');
      endGpxRun(run);
      await act(() => new Promise((r) => setTimeout(r, 0)));
      expect(send).not.toHaveBeenCalled();
      go('online');
      await waitFor(() => expect(onResult).toHaveBeenCalledWith({ ...POSTED, stillOpen: true }));
      expect(send).toHaveBeenCalledTimes(1);
    });

    it('a refused resend for the sheet still open is handed on', async () => {
      const post = await pressPostOffline();
      const { send, answer } = held();
      const { go, onResult } = mount(send);
      go('offline');
      go('online');
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      await act(async () =>
        answer({ kind: 'refused', message: 'No connection.', draft: attemptAt(post) }),
      );
      expect(onResult).toHaveBeenCalledWith({ kind: 'refused', message: 'No connection.' });
    });
  });
});

describe('a Post a limit held, with the tab left open and online', () => {
  function refusalAt(retryAt: number | null): LimitRefusal {
    return { code: 'rate_limited', message: 'You can send it soon.', limit: 'report', retryAt };
  }

  /** *Post* pressed and refused by a limit whose window clears at `retryAt`. */
  async function pressPostHeld(retryAt: number | null): Promise<PostSheet> {
    const post = openSheet();
    setSheet(post);
    await sendSheet(async (p) => ({
      kind: 'refused',
      message: 'You can send it soon.',
      draft: attemptAt(p),
      refusal: refusalAt(retryAt),
    }));
    return post;
  }

  /**
   * Back to real time, with any wake still pending run first. The fake store's answers are not
   * among what waits here: they ride a clock of their own (`createFakeClock`).
   */
  async function realTimers() {
    if (!vi.isFakeTimers()) return;
    await vi.runOnlyPendingTimersAsync();
    vi.useRealTimers();
  }

  afterEach(realTimers);

  it('sends itself a little after the window the refusal named, and not before', async () => {
    const post = await pressPostHeld(Date.now() + 60_000);
    expect(getSheetHeld()).toMatchObject({ draftId: post.draftId });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const send = vi.fn(async (_post: PostSheet, _attempt: PostDraft | null) => POSTED);
    const { onResult } = mount(send);
    await vi.advanceTimersByTimeAsync(60_000 + HELD_WAKE_SLACK_MS - 1_000);
    expect(send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000);
    await realTimers();
    await waitFor(() => expect(onResult).toHaveBeenCalledWith({ ...POSTED, stillOpen: true }));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]).toEqual(post);
    expect(getSheetHeld()).toBeNull();
  });

  it('refused again, it waits for the next window the refusal names', async () => {
    const post = await pressPostHeld(Date.now() + 1_000);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const send = vi
      .fn<SheetSender>()
      .mockResolvedValueOnce({
        kind: 'refused',
        message: 'You can send it soon.',
        draft: attemptAt(post),
        refusal: refusalAt(Date.now() + 30_000),
      })
      .mockResolvedValue(POSTED);
    const { onResult } = mount(send);
    await vi.advanceTimersByTimeAsync(1_000 + HELD_WAKE_SLACK_MS);
    expect(send).toHaveBeenCalledTimes(1);
    expect(onResult).toHaveBeenCalledWith(expect.objectContaining({ kind: 'refused' }));
    await vi.advanceTimersByTimeAsync(30_000 + HELD_WAKE_SLACK_MS);
    expect(send).toHaveBeenCalledTimes(2);
    await realTimers();
    await waitFor(() => expect(onResult).toHaveBeenCalledWith({ ...POSTED, stillOpen: true }));
  });

  it('a Post changed after the refusal is the author’s to send: the wake sends nothing', async () => {
    await pressPostHeld(Date.now() + 1_000);
    updateSheet((p) => ({ ...p, title: 'Changed my mind' }));
    expect(getSheetHeld()).toBeNull();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const send = vi.fn(async () => POSTED);
    mount(send);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(send).not.toHaveBeenCalled();
  });

  it('a refusal that names no time sets no timer: nothing to wait for', async () => {
    await pressPostHeld(null);
    expect(getSheetHeld()).toBeNull();
    expect(getSheetResend()).toBe('waiting');
  });

  it('offline when the window clears, it waits for the way back into online', async () => {
    await pressPostHeld(Date.now() + 1_000);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const send = vi.fn(async () => POSTED);
    const { go } = mount(send);
    go('offline');
    await vi.advanceTimersByTimeAsync(1_000 + HELD_WAKE_SLACK_MS);
    expect(send).not.toHaveBeenCalled();
    await realTimers();
    go('online');
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  });
});
