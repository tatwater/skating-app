import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { COPIED_MS, CommandBlock, CopyButton, CopyIconButton } from './command-block';

/** Commands to copy: what is drawn, what is copied, and *Copied* only once a copy landed. */

afterEach(() => vi.useRealTimers());

/** Presses, then lets the copy's promise settle. */
async function press(el: HTMLElement) {
  await act(async () => {
    fireEvent.click(el);
  });
}

describe('CommandBlock', () => {
  const LINES = [
    { comment: 'From the repo root', command: 'pnpm convex-dev --once' },
    { comment: '', command: "pnpm etl run --campaign 'naip 2026'" },
  ];

  it('draws a comment as prose over its command, and no line for an empty one', () => {
    const { container } = render(<CommandBlock lines={LINES} onCopy={() => true} />);
    const rows = container.querySelectorAll('[data-slot="command"]');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.querySelector('[data-slot="command-comment"]')?.textContent).toBe(
      'From the repo root',
    );
    expect(rows[1]?.querySelector('[data-slot="command-comment"]')).toBeNull();
    // Drawn exactly as given: never re-quoted, never a `#` line.
    expect(rows[1]?.querySelector('[data-slot="command-line"]')?.textContent).toBe(
      "pnpm etl run --campaign 'naip 2026'",
    );
    expect(container.textContent).not.toContain('#');
  });

  it('copies a command alone, never its comment', async () => {
    const onCopy = vi.fn(() => true);
    render(<CommandBlock lines={LINES} onCopy={onCopy} />);
    const [first] = screen.getAllByRole('button', { name: 'Copy this command' });
    await press(first as HTMLElement);
    expect(onCopy).toHaveBeenCalledWith('pnpm convex-dev --once');
  });

  it('names each copy by the caller’s label', () => {
    render(<CommandBlock lines={LINES} onCopy={() => true} copyLabel="Copy this step" />);
    expect(screen.getAllByRole('button', { name: 'Copy this step' })).toHaveLength(2);
  });
});

describe('CopyIconButton', () => {
  it('says Copied once the copy lands, and its name again after two seconds', async () => {
    vi.useFakeTimers();
    render(<CopyIconButton text="ls" label="Copy this path" onCopy={async () => true} />);
    await press(screen.getByRole('button', { name: 'Copy this path' }));
    expect(screen.getByRole('button', { name: 'Copied' })).toHaveClass('text-fg');
    act(() => {
      vi.advanceTimersByTime(COPIED_MS - 1);
    });
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByRole('button', { name: 'Copy this path' })).toHaveClass('text-fg3');
  });

  it('restarts its two seconds on a second copy', async () => {
    vi.useFakeTimers();
    render(<CopyIconButton text="ls" onCopy={() => true} />);
    await press(screen.getByRole('button', { name: 'Copy this command' }));
    act(() => {
      vi.advanceTimersByTime(COPIED_MS - 500);
    });
    await press(screen.getByRole('button', { name: 'Copied' }));
    act(() => {
      vi.advanceTimersByTime(COPIED_MS - 1);
    });
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByRole('button', { name: 'Copy this command' })).toBeInTheDocument();
  });

  it('treats a copy that rejects or throws as not landed, never as an unhandled error', async () => {
    for (const onCopy of [
      () => Promise.reject(new Error('denied')),
      () => {
        throw new Error('denied');
      },
    ]) {
      const { unmount } = render(<CopyIconButton text="ls" onCopy={onCopy} />);
      await press(screen.getByRole('button', { name: 'Copy this command' }));
      expect(screen.queryByRole('button', { name: 'Copied' })).toBeNull();
      unmount();
    }
  });

  it('never says Copied when the copy was refused', async () => {
    render(<CopyIconButton text="ls" onCopy={async () => false} />);
    await press(screen.getByRole('button', { name: 'Copy this command' }));
    expect(screen.queryByRole('button', { name: 'Copied' })).toBeNull();
  });

  it('says Copied when the caller’s copy answers nothing', async () => {
    render(<CopyIconButton text="ls" onCopy={() => undefined} copiedLabel="Done" />);
    await press(screen.getByRole('button', { name: 'Copy this command' }));
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
  });
});

describe('CopyButton', () => {
  it('copies the whole text and says Copied in the same cell, and to a reader', async () => {
    const onCopy = vi.fn(async () => true);
    const { container } = render(<CopyButton text={'one\ntwo'} label="Copy all" onCopy={onCopy} />);
    const button = screen.getByRole('button');
    await press(button);
    expect(onCopy).toHaveBeenCalledWith('one\ntwo');
    const [label, copied] = [...container.querySelectorAll('.grid > span')];
    expect(label).toHaveClass('invisible');
    expect(copied).not.toHaveClass('invisible');
    expect(copied).toHaveAttribute('aria-hidden', 'true');
    expect(container.querySelector('[aria-live="polite"]')?.textContent).toBe('Copied');
    // Said once: the live region names the button, the visible word stays out of its name.
    expect(screen.getByRole('button', { name: 'Copied' })).toBe(button);
  });

  it('keeps its label and an empty live region before a press or after a refusal', async () => {
    const { container } = render(<CopyButton text="x" onCopy={() => false} />);
    await press(screen.getByRole('button'));
    const [label, copied] = [...container.querySelectorAll('.grid > span')];
    expect(label).not.toHaveClass('invisible');
    expect(label?.textContent).toBe('Copy');
    expect(copied).toHaveClass('invisible');
    expect(container.querySelector('[aria-live="polite"]')?.textContent).toBe('');
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
  });
});
