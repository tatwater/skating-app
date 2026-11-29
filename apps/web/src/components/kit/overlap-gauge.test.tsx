import { render, screen } from '@testing-library/react';
import { sharePercent as coreSharePercent } from '@skating/core';
import { describe, expect, it } from 'vitest';

import { OverlapGauge, sharePercent } from './overlap-gauge';

/** The overlap gauge: the server's share as a floored whole percent, the threshold as drawn. */

describe('sharePercent', () => {
  it('is core’s one rule (its property tests live there), floored', () => {
    expect(sharePercent).toBe(coreSharePercent);
    expect(sharePercent(0.905)).toBe(90);
  });
});

describe('OverlapGauge', () => {
  const gauge = (reached: boolean, share = 0.92) =>
    render(
      <OverlapGauge
        share={share}
        threshold={0.8}
        reached={reached}
        sub="Of the drawing is Caspian Lake"
        thresholdLabel="Merge suggested from 80 %"
      />,
    );

  it('is a meter named by its sub-line, valued at the floored percent', () => {
    gauge(true);
    const meter = screen.getByRole('meter', { name: 'Of the drawing is Caspian Lake' });
    expect(meter).toHaveAttribute('aria-valuenow', '92');
    expect(screen.getByText('92')).toBeInTheDocument();
    expect(screen.getByText('0 %')).toBeInTheDocument();
    expect(screen.getByText('100 %')).toBeInTheDocument();
  });

  it('puts the tick at the threshold and ends its label on it', () => {
    const { container } = gauge(true);
    const tick = container.querySelector<HTMLElement>('[data-slot="overlap-gauge-tick"]');
    expect(tick?.style.left).toBe('80%');
    const label = container.querySelector<HTMLElement>('[data-slot="overlap-gauge-threshold"]');
    // Its right edge on the tick: 20 % in from the end (floats: within a hair).
    expect(Number.parseFloat(label?.style.right ?? '')).toBeCloseTo(20, 6);
  });

  it('lights the threshold’s label only when the caller says it is reached', () => {
    const { container, unmount } = gauge(true);
    expect(
      container
        .querySelector('[data-slot="overlap-gauge-threshold"]')
        ?.hasAttribute('data-reached'),
    ).toBe(true);
    unmount();
    const below = gauge(false, 0.41);
    expect(
      below.container
        .querySelector('[data-slot="overlap-gauge-threshold"]')
        ?.hasAttribute('data-reached'),
    ).toBe(false);
  });
});
