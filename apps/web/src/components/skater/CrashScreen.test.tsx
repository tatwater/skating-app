import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('./RegionBackdrop', () => ({
  RegionBackdrop: ({ className }: { className?: string }) => (
    <img alt="" data-testid="region" className={className} />
  ),
}));

import { sending } from '@/lib/sends';

import { CrashScreen } from './CrashScreen';
import { UNSENT_WORDS } from './SystemScreens';

describe('CrashScreen', () => {
  it('draws the board copy over the region and wires both buttons', () => {
    const onRetry = vi.fn();
    const onReload = vi.fn();
    render(<CrashScreen onRetry={onRetry} onReload={onReload} />);
    expect(screen.getByRole('heading', { name: 'Something broke' })).toBeInTheDocument();
    expect(screen.getByTestId('region')).toHaveClass('object-cover');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reload the page' }));
    expect(onRetry).toHaveBeenCalledOnce();
    expect(onReload).toHaveBeenCalledOnce();
  });

  it('says so when something they sent is still on its way, until it isn’t', async () => {
    let land = () => {};
    const sent = sending('comment', new Promise<void>((done) => (land = done)));
    render(<CrashScreen onRetry={vi.fn()} />);
    expect(screen.getByText(UNSENT_WORDS.online)).toBeInTheDocument();
    const offline = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    act(() => void window.dispatchEvent(new Event('offline')));
    expect(screen.getByText(UNSENT_WORDS.offline)).toBeInTheDocument();
    offline.mockRestore();
    await act(async () => {
      land();
      await sent;
    });
    expect(screen.queryByText(/hasn’t gone through/)).toBeNull();
  });
});
