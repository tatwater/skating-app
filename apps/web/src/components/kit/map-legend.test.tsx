import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { MapLegend } from './map-controls';

/** The map's legend plate (`map-controls`): one row per line, each swatch drawn as the map draws it. */

describe('MapLegend', () => {
  it('lists each line with a stroke drawn as the map draws it', () => {
    const { container, getByRole } = render(
      <MapLegend
        items={[
          { label: 'Ours', ink: 'var(--fg1)', width: 1 },
          { label: 'Not ours yet', ink: 'var(--fg)', width: 1.5, dash: [4.5, 3] },
        ]}
      />,
    );
    expect(getByRole('list', { name: 'Map legend' })).toBeInTheDocument();
    const strokes = [...container.querySelectorAll('[data-slot="map-legend-swatch"] path')];
    expect(strokes.map((p) => p.getAttribute('stroke'))).toEqual(['var(--fg1)', 'var(--fg)']);
    expect(strokes[0]).not.toHaveAttribute('stroke-dasharray');
    expect(strokes[1]).toHaveAttribute('stroke-dasharray', '4.5 3');
    expect(strokes[1]).toHaveAttribute('stroke-width', '1.5');
    expect(container.querySelector('[data-slot="plate"]')).toHaveAttribute('data-variant', 'plate');
  });

  it('draws an area as a plate in its fill, and dims a row the map does not draw', () => {
    const { container } = render(
      <MapLegend
        items={[
          { label: 'Shaded', ink: 'var(--bad-wash)', width: 0, fill: 'var(--bad-wash)' },
          { label: 'Not drawn', ink: 'var(--fg3)', width: 1.2, dash: [1.5, 2.4], dim: true },
        ]}
      />,
    );
    const rows = [...container.querySelectorAll('[data-slot="map-legend-item"]')];
    expect(rows[0]?.querySelector('rect')).toHaveAttribute('fill', 'var(--bad-wash)');
    expect(rows[0]?.querySelector('path')).toBeNull();
    expect(rows[0]).not.toHaveAttribute('data-dim');
    expect(rows[1]).toHaveAttribute('data-dim', '');
    expect(rows[1]).toHaveClass('text-fg3');
    expect(rows[1]?.querySelector('path')).toHaveAttribute('stroke-dasharray', '1.5 2.4');
  });

  it('draws nothing with nothing to name', () => {
    expect(render(<MapLegend items={[]} />).container).toBeEmptyDOMElement();
  });
});
