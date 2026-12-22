import { ClerkAPIResponseError } from '@clerk/shared/error';
import { ClerkInstanceContext } from '@clerk/shared/react';
import type { SessionVerificationResource } from '@clerk/shared/types';
import { isReverificationCancelledError } from '@clerk/tanstack-react-start/errors';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ReactNode, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const toast = vi.hoisted(() => vi.fn());
vi.mock('../../kit/toast', () => ({ toast }));
vi.mock('./passkeySupport', () => ({ usePasskeySupport: () => false }));
// Clerk's own hooks, the real ones (`@clerk/shared` 4.54, which `@clerk/tanstack-react-start`
// re-exports): only the Clerk object under them is a stand-in.
vi.mock('@clerk/tanstack-react-start', async () => {
  const shared = await import('@clerk/shared/react');
  return { useClerk: shared.useClerk, useReverification: shared.useReverification };
});

import {
  ReverificationProvider,
  StillNeedsConfirmError,
  useReverification,
} from './reverification';

const RIGHT = '419207';

/** Clerk's refusal as clerk-js 6.44 throws it. */
const refusal = (code: string, status = 422) =>
  new ClerkAPIResponseError('refused', { data: [{ code, message: code }], status });
const needsCheck = () => refusal('session_reverification_required', 403);

/**
 * A Clerk stand-in shaped like clerk-js 6.44's: a session whose check is fresh once a right code is
 * in, a user, `setActive`, and the stock dialog's opener, which must never be called.
 */
function fakeClerk() {
  const state = { fresh: false };
  const listeners = new Set<(now: { session: unknown }) => void>();
  const shape = (status: SessionVerificationResource['status']) =>
    ({
      status,
      supportedFirstFactors: [
        {
          strategy: 'email_code',
          emailAddressId: 'idn_primary',
          safeIdentifier: 'k***@example.com',
          primary: true,
        },
      ],
      supportedSecondFactors: null,
    }) as unknown as SessionVerificationResource;
  const session = {
    id: 'sess_1',
    startVerification: vi.fn(async () => shape(state.fresh ? 'complete' : 'needs_first_factor')),
    prepareFirstFactorVerification: vi.fn(async () => shape('needs_first_factor')),
    attemptFirstFactorVerification: vi.fn(async ({ code }: { code: string }) => {
      if (code !== RIGHT) throw refusal('form_code_incorrect');
      state.fresh = true;
      return shape('complete');
    }),
    prepareSecondFactorVerification: vi.fn(),
    attemptSecondFactorVerification: vi.fn(),
    verifyWithPasskey: vi.fn(),
  };
  const clerk = {
    loaded: true,
    session,
    user: {
      primaryEmailAddressId: 'idn_primary',
      emailAddresses: [{ id: 'idn_primary', emailAddress: 'kate@example.com' }],
      phoneNumbers: [],
    },
    setActive: vi.fn(async () => undefined),
    // As clerk-js: told at once of what holds now, then of each change, until it stops listening.
    addListener: vi.fn((heard: (now: { session: unknown }) => void) => {
      listeners.add(heard);
      heard({ session });
      return () => listeners.delete(heard);
    }),
    __internal_openReverification: vi.fn(),
    telemetry: undefined,
  };
  return { clerk, session, state, listeners };
}

let fake: ReturnType<typeof fakeClerk>;

function Clerk({ children }: { children: ReactNode }) {
  return (
    <ClerkInstanceContext value={{ value: fake.clerk as never }}>{children}</ClerkInstanceContext>
  );
}

/** A guarded change: refused until the session's check is fresh, as Clerk's server does. */
const change = vi.fn(async () => {
  if (!fake.state.fresh) throw needsCheck();
  return 'changed';
});

function Action({ label = 'Add a passkey' }: { label?: string }) {
  const guarded = useReverification(change);
  const [said, setSaid] = useState('');
  return (
    <>
      <button
        type="button"
        onClick={() =>
          guarded().then(
            (r) => setSaid(`done: ${r}`),
            (e: unknown) =>
              setSaid(isReverificationCancelledError(e) ? 'canceled' : `failed: ${String(e)}`),
          )
        }
      >
        {label}
      </button>
      <output aria-label={label}>{said}</output>
    </>
  );
}

beforeEach(() => {
  fake = fakeClerk();
  change.mockClear();
  toast.mockClear();
});

const codeBox = () => screen.findByRole('textbox', { name: 'Code' });

