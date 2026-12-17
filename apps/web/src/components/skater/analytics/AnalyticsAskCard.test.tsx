import { ANALYTICS_CONSENT_COPY, ANALYTICS_CONSENT_VERSION } from '@skating/core';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConvexError } from 'convex/values';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { convexReact, fakes, resetFakes } from '../testMocks';

const m = vi.hoisted(() => ({ toast: vi.fn(), posthog: true }));
vi.mock('convex/react', () => convexReact);
// Whether this build carries a PostHog token (`analyticsConfigured`): on unless a test says not.
vi.mock('@/lib/env', async (load) => {
  const real = await load<typeof import('@/lib/env')>();
  return {
    ...real,
    isConfigured: {
      ...real.isConfigured,
      get posthog() {
        return m.posthog;
      },
    },
  };
});
vi.mock('../../kit/toast', () => ({ toast: m.toast }));

import { ANALYTICS_LATER_KEY, AnalyticsAskCard, forgetAnalyticsLater } from './AnalyticsAskCard';
import { analyticsRefusalMessage } from './useAnalyticsAnswer';

const ANSWERED = { answer: 'no', at: 1, version: ANALYTICS_CONSENT_VERSION };
const set = () => {
  let fn = fakes.mutations.get('analyticsConsent:set');
  if (!fn) {
    fn = vi.fn().mockResolvedValue(null);
    fakes.mutations.set('analyticsConsent:set', fn);
  }
  return fn;
};

beforeEach(() => {
  resetFakes();
  m.toast.mockClear();
  m.posthog = true;
  forgetAnalyticsLater();
});

