import { ClerkRuntimeError } from '@clerk/shared/error';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConvexError } from 'convex/values';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { convexReact, fakes, resetFakes } from '../testMocks';

const m = vi.hoisted(() => ({
  toast: vi.fn(),
  user: null as unknown,
  confirm: vi.fn(),
}));

vi.mock('convex/react', () => ({ ...convexReact, useAction: () => m.confirm }));
vi.mock('@/components/kit/toast', async (original) => ({
  ...(await original<typeof import('@/components/kit/toast')>()),
  toast: m.toast,
}));
vi.mock('@clerk/tanstack-react-start', () => ({
  useUser: () => ({ user: m.user }),
  // Clerk's live user: the same fake here, so a change the fake makes is what it reads after.
  useClerk: () => ({
    get user() {
      return m.user;
    },
  }),
  // Clerk's reverification wraps the call and, when it's due, opens its own dialog: a pass-through.
  useReverification: <T,>(fetcher: T) => fetcher,
}));

import { GroupReplies, GroupRepliesView, type GroupRepliesViewProps } from './GroupReplies';

// A send lands on the address as Clerk's answer does: its code gets a fresh expiry.
let sends = 0;
const SENT = vi.fn(async function (this: { verification: { expireAt?: Date | null } }) {
  sends += 1;
  this.verification.expireAt = new Date(Date.UTC(2026, 11, 19) + sends * 1000);
  return null;
});
type FakeAddress = {
  id?: string;
  emailAddress: string;
  verification: { status: string; expireAt?: Date | null };
  prepareVerification: ReturnType<typeof vi.fn>;
  attemptVerification: ReturnType<typeof vi.fn>;
  destroy: ReturnType<typeof vi.fn>;
};
function address(status: 'verified' | 'unverified', over: Partial<FakeAddress> = {}) {
  const made: FakeAddress = {
    id: 'e2',
    emailAddress: 'kate.skates@example.test',
    verification: { status, expireAt: null },
    prepareVerification: SENT,
    attemptVerification: vi.fn().mockResolvedValue({ verification: { status: 'verified' } }),
    // A removal lands on the account, as Clerk's does.
    destroy: vi.fn(async () => {
      const u = m.user as { emailAddresses: unknown[] };
      u.emailAddresses = u.emailAddresses.filter((a) => a !== made);
    }),
    ...over,
  };
  return made;
}

function viewProps(over: Partial<GroupRepliesViewProps> = {}): GroupRepliesViewProps {
  return {
    address: 'kate@example.test',
    chosen: false,
    step: 'idle',
    pendingEmail: null,
    busy: false,
    error: null,
    onStart: vi.fn(),
    onSendCode: vi.fn(),
    onResend: vi.fn(),
    onVerify: vi.fn(),
    onUseSignIn: vi.fn(),
    onCancel: vi.fn(),
    ...over,
  };
}

async function typeCode(code: string) {
  const first = document.querySelector<HTMLInputElement>('[data-slot="code-input"] input');
  if (!first) throw new Error('no code input');
  first.focus();
  await userEvent.paste(code);
}

beforeEach(() => {
  resetFakes();
  m.toast.mockReset();
  m.confirm.mockReset();
  SENT.mockClear();
  m.user = {
    primaryEmailAddressId: 'e1',
    emailAddresses: [{ id: 'e1', emailAddress: 'kate@example.test' }],
    // An address Clerk adds is on the account from then on.
    createEmailAddress: vi.fn(async () => {
      const made = address('unverified');
      (m.user as { emailAddresses: unknown[] }).emailAddresses.push(made);
      return made;
    }),
    reload: vi.fn(async () => ({})),
  };
});

