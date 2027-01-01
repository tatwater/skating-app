import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ report: vi.fn(), retry: vi.fn(), signOut: vi.fn() }));

vi.mock('./RegionBackdrop', () => ({
  RegionBackdrop: ({ className }: { className?: string }) => (
    <img alt="" data-testid="region" className={className} />
  ),
}));
vi.mock('@/lib/convexSignIn', () => ({
  reportSignInRefused: m.report,
  retryConvexSignIn: m.retry,
}));
vi.mock('@/lib/sheetOwner', () => ({ useSignOut: () => m.signOut }));

import { sending } from '@/lib/sends';
import { NO_OTHER_TABS, setUnsavedChannelForTests } from '@/lib/unsavedElsewhere';

import { SignInFailedScreen } from './SignInFailedScreen';

beforeEach(() => {
  m.signOut.mockClear();
  setUnsavedChannelForTests(NO_OTHER_TABS, 0);
});
afterEach(() => setUnsavedChannelForTests(undefined));

describe('SignInFailedScreen', () => {
  it('says so over the region, reports once, and wires Try again and Sign out', async () => {
    const view = render(<SignInFailedScreen />);
    expect(screen.getByRole('heading', { name: 'We couldn’t sign you in' })).toBeInTheDocument();
    expect(screen.getByTestId('region')).toHaveClass('object-cover');
    view.rerender(<SignInFailedScreen />);
    expect(m.report).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(m.retry).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(m.signOut).toHaveBeenCalledOnce());
  });

  it('asks before signing out with something unsent, and the question goes once it’s sent', async () => {
    let arrive = () => {};
    void sending('comment', new Promise<void>((done) => (arrive = done)));
    render(<SignInFailedScreen />);
    const press = () => fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    press();
    expect(await screen.findByText('Sign out before it’s sent?')).toBeInTheDocument();
    expect(m.signOut).not.toHaveBeenCalled();
    await act(async () => arrive());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    press();
    await waitFor(() => expect(m.signOut).toHaveBeenCalledOnce());
  });
});