describe('useReverification, answered by our dialog', () => {
  it('opens ours, never Clerk’s, and the change goes ahead by itself after a right code', async () => {
    const user = userEvent.setup();
    render(
      <Clerk>
        <ReverificationProvider>
          <Action />
        </ReverificationProvider>
      </Clerk>,
    );
    await user.click(screen.getByRole('button', { name: 'Add a passkey' }));
    expect(await screen.findByRole('dialog', { name: 'Confirm it’s you' })).toBeInTheDocument();
    expect(fake.session.startVerification).toHaveBeenCalledWith({ level: 'second_factor' });
    expect(fake.session.prepareFirstFactorVerification).toHaveBeenCalledWith({
      strategy: 'email_code',
      emailAddressId: 'idn_primary',
    });
    await waitFor(async () => expect(await codeBox()).toHaveFocus());
    await user.keyboard('000000{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('That code doesn’t match');
    await waitFor(() =>
      expect(document.activeElement?.closest('[data-slot="code-input"]')).not.toBeNull(),
    );
    // A whole code pasted from the first slot, as from an email.
    (await codeBox()).focus();
    await user.paste(RIGHT);
    await user.keyboard('{Enter}');

    await waitFor(() =>
      expect(screen.getByRole('status', { name: 'Add a passkey', hidden: true })).toHaveTextContent(
        'done: changed',
      ),
    );
    expect(change).toHaveBeenCalledTimes(2);
    expect(fake.clerk.setActive).toHaveBeenCalledWith({ session: 'sess_1' });
    expect(fake.clerk.__internal_openReverification).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('a cancel rejects with Clerk’s own cancel error, and the change is never tried again', async () => {
    const user = userEvent.setup();
    render(
      <Clerk>
        <ReverificationProvider>
          <Action />
        </ReverificationProvider>
      </Clerk>,
    );
    await user.click(screen.getByRole('button', { name: 'Add a passkey' }));
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(screen.getByRole('status', { name: 'Add a passkey', hidden: true })).toHaveTextContent(
        'canceled',
      ),
    );
    expect(change).toHaveBeenCalledOnce();
    expect(toast).not.toHaveBeenCalled();
  });

  it('closes as a cancel does when the session it would confirm ends, never over a change of session', async () => {
    const user = userEvent.setup();
    render(
      <Clerk>
        <ReverificationProvider>
          <Action />
        </ReverificationProvider>
      </Clerk>,
    );
    expect(fake.listeners.size).toBe(0);
    await user.click(screen.getByRole('button', { name: 'Add a passkey' }));
    await codeBox();
    const say = (session: unknown) =>
      act(async () => {
        for (const heard of [...fake.listeners]) heard({ session });
      });
    await say(undefined);
    expect(screen.getByRole('dialog', { name: 'Confirm it’s you' })).toBeInTheDocument();
    await say(null);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByLabelText('Add a passkey')).toHaveTextContent('canceled');
    expect(toast).not.toHaveBeenCalled();
    expect(fake.listeners.size).toBe(0);
  });

  it('two changes that ask at once share one dialog, and one check answers both', async () => {
    const user = userEvent.setup();
    render(
      <Clerk>
        <ReverificationProvider>
          <Action label="First" />
          <Action label="Second" />
        </ReverificationProvider>
      </Clerk>,
    );
    await user.click(screen.getByRole('button', { name: 'First' }));
    await screen.findByRole('dialog');
    // A press behind a modal dialog: Clerk asks again while ours is open.
    screen.getByRole('button', { name: 'Second', hidden: true }).click();
    await waitFor(() => expect(change).toHaveBeenCalledTimes(2));
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    await waitFor(async () => expect(await codeBox()).toHaveFocus());
    await user.keyboard(`${RIGHT}{Enter}`);
    await waitFor(() => {
      expect(screen.getByRole('status', { name: 'First', hidden: true })).toHaveTextContent(
        'done: changed',
      );
      expect(screen.getByRole('status', { name: 'Second', hidden: true })).toHaveTextContent(
        'done: changed',
      );
    });
    expect(fake.session.startVerification).toHaveBeenCalledOnce();
  });

  it('a session already fresh needs no dialog at all', async () => {
    const user = userEvent.setup();
    fake.state.fresh = true;
    render(
      <Clerk>
        <ReverificationProvider>
          <Action />
        </ReverificationProvider>
      </Clerk>,
    );
    await user.click(screen.getByRole('button', { name: 'Add a passkey' }));
    await waitFor(() =>
      expect(screen.getByRole('status', { name: 'Add a passkey', hidden: true })).toHaveTextContent(
        'done: changed',
      ),
    );
    expect(fake.session.startVerification).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a change Clerk still refuses after a check that went through fails, never reads as done', async () => {
    const user = userEvent.setup();
    const stubborn = vi.fn(async () => Promise.reject(needsCheck()));
    function Stubborn() {
      const guarded = useReverification(stubborn);
      const [said, setSaid] = useState('');
      return (
        <>
          <button
            type="button"
            onClick={() =>
              guarded().then(
                () => setSaid('done'),
                (e: unknown) => setSaid(e instanceof StillNeedsConfirmError ? 'still' : 'other'),
              )
            }
          >
            Go
          </button>
          <output aria-label="Go">{said}</output>
        </>
      );
    }
    render(
      <Clerk>
        <ReverificationProvider>
          <Stubborn />
        </ReverificationProvider>
      </Clerk>,
    );
    await user.click(screen.getByRole('button', { name: 'Go' }));
    await waitFor(async () => expect(await codeBox()).toHaveFocus());
    await user.keyboard(`${RIGHT}{Enter}`);
    await waitFor(() =>
      expect(screen.getByRole('status', { name: 'Go' })).toHaveTextContent('still'),
    );
    expect(stubborn).toHaveBeenCalledTimes(2);
  });

  it('outside the provider a change that asks is refused as a cancel, and nothing of Clerk’s opens', async () => {
    const user = userEvent.setup();
    render(
      <Clerk>
        <Action />
      </Clerk>,
    );
    await user.click(screen.getByRole('button', { name: 'Add a passkey' }));
    await waitFor(() =>
      expect(screen.getByRole('status', { name: 'Add a passkey', hidden: true })).toHaveTextContent(
        'canceled',
      ),
    );
    expect(fake.clerk.__internal_openReverification).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a refusal that isn’t Clerk asking for a check passes straight through', async () => {
    const user = userEvent.setup();
    change.mockRejectedValueOnce(refusal('passkey_already_exists'));
    render(
      <Clerk>
        <ReverificationProvider>
          <Action />
        </ReverificationProvider>
      </Clerk>,
    );
    await user.click(screen.getByRole('button', { name: 'Add a passkey' }));
    await waitFor(() =>
      expect(screen.getByRole('status', { name: 'Add a passkey', hidden: true })).toHaveTextContent(
        'failed',
      ),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
