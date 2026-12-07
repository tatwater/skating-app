import { EXPENSIVE_RUN_REFUSAL } from '@skating/core';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ConvexError } from 'convex/values';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeysProvider } from '@/lib/keys';

import { stubJsdomAnimations } from '../../../body/tabs/jsdomStubs';
import type { Receipt } from '../../../shell/undo';
import type { DryRunReceipt, ResumeReceipt, RolloverSeasonsRead } from '../rolloversModel';
import {
  DRY_RUN_56,
  DRY_RUNNING,
  MEASURED,
  MEASURED_JULY,
  NOW,
  PASS_DONE,
  REFUSALS,
  rowOf,
  SEASONS,
  SEASONS_FRESH,
  SEASONS_JULY_MEASURED,
  SEASONS_STOPPED,
  seasonsOf,
  ZONE,
} from './seasonFixtures';
import * as W from './seasonWords';

/**
 * ***Dry run now*** and ***Resume the pass***: the presses and their one write path, over a fake
 * server — never the real mutations (a dry run reads the whole corpus and writes its record; a
 * resume restarts the pass). The kit's toast is stood in to read what was said.
 */

const toasts = vi.fn();
vi.doMock('@/components/kit/toast', async (orig) => ({
  ...(await orig<typeof import('@/components/kit/toast')>()),
  toast: (o: unknown) => toasts(o),
}));

const { RolloverPressesView } = await import('./RolloverPresses');
const { useRolloverWrites } = await import('./useRolloverPresses');

const RECEIPT = { runId: 'k17new', season: 2027, expected: MEASURED } as unknown as DryRunReceipt;
const RESUMED = { action: 'restart', season: 2026 } as ResumeReceipt;

const announce = vi.fn<(r: Receipt) => Promise<void>>(async () => {});
const onSelect = vi.fn();
const dryRunStanding = vi.fn<() => Promise<DryRunReceipt>>();
const resumePass = vi.fn<() => Promise<ResumeReceipt>>();

function Harness({
  which,
  seasons,
  canPress = true,
  canRunExpensive = true,
}: {
  which: 'standing' | 'recurrence';
  seasons: RolloverSeasonsRead | null | undefined;
  canPress?: boolean;
  canRunExpensive?: boolean;
}) {
  const writes = useRolloverWrites({ server: { dryRunStanding, resumePass }, announce });
  return (
    <RolloverPressesView
      which={which}
      seasons={seasons}
      now={NOW}
      onSelect={onSelect}
      canPress={canPress}
      canRunExpensive={canRunExpensive}
      writes={writes}
      timeZone={ZONE}
    />
  );
}

const mount = (props: Parameters<typeof Harness>[0]) =>
  render(<Harness {...props} />, { wrapper: KeysProvider });
const flush = () => act(async () => {});
const press = () => screen.getByRole('button', { name: W.DRY_RUN });
const dialog = () => screen.queryByRole('alertdialog');
const go = () =>
  within(dialog() as HTMLElement).getByRole('button', { name: new RegExp(W.CONFIRM_ACTION) });

beforeAll(stubJsdomAnimations);
beforeEach(() => {
  toasts.mockReset();
  announce.mockClear();
  onSelect.mockReset();
  dryRunStanding.mockReset().mockResolvedValue(RECEIPT);
  resumePass.mockReset().mockResolvedValue(RESUMED);
});

