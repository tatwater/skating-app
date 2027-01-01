import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOARD_NOON } from '@/test/boardNow';
import { convexReact, fakes, resetFakes } from '../testMocks';

vi.mock('convex/react', () => convexReact);

import {
  camera,
  changed,
  HOUR,
  LINKED,
  LIVE,
  listOf,
  MANY,
  MINUTE,
  OFF,
  STILL,
} from './camFixtures';
import { agedCams, useLakeCams } from './useLakeCams';
import { openCams, useOpenCams } from './useOpenCams';

beforeEach(() => {
  resetFakes();
  vi.useFakeTimers({ now: BOARD_NOON });
});
afterEach(() => vi.useRealTimers());

const lake = (cams = MANY) => ({ cams: agedCams(cams, BOARD_NOON), now: BOARD_NOON });

describe('a lake’s cameras on a page that stays open', () => {
  it('age by themselves, with nothing new from the server', () => {
    fakes.queries.set('lakeCams:listForBody', listOf([STILL, LIVE, LINKED]));
    const { result } = renderHook(() => useLakeCams('mascoma'));
    const at = (hours: number) => {
      act(() => {
        vi.setSystemTime(BOARD_NOON + hours * HOUR);
        vi.advanceTimersByTime(MINUTE);
      });
      return Object.fromEntries(
        result.current?.cams.map(({ _id, shows }) => [
          _id,
          shows.as === 'picture' ? shows.age : shows.as,
        ]) ?? [],
      );
    };
    expect(at(0)).toEqual({ cam1: 'fresh', cam2: 'video', cam3: 'link' });
    expect(at(4)).toEqual({ cam1: 'fresh', cam2: 'off', cam3: 'link' });
    expect(at(6)).toEqual({ cam1: 'last', cam2: 'off', cam3: 'link' });
    expect(at(24)).toEqual({ cam1: 'old', cam2: 'off', cam3: 'link' });
    expect(at(72)).toEqual({ cam1: 'off', cam2: 'off', cam3: 'link' });
    // Those that went off are listed after the one that hasn't.
    expect(result.current?.cams.map(({ _id }) => _id)).toEqual(['cam3', 'cam1', 'cam2']);
  });

  it('a phone whose clock is behind never makes a picture younger', () => {
    vi.setSystemTime(BOARD_NOON - 10 * HOUR);
    fakes.queries.set('lakeCams:listForBody', listOf([camera({ shows: changed(7 * HOUR) })]));
    const { result } = renderHook(() => useLakeCams('mascoma'));
    expect(result.current?.cams[0]?.shows).toMatchObject({ age: 'last' });
  });

  it('and its pictures still age while the page is open, on that same clock', () => {
    vi.setSystemTime(BOARD_NOON - 10 * HOUR);
    fakes.queries.set('lakeCams:listForBody', listOf([camera({ shows: changed(5 * HOUR) })]));
    const { result } = renderHook(() => useLakeCams('mascoma'));
    expect(result.current?.cams[0]?.shows).toMatchObject({ age: 'fresh' });
    act(() => {
      vi.setSystemTime(BOARD_NOON - 8 * HOUR);
      vi.advanceTimersByTime(MINUTE);
    });
    expect(result.current?.cams[0]?.shows).toMatchObject({ age: 'last' });
  });

  it('asks nothing with no lake, and says it’s loading until there’s an answer', () => {
    expect(renderHook(() => useLakeCams(null)).result.current).toBeUndefined();
    expect(fakes.calls).toEqual([]);
  });
});

describe('which one is open', () => {
  it('is a lake’s only camera, and a list where it has several', () => {
    expect(openCams(lake([STILL]), true, {}).cam?._id).toBe('cam1');
    expect(openCams(lake(), true, {}).cam).toBeUndefined();
    expect(openCams(lake([STILL]), false, {}).cam).toBeUndefined();
  });

  it('is those on one spot, less any that have gone', () => {
    const { spot, cam } = openCams(lake(), true, { spot: 'cam1,cam5,gone' });
    expect(spot?.map(({ _id }) => _id)).toEqual(['cam1', 'cam5']);
    expect(cam).toBeUndefined();
  });

  it('never opens another in place of one we no longer show', () => {
    expect(openCams(lake([STILL]), true, { cam: 'gone' })).toMatchObject({
      cam: undefined,
      gone: true,
    });
    // Still loading isn't gone.
    expect(openCams(undefined, true, { cam: 'cam1' }).gone).toBe(false);
  });
});

describe('counting an opening', () => {
  const count = () => fakes.mutations.get('lakeCams:countOpen') as ReturnType<typeof vi.fn>;
  const view = (search: { cam?: string }, open = true) =>
    renderHook(({ s, o }) => useOpenCams('mascoma', o, s), {
      initialProps: { s: search, o: open },
    });

  it('is once for as long as it’s the one open, whatever it shows next', () => {
    fakes.queries.set('lakeCams:listForBody', listOf(MANY));
    const { rerender } = view({ cam: 'cam1' });
    expect(count()).toHaveBeenCalledExactlyOnceWith({ cameraId: 'cam1' });
    fakes.queries.set('lakeCams:listForBody', listOf([camera({ shows: changed(0) }), OFF]));
    rerender({ s: { cam: 'cam1' }, o: true });
    act(() => void vi.advanceTimersByTime(HOUR));
    expect(count()).toHaveBeenCalledOnce();
  });

  it('is another for the next camera, and for the same one opened again', () => {
    fakes.queries.set('lakeCams:listForBody', listOf(MANY));
    const { rerender } = view({ cam: 'cam1' });
    rerender({ s: { cam: 'cam2' }, o: true });
    rerender({ s: { cam: 'cam2' }, o: false });
    rerender({ s: { cam: 'cam2' }, o: true });
    expect(count().mock.calls).toEqual([
      [{ cameraId: 'cam1' }],
      [{ cameraId: 'cam2' }],
      [{ cameraId: 'cam2' }],
    ]);
  });

  it('is none for a list, a page with them closed, or one we don’t show', () => {
    fakes.queries.set('lakeCams:listForBody', listOf(MANY));
    view({});
    view({ cam: 'cam1' }, false);
    view({ cam: 'gone' });
    expect(count()).not.toHaveBeenCalled();
  });

  it('a count that fails is let go', async () => {
    fakes.queries.set('lakeCams:listForBody', listOf([STILL]));
    fakes.mutations.set('lakeCams:countOpen', vi.fn().mockRejectedValue(new Error('offline')));
    view({});
    await act(async () => {});
    expect(count()).toHaveBeenCalledOnce();
  });
});
