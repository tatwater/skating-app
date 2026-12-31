import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MAP_KEY_ORDER, MapKey } from './map-key';

describe('MapKey', () => {
  it('draws nothing when the map draws nothing', () => {
    const { container } = render(<MapKey kinds={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('lists only the kinds it is given, in the key’s own order, each as its mark', () => {
    render(<MapKey kinds={['photo', 'hazard', 'putIn']} />);
    const key = screen.getByRole('list', { name: 'Map key' });
    const items = within(key).getAllByRole('listitem');
    expect(items.map((i) => i.textContent)).toEqual(['Put-in', 'Hazard', 'Photo']);
    // The glyphs are the map's own marks, small: the face alone, no halo.
    const glyph = items[0]?.querySelector('svg');
    expect(glyph).toHaveAttribute('data-slot', 'put-in-mark');
    expect(glyph).toHaveAttribute('width', '12');
    expect(glyph?.querySelectorAll('rect')).toHaveLength(1);
    expect(items[1]?.querySelector('svg')).toHaveAttribute('data-tone', 'danger');
  });

  it('names every kind with a noun, the lines drawn as the tracks are', () => {
    render(<MapKey kinds={MAP_KEY_ORDER} />);
    expect(screen.getAllByRole('listitem').map((i) => i.textContent)).toEqual([
      'Put-in',
      'Lot',
      'Island',
      'Beach',
      'Bridge',
      'Dam',
      'River',
      'Town',
      'Camp',
      'Point',
      'Bay',
      'Narrows',
      'Marina',
      'Lighthouse',
      'Place',
      'Proposal',
      'Sample point',
      'Hazard',
      'Healing hazard',
      'Ridge crossing',
      'Crossing in doubt',
      'Photo',
      'Recent tracks',
      'Track',
      'Your track',
    ]);
    const line = (kind: string) =>
      document.querySelector(`[data-key="${kind}"] path`)?.getAttribute('stroke-dasharray');
    expect(line('track')).toBeNull();
    expect(line('yourTrack')).not.toBeNull();
  });

  it('keys the community tracks as a few hexagons of one size, never a line or a scale (D488)', () => {
    render(<MapKey kinds={['trackMarks']} />);
    const glyph = document.querySelector('[data-key="trackMarks"] svg');
    expect(glyph).toHaveAttribute('data-kind', 'track-marks');
    expect(glyph?.querySelector('path')).toBeNull();
    const marks = [...(glyph?.querySelectorAll('polygon') ?? [])];
    expect(marks.length).toBeGreaterThan(1);
    // One size: every hexagon's points are the first one's, moved.
    const shape = (m: Element) => {
      const pts = (m.getAttribute('points') ?? '').split(' ').map((p) => p.split(',').map(Number));
      const [x0, y0] = pts[0] as [number, number];
      return JSON.stringify(
        pts.map(([x, y]) => [
          Math.round(((x as number) - x0) * 10) + 0,
          Math.round(((y as number) - y0) * 10) + 0,
        ]),
      );
    };
    expect(new Set(marks.map(shape)).size).toBe(1);
  });

  it('sits on the map’s foot, scrolls rather than wraps, and steps back when dimmed', () => {
    const { rerender } = render(<MapKey kinds={['lot']} />);
    const key = screen.getByRole('list', { name: 'Map key' });
    expect(key).toHaveClass(
      'absolute',
      'bottom-0',
      'h-7.5',
      'overflow-x-auto',
      'whitespace-nowrap',
    );
    expect(key).not.toHaveClass('opacity-30');
    rerender(<MapKey kinds={['lot']} dim />);
    expect(screen.getByRole('list', { name: 'Map key' })).toHaveClass('opacity-30');
  });
});
