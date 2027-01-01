import { SERVER_TROUBLE_WORDS } from '@skating/core';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConvexError } from 'convex/values';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { convexReact, fakes, resetFakes } from '../testMocks';

const m = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('convex/react', () => convexReact);
vi.mock('@/components/kit/toast', async (load) => ({
  ...(await load<typeof import('@/components/kit/toast')>()),
  toast: m.toast,
}));

import { WAITING_FOR_SIGNAL } from '../StillWaiting';
import { RatingsRow, RatingsRowView, writeError } from './RatingsRow';

beforeEach(resetFakes);
/** The row takes a press half a second after the last: past that, each is its own. */
let clock = 0;
beforeEach(() => {
  vi.spyOn(performance, 'now').mockImplementation(() => {
    clock += 1000;
    return clock;
  });
});
afterEach(() => vi.restoreAllMocks());

describe('RatingsRowView', () => {
  it('shows the helpful count, never an unhelpful one, and marks your own thumb', () => {
    render(<RatingsRowView helpful={6} mine="helpful" canRate onRate={vi.fn()} />);
    const helpful = screen.getByRole('button', { name: 'Helpful, 6' });
    expect(helpful).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Not helpful' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(screen.queryByText(/unhelpful/i)).toBeNull();
  });

  it('casts on a press, and is inert for the author, while loading, or mid-write', async () => {
    const onRate = vi.fn();
    const { rerender } = render(<RatingsRowView helpful={0} mine={null} canRate onRate={onRate} />);
    await userEvent.click(screen.getByRole('button', { name: 'Not helpful' }));
    expect(onRate).toHaveBeenCalledWith('unhelpful');
    rerender(<RatingsRowView helpful={0} mine={null} canRate={false} onRate={onRate} />);
    expect(screen.getByRole('button', { name: 'Helpful, 0' })).toBeDisabled();
    rerender(<RatingsRowView helpful={0} mine={null} canRate loading onRate={onRate} />);
    expect(screen.getByRole('button', { name: 'Helpful, 0' })).toBeDisabled();
  });

  it('drops the words when compact, and Not helpful when asked', () => {
    render(
      <RatingsRowView
        helpful={4}
        mine={null}
        canRate
        compact
        withUnhelpful={false}
        onRate={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Helpful, 4' })).not.toHaveTextContent('Helpful');
    expect(screen.queryByRole('button', { name: 'Not helpful' })).toBeNull();
  });
});

describe('RatingsRow', () => {
  it('reads the summary and casts through ratings.rate, threading the bounty', async () => {
    fakes.queries.set('ratings:summaryForTarget', { helpful: 3, unhelpful: 1, mine: null });
    render(<RatingsRow targetType="report" targetId="r1" canRate bountyId="b1" />);
    await userEvent.click(screen.getByRole('button', { name: 'Helpful, 3' }));
    expect(fakes.mutations.get('ratings:rate')).toHaveBeenCalledWith({
      targetType: 'report',
      targetId: 'r1',
      verdict: 'helpful',
      bountyId: 'b1',
    });
  });

  it('takes back the one that’s already yours, and only that one', async () => {
    fakes.queries.set('ratings:summaryForTarget', { helpful: 3, unhelpful: 1, mine: 'helpful' });
    render(<RatingsRow targetType="report" targetId="r1" canRate />);
    await userEvent.click(screen.getByRole('button', { name: 'Helpful, 3' }));
    const target = { targetType: 'report', targetId: 'r1' };
    expect(fakes.mutations.get('ratings:takeBack')).toHaveBeenCalledWith({
      ...target,
      verdict: 'helpful',
    });
    expect(fakes.mutations.get('ratings:rate')).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Not helpful' }));
    expect(fakes.mutations.get('ratings:rate')).toHaveBeenCalledWith({
      ...target,
      verdict: 'unhelpful',
    });
    expect(fakes.mutations.get('ratings:takeBack')).toHaveBeenCalledOnce();
  });

  it('on a bounty, Helpful casts again: the thumb may be from before they saw the bounty', async () => {
    fakes.queries.set('ratings:summaryForTarget', { helpful: 3, unhelpful: 1, mine: 'helpful' });
    render(<RatingsRow targetType="report" targetId="r1" canRate bountyId="b1" />);
    await userEvent.click(screen.getByRole('button', { name: 'Helpful, 3' }));
    expect(fakes.mutations.get('ratings:rate')).toHaveBeenCalledOnce();
    expect(fakes.mutations.get('ratings:takeBack')).not.toHaveBeenCalled();
  });

  it('a double tap is one press, and the button keeps focus while it’s on its way', async () => {
    let at = 5000;
    vi.mocked(performance.now).mockImplementation(() => at);
    let land = () => {};
    const landed = new Promise<void>((done) => {
      land = done;
    });
    const rate = vi.fn(() => landed);
    fakes.mutations.set('ratings:rate', rate);
    fakes.queries.set('ratings:summaryForTarget', { helpful: 0, unhelpful: 0, mine: null });
    render(<RatingsRow targetType="report" targetId="r1" canRate />);
    const helpful = screen.getByRole('button', { name: 'Helpful, 0' });
    await userEvent.click(helpful);
    at += 1500; // a slow connection
    expect(helpful).toHaveFocus();
    expect(helpful).toHaveAttribute('aria-disabled', 'true');
    land();
    await waitFor(() => expect(helpful).not.toHaveAttribute('aria-disabled', 'true'));
    // Nothing showed until now, and the presses after it are the same wish.
    for (let i = 0; i < 2; i++) {
      at += 300;
      await userEvent.click(helpful);
    }
    expect(rate).toHaveBeenCalledOnce();
    at += 600;
    await userEvent.click(helpful);
    expect(rate).toHaveBeenCalledTimes(2);
  });

  it('with no signal it says what the press is waiting on, until it lands', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    let land = () => {};
    const landed = new Promise<void>((done) => {
      land = done;
    });
    fakes.mutations.set(
      'ratings:rate',
      vi.fn(() => landed),
    );
    fakes.queries.set('ratings:summaryForTarget', { helpful: 0, unhelpful: 0, mine: null });
    const { unmount } = render(<RatingsRow targetType="report" targetId="r1" canRate />);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    await userEvent.click(screen.getByRole('button', { name: 'Helpful, 0' }));
    expect(screen.getByRole('status')).toHaveTextContent(WAITING_FOR_SIGNAL);
    // Closed and opened again, it's still on its way: the press isn't there to make twice.
    unmount();
    render(<RatingsRow targetType="report" targetId="r1" canRate />);
    expect(screen.getByRole('status')).toHaveTextContent(WAITING_FOR_SIGNAL);
    expect(screen.getByRole('button', { name: 'Helpful, 0' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    land();
    await waitFor(() => expect(screen.getByRole('status')).toBeEmptyDOMElement());
  });

  it('sends a press again right after one that didn’t land', async () => {
    let at = 5000;
    vi.mocked(performance.now).mockImplementation(() => at);
    const rate = vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValue(undefined);
    fakes.mutations.set('ratings:rate', rate);
    fakes.queries.set('ratings:summaryForTarget', { helpful: 0, unhelpful: 0, mine: null });
    render(<RatingsRow targetType="report" targetId="r1" canRate />);
    const helpful = screen.getByRole('button', { name: 'Helpful, 0' });
    await userEvent.click(helpful);
    await waitFor(() => expect(helpful).not.toHaveAttribute('aria-disabled', 'true'));
    at += 200;
    await userEvent.click(helpful);
    expect(rate).toHaveBeenCalledTimes(2);
    // That one landed, so the next this soon is its double tap.
    await waitFor(() => expect(helpful).not.toHaveAttribute('aria-disabled', 'true'));
    at += 200;
    await userEvent.click(helpful);
    expect(rate).toHaveBeenCalledTimes(2);
  });

  it('toasts the server’s refusal, and a thumb that never landed: never words in the foot', async () => {
    fakes.queries.set('ratings:summaryForTarget', { helpful: 0, unhelpful: 0, mine: null });
    fakes.mutations.set(
      'ratings:rate',
      vi
        .fn()
        .mockRejectedValueOnce(new ConvexError('You can’t rate your own'))
        .mockRejectedValueOnce(new Error('network')),
    );
    render(<RatingsRow targetType="hazard" targetId="h1" canRate compact withUnhelpful />);
    await userEvent.click(screen.getByRole('button', { name: 'Not helpful' }));
    await waitFor(() =>
      expect(m.toast).toHaveBeenLastCalledWith({ title: 'You can’t rate your own', tone: 'bad' }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Not helpful' }));
    await waitFor(() =>
      expect(m.toast).toHaveBeenLastCalledWith({
        title: 'Not saved. Check your connection and try again.',
        tone: 'bad',
      }),
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('offers no Not helpful on somebody you blocked, unless it’s yours from before', () => {
    const summary = { helpful: 2, unhelpful: 0, mine: null, blockedByYou: true };
    fakes.queries.set('ratings:summaryForTarget', summary);
    const { unmount } = render(<RatingsRow targetType="report" targetId="r1" canRate />);
    expect(screen.getByRole('button', { name: 'Helpful, 2' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Not helpful' })).toBeNull();
    unmount();
    fakes.queries.set('ratings:summaryForTarget', { ...summary, mine: 'unhelpful' });
    render(<RatingsRow targetType="report" targetId="r1" canRate />);
    expect(screen.getByRole('button', { name: 'Not helpful' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('holds its place while the counts load', () => {
    render(<RatingsRow targetType="report" targetId="r1" canRate />);
    expect(screen.getByRole('button', { name: 'Helpful, 0' })).toBeDisabled();
  });
});

describe('writeError', () => {
  it('prefers the server’s words', () => {
    expect(writeError(new ConvexError('Bounty is not open'), 'fallback')).toBe(
      'Bounty is not open',
    );
    expect(writeError(new Error('network'), 'fallback')).toBe('fallback');
    // A refusal that carries more than its words is still said in them.
    expect(writeError(new ConvexError({ code: 'x', message: 'Not today' }), 'fallback')).toBe(
      'Not today',
    );
  });

  it('never blames the connection for a failure inside the server (B07)', () => {
    const failed = new Error('[CONVEX M(x)] [Request ID: 1] Server Error\nUncaught Error: boom');
    expect(writeError(failed, 'Check your connection')).toBe(SERVER_TROUBLE_WORDS);
  });
});
