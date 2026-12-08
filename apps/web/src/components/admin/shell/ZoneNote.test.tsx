import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ZoneNote } from './ZoneNote';

describe('ZoneNote', () => {
  it('names the page’s zone once, by the page’s clock (EST in winter, EDT in summer)', () => {
    const { rerender } = render(
      <ZoneNote now={Date.UTC(2027, 0, 16, 17)} timeZone="America/New_York" />,
    );
    expect(screen.getByText('Times in EST')).toHaveAttribute('data-slot', 'zone-note');
    rerender(<ZoneNote now={Date.UTC(2027, 6, 16, 17)} timeZone="America/New_York" />);
    expect(screen.getByText('Times in EDT')).toBeVisible();
  });

  it('far east of the line, the zone’s offset', () => {
    render(<ZoneNote now={Date.UTC(2027, 0, 16, 17)} timeZone="Etc/GMT-14" />);
    expect(screen.getByText('Times in GMT+14')).toBeVisible();
  });
});
