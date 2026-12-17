import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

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

import { SignInFailedScreen } from './SignInFailedScreen';

describe('SignInFailedScreen', () => {
  it('says so over the region, reports once, and wires Try again and Sign out', () => {
    const view = render(<SignInFailedScreen />);
    expect(screen.getByRole('heading', { name: 'We couldn’t sign you in' })).toBeInTheDocument();
    expect(screen.getByTestId('region')).toHaveClass('object-cover');
    view.rerender(<SignInFailedScreen />);
    expect(m.report).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(m.retry).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(m.signOut).toHaveBeenCalledOnce();
  });
});