describe('Dry run now', () => {
  it('a press opens the confirm and writes nothing; only the confirm writes, once', async () => {
    mount({ which: 'standing', seasons: SEASONS_FRESH });
    fireEvent.click(press());
    await flush();
    expect(dialog()).not.toBeNull();
    expect(dryRunStanding).not.toHaveBeenCalled();
    fireEvent.click(go());
    fireEvent.click(go());
    await flush();
    expect(dryRunStanding).toHaveBeenCalledTimes(1);
  });

  it('a refusal arriving while the confirm is open closes it; it never reopens by itself', async () => {
    const { rerender } = mount({ which: 'standing', seasons: SEASONS_FRESH });
    fireEvent.click(press());
    await flush();
    expect(dialog()).not.toBeNull();
    // Someone else's dry run starts: the press is held and the confirm goes.
    const going = seasonsOf({
      seasons: [rowOf(2027, { dryRun: DRY_RUNNING }), rowOf(2026, { pass: PASS_DONE })],
      lastMeasured: null,
      lastDryRunPress: null,
    });
    rerender(<Harness which="standing" seasons={going} />);
    await flush();
    expect(dialog()).toBeNull();
    // It fails (no week's wait): the press is open again, and the confirm stays shut.
    rerender(<Harness which="standing" seasons={SEASONS_FRESH} />);
    await flush();
    expect(dialog()).toBeNull();
    expect(dryRunStanding).not.toHaveBeenCalled();
  });

  it('Cancel writes nothing', async () => {
    mount({ which: 'standing', seasons: SEASONS_FRESH });
    fireEvent.click(press());
    await flush();
    fireEvent.click(within(dialog() as HTMLElement).getByRole('button', { name: 'Cancel' }));
    await flush();
    expect(dryRunStanding).not.toHaveBeenCalled();
  });

  it('warns that it is expensive, with the last measured walk’s size and time', async () => {
    mount({ which: 'standing', seasons: SEASONS_JULY_MEASURED });
    fireEvent.click(press());
    await flush();
    const words = (dialog() as HTMLElement).textContent ?? '';
    expect(words).toContain('so it’s expensive');
    expect(words).toContain('about 258 MB over 8,334 pages');
    expect(words).toContain('took about 43 minutes');
    expect(words).toContain('25,000 of them last time');
    expect(words).toContain(W.CONFIRM_CHANGES_NOTHING);
  });

  it('with nothing measured, says it reads every lake’s record and hasn’t been measured here', async () => {
    mount({ which: 'standing', seasons: SEASONS_FRESH });
    fireEvent.click(press());
    await flush();
    expect(dialog()).toHaveTextContent(W.COST_UNMEASURED);
  });

  it('landed: the receipt with no Undo, the coming season selected; its estimate the warning’s', async () => {
    // The server's receipt carries the read's own measure as `expected`.
    dryRunStanding.mockResolvedValue({ ...RECEIPT, expected: MEASURED_JULY });
    mount({ which: 'standing', seasons: SEASONS_JULY_MEASURED });
    fireEvent.click(press());
    await flush();
    expect(dialog()).toHaveTextContent('took about 43 minutes');
    fireEvent.click(go());
    await flush();
    expect(announce).toHaveBeenCalledWith(
      expect.objectContaining({
        title: W.STARTED,
        description: W.startedLine('about 43 minutes'),
        undoable: false,
        target: { targetType: 'cronJob', targetId: 'demote inactive bodies at the rollover' },
      }),
    );
    expect(onSelect).toHaveBeenCalledWith({ kind: 'season', season: 2027 });
    await waitFor(() => expect(dialog()).toBeNull());
    expect(toasts).not.toHaveBeenCalled();
  });

  it('landed with nothing measured: no estimate, never a guessed one', async () => {
    dryRunStanding.mockResolvedValue({ ...RECEIPT, expected: null });
    mount({ which: 'standing', seasons: SEASONS_FRESH });
    fireEvent.click(press());
    await flush();
    fireEvent.click(go());
    await flush();
    expect(announce).toHaveBeenCalledWith(
      expect.objectContaining({ description: W.startedLine(null) }),
    );
  });

  it.each(Object.entries(REFUSALS))(
    'refused (%s): the server’s sentence in a toast, never inline; nothing selected',
    async (_k, why) => {
      dryRunStanding.mockRejectedValue(new ConvexError(why));
      mount({ which: 'standing', seasons: SEASONS_FRESH });
      fireEvent.click(press());
      await flush();
      fireEvent.click(go());
      await flush();
      expect(toasts).toHaveBeenCalledWith(
        expect.objectContaining({ title: W.NOT_STARTED, description: why, tone: 'bad' }),
      );
      expect(document.body).not.toHaveTextContent(why);
      expect(onSelect).not.toHaveBeenCalled();
      expect(announce).not.toHaveBeenCalled();
    },
  );

  it('a send that failed: the plain line, in a toast', async () => {
    dryRunStanding.mockRejectedValue(new Error('network'));
    mount({ which: 'standing', seasons: SEASONS_FRESH });
    fireEvent.click(press());
    await flush();
    fireEvent.click(go());
    await flush();
    expect(toasts).toHaveBeenCalledWith(
      expect.objectContaining({
        title: W.NOT_STARTED,
        description: expect.stringMatching(/connection/),
      }),
    );
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('drawn disabled, its reason the server’s words, when the read says it would be refused', async () => {
    mount({ which: 'standing', seasons: SEASONS });
    expect(press()).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(press());
    await flush();
    expect(dialog()).toBeNull();
    expect(dryRunStanding).not.toHaveBeenCalled();
    expect(toasts).not.toHaveBeenCalled();
  });

  it('its tooltip says when it was last pressed, never who', async () => {
    mount({ which: 'standing', seasons: SEASONS_JULY_MEASURED });
    fireEvent.focus(press());
    const tip = await screen.findByText(
      new RegExp(W.lastPressed('Today 10:10').replace('.', '\\.')),
    );
    expect(tip.textContent).not.toMatch(/\bby\b/);
  });

  it('not drawn for a viewer without the capability, or before the read', () => {
    const { container, rerender } = mount({
      which: 'standing',
      seasons: SEASONS_FRESH,
      canPress: false,
    });
    expect(container).toBeEmptyDOMElement();
    rerender(<Harness which="standing" seasons={undefined} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<Harness which="standing" seasons={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('Resume the pass', () => {
  it('drawn only when this season’s pass has stopped', () => {
    const { container, rerender } = mount({ which: 'recurrence', seasons: SEASONS_STOPPED });
    expect(screen.getByRole('button', { name: W.RESUME })).toBeInTheDocument();
    rerender(<Harness which="recurrence" seasons={SEASONS} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<Harness which="recurrence" seasons={SEASONS_STOPPED} canPress={false} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('a press resumes once, its receipt says so, and the season is selected', async () => {
    mount({ which: 'recurrence', seasons: SEASONS_STOPPED });
    fireEvent.click(screen.getByRole('button', { name: W.RESUME }));
    fireEvent.click(screen.getByRole('button', { name: W.RESUME }));
    await flush();
    expect(resumePass).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith(
      expect.objectContaining({ title: W.RESUMED, undoable: false }),
    );
    expect(onSelect).toHaveBeenCalledWith({ kind: 'season', season: 2026 });
  });

  it('refused: the server’s sentence in a toast; nothing selected', async () => {
    resumePass.mockRejectedValue(
      new ConvexError('This season’s pass isn’t stopped, so there’s nothing to resume.'),
    );
    mount({ which: 'recurrence', seasons: SEASONS_STOPPED });
    fireEvent.click(screen.getByRole('button', { name: W.RESUME }));
    await flush();
    expect(toasts).toHaveBeenCalledWith(expect.objectContaining({ title: W.NOT_RESUMED }));
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe('an admin without expensive runs (D425)', () => {
  it.each([
    ['standing', W.DRY_RUN, SEASONS_FRESH, EXPENSIVE_RUN_REFUSAL],
    ['recurrence', W.RESUME, SEASONS_STOPPED, W.RESUME_LOCKED],
  ] as const)(
    '%s: drawn disabled, reachable by keyboard, its reason read and shown on focus',
    async (which, name, seasons, why) => {
      mount({ which, seasons, canRunExpensive: false });
      const button = screen.getByRole('button', { name });
      expect(button).toHaveAttribute('aria-disabled', 'true');
      // Focusable while disabled: it stays in the tab order.
      expect(button).not.toHaveAttribute('disabled');
      act(() => button.focus());
      expect(button).toHaveFocus();
      // A screen reader hears why with the name.
      expect(button).toHaveAccessibleDescription(why);
      // The tooltip says it too, on focus.
      fireEvent.focus(button);
      await waitFor(() =>
        expect(document.querySelector('[data-slot=tooltip-body]')).toHaveTextContent(why),
      );
      fireEvent.click(button);
      await flush();
      expect(dialog()).toBeNull();
      expect(dryRunStanding).not.toHaveBeenCalled();
      expect(resumePass).not.toHaveBeenCalled();
      expect(toasts).not.toHaveBeenCalled();
    },
  );

  it('the grant comes first: locked even where the read would refuse it for its own reason', () => {
    mount({ which: 'standing', seasons: SEASONS, canRunExpensive: false });
    expect(screen.getByRole('button', { name: W.DRY_RUN })).toHaveAccessibleDescription(
      EXPENSIVE_RUN_REFUSAL,
    );
  });

  it('Resume the pass stays hidden while the pass hasn’t stopped, grant or not', () => {
    const { container } = mount({ which: 'recurrence', seasons: SEASONS, canRunExpensive: false });
    expect(container).toBeEmptyDOMElement();
  });

  it('the grant taken while the page was open: the server’s refusal is a toast, never inline', async () => {
    dryRunStanding.mockRejectedValue(new ConvexError(EXPENSIVE_RUN_REFUSAL));
    resumePass.mockRejectedValue(new ConvexError(EXPENSIVE_RUN_REFUSAL));
    mount({ which: 'standing', seasons: SEASONS_FRESH });
    fireEvent.click(press());
    await flush();
    fireEvent.click(go());
    await flush();
    expect(toasts).toHaveBeenCalledWith(
      expect.objectContaining({ title: W.NOT_STARTED, description: EXPENSIVE_RUN_REFUSAL }),
    );
    expect(document.body).not.toHaveTextContent(EXPENSIVE_RUN_REFUSAL);
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe('the fixtures carry no presser', () => {
  it('the last press is when and what, never who', () => {
    expect(Object.keys(SEASONS.lastDryRunPress ?? {}).sort()).toEqual(['at', 'runId', 'season']);
    expect(SEASONS.lastDryRunPress?.runId).toBe(DRY_RUN_56.runId);
  });
});
