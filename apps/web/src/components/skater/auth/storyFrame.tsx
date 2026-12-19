/**
 * Story-only frames for row 8. Nothing in the app imports this.
 *
 * Paired stories use the skater pair (`../storySupport`) with `AUTH_PAIR`: headed quads, two-up
 * from `lg`, the form centered. The region picture and the logo follow the *root's* mode, as they
 * do in the app, so full screens are one story per mode instead (`stageGlobals`).
 */
import { expect } from 'storybook/test';
import type { ThemePairProps } from '../../../../.storybook/theme';
import type { AuthOutcome } from './authFlow';
import type { AuthCodeClient, AuthMethods, AuthPhoneClient } from './CodeFlow';

/** How the auth forms sit in the skater pair. */
export const AUTH_PAIR = {
  heading: true,
  columns: 'lg',
  className: 'items-center',
} as const satisfies Partial<ThemePairProps>;

/** A full screen at one mode: the root carries it, as the theme cookie does in the app. */
export const stageGlobals = (mode: 'dark' | 'light') => ({ surface: 'skater', mode });

const pause = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A Clerk stand-in for stories: any plausible address gets a code, `419207` is the right one,
 * `nobody@` has no account, and `closed@` meets sign-ups that are closed. Every call takes a beat so
 * the busy states draw.
 */
export function fakeAuthClient(right = '419207'): AuthCodeClient {
  return {
    sendCode: async (email): Promise<AuthOutcome> => {
      await pause();
      if (email.startsWith('nobody@')) return { ok: false, failure: 'unknown_email' };
      if (email.startsWith('closed@')) return { ok: false, failure: 'sign_ups_closed' };
      return { ok: true };
    },
    resendCode: async () => {
      await pause();
      return { ok: true };
    },
    verifyCode: async (code) => {
      await pause();
      return code === right ? { ok: true } : { ok: false, failure: 'wrong_code' };
    },
    reset: async () => undefined,
  };
}

/**
 * Texted codes for stories: any whole number gets a code except 612-555-0100, which no account
 * has; `419207` is the right code.
 */
export function fakePhoneClient(right = '419207'): AuthPhoneClient {
  return {
    sendCode: async (phoneNumber) => {
      await pause();
      return phoneNumber === '+16125550100'
        ? { ok: false, failure: 'unknown_phone' }
        : { ok: true };
    },
    resendCode: async () => {
      await pause();
      return { ok: true };
    },
    verifyCode: async (code) => {
      await pause();
      return code === right ? { ok: true } : { ok: false, failure: 'wrong_code' };
    },
  };
}

/**
 * Google and a passkey for stories: Google "leaves" (spins for good), and the passkey's sheet is
 * closed the first time and refused the second, so both quiet and said outcomes draw.
 */
export function fakeAuthMethods(): AuthMethods {
  let tries = 0;
  return {
    social: async () => {
      await pause();
      return { ok: true };
    },
    passkey: async () => {
      await pause();
      tries += 1;
      return tries === 1 ? null : { ok: false, failure: 'passkey_failed' };
    },
  };
}

/**
 * The badge's place, checked in the browser: inside its button, clear of the border and so of the
 * focus ring the kit draws there, and clear of the words; or stepped aside when both can't fit.
 */
export async function expectBadgeInPlace(button: HTMLElement) {
  const badge = button.querySelector<HTMLElement>('[data-slot="last-used"]');
  await expect(badge).not.toBeNull();
  if (!badge) return;
  const b = badge.getBoundingClientRect();
  const box = button.getBoundingClientRect();
  await expect(b.top).toBeGreaterThan(box.top + 1);
  await expect(b.bottom).toBeLessThan(box.bottom - 1);
  await expect(b.right).toBeLessThan(box.right - 1);
  const label = button.querySelector<HTMLElement>('[data-slot="label"]');
  const words = label?.getBoundingClientRect();
  if (badge.dataset.fits === 'true') {
    await expect(getComputedStyle(badge).visibility).toBe('visible');
    await expect((words?.right ?? 0) <= b.left).toBe(true);
  } else {
    await expect(getComputedStyle(badge).visibility).toBe('hidden');
  }
  // The words are never cut.
  await expect(label && label.scrollWidth <= label.clientWidth + 1).toBe(true);
}
