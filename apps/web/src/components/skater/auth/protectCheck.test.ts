import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  reportUnshownChallenge,
  signInWantsProtectCheck,
  signUpWantsProtectCheck,
} from './protectCheck';

const m = vi.hoisted(() => ({ sentry: vi.fn(), on: true }));

vi.mock('@sentry/tanstackstart-react', () => ({ captureMessage: m.sentry }));
vi.mock('@/lib/env', async (original) => ({
  ...(await original<typeof import('@/lib/env')>()),
  isConfigured: {
    get sentry() {
      return m.on;
    },
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  m.on = true;
});

describe('Clerk’s bot check, still wanted', () => {
  it('is a sign-up not complete with protect_check missing, and nothing else', () => {
    expect(
      signUpWantsProtectCheck({ status: 'missing_requirements', missingFields: ['protect_check'] }),
    ).toBe(true);
    expect(
      signUpWantsProtectCheck({
        status: 'missing_requirements',
        missingFields: ['first_name', 'protect_check'],
      }),
    ).toBe(true);
    expect(
      signUpWantsProtectCheck({ status: 'missing_requirements', missingFields: ['password'] }),
    ).toBe(false);
    expect(signUpWantsProtectCheck({ status: 'complete', missingFields: ['protect_check'] })).toBe(
      false,
    );
    expect(signUpWantsProtectCheck({ status: 'missing_requirements' })).toBe(false);
    expect(signUpWantsProtectCheck({ status: null, missingFields: [] })).toBe(false);
  });

  it('is a sign-in at needs_protect_check, and no other status', () => {
    expect(signInWantsProtectCheck({ status: 'needs_protect_check' })).toBe(true);
    for (const status of ['needs_second_factor', 'needs_first_factor', 'complete', null]) {
      expect(signInWantsProtectCheck({ status })).toBe(false);
    }
  });
});

describe('reportUnshownChallenge', () => {
  it('sends one warning tagged with the card and the way in, and nothing else', () => {
    reportUnshownChallenge('sign-up', 'sso');
    expect(m.sentry).toHaveBeenCalledOnce();
    expect(m.sentry.mock.calls[0]).toEqual([
      'Clerk required its bot check and the page could not show it',
      { level: 'warning', tags: { flow: 'auth-sign-up', path: 'sso' } },
    ]);
  });

  it('sends nothing where Sentry isn’t set up', () => {
    m.on = false;
    reportUnshownChallenge('sign-in', 'passkey');
    expect(m.sentry).not.toHaveBeenCalled();
  });
});
