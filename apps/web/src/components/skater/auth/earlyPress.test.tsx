import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthOutcome } from './authFlow';
import { type AuthCodeClient, type AuthMethods, CodeFlow } from './CodeFlow';
import { EARLY_MARK, EarlyPress, takeEarlyPress } from './earlyPress';

vi.mock('../../../lib/analytics', () => ({ useAnalytics: () => ({ capture: vi.fn() }) }));

/**
 * The card as it really arrives: the server's HTML first, on screen with nothing behind it, and React
 * taking it over later. What someone does in between has to count.
 */
const EMAIL = 'kate.donovan@gmail.com';
const ok: AuthOutcome = { ok: true };

const client = {
  sendCode: vi.fn(async () => ok),
  resendCode: vi.fn(async () => ok),
  verifyCode: vi.fn(async () => ok),
  reset: vi.fn(async () => undefined),
} satisfies AuthCodeClient;
const social = vi.fn(async () => ok);

let root: Root | null = null;
let host: HTMLElement;
const complaints = vi.fn();

const card = (mode: 'sign-in' | 'sign-up', methods: AuthMethods) => (
  <>
    <EarlyPress />
    <CodeFlow
      mode={mode}
      client={client}
      {...(mode === 'sign-in' ? { phone: client } : {})}
      methods={methods}
      otherLink={<a href="/other">Other</a>}
    />
  </>
);

/** The server's page, its script run as the browser would run it. */
function served(mode: 'sign-in' | 'sign-up' = 'sign-in') {
  vi.stubGlobal('window', undefined);
  let html: string;
  try {
    html = renderToString(card(mode, { social }));
  } finally {
    vi.unstubAllGlobals();
  }
  host.innerHTML = html;
  const inert = host.querySelector('script');
  const live = document.createElement('script');
  live.textContent = inert?.textContent ?? '';
  inert?.replaceWith(live);
}

async function wake(tree: ReactElement) {
  await act(async () => {
    root = hydrateRoot(host, tree, { onRecoverableError: complaints });
  });
}

/** What the browser itself does as a letter goes in, or a password manager fills the field. */
const fill = (value: string) => {
  const field = screen.getByRole<HTMLInputElement>('textbox');
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
};
const google = () => screen.getByRole('button', { name: 'Continue with Google' });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(complaints);
  host = document.createElement('div');
  document.body.append(host);
});

afterEach(async () => {
  // React found the page it expected, every time.
  expect(complaints).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  await act(async () => root?.unmount());
  root = null;
  host.remove();
  takeEarlyPress();
});

describe('what was typed before the card woke', () => {
  it.each(['sign-in', 'sign-up'] as const)(
    'is still there on the %s card, whole, and can be sent',
    async (mode) => {
      served(mode);
      expect(host.querySelector('script')).toBeNull();
      fill(EMAIL);
      await wake(card(mode, { social }));
      expect(screen.getByRole('textbox')).toHaveValue(EMAIL);
      const send = screen.getByRole('button', { name: 'Email me a code' });
      expect(send).toBeEnabled();
      await userEvent.click(send);
      expect(client.sendCode).toHaveBeenCalledExactlyOnceWith(EMAIL);
    },
  );

  it('keeps going where it was: letters typed on either side of waking make one address', async () => {
    served();
    fill('kate@exam');
    await wake(card('sign-in', { social }));
    await userEvent.type(screen.getByRole('textbox'), 'ple.com{Enter}');
    expect(client.sendCode).toHaveBeenCalledExactlyOnceWith('kate@example.com');
  });

  it('can’t be sent by the browser itself, which would put it in the address bar', () => {
    served();
    fill(EMAIL);
    expect(screen.getByRole('button', { name: 'Email me a code' })).toBeDisabled();
    expect(host.querySelector('form')).toHaveAttribute('method', 'post');
  });
});

describe('a press before the card woke', () => {
  it('on Google leaves for Google once a trip can start, its button marked all the while', async () => {
    served();
    google().click();
    expect(google()).toHaveAttribute(EARLY_MARK);
    await wake(card('sign-in', { social, ready: false }));
    expect(google()).toHaveAttribute('aria-busy', 'true');
    expect(google()).not.toHaveAttribute(EARLY_MARK);
    expect(social).not.toHaveBeenCalled();
    await act(async () => root?.render(card('sign-in', { social, ready: true })));
    expect(social).toHaveBeenCalledExactlyOnceWith('google');
  });

  it('is let go by typing an email instead, before the card wakes or after', async () => {
    served('sign-up');
    google().click();
    fill('kate@');
    expect(google()).not.toHaveAttribute(EARLY_MARK);
    await wake(card('sign-up', { social }));
    expect(social).not.toHaveBeenCalled();
    await act(async () => root?.unmount());

    served('sign-up');
    google().click();
    await wake(card('sign-up', { social, ready: false }));
    await userEvent.type(screen.getByRole('textbox'), 'k');
    await act(async () => root?.render(card('sign-up', { social, ready: true })));
    expect(social).not.toHaveBeenCalled();
    expect(google()).toBeEnabled();
  });

  it('counts only the last of two', async () => {
    served();
    google().click();
    screen.getByRole('button', { name: 'Continue with Apple' }).click();
    expect(google()).not.toHaveAttribute(EARLY_MARK);
    await wake(card('sign-in', { social }));
    expect(social).toHaveBeenCalledExactlyOnceWith('apple');
  });

  it('of Enter sends the code for the address in the field', async () => {
    served();
    fill(EMAIL);
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    await wake(card('sign-in', { social }));
    await waitFor(() => expect(client.sendCode).toHaveBeenCalledExactlyOnceWith(EMAIL));
    expect(await screen.findByText('Check your email')).toBeInTheDocument();
  });

  it('of Enter on half a number says what’s wrong with it, and sends nothing', async () => {
    served();
    fill('555-0100');
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    await wake(card('sign-in', { social }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(client.sendCode).not.toHaveBeenCalled();
  });
});

it('holds a press on an awake card too, until a trip can start', async () => {
  served();
  await wake(card('sign-in', { social, ready: false }));
  await userEvent.click(google());
  expect(google()).toHaveAttribute('aria-busy', 'true');
  expect(social).not.toHaveBeenCalled();
  await act(async () => root?.render(card('sign-in', { social, ready: true })));
  expect(social).toHaveBeenCalledExactlyOnceWith('google');
});

it('draws nothing in a page drawn here, and hears nothing with no script', () => {
  expect(EarlyPress()).toBeNull();
  expect(takeEarlyPress()).toBeNull();
});