describe('the reply address row (9.5)', () => {
  it('says where replies go, what that means, and offers the change', async () => {
    const props = viewProps();
    render(<GroupRepliesView {...props} />);
    expect(screen.getByText('Sharing to skating groups')).toBeInTheDocument();
    expect(screen.getByText('Replies to your group posts go to')).toBeInTheDocument();
    expect(screen.getByText('kate@example.test')).toBeInTheDocument();
    expect(screen.getByText(/members who reply by email reach you here/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use my sign-in address' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Change' }));
    expect(props.onStart).toHaveBeenCalledOnce();
  });

  it('a chosen address offers the way back; none known says the sign-in one', async () => {
    const props = viewProps({ address: null, chosen: true });
    render(<GroupRepliesView {...props} />);
    expect(screen.getByText('The address you sign in with')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Use my sign-in address' }));
    expect(props.onUseSignIn).toHaveBeenCalledOnce();
  });

  it('the change (9.6): the address, then its code, with Clerk’s words under the field', async () => {
    const props = viewProps({ step: 'enter', error: 'That email address is taken.' });
    const { rerender } = render(<GroupRepliesView {...props} />);
    expect(screen.getByRole('alert')).toHaveTextContent('That email address is taken.');
    expect(screen.getByRole('button', { name: 'Send code' })).toBeDisabled();
    await userEvent.type(screen.getByRole('textbox'), 'kate.skates@example.test');
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
    expect(props.onSendCode).toHaveBeenCalledWith('kate.skates@example.test');
    expect(screen.getByText(/Posts you’ve already shared keep the address/)).toBeInTheDocument();

    rerender(
      <GroupRepliesView
        {...props}
        step="code"
        error={null}
        pendingEmail="kate.skates@example.test"
      />,
    );
    expect(
      screen.getByText(
        'A code is on its way to kate.skates@example.test, unless it’s already on another Gli account. It can take a minute.',
      ),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Send a new code' }));
    expect(props.onResend).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Verify' })).toBeDisabled();
    fireEvent.submit(screen.getByRole('button', { name: 'Verify' }).closest('form') as HTMLElement);
    expect(props.onVerify).toHaveBeenCalledWith('');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(props.onCancel).toHaveBeenCalledOnce();
  });
});

describe('the row, wired', () => {
  it('shows nothing while sharing is off, or before it loads', () => {
    render(<GroupReplies />);
    fakes.queries.set('groupReply:current', { address: 'k@e.test', chosen: false, sharing: false });
    render(<GroupReplies />);
    expect(document.querySelector('[data-slot="group-replies"]')).toBeNull();
  });

  it('adds the address to Clerk, sends its code, and stores it once Convex confirms', async () => {
    fakes.queries.set('groupReply:current', {
      address: 'kate@example.test',
      chosen: false,
      sharing: true,
    });
    const begin = vi
      .fn()
      .mockResolvedValue({ kind: 'pending', address: 'kate.skates@example.test' });
    fakes.mutations.set('groupReply:begin', begin);
    m.confirm.mockResolvedValue({ kind: 'stored', address: 'kate.skates@example.test' });
    render(<GroupReplies />);
    await userEvent.click(screen.getByRole('button', { name: 'Change' }));
    await userEvent.type(screen.getByRole('textbox'), 'Kate.Skates@Example.test');
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
    expect(await screen.findByRole('button', { name: 'Verify' })).toBeInTheDocument();
    expect(begin).toHaveBeenCalledWith({ address: 'Kate.Skates@Example.test' });
    const user = m.user as { createEmailAddress: ReturnType<typeof vi.fn> };
    expect(user.createEmailAddress).toHaveBeenCalledWith({ email: 'kate.skates@example.test' });
    expect(SENT).toHaveBeenCalledWith({ strategy: 'email_code' });
    await userEvent.click(screen.getByRole('button', { name: 'Send a new code' }));
    await waitFor(() => expect(SENT).toHaveBeenCalledTimes(2));
    // Begun again with the new code, so the change's window starts over.
    expect(begin).toHaveBeenLastCalledWith({ address: 'kate.skates@example.test' });
    expect(begin).toHaveBeenCalledTimes(2);
    await typeCode('123456');
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));
    await waitFor(() => expect(m.confirm).toHaveBeenCalledWith({}));
    expect(m.toast).toHaveBeenCalledWith({
      title: 'Replies to your group posts now go to kate.skates@example.test.',
    });
    expect(await screen.findByRole('button', { name: 'Change' })).toBeInTheDocument();
  });

  it('an address already on the account and verified needs no code', async () => {
    fakes.queries.set('groupReply:current', { address: 'k@e.test', chosen: false, sharing: true });
    fakes.mutations.set(
      'groupReply:begin',
      vi.fn().mockResolvedValue({ kind: 'pending', address: 'kate.skates@example.test' }),
    );
    m.user = {
      emailAddresses: [address('verified')],
      createEmailAddress: vi.fn(),
    };
    m.confirm.mockResolvedValue({ kind: 'stored', address: 'kate.skates@example.test' });
    render(<GroupReplies />);
    await userEvent.click(screen.getByRole('button', { name: 'Change' }));
    await userEvent.type(screen.getByRole('textbox'), 'kate.skates@example.test');
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
    await waitFor(() => expect(m.confirm).toHaveBeenCalled());
    expect(SENT).not.toHaveBeenCalled();
  });

  it('the sign-in address goes straight back; a server refusal is a toast', async () => {
    fakes.queries.set('groupReply:current', { address: 'k@e.test', chosen: true, sharing: true });
    const begin = vi
      .fn()
      .mockRejectedValueOnce(new ConvexError('That address isn’t confirmed yet.'))
      .mockResolvedValue({ kind: 'signIn' });
    fakes.mutations.set('groupReply:begin', begin);
    render(<GroupReplies />);
    await userEvent.click(screen.getByRole('button', { name: 'Change' }));
    await userEvent.type(screen.getByRole('textbox'), 'taken@example.test');
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
    await waitFor(() =>
      expect(m.toast).toHaveBeenCalledWith({
        title: 'That address isn’t confirmed yet.',
        tone: 'bad',
      }),
    );
    expect(screen.queryByRole('alert')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
    await waitFor(() =>
      expect(m.toast).toHaveBeenLastCalledWith({
        title: 'Replies to your group posts go to your sign-in address.',
      }),
    );
    expect(await screen.findByRole('button', { name: 'Change' })).toBeInTheDocument();
  });

  it('a code that doesn’t verify, or a Clerk refusal, shows under the field in our words, never Clerk’s', async () => {
    fakes.queries.set('groupReply:current', { address: 'k@e.test', chosen: false, sharing: true });
    fakes.mutations.set(
      'groupReply:begin',
      vi.fn().mockResolvedValue({ kind: 'pending', address: 'kate.skates@example.test' }),
    );
    const failing = address('unverified', {
      attemptVerification: vi.fn().mockResolvedValue({ verification: { status: 'unverified' } }),
    });
    m.user = {
      emailAddresses: [],
      createEmailAddress: vi
        .fn()
        .mockRejectedValueOnce(
          Object.assign(new Error('kate.skates@example.test is taken. Try another.'), {
            errors: [{ code: 'form_identifier_exists' }],
          }),
        )
        .mockRejectedValueOnce(new Error('Clerk says something about kate.skates@example.test'))
        .mockResolvedValue(failing),
    };
    render(<GroupReplies />);
    await userEvent.click(screen.getByRole('button', { name: 'Change' }));
    await userEvent.type(screen.getByRole('textbox'), 'kate.skates@example.test');
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That address is already on another Gli account.',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
    // A code we don't know: our fallback, and Clerk's text, which quotes the address, nowhere.
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'We couldn’t send a code to that address.',
    );
    expect(document.body.textContent).not.toMatch(/Clerk says|is taken/);
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
    await typeCode('654321');
    await userEvent.click(await screen.findByRole('button', { name: 'Verify' }));
    expect(await screen.findByText(/That code didn’t verify/)).toBeInTheDocument();
    expect(m.confirm).not.toHaveBeenCalled();
    expect(m.toast).not.toHaveBeenCalled();
  });

  it('back to the sign-in address from a chosen one', async () => {
    fakes.queries.set('groupReply:current', { address: 'k2@e.test', chosen: true, sharing: true });
    const back = vi.fn().mockResolvedValue(null);
    fakes.mutations.set('groupReply:useSignIn', back);
    render(<GroupReplies />);
    await userEvent.click(screen.getByRole('button', { name: 'Use my sign-in address' }));
    await waitFor(() => expect(back).toHaveBeenCalledWith({}));
    expect(m.toast).toHaveBeenCalledWith({
      title: 'Replies to your group posts go to your sign-in address.',
    });
  });
});

