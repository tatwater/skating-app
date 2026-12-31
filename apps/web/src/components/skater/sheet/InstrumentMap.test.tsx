import { fireEvent, render, screen } from '@testing-library/react';
import { type ReactNode, useEffect } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { InstrumentMap } from './InstrumentMap';

const canvas = vi.hoisted(() => ({ fails: null as Error | null }));
vi.mock('./InstrumentMapCanvas', () => ({
  default: function FakeCanvas({ children }: { children?: ReactNode }) {
    // In an effect, as MapLibre's constructor throws.
    useEffect(() => {
      if (canvas.fails !== null) throw canvas.fails;
    }, []);
    return <div data-testid="canvas">{children}</div>;
  },
}));

const EMPTY_INPUT = { polygon: null, pins: [], hazards: [], photos: [] };

describe('InstrumentMap', () => {
  it('is a labeled region kept out of analytics, with the canvas loaded into it', async () => {
    render(
      <InstrumentMap
        input={EMPTY_INPUT}
        onPick={vi.fn()}
        label="Mascoma Lake"
        without="You can still post."
      />,
    );
    const region = screen.getByRole('region', { name: 'Mascoma Lake' });
    expect(region).toHaveClass('ph-no-capture');
    expect(await screen.findByTestId('canvas')).toBeInTheDocument();
    // The marks' halo is the basemap's ground, as on the region map.
    expect(region.style.getPropertyValue('--map-ground')).not.toBe('');
    // Nothing drawn, nothing keyed.
    expect(screen.queryByRole('list', { name: 'Map key' })).toBeNull();
  });

  it('keys the kinds its input draws, inside the map, and steps the key back in a sub-mode', async () => {
    const input = {
      ...EMPTY_INPUT,
      pins: [{ id: 'l1', coord: { lat: 43.6, lng: -72.1 }, name: 'Lot', kind: 'parking' as const }],
      photos: [{ id: 'ph', coord: { lat: 43.6, lng: -72.1 } }],
    };
    const { rerender } = render(
      <InstrumentMap input={input} label="Mascoma Lake" without="You can still post." />,
    );
    const key = await screen.findByRole('list', { name: 'Map key' });
    expect(screen.getByTestId('canvas')).toContainElement(key);
    expect(key).toHaveTextContent('LotPhoto');
    expect(key).not.toHaveClass('opacity-30');
    // What a mode draws over the map is inside it too, so a drag that begins there is the map's.
    rerender(
      <InstrumentMap input={input} label="Mascoma Lake" without="You can still post.">
        <p>Placing a spot</p>
      </InstrumentMap>,
    );
    expect(screen.getByTestId('canvas')).toContainElement(screen.getByText('Placing a spot'));
    rerender(
      <InstrumentMap input={input} label="Mascoma Lake" without="You can still post." keyDim />,
    );
    expect(screen.getByRole('list', { name: 'Map key' })).toHaveClass('opacity-30');
    // The GL slot lent to a stacked sheet: no canvas, no marks — and no key over the empty pane.
    rerender(
      <InstrumentMap input={input} label="Mascoma Lake" without="You can still post." suspended />,
    );
    expect(screen.queryByRole('list', { name: 'Map key' })).toBeNull();
  });

  it('that can’t start says what’s left to do in its place, and starts when it can', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    canvas.fails = Object.assign(new Error('no'), { name: 'GPUInitializationError' });
    render(
      <>
        <InstrumentMap input={EMPTY_INPUT} label="Mascoma Lake" without="You can still post." />
        <p>the questions</p>
      </>,
    );
    const note = await screen.findByText(/The map couldn’t start.*You can still post\./);
    expect(screen.getByRole('region', { name: 'Mascoma Lake' })).toContainElement(note);
    expect(screen.getByText('the questions')).toBeInTheDocument();
    canvas.fails = null;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('canvas')).toBeInTheDocument();
    logged.mockRestore();
  });
});
