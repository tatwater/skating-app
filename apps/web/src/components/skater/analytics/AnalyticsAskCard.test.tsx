import { ANALYTICS_CONSENT_COPY, ANALYTICS_CONSENT_VERSION } from '@skating/core';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConvexError } from 'convex/values';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { convexReact, fakes, resetFakes } from '../testMocks';

const m = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('convex/react', () => convexReact);
vi.mock('../../kit/toast', () => ({ toast: m.toast }));

import { AnalyticsAskCard } from './AnalyticsAskCard';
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