describe('judged by the account, not by the call resolving', () => {
  it('offline, says no code went out rather than asking for one', async () => {
    // clerk-js answers an offline request with nothing: a new address with no id, and a send that
    // leaves the code's expiry where it was.
    fakes.queries.set('groupReply:current', {
      address: 'kate@example.test',
      chosen: false,
      sharing: true,
    });
    fakes.mutations.set(
      'groupReply:begin',
      vi.fn().mockResolvedValue({ kind: 'pending', address: 'kate.skates@example.test' }),
    );
    const user = m.user as {
      emailAddresses: unknown[];
      createEmailAddress: ReturnType<typeof vi.fn>;
    };
    user.createEmailAddress.mockResolvedValueOnce(address('unverified', { id: undefined }));
    render(<GroupReplies />);
    await userEvent.click(screen.getByRole('button', { name: 'Change' }));
    await userEvent.type(screen.getByRole('textbox'), 'kate.skates@example.test');
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
    expect(await screen.findByText('We couldn’t send a code to that address.')).toBeInTheDocument();
    expect(SENT).not.toHaveBeenCalled();

    const verification = { status: 'unverified', expireAt: new Date(Date.UTC(2026, 11, 19)) };
    const held = address('unverified', {
      verification,
      prepareVerification: vi.fn().mockResolvedValue(null),
    });
    user.emailAddresses.push(held);
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
    await waitFor(() => expect(held.prepareVerification).toHaveBeenCalledTimes(1));
    expect(screen.getByText('We couldn’t send a code to that address.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Verify' })).toBeNull();

    held.prepareVerification.mockImplementationOnce(async () => {
      verification.expireAt = new Date(Date.UTC(2026, 11, 19, 0, 10));
      return null;
    });
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
    expect(await screen.findByRole('button', { name: 'Verify' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Send a new code' }));
    expect(await screen.findByText('We couldn’t send a new code.')).toBeInTheDocument();
    expect(m.confirm).not.toHaveBeenCalled();
  });
});

describe('Clerk first, and an address another account holds comes back off', () => {
  const pendingBegin = () =>
    vi.fn().mockResolvedValue({ kind: 'pending', address: 'kate.skates@example.test' });
  const sharing = () =>
    fakes.queries.set('groupReply:current', {
      address: 'kate@example.test',
      chosen: false,
      sharing: true,
    });
  const user = () =>
    m.user as {
      primaryEmailAddressId: string;
      emailAddresses: { id?: string; verification?: { status: string } }[];
      createEmailAddress: ReturnType<typeof vi.fn>;
    };
  async function send(text = 'kate.skates@example.test') {
    await userEvent.click(screen.getByRole('button', { name: 'Change' }));
    await userEvent.type(screen.getByRole('textbox'), text);
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
  }

  it('asks Clerk before Convex counts a change, and closing “confirm it’s you” says nothing', async () => {
    sharing();
    const begin = pendingBegin();
    fakes.mutations.set('groupReply:begin', begin);
    user().createEmailAddress.mockRejectedValueOnce(
      new ClerkRuntimeError('closed', { code: 'reverification_cancelled' }),
    );
    render(<GroupReplies />);
    await send();
    await waitFor(() => expect(user().createEmailAddress).toHaveBeenCalledTimes(1));
    expect(begin).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(m.toast).not.toHaveBeenCalled();
    // Busy cleared: the next press goes through, Clerk first, then Convex.
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
    expect(await screen.findByRole('button', { name: 'Verify' })).toBeInTheDocument();
    expect(begin).toHaveBeenCalledTimes(1);
    expect(user().createEmailAddress.mock.invocationCallOrder[1]).toBeLessThan(
      begin.mock.invocationCallOrder[0] as number,
    );
  });

  it('takes an address it just added back off when Convex refuses the change', async () => {
    sharing();
    fakes.mutations.set(
      'groupReply:begin',
      vi.fn().mockRejectedValue(new ConvexError('That doesn’t look like an email address.')),
    );
    render(<GroupReplies />);
    await send();
    await waitFor(() =>
      expect(m.toast).toHaveBeenCalledWith({
        title: 'That doesn’t look like an email address.',
        tone: 'bad',
      }),
    );
    expect(user().emailAddresses.map((a) => a.id)).toEqual(['e1']);
  });

  it('after a right code for another account’s address, takes it off this account and says whose it is', async () => {
    sharing();
    fakes.mutations.set('groupReply:begin', pendingBegin());
    m.confirm.mockResolvedValue({
      kind: 'taken',
      words: 'That address belongs to another account.',
    });
    render(<GroupReplies />);
    await send();
    await typeCode('419207');
    await userEvent.click(await screen.findByRole('button', { name: 'Verify' }));
    await waitFor(() =>
      expect(m.toast).toHaveBeenCalledWith({
        title: 'That address belongs to another account.',
        tone: 'bad',
      }),
    );
    // Only the primary is left: the address this attempt added is gone.
    expect(user().emailAddresses.map((a) => a.id)).toEqual(['e1']);
    expect(await screen.findByRole('button', { name: 'Change' })).toBeInTheDocument();
  });

  it('never takes off an address that was on the account before, or the primary', async () => {
    sharing();
    fakes.mutations.set('groupReply:begin', pendingBegin());
    const before = address('verified');
    user().emailAddresses.push(before);
    m.confirm.mockResolvedValue({
      kind: 'taken',
      words: 'That address belongs to another account.',
    });
    render(<GroupReplies />);
    await send();
    await waitFor(() =>
      expect(m.toast).toHaveBeenCalledWith({
        title: 'That address belongs to another account.',
        tone: 'bad',
      }),
    );
    expect(before.destroy).not.toHaveBeenCalled();
    expect(user().emailAddresses).toContain(before);
    expect(user().createEmailAddress).not.toHaveBeenCalled();
  });

  it('still says whose it is when the removal answers nothing (offline), and leaves the account as it is', async () => {
    sharing();
    fakes.mutations.set('groupReply:begin', pendingBegin());
    const added = address('unverified', { destroy: vi.fn().mockResolvedValue(undefined) });
    user().createEmailAddress.mockImplementationOnce(async () => {
      user().emailAddresses.push(added);
      return added;
    });
    m.confirm.mockResolvedValue({
      kind: 'taken',
      words: 'That address belongs to another account.',
    });
    render(<GroupReplies />);
    await send();
    await typeCode('419207');
    await userEvent.click(await screen.findByRole('button', { name: 'Verify' }));
    await waitFor(() =>
      expect(m.toast).toHaveBeenCalledWith({
        title: 'That address belongs to another account.',
        tone: 'bad',
      }),
    );
    expect(added.destroy).toHaveBeenCalledTimes(1);
    expect(user().emailAddresses).toContain(added);
  });

  it('a right code whose confirm doesn’t answer says it couldn’t check, and a retry stores it without the code', async () => {
    sharing();
    fakes.mutations.set('groupReply:begin', pendingBegin());
    const added = address('unverified');
    // A right code verifies the address on Clerk's resource, as Clerk's answer does.
    added.attemptVerification = vi.fn(async () => {
      (added.verification as { status: string }).status = 'verified';
      return { verification: { status: 'verified' } };
    });
    user().createEmailAddress.mockImplementationOnce(async () => {
      user().emailAddresses.push(added);
      return added;
    });
    m.confirm
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue({ kind: 'stored', address: 'kate.skates@example.test' });
    render(<GroupReplies />);
    await send();
    await typeCode('419207');
    await userEvent.click(await screen.findByRole('button', { name: 'Verify' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'We couldn’t check that went through. Check your connection and try again.',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));
    await waitFor(() =>
      expect(m.toast).toHaveBeenCalledWith({
        title: 'Replies to your group posts now go to kate.skates@example.test.',
      }),
    );
    expect(added.attemptVerification).toHaveBeenCalledTimes(1);
  });
});
