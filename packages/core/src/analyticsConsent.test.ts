import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ANALYTICS_CONSENT_COPY,
  ANALYTICS_CONSENT_VERSION,
  type AnalyticsConsent,
  analyticsAllowed,
  analyticsAnswerDue,
  isAnalyticsConsentVersion,
} from './analyticsConsent';

const yes: AnalyticsConsent = { answer: 'yes', at: 1, version: ANALYTICS_CONSENT_VERSION };
const no: AnalyticsConsent = { answer: 'no', at: 1, version: ANALYTICS_CONSENT_VERSION };

describe('analyticsAllowed', () => {
  it('is on only for a yes to the current words, from an account not leaving', () => {
    expect(analyticsAllowed({ analyticsConsent: yes })).toBe(true);
    expect(analyticsAllowed({ analyticsConsent: no })).toBe(false);
    expect(analyticsAllowed({})).toBe(false);
    expect(analyticsAllowed(null)).toBe(false);
    expect(analyticsAllowed(undefined)).toBe(false);
    expect(analyticsAllowed({ analyticsConsent: { ...yes, version: '2020-01-01' } })).toBe(false);
    expect(analyticsAllowed({ analyticsConsent: yes, deletionRequestedAt: 5 })).toBe(false);
  });

  it('never reads anything but a current yes as on (property)', () => {
    fc.assert(
      fc.property(
        fc.option(
          fc.record({
            answer: fc.constantFrom('yes' as const, 'no' as const),
            at: fc.nat(),
            version: fc.oneof(fc.constant(ANALYTICS_CONSENT_VERSION), fc.string()),
          }),
          { nil: undefined },
        ),
        fc.option(fc.nat(), { nil: undefined }),
        (consent, deletionRequestedAt) => {
          const on = analyticsAllowed({
            ...(consent ? { analyticsConsent: consent } : {}),
            ...(deletionRequestedAt !== undefined ? { deletionRequestedAt } : {}),
          });
          if (on) {
            expect(consent?.answer).toBe('yes');
            expect(consent?.version).toBe(ANALYTICS_CONSENT_VERSION);
            expect(deletionRequestedAt).toBeUndefined();
          }
        },
      ),
    );
  });
});

describe('analyticsAnswerDue', () => {
  it('asks an account with no answer, or an answer to older words', () => {
    expect(analyticsAnswerDue({})).toBe(true);
    expect(analyticsAnswerDue(null)).toBe(true);
    expect(analyticsAnswerDue({ analyticsConsent: { ...no, version: 'old' } })).toBe(true);
    expect(analyticsAnswerDue({ analyticsConsent: no })).toBe(false);
    expect(analyticsAnswerDue({ analyticsConsent: yes })).toBe(false);
  });
});

describe('isAnalyticsConsentVersion', () => {
  it('takes a date no later than the current wording, and nothing else', () => {
    expect(isAnalyticsConsentVersion(ANALYTICS_CONSENT_VERSION)).toBe(true);
    expect(isAnalyticsConsentVersion('2020-01-01')).toBe(true);
    for (const bad of ['', 'old', '2026-12-17 ', '9999-12-31', '2026-1-1', 'x'.repeat(10_000)]) {
      expect(isAnalyticsConsentVersion(bad)).toBe(false);
    }
  });
});

describe('the words', () => {
  it('never call the ice safe, and say a no costs nothing', () => {
    const all = Object.values(ANALYTICS_CONSENT_COPY).join(' ');
    expect(all).not.toMatch(/\bsafe|all clear|good to go|skateable\b/i);
    expect(ANALYTICS_CONSENT_COPY.either).toMatch(/works the same either way/);
    expect(ANALYTICS_CONSENT_COPY.settingsExplainer).toMatch(/works either way/);
  });

  it('give yes and no the same length class, so neither reads as the default', () => {
    expect(ANALYTICS_CONSENT_COPY.yes.length).toBeLessThan(24);
    expect(ANALYTICS_CONSENT_COPY.no.length).toBeLessThan(24);
  });
});
