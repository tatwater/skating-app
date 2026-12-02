import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { type WeekBar, WeekBars } from './WeekBars';

const heights = (bars: WeekBar[]) => {
  const { container } = render(<WeekBars bars={bars} label="Removed, last 7 days" />);
  return [...container.querySelectorAll<HTMLElement>('[data-slot="week-bar"]')].map(
    (b) => b.style.height || '0',
  );
};

describe('WeekBars', () => {
  it('a trouble day that removed nothing stands as a stub beside busier days, never the tallest', () => {
    expect(
      heights([
        { value: 5, tone: 'ok' },
        { value: 1, tone: 'red' },
        { value: 0, tone: 'red' },
        { value: 0, tone: 'ok' },
      ]),
    ).toEqual(['100%', '20%', '25%', '0']);
  });
  it('a week of nothing but trouble draws its trouble days whole; a quiet day is a hairline', () => {
    expect(
      heights([
        { value: 0, tone: 'amber' },
        { value: 0, tone: 'ok' },
        { value: 0, tone: 'none' },
      ]),
    ).toEqual(['100%', '0', '0']);
  });
});
