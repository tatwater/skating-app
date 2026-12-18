import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { FAILED_READ } from '../reads/readFailureFixtures';
import { status } from './refreshFixtures';
import * as W from './refreshWords';

/**
 * **Refresh, wired**: the real route and page, with only the router, the role, the read layer, the
 * action and the toast stood in.
 */

const h = {
  can: (_c: string) => true,
  asked: [] as string[],
  answer: undefined as unknown,
  start: vi.fn<() => Promise<unknown>>(),
};

const navigate = vi.fn();
vi.doMock('@tanstack/react-router', () => ({ useNavigate: () => navigate }));
vi.doMock('@/lib/useRole', () => ({ useRole: () => ({ can: (c: string) => h.can(c) }) }));
vi.doMock('convex/react', () => ({ useAction: () => () => h.start() }));
vi.doMock('@/components/admin/reads/consoleReads', async (orig) => {
  const actual = await orig<typeof import('@/components/admin/reads/consoleReads')>();
  return {
    ...actual,
    useConsoleReadSet: (specs: Record<string, { query: never } | null>) => {
      const reads: Record<string, unknown> = {};
      for (const [k, spec] of Object.entries(specs)) {
        if (spec === null) continue;
        h.asked.push(getFunctionName(spec.query));
        reads[k] = h.answer;
      }
      return { reads, retry: () => {}, live: true, failed: false, pending: false };
    },
  };
});
const toasts = vi.fn();
vi.doMock('@/components/kit/toast', async (orig) => ({
  ...(await orig<typeof import('@/components/kit/toast')>()),
  toast: (o: unknown) => toasts(o),
}));

const { RefreshRoute } = await import('./RefreshRoute');

beforeEach(() => {
  h.can = () => true;
  h.asked = [];
  h.answer = status();
  h.start = vi.fn(async () => ({ run: 'k17new' }));
  navigate.mockReset();
  toasts.mockReset();
});

const confirm = async () => {
  fireEvent.click(screen.getByRole('button', { name: W.START }));
  const dialog = await screen.findByRole('alertdialog');
  await act(async () => {
    fireEvent.click(within(dialog).getByRole('button', { name: W.DIALOG_CONFIRM }));
  });
};

describe('the Refresh page, wired', () => {
  it('reads the status with its capability, and draws the last run', () => {
    render(<RefreshRoute />);
    expect(h.asked).toEqual(['devRefresh:status']);
    expect(screen.getByText(W.LAST_RUN)).toBeInTheDocument();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('asks nothing without the capability', () => {
    h.can = () => false;
    h.answer = undefined;
    const { container } = render(<RefreshRoute />);
    expect(h.asked).toEqual([]);
    expect(container).toBeEmptyDOMElement();
  });

  it('off dev: draws nothing and goes to the Overview', () => {
    h.answer = { available: false };
    const { container } = render(<RefreshRoute />);
    expect(container).toBeEmptyDOMElement();
    expect(navigate).toHaveBeenCalledWith({ to: '/admin' });
  });

  it('a failed read is a toast with Try again, and nothing is drawn as current', () => {
    h.answer = FAILED_READ;
    const { container } = render(<RefreshRoute />);
    expect(container).toBeEmptyDOMElement();
    expect(toasts).toHaveBeenCalledWith(expect.objectContaining({ title: W.READ_FAILED }));
  });

  it('a start goes through the confirm, once, and closes it', async () => {
    render(<RefreshRoute />);
    await confirm();
    expect(h.start).toHaveBeenCalledTimes(1);
    expect(toasts).not.toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('a refused start is a toast in the server’s words, never inline', async () => {
    h.start = vi.fn(async () => {
      throw new ConvexError('A refresh is already going. This page follows it.');
    });
    render(<RefreshRoute />);
    await confirm();
    expect(toasts).toHaveBeenCalledWith(
      expect.objectContaining({
        title: W.NOT_STARTED,
        description: 'A refresh is already going. This page follows it.',
      }),
    );
    expect(document.body).not.toHaveTextContent('This page follows it.');
  });
});
