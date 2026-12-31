import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const theme = { resolvedTheme: 'light' as 'dark' | 'light' };
vi.mock('@/components/theme-provider', () => ({ useTheme: () => theme }));

let canvasMounts = 0;
let webgl = true;
vi.mock('./SkaterMapCanvas', async () => {
  const { useEffect } = await import('react');
  return {
    default: function FakeCanvas() {
      useEffect(() => {
        if (!webgl) throw Object.assign(new Error('no'), { name: 'GPUInitializationError' });
        canvasMounts++;
      }, []);
      return <div data-testid="canvas" />;
    },
  };
});

const { useSkaterMapStore } = await import('@/stores/skaterMapStore');
const { exploreMapSpec, HIDDEN_MAP_SPEC } = await import('./mapSpec');
const { SkaterMap } = await import('./SkaterMap');

beforeEach(() => {
  canvasMounts = 0;
  useSkaterMapStore.setState({ specs: { view: null, flow: null } });
});

const pane = () => document.querySelector('[data-slot="skater-map"]') as HTMLElement;

describe('SkaterMap', () => {
  it('is a hidden, inert pane with no canvas until a view shows the map', () => {
    render(<SkaterMap />);
    expect(pane()).toHaveAttribute('data-map-spec', HIDDEN_MAP_SPEC.id);
    expect(pane().className).toContain('invisible');
    expect(pane()).toHaveAttribute('inert');
    expect(screen.queryByTestId('canvas')).toBeNull();
  });

  it('starts the canvas the first time a view shows the map, and never unmounts it', async () => {
    render(<SkaterMap />);
    await act(async () => {
      useSkaterMapStore.getState().declareMapSpec('view', exploreMapSpec());
    });
    expect(await screen.findByTestId('canvas')).toBeInTheDocument();
    expect(pane()).toHaveAttribute('data-visible');
    expect(pane()).not.toHaveAttribute('inert');
    await act(async () => {
      useSkaterMapStore.getState().declareMapSpec('view', null);
    });
    // Hidden, but the instance lives on: a page with no map doesn't cost the next one a GL context.
    expect(screen.getByTestId('canvas')).toBeInTheDocument();
    expect(pane().className).toContain('invisible');
    await act(async () => {
      useSkaterMapStore.getState().declareMapSpec('view', exploreMapSpec());
    });
    expect(canvasMounts).toBe(1);
  });

  it('without WebGL, costs the page its map and nothing else, and can be tried again', async () => {
    webgl = false;
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <>
        <SkaterMap />
        <p>the lake</p>
      </>,
    );
    await act(async () => {
      useSkaterMapStore.getState().declareMapSpec('view', exploreMapSpec());
    });
    expect(await screen.findByText(/The map couldn’t start/)).toBeInTheDocument();
    expect(screen.getByText(/hardware acceleration/)).toBeInTheDocument();
    expect(screen.getByText('the lake')).toBeInTheDocument();
    webgl = true;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('canvas')).toBeInTheDocument();
    logged.mockRestore();
  });

  it('keeps clicks and labels out of autocapture (D240), and sets the marks’ ground', () => {
    render(<SkaterMap className="col-span-2" />);
    expect(pane().className).toContain('ph-no-capture');
    expect(pane().className).toContain('col-span-2');
    // The map's land, not the flavor's: light's Protomaps earth is #ffffff, the skater field.
    expect(pane().style.getPropertyValue('--map-ground')).toBe('#f6f9fd');
    theme.resolvedTheme = 'dark';
    render(<SkaterMap />);
    const panes = document.querySelectorAll<HTMLElement>('[data-slot="skater-map"]');
    expect(panes[1]?.style.getPropertyValue('--map-ground')).toBe('#0f1114');
  });
});
