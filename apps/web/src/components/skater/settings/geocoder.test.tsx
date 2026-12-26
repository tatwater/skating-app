import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const toast = vi.hoisted(() => vi.fn());
vi.mock('../../kit/toast', () => ({ toast }));

import {
  resetGeocoderSession,
  SUGGEST_DEBOUNCE_MS,
  type SuggestFn,
  type SuggestResult,
  useAddressSuggestions,
} from './geocoder';

const ATTR = 'Powered by Geoapify | © OpenStreetMap contributors';
const ok = (labels: string[] = []): SuggestResult => ({
  status: 'ok',
  attribution: ATTR,
  suggestions: labels.map((label, i) => ({ label, lat: 43.7 + i, lng: -72.3 })),
});
const off: SuggestResult = { status: 'unavailable', reason: 'off', suggestions: [] };
const quota: SuggestResult = { status: 'unavailable', reason: 'quota', suggestions: [] };
const error: SuggestResult = { status: 'unavailable', reason: 'error', suggestions: [] };

beforeEach(() => {
  vi.useFakeTimers();
  resetGeocoderSession();
  toast.mockClear();
});
afterEach(() => vi.useRealTimers());

async function settle() {
  await act(async () => {
    await vi.runOnlyPendingTimersAsync();
  });
}

function hook(suggest: SuggestFn, text = '') {
  return renderHook(({ t }) => useAddressSuggestions(t, suggest), { initialProps: { t: text } });
}

