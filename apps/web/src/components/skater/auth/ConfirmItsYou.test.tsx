import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Dialog, DialogContent } from '../../kit/dialog';
import { FAILURE_COPY } from './authFlow';
import { ConfirmFlow, ConfirmItsYouDialog, type ConfirmRequest } from './ConfirmItsYou';
import type { ConfirmResult, ConfirmWay, Verifier } from './confirmWays';

const toast = vi.hoisted(() => vi.fn());
vi.mock('../../kit/toast', () => ({ toast }));

const EMAIL: ConfirmWay = { kind: 'email', id: 'idn_primary', to: 'kate@example.com' };
const PHONE: ConfirmWay = { kind: 'phone', id: 'idn_phone', tail: '0123' };
const PASSKEY: ConfirmWay = { kind: 'passkey' };
const RIGHT = '419207';

const first = (ways: ConfirmWay[]): ConfirmResult => ({ ok: true, next: { stage: 'first', ways } });

/** A Clerk stand-in: email and phone offered, `419207` the right code. */
function verifier(overrides: Partial<Verifier> = {}) {
  return {
    start: vi.fn(async () => first([EMAIL, PHONE])),
    send: vi.fn(async () => ({ ok: true }) as const),
    attempt: vi.fn(
      async (_stage, _way, code: string): Promise<ConfirmResult> =>
        code === RIGHT ? { ok: true, next: 'done' } : { ok: false, failure: 'wrong_code' },
    ),
    passkey: vi.fn(async (): Promise<ConfirmResult | null> => ({ ok: true, next: 'done' })),
    finish: vi.fn(async () => undefined),
    ...overrides,
  } satisfies Verifier;
}

const REQUEST: ConfirmRequest = { id: 7, level: 'second_factor' };

function open(v: Verifier, { passkeys = true }: { passkeys?: boolean } = {}) {
  const onConfirmed = vi.fn();
  const onCancel = vi.fn();
  const view = render(
    <ConfirmItsYouDialog
      request={REQUEST}
      verifier={v}
      passkeys={passkeys}
      onConfirmed={onConfirmed}
      onCancel={onCancel}
    />,
  );
  const close = () =>
    view.rerender(
      <ConfirmItsYouDialog
        request={null}
        verifier={v}
        passkeys={passkeys}
        onConfirmed={onConfirmed}
        onCancel={onCancel}
      />,
    );
  return { onConfirmed, onCancel, close };
}

const codeBox = () => screen.getByRole('textbox', { name: 'Code' });
/** Focus is in the code's slots (the field roves, so after a full code it may be any of the six). */
const inCode = () =>
  expect(document.activeElement?.closest('[data-slot="code-input"]')).not.toBeNull();
const confirm = () => screen.getByRole('button', { name: 'Confirm' });
const withPasskey = () => vi.fn(async () => first([EMAIL, PHONE, PASSKEY]));
const PASSKEY_LINE =
  'Confirm with your passkey. Your device may ask for your fingerprint, face or screen lock.';
const lead = () => screen.getByRole('button', { name: 'Use your passkey' });
const line = (text: RegExp) =>
  screen.findByText((_, el) => el?.tagName === 'P' && text.test(el.textContent ?? ''));

beforeEach(() => toast.mockClear());

