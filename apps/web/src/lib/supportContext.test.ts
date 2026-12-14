import {
  MAX_SUPPORT_CONTEXT_LABEL_LENGTH,
  MAX_SUPPORT_ROUTE_LENGTH,
  MAX_SUPPORT_SENTRY_EVENT_ID_LENGTH,
  SUPPORT_REFUSAL_MESSAGES,
} from '@skating/core';
import { ConvexError } from 'convex/values';
import { describe, expect, it } from 'vitest';

import { supportContext, supportFailureWords } from './supportContext';

const FALLBACK = 'That didn’t send. Try again in a minute.';

describe('supportContext', () => {
  it('says the platform, and only what it was given', () => {
    expect(supportContext({})).toEqual({ platform: 'web' });
    expect(
      supportContext({
        appVersion: '1.4.2',
        pathname: '/water/w1',
        viewport: { width: 1280, height: 720 },
        sentryEventId: 'a'.repeat(32),
      }),
    ).toEqual({
      platform: 'web',
      appVersion: '1.4.2',
      route: '/water/w1',
      viewport: '1280x720',
      sentryEventId: 'a'.repeat(32),
    });
  });

  it('keeps the pathname alone: a query string or a fragment never rides along', () => {
    expect(supportContext({ pathname: '/water/w1?tab=weather&post=new' }).route).toBe('/water/w1');
    expect(supportContext({ pathname: '/latest#top' }).route).toBe('/latest');
    expect(supportContext({ pathname: '/?q=x#y' }).route).toBe('/');
  });

  it('leaves out a route the server would refuse, rather than refuse the words', () => {
    const long = `/${'a'.repeat(MAX_SUPPORT_ROUTE_LENGTH)}`;
    expect(supportContext({ pathname: long })).toEqual({ platform: 'web' });
    expect(supportContext({ pathname: `/${'a'.repeat(MAX_SUPPORT_ROUTE_LENGTH - 1)}` }).route).toBe(
      `/${'a'.repeat(MAX_SUPPORT_ROUTE_LENGTH - 1)}`,
    );
    expect(supportContext({ pathname: 'water/w1' })).toEqual({ platform: 'web' });
    expect(supportContext({ pathname: '' })).toEqual({ platform: 'web' });
  });

  it('leaves out a path core refuses — whitespace, a backslash, a control character, a `//` start', () => {
    for (const pathname of [
      '/u/k donovan',
      '/water/w1\t',
      '/water\\w1',
      '/water/w1\u0000',
      '/water/w1\u007f',
      '//evil.example/x',
    ]) {
      expect(supportContext({ pathname, appVersion: '1.4.2' })).toEqual({
        platform: 'web',
        appVersion: '1.4.2',
      });
    }
    expect(supportContext({ pathname: '/u/k%20donovan' }).route).toBe('/u/k%20donovan');
  });

  it('rounds the viewport, and leaves out one that is not width x height', () => {
    expect(supportContext({ viewport: { width: 390.4, height: 844.6 } }).viewport).toBe('390x845');
    expect(supportContext({ viewport: { width: Number.NaN, height: 720 } })).toEqual({
      platform: 'web',
    });
    expect(supportContext({ viewport: { width: -1, height: 720 } })).toEqual({ platform: 'web' });
    expect(supportContext({ viewport: { width: 1e12, height: 720 } })).toEqual({
      platform: 'web',
    });
  });

  it('leaves out a version or an event id past its cap, or blank', () => {
    expect(
      supportContext({ appVersion: 'v'.repeat(MAX_SUPPORT_CONTEXT_LABEL_LENGTH + 1) }),
    ).toEqual({ platform: 'web' });
    expect(supportContext({ appVersion: '  ' })).toEqual({ platform: 'web' });
    expect(
      supportContext({ sentryEventId: 'e'.repeat(MAX_SUPPORT_SENTRY_EVENT_ID_LENGTH + 1) }),
    ).toEqual({ platform: 'web' });
    expect(supportContext({ sentryEventId: undefined })).toEqual({ platform: 'web' });
    expect(supportContext({ sentryEventId: '' })).toEqual({ platform: 'web' });
  });
});

describe('supportFailureWords', () => {
  it('says a coded refusal in the server’s own words', () => {
    const error = new ConvexError({ code: 'support_rate_limited', message: 'Server words.' });
    expect(supportFailureWords(error, FALLBACK)).toBe('Server words.');
  });

  it('falls back to core’s words for a known code that came without any', () => {
    expect(supportFailureWords(new ConvexError({ code: 'support_rate_limited' }), FALLBACK)).toBe(
      SUPPORT_REFUSAL_MESSAGES.support_rate_limited,
    );
    expect(
      supportFailureWords(new ConvexError({ code: 'feedback_too_long', message: ' ' }), FALLBACK),
    ).toBe(SUPPORT_REFUSAL_MESSAGES.feedback_too_long);
  });

  it('says the fallback for anything else', () => {
    expect(supportFailureWords(new ConvexError({ code: 'mystery' }), FALLBACK)).toBe(FALLBACK);
    expect(supportFailureWords(new ConvexError({ message: 'No code' }), FALLBACK)).toBe(FALLBACK);
    expect(supportFailureWords(new ConvexError('Account is not active'), FALLBACK)).toBe(FALLBACK);
    expect(supportFailureWords(new Error('offline'), FALLBACK)).toBe(FALLBACK);
    expect(supportFailureWords(undefined, FALLBACK)).toBe(FALLBACK);
  });
});