describe('useAddressSuggestions', () => {
  it('learns "off" from a free empty ask and stays off for the session', async () => {
    const suggest = vi.fn<SuggestFn>().mockResolvedValue(off);
    const { result, rerender } = hook(suggest);
    expect(result.current.state).toBe('unknown');
    await settle();
    expect(suggest).toHaveBeenCalledWith({ text: '' });
    expect(result.current.state).toBe('off');
    rerender({ t: '14 School' });
    await settle();
    expect(suggest).toHaveBeenCalledTimes(1);
    // A second field this session never asks at all.
    const again = hook(suggest);
    expect(again.result.current.state).toBe('off');
    expect(suggest).toHaveBeenCalledTimes(1);
  });

  it('learns "on" once: a field mounted later this session draws at once, asking nothing', async () => {
    const suggest = vi.fn<SuggestFn>().mockResolvedValue(ok());
    const first = hook(suggest);
    await settle();
    expect(first.result.current).toEqual({ state: 'idle', attribution: ATTR });
    first.unmount();
    const again = hook(suggest);
    expect(again.result.current).toEqual({ state: 'idle', attribution: ATTR });
    await settle();
    expect(suggest).toHaveBeenCalledOnce();
  });

  it('debounces: one call per pause, none under three characters', async () => {
    const suggest = vi
      .fn<SuggestFn>()
      .mockResolvedValueOnce(ok())
      .mockResolvedValue(ok(['14 School Street, Hanover, NH 03755, USA']));
    const { result, rerender } = hook(suggest);
    await settle();
    expect(result.current).toEqual({ state: 'idle', attribution: ATTR });
    rerender({ t: '14' });
    await settle();
    expect(suggest).toHaveBeenCalledTimes(1);
    rerender({ t: '14 S' });
    rerender({ t: '14 Sc' });
    rerender({ t: '14 School' });
    expect(result.current.state).toBe('loading');
    await act(async () => {
      vi.advanceTimersByTime(SUGGEST_DEBOUNCE_MS - 1);
    });
    expect(suggest).toHaveBeenCalledTimes(1);
    await settle();
    expect(suggest).toHaveBeenCalledTimes(2);
    expect(suggest).toHaveBeenLastCalledWith({ text: '14 School' });
    expect(result.current).toMatchObject({ state: 'ok', attribution: ATTR });
    // While the next one is out, the last list holds.
    rerender({ t: '14 School S' });
    expect(result.current).toMatchObject({ state: 'loading' });
    expect(result.current.state === 'loading' && result.current.suggestions).toHaveLength(1);
    rerender({ t: '1' });
    expect(result.current).toEqual({ state: 'idle', attribution: ATTR });
  });

  it('a space at either end asks nothing new, and the answer up still stands', async () => {
    const suggest = vi.fn<SuggestFn>().mockResolvedValue(ok(['9 Elm Street, Lebanon, NH']));
    const { result, rerender } = hook(suggest);
    await settle();
    rerender({ t: '9 Elm' });
    await settle();
    expect(result.current.state).toBe('ok');
    const calls = suggest.mock.calls.length;
    rerender({ t: ' 9 Elm ' });
    expect(result.current.state).toBe('ok');
    await settle();
    expect(suggest).toHaveBeenCalledTimes(calls);
  });

  it('draws an answer that lands after typing went on, while the field still starts with it', async () => {
    // Each ask is answered when the test says, as a slow action is.
    const answers: Array<(r: SuggestResult) => void> = [];
    const suggest = vi.fn<SuggestFn>(
      () => new Promise<SuggestResult>((resolve) => answers.push(resolve)),
    );
    const { result, rerender } = hook(suggest);
    await act(async () => answers.shift()?.(ok()));
    rerender({ t: '1108 Rt' });
    await act(async () => vi.advanceTimersByTime(SUGGEST_DEBOUNCE_MS));
    rerender({ t: '1108 Rte 12' });
    await act(async () => vi.advanceTimersByTime(SUGGEST_DEBOUNCE_MS));
    expect(suggest).toHaveBeenCalledTimes(3);
    const [broad, narrow] = [answers.shift(), answers.shift()];
    // The broader ask lands first: drawn, while the field's own is still out.
    await act(async () => broad?.(ok(['1108 Route 12A, Plainfield, NH'])));
    expect(result.current).toMatchObject({
      state: 'loading',
      suggestions: [{ label: '1108 Route 12A, Plainfield, NH' }],
    });
    await act(async () => narrow?.(ok(['1108 Route 12A, Plainfield, NH 03781'])));
    expect(result.current).toMatchObject({
      state: 'ok',
      suggestions: [{ label: '1108 Route 12A, Plainfield, NH 03781' }],
    });
  });

  it('never draws an older answer over a newer one, nor one the field has moved away from', async () => {
    const answers: Array<(r: SuggestResult) => void> = [];
    const suggest = vi.fn<SuggestFn>(
      () => new Promise<SuggestResult>((resolve) => answers.push(resolve)),
    );
    const { result, rerender } = hook(suggest);
    await act(async () => answers.shift()?.(ok()));
    rerender({ t: '14 Sc' });
    await act(async () => vi.advanceTimersByTime(SUGGEST_DEBOUNCE_MS));
    rerender({ t: '14 School' });
    await act(async () => vi.advanceTimersByTime(SUGGEST_DEBOUNCE_MS));
    const [older, newer] = [answers.shift(), answers.shift()];
    await act(async () => newer?.(ok(['14 School Street'])));
    await act(async () => older?.(ok(['14 Scott Road'])));
    expect(result.current).toMatchObject({
      state: 'ok',
      suggestions: [{ label: '14 School Street' }],
    });
    // Typed over: the answer to what it no longer says, or a late refusal, isn't drawn.
    rerender({ t: '22 Main' });
    await act(async () => vi.advanceTimersByTime(SUGGEST_DEBOUNCE_MS));
    rerender({ t: '9 Elm' });
    await act(async () => vi.advanceTimersByTime(SUGGEST_DEBOUNCE_MS));
    await act(async () => answers.shift()?.(ok(['22 Main Street'])));
    expect(result.current).toMatchObject({
      state: 'loading',
      suggestions: [{ label: '14 School Street' }],
    });
    rerender({ t: '9 Elm St' });
    await act(async () => answers.shift()?.(error));
    expect(result.current.state).toBe('loading');
  });

  it('a failed ask of the field’s own isn’t covered by an older answer landing after it', async () => {
    const answers: Array<{ ok: (r: SuggestResult) => void; fail: (e: Error) => void }> = [];
    const suggest = vi.fn<SuggestFn>(
      () =>
        new Promise<SuggestResult>((ok, fail) => {
          answers.push({ ok, fail });
        }),
    );
    const { result, rerender } = hook(suggest);
    await act(async () => answers.shift()?.ok(ok()));
    rerender({ t: '14 Sc' });
    await act(async () => vi.advanceTimersByTime(SUGGEST_DEBOUNCE_MS));
    rerender({ t: '14 School' });
    await act(async () => vi.advanceTimersByTime(SUGGEST_DEBOUNCE_MS));
    const [older, own] = [answers.shift(), answers.shift()];
    await act(async () => own?.fail(new Error('network')));
    expect(result.current.state).toBe('error');
    await act(async () => older?.ok(ok(['14 Scott Road'])));
    expect(result.current.state).toBe('error');
  });

  it('a quota refusal stops every call for the rest of the session', async () => {
    const suggest = vi.fn<SuggestFn>().mockResolvedValueOnce(ok()).mockResolvedValue(quota);
    const { result, rerender } = hook(suggest);
    await settle();
    rerender({ t: 'Main Street' });
    await settle();
    expect(result.current.state).toBe('quota');
    rerender({ t: 'Main Street, Hanover' });
    await settle();
    expect(suggest).toHaveBeenCalledTimes(2);
  });

  it('our own limit’s refusal is a toast in its words, once, however many keystrokes follow', async () => {
    const refused: SuggestResult = {
      status: 'unavailable',
      reason: 'quota',
      suggestions: [],
      refusal: {
        code: 'rate_limited',
        message: 'You can search addresses again in about 3 hours.',
        limit: 'addressSuggest',
        retryAt: 0,
      },
    };
    const suggest = vi.fn<SuggestFn>().mockResolvedValueOnce(ok()).mockResolvedValue(refused);
    const a = hook(suggest);
    const b = hook(suggest);
    await settle();
    a.rerender({ t: 'Main St' });
    b.rerender({ t: 'Elm St' });
    await settle();
    a.rerender({ t: 'Main Street' });
    await settle();
    expect(a.result.current.state).toBe('quota');
    expect(toast).toHaveBeenCalledOnce();
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'You can search addresses again in about 3 hours.' }),
    );
  });

  it('the provider’s own quota keeps the quiet state, no toast', async () => {
    const suggest = vi.fn<SuggestFn>().mockResolvedValueOnce(ok()).mockResolvedValue(quota);
    const { result, rerender } = hook(suggest);
    await settle();
    rerender({ t: 'Main Street' });
    await settle();
    expect(result.current.state).toBe('quota');
    expect(toast).not.toHaveBeenCalled();
  });

  it('a limit hit elsewhere while this field waited stops it too', async () => {
    const suggest = vi.fn<SuggestFn>().mockResolvedValueOnce(ok()).mockResolvedValue(quota);
    const a = hook(suggest);
    const b = hook(suggest);
    await settle();
    a.rerender({ t: 'Main St' });
    b.rerender({ t: 'Elm St' });
    // a's call goes out first and latches the session; b's timer then finds the latch.
    await act(async () => {
      vi.advanceTimersByTime(SUGGEST_DEBOUNCE_MS);
    });
    await settle();
    expect(b.result.current.state).toBe('quota');
    expect(suggest.mock.calls.filter(([a1]) => a1.text !== '').length).toBeLessThanOrEqual(2);
  });

  it('an error keeps the field, says so, and tries again on the next pause', async () => {
    const suggest = vi
      .fn<SuggestFn>()
      .mockResolvedValueOnce(ok())
      .mockResolvedValueOnce(error)
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValue(ok(['Elm Street, Lebanon, NH']));
    const { result, rerender } = hook(suggest);
    await settle();
    rerender({ t: 'Elm' });
    await settle();
    expect(result.current).toEqual({ state: 'error', attribution: ATTR });
    rerender({ t: 'Elm S' });
    await settle();
    expect(result.current.state).toBe('error');
    rerender({ t: 'Elm St' });
    await settle();
    expect(result.current.state).toBe('ok');
  });

  it('a failed first ask is an error, not "off"', async () => {
    const suggest = vi.fn<SuggestFn>().mockRejectedValue(new Error('down'));
    const { result } = hook(suggest);
    await settle();
    expect(result.current).toEqual({ state: 'error', attribution: null });
  });

  it.each([
    ['on', ok(), { state: 'idle', attribution: ATTR }],
    ['off', off, { state: 'off' }],
  ] as const)(
    'a probe answered after its field unmounted still teaches the session "%s"',
    async (_, answer, drawn) => {
      let resolve: (r: SuggestResult) => void = () => {};
      const suggest = vi.fn<SuggestFn>(() => new Promise((r) => (resolve = r)));
      const { result, unmount } = hook(suggest);
      unmount();
      await act(async () => resolve(answer));
      // The gone field draws nothing new; the next one draws what was learned, asking nothing.
      expect(result.current).toEqual({ state: 'unknown' });
      const again = hook(suggest);
      expect(again.result.current).toEqual(drawn);
      await settle();
      expect(suggest).toHaveBeenCalledOnce();
    },
  );
});
