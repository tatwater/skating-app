import { EXPENSIVE_RUN_REFUSAL } from '@skating/core';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { KeysProvider } from '@/lib/keys';

import { stubJsdomAnimations } from '../body/tabs/jsdomStubs';
import { FILL_HISTORY, FillHistoryPress, FillHistoryPressView } from '../FillHistoryPress';
import { ImageryActions } from './imagery/ImageryActions';
import { NOW as IMAGERY_NOW, RUNNING_PAGE } from './imagery/imageryFixtures';
import * as IW from './imagery/imageryWords';
import type { ImageryWrites } from './imagery/useImageryWrites';
import type { WeatherWrites } from './weather/useWeatherWrites';
import { WeatherActions } from './weather/WeatherActions';
import { APPEND_CRON, NORMAL_PAGE, REPAIR_CRON } from './weather/weatherFixtures';
import * as WW from './weather/weatherWords';

/**
 * **The expensive presses an admin without the grant sees** (D425): Weather's *Repair gaps now*,
 * Imagery's *Retry failed* and Seasons' *Fill history* — each drawn disabled, still reachable by
 * keyboard, its reason both its tooltip and its accessible description, and never sent. Rollovers'
 * two are in `RolloverPresses.test.tsx`. The bar's other presses ask no grant.
 */

/** The viewer, as `useRole` answers (only `FillHistoryPress` asks it here). */
const role = vi.hoisted(() => ({
  isLoading: false,
  held: new Set<string>(['season.settings', 'machinery.expensive']),
}));
vi.mock('@/lib/useRole', () => ({
  useRole: () => ({ isLoading: role.isLoading, can: (c: string) => role.held.has(c) }),
}));

beforeAll(stubJsdomAnimations);

/** The press is locked: disabled yet focusable, why read with its name and shown on focus. */
async function expectLocked(button: HTMLElement) {
  expect(button).toHaveAttribute('aria-disabled', 'true');
  expect(button).not.toHaveAttribute('disabled');
  act(() => button.focus());
  expect(button).toHaveFocus();
  expect(button).toHaveAccessibleDescription(EXPENSIVE_RUN_REFUSAL);
  fireEvent.focus(button);
  await waitFor(() =>
    expect(document.querySelector('[data-slot=tooltip-body]')).toHaveTextContent(
      EXPENSIVE_RUN_REFUSAL,
    ),
  );
}

describe('Weather: Repair gaps now', () => {
  const writes = (): WeatherWrites => ({
    runNow: vi.fn(async () => true),
    repairGapsNow: vi.fn(async () => true),
  });
  const mount = (w: WeatherWrites, canRunExpensive: boolean) =>
    render(
      <WeatherActions
        page={NORMAL_PAGE}
        cron={APPEND_CRON}
        meterWeighted={null}
        writes={w}
        canRunExpensive={canRunExpensive}
      />,
      { wrapper: KeysProvider },
    );

  it('locked without the grant, and never sent; Run now is not', async () => {
    const w = writes();
    mount(w, false);
    const repair = screen.getByRole('button', { name: WW.REPAIR_GAPS_NOW });
    await expectLocked(repair);
    fireEvent.click(repair);
    expect(w.repairGapsNow).not.toHaveBeenCalled();
    const run = screen.getByRole('button', { name: WW.RUN_NOW });
    expect(run).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('Run now on the repair itself is the same press: locked the same way', async () => {
    const w = writes();
    render(
      <WeatherActions
        page={NORMAL_PAGE}
        cron={REPAIR_CRON}
        meterWeighted={null}
        writes={w}
        canRunExpensive={false}
      />,
      { wrapper: KeysProvider },
    );
    const run = screen.getByRole('button', { name: WW.RUN_NOW });
    await expectLocked(run);
    fireEvent.click(run);
    expect(w.runNow).not.toHaveBeenCalled();
  });

  it('with the grant, pressed as before', async () => {
    const w = writes();
    mount(w, true);
    const repair = screen.getByRole('button', { name: WW.REPAIR_GAPS_NOW });
    expect(repair).not.toHaveAttribute('aria-disabled', 'true');
    expect(repair).not.toHaveAccessibleDescription(EXPENSIVE_RUN_REFUSAL);
    fireEvent.click(repair);
    await waitFor(() => expect(w.repairGapsNow).toHaveBeenCalledTimes(1));
  });
});

describe('Imagery: Retry failed', () => {
  const writes = (): ImageryWrites => ({
    start: vi.fn(async () => true),
    pause: vi.fn(async () => true),
    pollNow: vi.fn(async () => true),
    retryFailed: vi.fn(async () => true),
    tryAgainNow: vi.fn(async () => true),
  });
  const mount = (w: ImageryWrites, canRunExpensive: boolean) =>
    render(
      <ImageryActions
        view={RUNNING_PAGE}
        now={IMAGERY_NOW}
        writes={w}
        canRunExpensive={canRunExpensive}
      />,
      { wrapper: KeysProvider },
    );
  const retry = () =>
    screen.getByRole('button', { name: IW.retryFailedLabel(RUNNING_PAGE.counts.failed) });

  it('locked without the grant, and never sent; Pause is not', async () => {
    const w = writes();
    mount(w, false);
    await expectLocked(retry());
    fireEvent.click(retry());
    expect(w.retryFailed).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: IW.PAUSE })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('with the grant, pressed as before', async () => {
    const w = writes();
    mount(w, true);
    fireEvent.click(retry());
    await waitFor(() => expect(w.retryFailed).toHaveBeenCalledWith(RUNNING_PAGE.season));
  });
});

describe('Seasons: Fill history', () => {
  it('locked without the grant, and never pressed', async () => {
    const onPress = vi.fn();
    render(<FillHistoryPressView busy={false} onPress={onPress} canRun={false} />);
    const button = screen.getByRole('button', { name: FILL_HISTORY });
    await expectLocked(button);
    fireEvent.click(button);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('wired: locked only for an admin who may save the settings but lacks the grant', () => {
    const draw = (isLoading: boolean, held: string[]) => {
      role.isLoading = isLoading;
      role.held = new Set(held);
      const { unmount } = render(<FillHistoryPress busy={false} onPress={vi.fn()} />);
      const locked = screen.getByRole('button', { name: FILL_HISTORY }).hasAttribute('data-locked');
      unmount();
      return locked;
    };
    expect(draw(false, ['season.settings'])).toBe(true);
    expect(draw(false, ['season.settings', 'machinery.expensive'])).toBe(false);
    // Loading, or on their way out (no settings write at all): as before, the server says why.
    expect(draw(true, [])).toBe(false);
    expect(draw(false, [])).toBe(false);
  });

  it('with the grant, pressed as before; busy while its write is out', () => {
    const onPress = vi.fn();
    const { rerender } = render(<FillHistoryPressView busy={false} onPress={onPress} canRun />);
    fireEvent.click(screen.getByRole('button', { name: FILL_HISTORY }));
    expect(onPress).toHaveBeenCalledTimes(1);
    rerender(<FillHistoryPressView busy onPress={onPress} canRun />);
    expect(screen.getByRole('button', { name: FILL_HISTORY })).toBeDisabled();
  });
});