describe('Confirm it’s you, the emailed code', () => {
  it('starts at Clerk’s level, emails the code at once, names the address, and focuses the code', async () => {
    const v = verifier();
    open(v);
    expect(screen.getByRole('dialog', { name: 'Confirm it’s you' })).toBeInTheDocument();
    expect(
      screen.getByText('Some changes in Settings need a quick check that it’s really you.'),
    ).toBeInTheDocument();
    expect(
      await line(/^We’ve emailed a code to kate@example\.com\. It comes as your Gli sign-in code/),
    ).toBeInTheDocument();
    expect(v.start).toHaveBeenCalledWith('second_factor');
    expect(v.send).toHaveBeenCalledWith('first', EMAIL);
    await waitFor(() => expect(codeBox()).toHaveFocus());
    expect(screen.getByRole('button', { name: /Email a new code · 0:\d\d/ })).toBeDisabled();
    expect(screen.queryByText(/Verification required|Secured by Clerk/)).toBeNull();
  });

  it('a right code confirms by itself: no second press, one answer', async () => {
    const user = userEvent.setup();
    const v = verifier();
    const { onConfirmed, onCancel } = open(v);
    await waitFor(() => expect(codeBox()).toHaveFocus());
    expect(confirm()).toBeDisabled();
    await user.keyboard(`${RIGHT}{Enter}`);
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledOnce());
    expect(v.attempt).toHaveBeenCalledWith('first', EMAIL, RIGHT);
    expect(v.finish).toHaveBeenCalledOnce();
    expect(onCancel).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it('a wrong code is said under the field in sign-in’s words; a new code can go at once', async () => {
    const user = userEvent.setup();
    const v = verifier();
    open(v);
    await waitFor(() => expect(codeBox()).toHaveFocus());
    await user.keyboard('000000{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(FAILURE_COPY.wrong_code);
    expect(confirm()).toBeDisabled();
    await waitFor(inCode);
    const resend = screen.getByRole('button', { name: 'Email a new code' });
    expect(resend).toBeEnabled();
    expect(toast).not.toHaveBeenCalled();
    await user.click(resend);
    expect(v.send).toHaveBeenCalledTimes(2);
    expect(v.send).toHaveBeenLastCalledWith('first', EMAIL);
    expect(await screen.findByRole('button', { name: 'Email a new code · 0:30' })).toBeDisabled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('an expired code and too many tries, each in sign-in’s words; a changed code can go again', async () => {
    const user = userEvent.setup();
    const attempt = vi
      .fn<Verifier['attempt']>()
      .mockResolvedValueOnce({ ok: false, failure: 'expired_code' })
      .mockResolvedValueOnce({ ok: false, failure: 'too_many_tries' });
    open(verifier({ attempt }));
    await waitFor(() => expect(codeBox()).toHaveFocus());
    await user.keyboard('111111{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(FAILURE_COPY.expired_code);
    await waitFor(inCode);
    codeBox().focus();
    await user.paste('222222');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(confirm()).toBeEnabled();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(FAILURE_COPY.too_many_tries);
    expect(attempt).toHaveBeenLastCalledWith('first', EMAIL, '222222');
  });

  it('a check that never reached Clerk is a toast, and the same code can be tried again', async () => {
    const user = userEvent.setup();
    const attempt = vi.fn<Verifier['attempt']>().mockResolvedValue({
      ok: false,
      failure: 'unreachable',
    });
    open(verifier({ attempt }));
    await waitFor(() => expect(codeBox()).toHaveFocus());
    await user.keyboard('111111{Enter}');
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith({ title: FAILURE_COPY.unreachable, tone: 'bad' }),
    );
    expect(screen.queryByRole('alert')).toBeNull();
    expect(confirm()).toBeEnabled();
  });

  it('a send that fails is a toast; the line doesn’t claim a code went, and another can be asked for', async () => {
    const send = vi
      .fn<Verifier['send']>()
      .mockResolvedValueOnce({ ok: false, failure: 'rate_limited' })
      .mockResolvedValueOnce({ ok: false, failure: 'incomplete' });
    const user = userEvent.setup();
    open(verifier({ send }));
    expect(await line(/^We’ll send a code to kate@example\.com\.$/)).toBeInTheDocument();
    expect(toast).toHaveBeenCalledWith({ title: FAILURE_COPY.rate_limited, tone: 'bad' });
    await user.click(screen.getByRole('button', { name: 'Email a new code' }));
    await waitFor(() =>
      expect(toast).toHaveBeenLastCalledWith({
        title: 'We couldn’t send a code just now. Try again in a moment.',
        tone: 'bad',
      }),
    );
  });

  it('the line says the code is on its way while it goes', async () => {
    let release: (v: { ok: true }) => void = () => {};
    const send = vi.fn<Verifier['send']>(() => new Promise((r) => (release = r)));
    open(verifier({ send }));
    expect(await line(/^Sending a code to kate@example\.com…$/)).toBeInTheDocument();
    await act(async () => release({ ok: true }));
    expect(await line(/^We’ve emailed a code/)).toBeInTheDocument();
  });

  it('a send that finishes mid-code leaves the typing where it is', async () => {
    const user = userEvent.setup();
    let release: (v: { ok: true }) => void = () => {};
    const send = vi.fn<Verifier['send']>(() => new Promise((r) => (release = r)));
    const v = verifier({ send });
    const { onConfirmed } = open(v);
    await waitFor(() => expect(codeBox()).toHaveFocus());
    await user.keyboard(RIGHT.slice(0, 3));
    const at = document.activeElement;
    await act(async () => release({ ok: true }));
    expect(document.activeElement).toBe(at);
    await user.keyboard(`${RIGHT.slice(3)}{Enter}`);
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledOnce());
    expect(v.attempt).toHaveBeenCalledWith('first', EMAIL, RIGHT);
  });

  it('a code already in hand can be checked while a new one is on its way', async () => {
    const user = userEvent.setup();
    let release: (v: { ok: true }) => void = () => {};
    const send = vi.fn<Verifier['send']>(() => new Promise((r) => (release = r)));
    const v = verifier({ send });
    const { onConfirmed } = open(v);
    await waitFor(() => expect(codeBox()).toHaveFocus());
    await user.keyboard(`${RIGHT}{Enter}`);
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledOnce());
    await act(async () => release({ ok: true }));
    expect(v.attempt).toHaveBeenCalledWith('first', EMAIL, RIGHT);
  });
});

describe('Confirm it’s you, another way', () => {
  it('offers each other way the session reports, and a texted code takes the field', async () => {
    const user = userEvent.setup();
    const v = verifier();
    const { onConfirmed } = open(v);
    await line(/^We’ve emailed a code/);
    expect(screen.queryByRole('button', { name: 'Email me a code instead' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Text me a code instead' }));
    expect(v.send).toHaveBeenLastCalledWith('first', PHONE);
    expect(
      await line(/^We’ve texted a code to the number ending in 0123\. It works for 10 minutes\.$/),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Email me a code instead' })).toBeEnabled();
    // The resend names the way in use, so it can't be read as the other one.
    expect(screen.getByRole('button', { name: /^Text a new code · 0:\d\d$/ })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /^Email a new code/ })).toBeNull();
    await waitFor(() => expect(codeBox()).toHaveFocus());
    await user.keyboard(`${RIGHT}{Enter}`);
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledOnce());
    expect(v.attempt).toHaveBeenCalledWith('first', PHONE, RIGHT);
  });

  it('a text that fails to go says it will text, not that it has', async () => {
    const user = userEvent.setup();
    const send = vi
      .fn<Verifier['send']>()
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: false, failure: 'unreachable' });
    open(verifier({ send }));
    await line(/^We’ve emailed a code/);
    await user.click(screen.getByRole('button', { name: 'Text me a code instead' }));
    expect(await line(/^We’ll text a code to the number ending in 0123\.$/)).toBeInTheDocument();
    expect(toast).toHaveBeenCalledWith({ title: FAILURE_COPY.unreachable, tone: 'bad' });
  });

  it('back to the email from a text', async () => {
    const user = userEvent.setup();
    const v = verifier();
    open(v);
    await line(/^We’ve emailed a code/);
    await user.click(screen.getByRole('button', { name: 'Text me a code instead' }));
    await line(/^We’ve texted/);
    await user.click(screen.getByRole('button', { name: 'Email me a code instead' }));
    expect(v.send).toHaveBeenLastCalledWith('first', EMAIL);
    expect(await line(/^We’ve emailed a code/)).toBeInTheDocument();
  });

  it('a passkey on the account leads: one button, no code sent, the codes under it', async () => {
    const v = verifier({ start: withPasskey() });
    open(v);
    expect(await screen.findByText(PASSKEY_LINE)).toBeInTheDocument();
    await waitFor(() => expect(lead()).toHaveFocus());
    expect(v.send).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox', { name: 'Code' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Email me a code instead' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Text me a code instead' })).toBeEnabled();
    expect(screen.queryByText(/Use another method|Secured by Clerk/)).toBeNull();
  });

  it('the passkey confirms without a code', async () => {
    const user = userEvent.setup();
    const v = verifier({ start: withPasskey() });
    const { onConfirmed } = open(v);
    await waitFor(() => expect(lead()).toHaveFocus());
    await user.click(lead());
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledOnce());
    expect(v.passkey).toHaveBeenCalledWith('first');
    expect(v.finish).toHaveBeenCalledOnce();
    expect(toast).not.toHaveBeenCalled();
  });

  it('closing the passkey sheet says so, stays, and the emailed code is a press away', async () => {
    const user = userEvent.setup();
    const passkey = vi.fn<Verifier['passkey']>().mockResolvedValue(null);
    const v = verifier({ start: withPasskey(), passkey });
    const { onConfirmed, onCancel } = open(v);
    await waitFor(() => expect(lead()).toHaveFocus());
    await user.click(lead());
    expect(
      await screen.findByText(
        'The passkey check didn’t finish. Try your passkey again, or get a code instead.',
      ),
    ).toBeInTheDocument();
    expect(toast).not.toHaveBeenCalled();
    await waitFor(() => expect(lead()).toHaveFocus());
    await user.click(screen.getByRole('button', { name: 'Email me a code instead' }));
    expect(v.send).toHaveBeenCalledWith('first', EMAIL);
    expect(await line(/^We’ve emailed a code to kate@example\.com/)).toBeInTheDocument();
    expect(screen.queryByText(/The passkey check didn’t finish/)).toBeNull();
    await waitFor(() => expect(codeBox()).toHaveFocus());
    await user.keyboard(`${RIGHT}{Enter}`);
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledOnce());
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('a passkey that fails is a toast, and the dialog stays with its other ways', async () => {
    const user = userEvent.setup();
    const passkey = vi
      .fn<Verifier['passkey']>()
      .mockResolvedValueOnce({ ok: false, failure: 'passkey_failed' })
      .mockResolvedValueOnce({ ok: true, next: 'done' });
    const { onConfirmed, onCancel } = open(verifier({ start: withPasskey(), passkey }));
    await waitFor(() => expect(lead()).toHaveFocus());
    await user.click(lead());
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith({
        title: 'That passkey didn’t go through. Try again, or use a code instead.',
        tone: 'bad',
      }),
    );
    expect(screen.queryByText(/The passkey check didn’t finish/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Email me a code instead' })).toBeEnabled();
    expect(onCancel).not.toHaveBeenCalled();
    await user.click(lead());
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledOnce());
  });

  it('from a code, a passkey is another way; closing its sheet there leaves the code as it was', async () => {
    const user = userEvent.setup();
    const passkey = vi
      .fn<Verifier['passkey']>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ok: true, next: 'done' });
    const { onConfirmed } = open(verifier({ start: withPasskey(), passkey }));
    await waitFor(() => expect(lead()).toHaveFocus());
    await user.click(screen.getByRole('button', { name: 'Email me a code instead' }));
    await line(/^We’ve emailed a code/);
    await user.click(screen.getByRole('button', { name: 'Use a passkey instead' }));
    await waitFor(() => expect(passkey).toHaveBeenCalledOnce());
    expect(toast).not.toHaveBeenCalled();
    expect(screen.queryByText(/The passkey check didn’t finish/)).toBeNull();
    expect(codeBox()).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Use a passkey instead' }));
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledOnce());
  });

  it('offers no passkey where the browser can’t use one, and emails the code at once', async () => {
    const v = verifier({ start: withPasskey() });
    open(v, { passkeys: false });
    await line(/^We’ve emailed a code/);
    expect(v.send).toHaveBeenCalledWith('first', EMAIL);
    expect(screen.queryByRole('button', { name: 'Use your passkey' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Use a passkey instead' })).toBeNull();
  });

  it('with two numbers on the account, each button names its own', async () => {
    const other: ConfirmWay = { kind: 'phone', id: 'idn_phone_2', tail: '0456' };
    open(verifier({ start: vi.fn(async () => first([EMAIL, PHONE, other])) }));
    await line(/^We’ve emailed a code/);
    expect(screen.getByRole('button', { name: 'Text ···0123 instead' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Text ···0456 instead' })).toBeEnabled();
  });

  it('offers nothing else when the email is the only way', async () => {
    open(verifier({ start: vi.fn(async () => first([EMAIL])) }));
    await line(/^We’ve emailed a code/);
    expect(screen.queryByText('or')).toBeNull();
  });
});

describe('Confirm it’s you, the other shapes Clerk can ask', () => {
  it('a second step after the first texts its code and says it’s one more', async () => {
    const user = userEvent.setup();
    const attempt = vi
      .fn<Verifier['attempt']>()
      .mockResolvedValueOnce({ ok: true, next: { stage: 'second', ways: [PHONE] } })
      .mockResolvedValueOnce({ ok: true, next: 'done' });
    const v = verifier({ attempt });
    const { onConfirmed } = open(v);
    await waitFor(() => expect(codeBox()).toHaveFocus());
    await user.keyboard(`${RIGHT}{Enter}`);
    expect(
      await line(/^One more step\. We’ve texted a code to the number ending in 0123\./),
    ).toBeInTheDocument();
    expect(v.send).toHaveBeenLastCalledWith('second', PHONE);
    await waitFor(() => expect(codeBox()).toHaveFocus());
    await user.keyboard(`${RIGHT}{Enter}`);
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledOnce());
    expect(attempt).toHaveBeenLastCalledWith('second', PHONE, RIGHT);
  });

  it('a passkey alone: its failure doesn’t point at a code, and a closed sheet doesn’t either', async () => {
    const user = userEvent.setup();
    const passkey = vi
      .fn<Verifier['passkey']>()
      .mockResolvedValueOnce({ ok: false, failure: 'passkey_failed' })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ok: true, next: 'done' });
    const v = verifier({ start: vi.fn(async () => first([PASSKEY])), passkey });
    const { onConfirmed } = open(v);
    expect(await screen.findByText(PASSKEY_LINE)).toBeInTheDocument();
    expect(v.send).not.toHaveBeenCalled();
    expect(screen.queryByText('or')).toBeNull();
    await waitFor(() => expect(lead()).toHaveFocus());
    await user.click(lead());
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith({
        title: 'That passkey didn’t go through. Try again.',
        tone: 'bad',
      }),
    );
    await user.click(lead());
    expect(
      await screen.findByText('The passkey check didn’t finish. Try your passkey again.'),
    ).toBeInTheDocument();
    await user.click(lead());
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledOnce());
  });

  it('no way that works here says so and closes as a cancel', async () => {
    const user = userEvent.setup();
    const { onCancel } = open(verifier({ start: vi.fn(async () => first([PASSKEY])) }), {
      passkeys: false,
    });
    expect(
      await screen.findByText(/There’s no way to confirm it’s you in this browser/),
    ).toHaveTextContent('support@skate.report');
    // The same button *Cancel* was, so whoever was on it still is.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus());
    await user.keyboard('{Enter}');
    expect(onCancel).toHaveBeenCalledWith(REQUEST.id);
  });

  it('a check that can’t start is a toast and a cancel', async () => {
    const { onCancel } = open(
      verifier({ start: vi.fn(async () => ({ ok: false, failure: 'unreachable' }) as const) }),
    );
    await waitFor(() => expect(onCancel).toHaveBeenCalledWith(REQUEST.id));
    expect(toast).toHaveBeenCalledWith({ title: FAILURE_COPY.unreachable, tone: 'bad' });
  });

  it('a session already fresh confirms with nothing to type', async () => {
    const v = verifier({ start: vi.fn(async () => ({ ok: true, next: 'done' }) as const) });
    const { onConfirmed } = open(v);
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledWith(REQUEST.id));
    expect(v.send).not.toHaveBeenCalled();
  });
});