describe('AnalyticsAskCard', () => {
  it('asks an account that was never asked, as a card that blocks nothing', () => {
    fakes.queries.set('profiles:current', { _id: 'p1' });
    render(<AnalyticsAskCard />);
    const card = screen.getByRole('region', { name: ANALYTICS_CONSENT_COPY.heading });
    expect(card).toHaveTextContent(ANALYTICS_CONSENT_COPY.cardBody);
    expect(card.closest('[role="dialog"]')).toBeNull();
    expect(screen.getByRole('button', { name: ANALYTICS_CONSENT_COPY.yes })).toBeEnabled();
    expect(screen.getByRole('button', { name: ANALYTICS_CONSENT_COPY.no })).toBeEnabled();
  });

  it.each([
    ['still loading', undefined],
    ['signed out', null],
    ['already answered', { _id: 'p1', analyticsConsent: ANSWERED }],
    ['waiting out a deletion', { _id: 'p1', deletionRequestedAt: 5 }],
    ['banned', { _id: 'p1', status: 'banned' }],
  ])('stays away when %s', (_label, profile) => {
    fakes.queries.set('profiles:current', profile);
    const { container } = render(<AnalyticsAskCard />);
    expect(container).toBeEmptyDOMElement();
  });

  it('never asks in a build with no PostHog token, and saves nothing', () => {
    m.posthog = false;
    fakes.queries.set('profiles:current', { _id: 'p1' });
    const { container } = render(<AnalyticsAskCard />);
    expect(container).toBeEmptyDOMElement();
    expect(set()).not.toHaveBeenCalled();
  });

  it('asks a suspended account too: an answer on analytics is not a contribution', () => {
    fakes.queries.set('profiles:current', { _id: 'p1', status: 'suspended' });
    render(<AnalyticsAskCard />);
    expect(screen.getByRole('region', { name: ANALYTICS_CONSENT_COPY.heading })).toBeVisible();
  });

  it('saves the answer, and holds the other button while it saves', async () => {
    const user = userEvent.setup();
    fakes.queries.set('profiles:current', { _id: 'p1' });
    let release: () => void = () => {};
    set().mockImplementationOnce(() => new Promise<void>((r) => (release = r)));
    render(<AnalyticsAskCard />);
    await user.click(screen.getByRole('button', { name: ANALYTICS_CONSENT_COPY.no }));
    expect(set()).toHaveBeenCalledWith({ answer: 'no', version: ANALYTICS_CONSENT_VERSION });
    expect(screen.getByRole('button', { name: ANALYTICS_CONSENT_COPY.yes })).toBeDisabled();
    // A second press while the first is out sends nothing more.
    await user.click(screen.getByRole('button', { name: ANALYTICS_CONSENT_COPY.no }));
    expect(set()).toHaveBeenCalledTimes(1);
    release();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: ANALYTICS_CONSENT_COPY.yes })).toBeEnabled(),
    );
  });

  it('Not now answers nothing, and keeps the question away for the rest of the visit', async () => {
    const user = userEvent.setup();
    fakes.queries.set('profiles:current', { _id: 'p1' });
    const first = render(<AnalyticsAskCard />);
    const later = screen.getByRole('button', { name: ANALYTICS_CONSENT_COPY.later });
    // Quiet: no words of its own on screen, only the name a screen reader says.
    expect(later.textContent).toBe('');
    await user.click(later);
    expect(set()).not.toHaveBeenCalled();
    expect(first.container).toBeEmptyDOMElement();
    // A reload in the same tab: still away.
    first.unmount();
    const again = render(<AnalyticsAskCard />);
    expect(again.container).toBeEmptyDOMElement();
    again.unmount();
    // Another account on the tab is asked as usual.
    fakes.queries.set('profiles:current', { _id: 'p2' });
    const other = render(<AnalyticsAskCard />);
    expect(screen.getByRole('region', { name: ANALYTICS_CONSENT_COPY.heading })).toBeVisible();
    other.unmount();
    // The next visit (a new session) asks again.
    expect(sessionStorage.getItem(ANALYTICS_LATER_KEY)).toBe('p1');
    forgetAnalyticsLater();
    fakes.queries.set('profiles:current', { _id: 'p1' });
    render(<AnalyticsAskCard />);
    expect(screen.getByRole('region', { name: ANALYTICS_CONSENT_COPY.heading })).toBeVisible();
  });

  it('Not now waits while an answer saves', async () => {
    const user = userEvent.setup();
    fakes.queries.set('profiles:current', { _id: 'p1' });
    set().mockImplementationOnce(() => new Promise<void>(() => {}));
    render(<AnalyticsAskCard />);
    await user.click(screen.getByRole('button', { name: ANALYTICS_CONSENT_COPY.yes }));
    expect(screen.getByRole('button', { name: ANALYTICS_CONSENT_COPY.later })).toBeDisabled();
  });

  it('says a refusal as a toast', async () => {
    const user = userEvent.setup();
    fakes.queries.set('profiles:current', { _id: 'p1' });
    set().mockRejectedValueOnce(new ConvexError('Not authenticated'));
    render(<AnalyticsAskCard />);
    await user.click(screen.getByRole('button', { name: ANALYTICS_CONSENT_COPY.yes }));
    await waitFor(() =>
      expect(m.toast).toHaveBeenCalledWith({ title: ANALYTICS_CONSENT_COPY.notSaved, tone: 'bad' }),
    );
  });
});

describe('analyticsRefusalMessage', () => {
  it('says the server’s sentence, and nothing that is not one', () => {
    expect(analyticsRefusalMessage(new ConvexError('Reload the page and answer again.'))).toBe(
      'Reload the page and answer again.',
    );
    expect(analyticsRefusalMessage(new ConvexError('  '))).toBe(ANALYTICS_CONSENT_COPY.notSaved);
    expect(analyticsRefusalMessage(new ConvexError({ code: 'x' }))).toBe(
      ANALYTICS_CONSENT_COPY.notSaved,
    );
    expect(analyticsRefusalMessage(new Error('boom'))).toBe(ANALYTICS_CONSENT_COPY.notSaved);
  });
});
