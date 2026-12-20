import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SignInWithSection } from './SignInWithSection';
import type { SignInLink } from './signInLinks';

const GOOGLE: SignInLink = {
  provider: 'google',
  name: 'Google',
  connected: true,
  accountId: 'ea_google',
  address: 'kate@gmail.com',
  canDisconnect: false,
  keptForEmail: false,
};

function block(google: SignInLink) {
  render(
    <SignInWithSection
      links={[google]}
      busy={null}
      onConnect={vi.fn()}
      onDisconnect={vi.fn(async () => false)}
    />,
  );
}

describe('SignInWithSection: the keep line', () => {
  it('says the link stays for the email only when the email is that link’s', () => {
    block({ ...GOOGLE, keptForEmail: true });
    expect(
      screen.getByText(
        'Your Gli email is this Google account’s, so it stays connected. Change your email to disconnect it.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Disconnect Google' })).toBeNull();
  });

  it('says nothing about the email on a kept link with no email behind it, and offers no Disconnect', () => {
    block(GOOGLE);
    expect(screen.queryByText(/so it stays connected/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Disconnect Google' })).toBeNull();
    expect(screen.getByText('kate@gmail.com')).toBeInTheDocument();
  });

  it('offers Disconnect, with no keep line, for a link the email isn’t', () => {
    block({ ...GOOGLE, canDisconnect: true });
    expect(screen.getByRole('button', { name: 'Disconnect Google' })).toBeInTheDocument();
    expect(screen.queryByText(/so it stays connected/)).toBeNull();
  });
});

describe('SignInWithSection: the confirm', () => {
  function confirmBlock(onDisconnect: (provider: 'google' | 'apple') => Promise<boolean>) {
    render(
      <SignInWithSection
        links={[{ ...GOOGLE, canDisconnect: true }]}
        busy={null}
        onConnect={vi.fn()}
        onDisconnect={onDisconnect}
      />,
    );
  }

  it('closes once the press answers true (removed, or refused at the press with its toast)', async () => {
    const user = userEvent.setup();
    const onDisconnect = vi.fn(async () => true);
    confirmBlock(onDisconnect);
    await user.click(screen.getByRole('button', { name: 'Disconnect Google' }));
    await screen.findByRole('alertdialog');
    await user.click(screen.getByRole('button', { name: 'Disconnect Google' }));
    expect(onDisconnect).toHaveBeenCalledExactlyOnceWith('google');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  it('stays open when the press answers false, to try again', async () => {
    const user = userEvent.setup();
    const onDisconnect = vi.fn(async () => false);
    confirmBlock(onDisconnect);
    await user.click(screen.getByRole('button', { name: 'Disconnect Google' }));
    await screen.findByRole('alertdialog');
    await user.click(screen.getByRole('button', { name: 'Disconnect Google' }));
    await waitFor(() => expect(onDisconnect).toHaveBeenCalledOnce());
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  });
});
