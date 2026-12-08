import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { LabelRows } from './label-rows';

/** Label rows: short facts down a label column, a list of terms. */

describe('LabelRows', () => {
  it('is a list of terms, each label its term and what it says its definition, in order', () => {
    render(
      <LabelRows
        aria-label="If overturned"
        rows={[
          { label: 'Record', value: 'The decision comes off the record' },
          {
            label: 'Erased',
            value: (
              <>
                Sun 25 Oct · <b>30 days</b> after it was deleted
              </>
            ),
          },
        ]}
      />,
    );
    const list = document.querySelector('[data-slot="label-rows"]') as HTMLElement;
    expect(list.tagName).toBe('DL');
    expect(list).toHaveAttribute('aria-label', 'If overturned');
    expect(screen.getAllByRole('term').map((t) => t.textContent)).toEqual(['Record', 'Erased']);
    expect(screen.getAllByRole('definition').map((d) => d.textContent)).toEqual([
      'The decision comes off the record',
      'Sun 25 Oct · 30 days after it was deleted',
    ]);
    expect(document.querySelectorAll('[data-slot="label-row"]')).toHaveLength(2);
  });

  it('draws the boards’ 76 px label column, or the wide one when asked', () => {
    const { rerender } = render(<LabelRows rows={[{ label: 'Record', value: 'Kept' }]} />);
    const list = () => document.querySelector('[data-slot="label-rows"]') as HTMLElement;
    const row = () => document.querySelector('[data-slot="label-row"]') as HTMLElement;
    expect(list()).toHaveAttribute('data-label-column', 'standard');
    expect(row()).toHaveClass('grid-cols-[4.75rem_minmax(0,1fr)]');
    rerender(<LabelRows labelColumn="wide" rows={[{ label: 'Recurrence', value: 'Kept' }]} />);
    expect(list()).toHaveAttribute('data-label-column', 'wide');
    expect(row()).toHaveClass('grid-cols-1', 'sm:grid-cols-[7.75rem_minmax(0,1fr)]');
    expect(row()).not.toHaveClass('grid-cols-[4.75rem_minmax(0,1fr)]');
  });

  it('keeps a class it is given beside its own', () => {
    render(<LabelRows rows={[]} className="mt-4" />);
    const list = document.querySelector('[data-slot="label-rows"]') as HTMLElement;
    expect(list).toHaveClass('mt-4', 'flex');
    expect(list.childElementCount).toBe(0);
  });
});