describe('Confirm it’s you, stepping back', () => {
  it('Cancel and Esc each cancel, with nothing said', async () => {
    const user = userEvent.setup();
    const first = open(verifier());
    await line(/^We’ve emailed a code/);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(first.onCancel).toHaveBeenCalledWith(REQUEST.id);
    first.close();

    const second = open(verifier());
    await waitFor(() => expect(codeBox()).toHaveFocus());
    await user.keyboard('{Escape}');
    expect(second.onCancel).toHaveBeenCalledWith(REQUEST.id);
    expect(second.onConfirmed).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it('an answer that lands after the dialog closed does nothing', async () => {
    const user = userEvent.setup();
    let release: (r: ConfirmResult) => void = () => {};
    const attempt = vi.fn<Verifier['attempt']>(() => new Promise((r) => (release = r)));
    const v = verifier({ attempt });
    const { onConfirmed, close } = open(v);
    await waitFor(() => expect(codeBox()).toHaveFocus());
    await user.keyboard(`${RIGHT}{Enter}`);
    close();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await act(async () => release({ ok: true, next: 'done' }));
    expect(v.finish).not.toHaveBeenCalled();
    expect(onConfirmed).not.toHaveBeenCalled();
  });

  it('a check that answers while the dialog fades out sends nothing', async () => {
    let release: (r: ConfirmResult) => void = () => {};
    const start = vi.fn<Verifier['start']>(() => new Promise((r) => (release = r)));
    const v = verifier({ start });
    const onConfirmed = vi.fn();
    // The flow as the dialog holds it through its fade: still drawn, no longer open.
    const flow = (isOpen: boolean) => (
      <Dialog open>
        <DialogContent>
          <ConfirmFlow
            open={isOpen}
            finishing={{ current: false }}
            level="second_factor"
            verifier={v}
            passkeys
            onConfirmed={onConfirmed}
            onCancel={() => {}}
          />
        </DialogContent>
      </Dialog>
    );
    const view = render(flow(true));
    view.rerender(flow(false));
    await act(async () => release(first([EMAIL])));
    expect(v.send).not.toHaveBeenCalled();
    expect(onConfirmed).not.toHaveBeenCalled();
  });

  it('while a code is on its way, the other ways wait for it, a refused code notwithstanding', async () => {
    const user = userEvent.setup();
    const releases: Array<(r: { ok: true }) => void> = [];
    const send = vi.fn<Verifier['send']>(() => new Promise((r) => releases.push(r)));
    const attempt = vi.fn<Verifier['attempt']>(async () => ({ ok: false, failure: 'wrong_code' }));
    open(verifier({ send, attempt }));
    await waitFor(() => expect(codeBox()).toHaveFocus());
    // An earlier code from the inbox, refused while the email is still going.
    await user.keyboard('000000{Enter}');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    const text = screen.getByRole('button', { name: 'Text me a code instead' });
    expect(text).toBeDisabled();
    await user.click(text);
    expect(send).toHaveBeenCalledOnce();
    await act(async () => releases[0]?.({ ok: true }));
    expect(await line(/^We’ve emailed a code/)).toBeInTheDocument();
    expect(text).toBeEnabled();
    await user.click(text);
    expect(send).toHaveBeenLastCalledWith('first', PHONE);
  });

  it('a send overtaken by the next step is not heard: the line is the new step’s', async () => {
    const user = userEvent.setup();
    const releases: Array<(r: { ok: true } | { ok: false; failure: 'unreachable' }) => void> = [];
    const send = vi.fn<Verifier['send']>(() => new Promise((r) => releases.push(r)));
    const attempt = vi
      .fn<Verifier['attempt']>()
      .mockResolvedValueOnce({ ok: true, next: { stage: 'second', ways: [PHONE] } });
    open(verifier({ send, attempt }));
    await waitFor(() => expect(codeBox()).toHaveFocus());
    // The right code from an earlier email passes while the new one is still going.
    await user.keyboard(`${RIGHT}{Enter}`);
    expect(await line(/^One more step\. Texting a code/)).toBeInTheDocument();
    // The first step's late failure says nothing and changes nothing.
    await act(async () => releases[0]?.({ ok: false, failure: 'unreachable' }));
    expect(toast).not.toHaveBeenCalled();
    expect(screen.getByText(/^One more step\. Texting a code/)).toBeInTheDocument();
    await act(async () => releases[1]?.({ ok: true }));
    expect(await line(/^One more step\. We’ve texted a code/)).toBeInTheDocument();
  });

  it('a passed check can’t be canceled while it finishes', async () => {
    const user = userEvent.setup();
    let release: () => void = () => {};
    const finish = vi.fn<Verifier['finish']>(() => new Promise<void>((r) => (release = r)));
    const { onConfirmed, onCancel } = open(verifier({ finish }));
    await waitFor(() => expect(codeBox()).toHaveFocus());
    await user.keyboard(`${RIGHT}{Enter}`);
    await waitFor(() => expect(finish).toHaveBeenCalledOnce());
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await user.keyboard('{Escape}');
    expect(onCancel).not.toHaveBeenCalled();
    await act(async () => release());
    expect(onConfirmed).toHaveBeenCalledWith(REQUEST.id);
  });

  it('a check that starts after the dialog closed does nothing either', async () => {
    let release: (r: ConfirmResult) => void = () => {};
    const start = vi.fn<Verifier['start']>(() => new Promise((r) => (release = r)));
    const v = verifier({ start });
    const { close, onCancel } = open(v);
    close();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await act(async () => release({ ok: false, failure: 'unreachable' }));
    expect(toast).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });
});
