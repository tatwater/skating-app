/**
 * Story-only frames for row 8. Nothing in the app imports this.
 *
 * Paired stories use the skater pair (`../storySupport`) with `AUTH_PAIR`: headed quads, two-up
 * from `lg`, the form centered. The region picture and the logo follow the *root's* mode, as they
 * do in the app, so full screens are one story per mode instead (`stageGlobals`).
 */
import { expect, userEvent, waitFor } from 'storybook/test';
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
 * How far the kit's focus ring reaches out from a control, in CSS pixels: the largest spread in
 * `--box-shadow-focus` (a ground band, then the ink line).
 */
function focusRingReach(): number {
  const ring = getComputedStyle(document.documentElement).getPropertyValue('--box-shadow-focus');
  const spreads = [...ring.matchAll(/0px 0px 0px (\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1]));
  if (spreads.length === 0) throw new Error('No focus ring spread in --box-shadow-focus');
  return Math.max(...spreads);
}

/** The least air between a badge and words running under it, in CSS pixels: they read as one with 2. */
const WORDS_CLEARANCE = 4;

/** The nearest drawn thing above an element in its column: a sibling, else its parent's. */
function drawnAbove(element: HTMLElement): HTMLElement | null {
  for (
    let at: HTMLElement | null = element;
    at && at.dataset.slot !== 'system-card' && at.tagName !== 'SECTION';
    at = at.parentElement
  ) {
    for (let prev = at.previousElementSibling; prev; prev = prev.previousElementSibling) {
      if (prev instanceof HTMLElement && prev.getBoundingClientRect().height > 0) return prev;
    }
  }
  return null;
}

/**
 * The badge's place, checked in the browser: on the button's top-right corner, straddling its top
 * edge, 14px tall, shown, above the words' line and never over them, clear of the corner, and inside
 * the gap above, clear of whatever is drawn there and of that thing's focus ring. Where the words run
 * under it (a phone's card), it stands well off them.
 */
export async function expectBadgeInPlace(button: HTMLElement) {
  const badge = button.querySelector<HTMLElement>('[data-slot="last-used"]');
  await expect(badge).not.toBeNull();
  if (!badge) return;
  const reach = focusRingReach();
  const b = badge.getBoundingClientRect();
  const box = button.getBoundingClientRect();
  // Shown, whatever the width.
  await expect(badge.checkVisibility({ opacityProperty: true, visibilityProperty: true })).toBe(
    true,
  );
  await expect(badge.getAttribute('aria-hidden')).toBe('true');
  // The size the cards' gap is drawn for: 14px tall (0.875rem).
  await expect(b.height).toBe(14);
  // Out of the flow, so nothing moves when it appears.
  await expect(getComputedStyle(badge).position).toBe('absolute');
  // Straddling the top edge, rising no further than the button's own ring reaches; on a phone's
  // card, where it makes room for the words, by 2px more, still a half of it on the button.
  const overWords = (button.closest('[data-slot="other-methods"]')?.clientWidth ?? 1000) <= 336;
  await expect(b.top).toBeLessThan(box.top);
  await expect(b.bottom - box.top).toBeGreaterThanOrEqual(b.height / 2);
  await expect(box.top - b.top).toBeLessThanOrEqual(overWords ? reach + 2 : reach);
  // Inside the button's width, inset past the corner's curve and its dots.
  const radius = Number.parseFloat(getComputedStyle(button).borderTopRightRadius) || 0;
  await expect(b.left).toBeGreaterThan(box.left);
  await expect(box.right - b.right).toBeGreaterThanOrEqual(radius + reach);
  // Above the words' line, never over it; and the words are never cut.
  const label = button.querySelector<HTMLElement>('[data-slot="label"]');
  const words = label?.getBoundingClientRect();
  await expect(words !== undefined && (b.bottom <= words.top || b.left >= words.right)).toBe(true);
  if (words && overWords && b.left < words.right) {
    await expect(words.top - b.bottom).toBeGreaterThanOrEqual(WORDS_CLEARANCE);
  }
  await expect(label && label.scrollWidth <= label.clientWidth + 1).toBe(true);
  // Inside the gap above: clear of what is drawn there and of its focus ring, by a pixel at least.
  // The "or" rule takes no focus, so there the ring's own reach is room enough.
  const above = drawnAbove(button);
  if (above) {
    const gap = b.top - above.getBoundingClientRect().bottom;
    if (above.dataset.slot === 'or-rule') await expect(gap).toBeGreaterThanOrEqual(reach);
    else await expect(gap).toBeGreaterThan(reach);
  }
}

/**
 * Focused from the keyboard, the button's own ring is lit (a shadow on the button itself, painted
 * under its content) and the badge lies over it: at the middle of each of its four edges, nothing
 * is stacked above the badge. Its `pointer-events: none` is lifted for the probe and put back.
 */
export async function expectBadgeOverRing(button: HTMLElement) {
  const badge = button.querySelector<HTMLElement>('[data-slot="last-used"]');
  await expect(badge).not.toBeNull();
  if (!badge) return;
  for (let tries = 0; document.activeElement !== button && tries < 40; tries += 1) {
    await userEvent.tab();
  }
  await expect(button).toHaveFocus();
  await expect(button.matches(':focus-visible')).toBe(true);
  const reach = focusRingReach();
  await waitFor(() =>
    expect(getComputedStyle(button).boxShadow).toContain(`0px 0px 0px ${reach}px`),
  );
  const b = badge.getBoundingClientRect();
  const mid = { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  const edges = [
    { x: mid.x, y: b.top + 0.5 },
    { x: mid.x, y: b.bottom - 0.5 },
    { x: b.left + 0.5, y: mid.y },
    { x: b.right - 0.5, y: mid.y },
  ];
  const before = badge.style.pointerEvents;
  badge.style.pointerEvents = 'auto';
  try {
    for (const { x, y } of edges) await expect(document.elementFromPoint(x, y)).toBe(badge);
  } finally {
    badge.style.pointerEvents = before;
  }
}
