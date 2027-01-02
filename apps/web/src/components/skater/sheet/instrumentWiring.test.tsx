import type { SilhouetteData, Where } from '@skating/core';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConsoleMode } from './ConsoleMode';
import { InstrumentMap } from './InstrumentMap';
import InstrumentMapCanvas from './InstrumentMapCanvas';
import {
  frameRing,
  geometryPath,
  InstrumentOverlay,
  type OverlayMap,
  ringCamera,
  ringReachPx,
} from './InstrumentOverlay';
import { mapProjection } from './instrumentProjection';
import { LONG_LAKE, LONG_LAKE_SILHOUETTE } from './longLakeStoryData';

const h = vi.hoisted(() => ({ map: null as unknown, loaded: true }));
vi.mock('maplibre-gl/dist/maplibre-gl.css', () => ({}));
vi.mock('@/components/theme-provider', () => ({ useTheme: () => ({ resolvedTheme: 'light' }) }));
vi.mock('@/lib/mapCanvas', () => ({
  // The real one: the container's class is the module's rule, not the hook's (`MapContainer.stories`).
  MAP_CONTAINER_CLASS: 'size-full',
  useMapCanvas: (options: { onLoad: (map: unknown) => void }) => {
    if (h.map === null) {
      const inside = document.createElement('div');
      h.map = {
        getContainer: () => inside,
        getCanvasContainer: () => inside,
        addSource: () => {},
        addLayer: () => {},
        getSource: () => ({ setData: () => {} }),
        on: () => {},
        off: () => {},
        project: ([x, y]: [number, number]) => ({ x, y }),
        unproject: ([lng, lat]: [number, number]) => ({ lng, lat }),
        getCenter: () => ({ lng: 0, lat: 0 }),
        getZoom: () => 12,
        getMaxZoom: () => 20,
        getMinZoom: () => 3,
        fitBounds: () => {},
        setTransformConstrain: () => {},
        setMinZoom: () => {},
      };
      options.onLoad(h.map);
    }
    return {
      containerRef: { current: null },
      mapRef: { current: h.map },
      loaded: h.loaded,
      liveMap: () => (h.loaded ? h.map : null),
    };
  },
}));

beforeEach(() => {
  h.map = null;
  h.loaded = true;
});

/** A flat fake map that also tells the overlay when it moves. */
function overlayMap(): OverlayMap & { move: (dx: number) => void } {
  const container = { clientWidth: 600, clientHeight: 400 } as HTMLElement;
  let offset = 0;
  const listeners = new Set<() => void>();
  return {
    project: ([lng, lat]) => ({ x: (lng + 73) * 1000 + offset, y: (44 - lat) * 1000 }),
    unproject: ([x, y]) => ({ lng: (x - offset) / 1000 - 73, lat: 44 - y / 1000 }),
    getContainer: () => container,
    getCenter: () => ({ lng: -72.7, lat: 43.8 }),
    on: (_t, l) => listeners.add(l),
    off: (_t, l) => listeners.delete(l),
    move: (dx) => {
      offset += dx;
      for (const l of listeners) l();
    },
  };
}

const NO_MARKS = { pins: [], hazards: [], photos: [] };

// A square lake around the frame's middle (300, 200 px).
const SILHOUETTE: SilhouetteData = {
  rings: [
    [
      [-72.75, 43.75],
      [-72.65, 43.75],
      [-72.65, 43.85],
      [-72.75, 43.85],
      [-72.75, 43.75],
    ],
  ],
  bbox: { minLat: 43.75, maxLat: 43.85, minLng: -72.75, maxLng: -72.65 },
  origin: { lat: 43.8, lng: -72.7 },
};

describe('the instrument canvas hands its map out', () => {
  it('gives the map once loaded, and takes it back when it goes', () => {
    const onMap = vi.fn();
    const { unmount } = render(
      <InstrumentMapCanvas
        input={{ polygon: null, pins: [], hazards: [], photos: [] }}
        onMap={onMap}
      />,
    );
    expect(onMap).toHaveBeenLastCalledWith(h.map);
    unmount();
    expect(onMap).toHaveBeenLastCalledWith(null);
  });

  it('gives nothing before the map has loaded', () => {
    h.loaded = false;
    const onMap = vi.fn();
    render(
      <InstrumentMapCanvas
        input={{ polygon: null, pins: [], hazards: [], photos: [] }}
        onMap={onMap}
      />,
    );
    expect(onMap).toHaveBeenLastCalledWith(null);
  });
});

describe('the instrument map, suspended', () => {
  it('draws no canvas while a stacked sheet holds the slot, nor what goes over one', () => {
    render(
      <InstrumentMap
        input={{ polygon: null, pins: [], hazards: [], photos: [] }}
        label="Mascoma Lake"
        without=""
        suspended
      >
        <p>overlay</p>
      </InstrumentMap>,
    );
    expect(screen.getByRole('region', { name: 'Mascoma Lake' })).toBeEmptyDOMElement();
    expect(document.querySelector('[data-slot="instrument-canvas"]')).toBeNull();
  });
});

describe('InstrumentOverlay', () => {
  const whereMode = (where: Where | undefined, onChange = vi.fn()): ConsoleMode => ({
    kind: 'where',
    label: 'Snow covered',
    question: 'Where was it snow-covered?',
    where,
    onChange,
  });

  it('draws nothing without a map, or with no mode and no draft', () => {
    const { container, rerender } = render(
      <InstrumentOverlay
        map={null}
        mode={whereMode(undefined)}
        silhouette={SILHOUETTE}
        marks={NO_MARKS}
      />,
    );
    expect(container.querySelector('svg')).toBeNull();
    rerender(
      <InstrumentOverlay map={overlayMap()} mode={null} silhouette={null} marks={NO_MARKS} />,
    );
    expect(container.querySelector('svg')).toBeNull();
  });

  it('where: the ring around the lake, the chip’s sector lit and washed, an arc takes a click', () => {
    const onChange = vi.fn();
    const { container } = render(
      <InstrumentOverlay
        map={overlayMap()}
        mode={whereMode({ sector: 'N' }, onChange)}
        silhouette={SILHOUETTE}
        marks={NO_MARKS}
      />,
    );
    const ring = container.querySelector('[data-slot="instrument-ring"]');
    expect(ring?.querySelectorAll('[data-sector]')).toHaveLength(8);
    expect(container.querySelector('[data-slot="instrument-wash"]')).not.toBeNull();
    const north = container.querySelector('[data-sector="N"]') as Element;
    fireEvent.click(north);
    // N again takes it back.
    expect(onChange).toHaveBeenCalledWith(undefined);
    fireEvent.click(container.querySelector('[data-sector="E"]') as Element);
    expect(onChange).toHaveBeenLastCalledWith({ sector: 'E' });
  });

  it('where: a lake too long for its parts has no ring, and its near shore lit when that’s the answer', () => {
    const { container } = render(
      <InstrumentOverlay
        map={overlayMap()}
        mode={whereMode({ sector: 'near_shore' })}
        silhouette={LONG_LAKE_SILHOUETTE}
        lake={LONG_LAKE}
        marks={NO_MARKS}
      />,
    );
    expect(container.querySelector('[data-slot="instrument-ring"]')).toBeNull();
    expect(container.querySelector('[data-slot="instrument-near-shore"]')).not.toBeNull();
  });

  it('where: the point the author placed, with its name', () => {
    const { container } = render(
      <InstrumentOverlay
        map={overlayMap()}
        mode={whereMode({
          point: { coord: { lat: 43.8, lng: -72.7 }, radiusMeters: 75, name: 'Wood Island' },
        })}
        silhouette={SILHOUETTE}
        marks={NO_MARKS}
      />,
    );
    expect(container.querySelector('[data-slot="instrument-point"]')).toHaveTextContent(
      'Wood Island',
    );
    expect(container.querySelector('[data-slot="instrument-wash"]')).toBeNull();
  });

  it('where: near the shore is a band inside the water, as wide as it means here', () => {
    const near = (where: Where, nearShoreM?: number) => {
      const { container, unmount } = render(
        <InstrumentOverlay
          map={overlayMap()}
          mode={whereMode(where)}
          silhouette={SILHOUETTE}
          {...(nearShoreM !== undefined ? { nearShoreM } : {})}
          marks={NO_MARKS}
        />,
      );
      const band = container.querySelector('[data-slot="instrument-near-shore"]');
      const said = { width: Number(band?.getAttribute('stroke-width')), drawn: band !== null };
      const clipped = band?.getAttribute('clip-path')?.startsWith('url(#') ?? false;
      unmount();
      return { ...said, clipped };
    };
    // 1000 px to a degree, so 9 px of water to the kilometer: both halves of the stroke, one on land.
    const wide = near({ sector: 'near_shore' }, 1000);
    expect(wide).toMatchObject({ drawn: true, clipped: true });
    expect(wide.width).toBeGreaterThan(16);
    // Never too thin to see.
    expect(near({ sector: 'near_shore' }, 30).width).toBe(10);
    expect(near({ sector: 'near_shore' }).width).toBe(10);
    expect(near({ sector: 'N' }, 1000).drawn).toBe(false);
  });

  it('where: names a part as the end, side or corner it is, and doesn’t shade the lake for a bay', () => {
    const said = (where: Where) => {
      const { container, unmount } = render(
        <InstrumentOverlay
          map={overlayMap()}
          mode={whereMode(where)}
          // Twice as long north to south as it is wide.
          silhouette={{
            ...SILHOUETTE,
            rings: [
              [
                [-72.75, 43.7],
                [-72.65, 43.7],
                [-72.65, 43.9],
                [-72.75, 43.9],
                [-72.75, 43.7],
              ],
            ],
          }}
          marks={NO_MARKS}
        />,
      );
      const name = container.querySelector('[data-slot="instrument-sector-name"]')?.textContent;
      const washed = container.querySelector('[data-slot="instrument-wash"]') !== null;
      unmount();
      return [name, washed];
    };
    expect(said({ sector: 'N' })).toEqual(['North end', true]);
    expect(said({ sector: 'NW' })).toEqual(['Northwest corner', true]);
    expect(said({ sector: 'NW', subAreaId: 'bay1' })).toEqual(['Northwest part', false]);
  });

  it('with no question open, every spot the report has put on the lake, and what it said there', () => {
    const point = { coord: { lat: 43.8, lng: -72.7 }, radiusMeters: 75 };
    const { container } = render(
      <InstrumentOverlay
        map={overlayMap()}
        mode={null}
        silhouette={null}
        marks={{
          ...NO_MARKS,
          spots: [
            { id: 'thickness:0', said: '3″', point },
            { id: 'ice:0', said: 'Black ice', point: { ...point, name: 'Wood Island' } },
          ],
        }}
      />,
    );
    const spots = [...container.querySelectorAll('[data-slot="instrument-point"]')];
    expect(spots.map((s) => s.textContent)).toEqual(['3″', 'Black ice, Wood Island']);
  });

  it('the words of two spots side by side are never one over the other', () => {
    const spot = (id: string, lat: number, lng: number) => ({
      id,
      said: 'Open water',
      point: { coord: { lat, lng }, radiusMeters: 75 },
    });
    const places = (spots: ReturnType<typeof spot>[]) => {
      const { container, unmount } = render(
        <InstrumentOverlay
          map={overlayMap()}
          mode={null}
          silhouette={null}
          marks={{ ...NO_MARKS, spots }}
        />,
      );
      const texts = [...container.querySelectorAll('[data-slot="instrument-point"] text')].map(
        (t) => ({
          x: Number(t.getAttribute('x')),
          y: Number(t.getAttribute('y')),
          end: t.getAttribute('text-anchor') === 'end',
        }),
      );
      unmount();
      return texts;
    };
    // 10 px apart, one beside the other.
    const [a, b] = places([spot('a', 43.8, -72.7), spot('b', 43.8, -72.69)]);
    expect(a?.y).toBe(b?.y);
    expect([a?.end, b?.end]).toContain(true);
    // On one spot: each has a line of its own.
    const three = places([spot('a', 43.8, -72.7), spot('b', 43.8, -72.7), spot('c', 43.8, -72.7)]);
    expect(new Set(three.map((t) => `${t.end}:${t.y}`)).size).toBe(3);
    // With room, right of its spot, as ever.
    expect(places([spot('a', 43.8, -72.7), spot('b', 43.9, -72.5)]).map((t) => t.end)).toEqual([
      false,
      false,
    ]);
  });

  it('nor is the name of the place being picked over the words of one that’s there', () => {
    const { container } = render(
      <InstrumentOverlay
        map={overlayMap()}
        mode={{
          kind: 'where',
          label: 'Black ice',
          question: 'Where else was the black ice?',
          where: {
            point: {
              coord: { lat: 43.8, lng: -72.7 },
              radiusMeters: 75,
              name: 'Pasquaney Bay',
            },
          },
          onChange: () => {},
        }}
        silhouette={null}
        marks={{
          ...NO_MARKS,
          spots: [
            {
              id: 'ice:0',
              said: 'Black ice',
              point: { coord: { lat: 43.8, lng: -72.69 }, radiusMeters: 75, name: 'Hornet Cove' },
            },
          ],
        }}
      />,
    );
    const text = (words: string) =>
      [...container.querySelectorAll('[data-slot="instrument-point"] text')].find(
        (t) => t.textContent === words,
      );
    // The one being picked keeps the right of its spot, and the other's words end short of it.
    const [there, picking] = [text('Black ice, Hornet Cove'), text('Pasquaney Bay')];
    expect(picking).not.toHaveAttribute('text-anchor');
    expect(there).toHaveAttribute('text-anchor', 'end');
    expect(Number(there?.getAttribute('x'))).toBeLessThan(Number(picking?.getAttribute('x')));
  });

  const PINS = [
    { id: 'a', coord: { lat: 43.8, lng: -72.7 }, name: 'Boat launch', kind: 'putIn' as const },
    { id: 'b', coord: { lat: 43.81, lng: -72.7 }, name: 'Town lot', kind: 'parking' as const },
  ];
  const MARKS = {
    pins: PINS,
    chosenPinId: 'b',
    hazards: [
      {
        id: 'h1',
        bbox: { minLat: 43.79, maxLat: 43.79, minLng: -72.71, maxLng: -72.71 },
        tone: 'healing' as const,
      },
    ],
    photos: [{ id: 'ph', coord: { lat: 43.78, lng: -72.69 } }],
  };
  const mark = (container: HTMLElement, id: string) =>
    container.querySelector(`[data-pin="${id}"] svg`) as SVGElement;

  it('draws the region map’s square marks, the chosen lot larger and the other launch receded', () => {
    const map = overlayMap();
    const { container } = render(
      <InstrumentOverlay map={map} mode={null} silhouette={null} marks={MARKS} />,
    );
    const layer = container.querySelector('[data-slot="instrument-marks"]') as HTMLElement;
    expect(layer).toHaveClass('pointer-events-none');
    expect(layer).not.toHaveAttribute('data-lit');
    expect(mark(container, 'a')).toHaveAttribute('data-kind', 'put-in');
    expect(mark(container, 'a')).toHaveAttribute('data-dim');
    expect(mark(container, 'b')).toHaveAttribute('data-kind', 'lot');
    expect(mark(container, 'b')).not.toHaveAttribute('data-dim');
    // The chosen lot is the 16 px face; nothing is bracketed outside the put-in mode.
    expect(mark(container, 'b').querySelectorAll('rect')[1]).toHaveAttribute('width', '16');
    expect(mark(container, 'b')).not.toHaveAttribute('data-highlight');
    expect(mark(container, 'h1')).toHaveAttribute('data-tone', 'healing');
    expect(mark(container, 'ph')).toHaveAttribute('data-kind', 'photo');
    // Centered on the point: (-72.7 + 73) * 1000 = 300, less half the 34 px box.
    const a = container.querySelector('[data-pin="a"]') as HTMLElement;
    const at = () => (a.style.transform.match(/-?[\d.]+/g) ?? []).map((n) => Math.round(Number(n)));
    expect(at()).toEqual([283, 183]);
    act(() => map.move(10));
    expect(at()).toEqual([293, 183]);
    // No overlay drawing without a mode or a draft.
    expect(container.querySelector('[data-slot="instrument-overlay"]')).toBeNull();
  });

  it('draws a hand-set point as the chosen put-in when no launch is chosen', () => {
    const { container } = render(
      <InstrumentOverlay
        map={overlayMap()}
        mode={null}
        silhouette={null}
        marks={{ ...NO_MARKS, point: { lat: 43.8, lng: -72.7 } }}
      />,
    );
    expect(mark(container, 'point')).toHaveAttribute('data-kind', 'put-in');
    expect(container.querySelector('[data-pin="point"]')).toHaveAttribute('data-chosen');
  });

  it('put-in: every launch at full strength, the chosen one bracketed and named', () => {
    const mode: ConsoleMode = { kind: 'putIn', onPickPin: vi.fn(), onPickShore: vi.fn() };
    const { container } = render(
      <InstrumentOverlay map={overlayMap()} mode={mode} silhouette={SILHOUETTE} marks={MARKS} />,
    );
    const lit = container.querySelector('[data-slot="instrument-marks"][data-lit]');
    expect(lit?.querySelectorAll('[data-pin]')).toHaveLength(4);
    expect(mark(container, 'a')).not.toHaveAttribute('data-dim');
    expect(mark(container, 'b')).toHaveAttribute('data-highlight');
    expect(container.querySelector('[data-slot="lot-mark-brackets"]')).not.toBeNull();
    // What isn't a launch steps back.
    expect(mark(container, 'h1')).toHaveAttribute('data-dim');
    expect(mark(container, 'ph')).toHaveAttribute('data-dim');
    // Only the chosen one is named, as a lockup.
    const lockup = container.querySelector('[data-slot="instrument-lockup"]');
    expect(lockup).toHaveTextContent('PARKED · YOURSTown lot');
    expect(container).not.toHaveTextContent('Boat launch');
    expect(container.querySelector('[data-pin="b"]')).toHaveAttribute('data-chosen');
  });

  it('put-in: a launch named in the lockup, and none until one is chosen', () => {
    const mode: ConsoleMode = { kind: 'putIn', onPickPin: vi.fn(), onPickShore: vi.fn() };
    const { container, rerender } = render(
      <InstrumentOverlay
        map={overlayMap()}
        mode={mode}
        silhouette={SILHOUETTE}
        marks={{ ...MARKS, chosenPinId: 'a' }}
      />,
    );
    expect(container.querySelector('[data-slot="instrument-lockup"]')).toHaveTextContent(
      'PUT-IN · YOURSBoat launch',
    );
    rerender(
      <InstrumentOverlay
        map={overlayMap()}
        mode={mode}
        silhouette={SILHOUETTE}
        marks={{ ...NO_MARKS, pins: PINS }}
      />,
    );
    expect(container.querySelector('[data-slot="instrument-lockup"]')).toBeNull();
  });

  describe('a pin a chip points at', () => {
    const putInMode: ConsoleMode = { kind: 'putIn', onPickPin: vi.fn(), onPickShore: vi.fn() };

    it('alone is bracketed and full strength, the rest step back; it lets go to the normal state', () => {
      const { container, rerender } = render(
        <InstrumentOverlay
          map={overlayMap()}
          mode={null}
          silhouette={null}
          marks={MARKS}
          highlightPinId="a"
        />,
      );
      expect(mark(container, 'a')).toHaveAttribute('data-highlight');
      expect(mark(container, 'a')).not.toHaveAttribute('data-dim');
      expect(container.querySelector('[data-pin="a"]')).toHaveAttribute('data-pointed');
      expect(container.querySelector('[data-pin="a"]')).toHaveStyle({ zIndex: '1' });
      // The chosen lot too: one pin bracketed at a time. A dimmed hazard still draws (D3).
      for (const id of ['b', 'h1', 'ph']) {
        expect(mark(container, id)).toHaveAttribute('data-dim');
        expect(mark(container, id)).not.toHaveAttribute('data-highlight');
      }
      expect(mark(container, 'h1')).toHaveClass('opacity-55');
      // Named, with no mode open: the lots' chips sit outside any question.
      expect(container.querySelector('[data-slot="instrument-lockup"]')).toHaveTextContent(
        'PUT-INBoat launch',
      );
      rerender(
        <InstrumentOverlay
          map={overlayMap()}
          mode={null}
          silhouette={null}
          marks={MARKS}
          highlightPinId={null}
        />,
      );
      expect(mark(container, 'a')).not.toHaveAttribute('data-highlight');
      expect(mark(container, 'a')).toHaveAttribute('data-dim');
      expect(mark(container, 'b')).not.toHaveAttribute('data-dim');
      expect(mark(container, 'h1')).not.toHaveAttribute('data-dim');
      expect(container.querySelector('[data-pointed]')).toBeNull();
      expect(container.querySelector('[data-slot="instrument-overlay"]')).toBeNull();
    });

    it('takes the put-in mode’s lockup from the chosen pin, and gives it back', () => {
      const { container, rerender } = render(
        <InstrumentOverlay
          map={overlayMap()}
          mode={putInMode}
          silhouette={SILHOUETTE}
          marks={MARKS}
          highlightPinId="a"
        />,
      );
      const lockups = () => container.querySelectorAll('[data-slot="instrument-lockup"]');
      expect(lockups()).toHaveLength(1);
      expect(lockups()[0]).toHaveTextContent('PUT-INBoat launch');
      expect(mark(container, 'a')).toHaveAttribute('data-highlight');
      expect(mark(container, 'b')).not.toHaveAttribute('data-highlight');
      expect(mark(container, 'b')).toHaveAttribute('data-dim');
      rerender(
        <InstrumentOverlay
          map={overlayMap()}
          mode={putInMode}
          silhouette={SILHOUETTE}
          marks={MARKS}
          highlightPinId="b"
        />,
      );
      // Pointing at your own lot keeps its claim.
      expect(lockups()[0]).toHaveTextContent('PARKED · YOURSTown lot');
      rerender(
        <InstrumentOverlay
          map={overlayMap()}
          mode={putInMode}
          silhouette={SILHOUETTE}
          marks={MARKS}
        />,
      );
      expect(lockups()[0]).toHaveTextContent('PARKED · YOURSTown lot');
      expect(mark(container, 'b')).toHaveAttribute('data-highlight');
      expect(mark(container, 'a')).not.toHaveAttribute('data-dim');
    });

    it('lights over the where mode’s quiet lake too', () => {
      const { container } = render(
        <InstrumentOverlay
          map={overlayMap()}
          mode={whereMode(undefined)}
          silhouette={SILHOUETTE}
          marks={MARKS}
          highlightPinId="b"
        />,
      );
      expect(mark(container, 'b')).toHaveAttribute('data-highlight');
      expect(mark(container, 'b')).not.toHaveAttribute('data-dim');
      expect(mark(container, 'a')).toHaveAttribute('data-dim');
      expect(container.querySelector('[data-slot="instrument-lockup"]')).toHaveTextContent(
        'PARKED · YOURSTown lot',
      );
    });

    it('hazards drawn on top of each other are one mark with how many, in the worst one’s color', () => {
      const at = (id: string, lat: number, tone: 'danger' | 'passage') => ({
        id,
        bbox: { minLat: lat, maxLat: lat, minLng: -72.71, maxLng: -72.71 },
        tone,
      });
      const hazards = [at('p', 43.79, 'passage'), at('d', 43.79, 'danger')];
      const { container, rerender } = render(
        <InstrumentOverlay
          map={overlayMap()}
          mode={null}
          silhouette={SILHOUETTE}
          marks={{ ...NO_MARKS, hazards }}
        />,
      );
      expect(container.querySelectorAll('[data-pin]')).toHaveLength(1);
      expect(mark(container, 'd')).toHaveAttribute('data-count', '2');
      expect(mark(container, 'd')).toHaveAttribute('data-tone', 'danger');
      // Far enough apart, each has its own.
      rerender(
        <InstrumentOverlay
          map={overlayMap()}
          mode={null}
          silhouette={SILHOUETTE}
          marks={{ ...NO_MARKS, hazards: [at('p', 43.79, 'passage'), at('d', 43.85, 'danger')] }}
        />,
      );
      expect(container.querySelectorAll('[data-pin]')).toHaveLength(2);
      expect(container.querySelector('[data-count]')).toBeNull();
    });

    it('names another lot plainly, and flips the name left at the frame’s right edge', () => {
      const edge = {
        id: 'e',
        // (-72.42 + 73) * 1000 = 580 px of a 600 px frame.
        coord: { lat: 43.8, lng: -72.42 },
        name: 'Parking',
        kind: 'parking' as const,
      };
      const { container } = render(
        <InstrumentOverlay
          map={overlayMap()}
          mode={null}
          silhouette={null}
          marks={{ ...MARKS, pins: [...PINS, edge] }}
          highlightPinId="e"
        />,
      );
      const lockup = container.querySelector('[data-slot="instrument-lockup"]') as Element;
      expect(lockup).toHaveTextContent('PARKINGParking');
      expect(lockup).toHaveAttribute('data-flip');
      expect(lockup).toHaveAttribute('text-anchor', 'end');
      expect(Number(lockup.getAttribute('x'))).toBeLessThan(580);
    });

    it('keeps a long name on the map, on the side with more room and in lines that fit', () => {
      const LONG = 'By Nineteenmile Bay public parking, by Union Wharf';
      for (const lng of [-73, -72.9, -72.7, -72.5, -72.4]) {
        const { container, unmount } = render(
          <InstrumentOverlay
            map={overlayMap()}
            mode={null}
            silhouette={null}
            marks={{
              ...MARKS,
              pins: [{ id: 'e', coord: { lat: 43.8, lng }, name: LONG, kind: 'parking' as const }],
            }}
            highlightPinId="e"
          />,
        );
        const lockup = container.querySelector('[data-slot="instrument-lockup"]') as Element;
        expect(lockup.textContent).toBe(`PARKING${LONG}`);
        const x = Number(lockup.getAttribute('x'));
        const [, ...lines] = [...lockup.querySelectorAll('tspan')];
        for (const line of lines) {
          const wide = (line.textContent?.trim().length ?? 0) * 6.8;
          if (lockup.hasAttribute('data-flip')) expect(x - wide).toBeGreaterThanOrEqual(0);
          else expect(x + wide).toBeLessThanOrEqual(600);
        }
        unmount();
      }
    });

    it('a chip naming nothing on this map — or a hazard’s id — dims nothing', () => {
      const { container, rerender } = render(
        <InstrumentOverlay
          map={overlayMap()}
          mode={null}
          silhouette={null}
          marks={MARKS}
          highlightPinId="gone"
        />,
      );
      expect(mark(container, 'b')).not.toHaveAttribute('data-dim');
      expect(container.querySelector('[data-pointed]')).toBeNull();
      rerender(
        <InstrumentOverlay
          map={overlayMap()}
          mode={null}
          silhouette={null}
          marks={MARKS}
          highlightPinId="h1"
        />,
      );
      expect(mark(container, 'h1')).not.toHaveAttribute('data-highlight');
      expect(mark(container, 'b')).not.toHaveAttribute('data-dim');
    });

    it('the shore point, set by hand, is bracketed with no name to draw', () => {
      const { container } = render(
        <InstrumentOverlay
          map={overlayMap()}
          mode={null}
          silhouette={null}
          marks={{ pins: PINS, hazards: [], photos: [], point: { lat: 43.8, lng: -72.69 } }}
          highlightPinId="point"
        />,
      );
      expect(mark(container, 'point')).toHaveAttribute('data-highlight');
      expect(mark(container, 'a')).toHaveAttribute('data-dim');
      expect(container.querySelector('[data-slot="instrument-lockup"]')).toBeNull();
    });
  });

  it('where: every mark but the hazards steps back for the ring', () => {
    const { container } = render(
      <InstrumentOverlay
        map={overlayMap()}
        mode={whereMode(undefined)}
        silhouette={SILHOUETTE}
        marks={MARKS}
      />,
    );
    for (const id of ['a', 'b', 'ph']) expect(mark(container, id)).toHaveAttribute('data-dim');
    expect(mark(container, 'h1')).not.toHaveAttribute('data-dim');
  });

  it('draft: a footprint, a line and its corners, and it follows the camera', () => {
    const map = overlayMap();
    const draft: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: {
            type: 'MultiPolygon',
            coordinates: [
              [
                [
                  [-72.7, 43.8],
                  [-72.69, 43.8],
                  [-72.69, 43.81],
                  [-72.7, 43.8],
                ],
              ],
            ],
          },
          properties: { role: 'footprint', passage: true },
        },
        {
          type: 'Feature',
          geometry: {
            type: 'LineString',
            coordinates: [
              [-72.7, 43.8],
              [-72.68, 43.79],
            ],
          },
          properties: {},
        },
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [-72.7, 43.8] },
          properties: { role: 'vertex' },
        },
        {
          type: 'Feature',
          geometry: { type: 'MultiPoint', coordinates: [[-72.7, 43.8]] },
          properties: {},
        },
      ],
    };
    const { container } = render(
      <InstrumentOverlay map={map} mode={null} silhouette={null} marks={NO_MARKS} draft={draft} />,
    );
    const g = container.querySelector('[data-slot="instrument-draft"]') as Element;
    expect(g.querySelectorAll('path')).toHaveLength(2);
    expect(g.querySelector('path')).toHaveAttribute('stroke', 'var(--acc)');
    const dot = g.querySelector('circle') as Element;
    const before = Number(dot.getAttribute('cx'));
    act(() => map.move(40));
    expect(Number((g.querySelector('circle') as Element).getAttribute('cx'))).toBeCloseTo(
      before + 40,
    );
  });

  it('geometryPath draws polygons as closed rings, lines open, and nothing for points', () => {
    const projection = mapProjection(overlayMap());
    expect(
      geometryPath(
        {
          type: 'Polygon',
          coordinates: [
            [
              [-72.7, 43.8],
              [-72.69, 43.8],
              [-72.7, 43.8],
            ],
          ],
        },
        projection,
      ),
    ).toMatch(/^M300\.0 200\.0 L310\.0 200\.0 L300\.0 200\.0 Z$/);
    expect(geometryPath({ type: 'Point', coordinates: [0, 0] }, projection)).toBeNull();
  });
});

describe('the where mode frames the lake inside the ring', () => {
  it('centers over the key and zooms the farthest shore inside the ring, then puts the camera back', () => {
    const jumpTo = vi.fn();
    const map = { ...overlayMap(), getZoom: () => 12, jumpTo };
    const { unmount } = render(
      <InstrumentOverlay
        map={map}
        mode={{
          kind: 'where',
          label: 'Glass',
          question: 'Where was it like glass?',
          where: undefined,
          onChange: vi.fn(),
        }}
        silhouette={SILHOUETTE}
        marks={NO_MARKS}
      />,
    );
    const camera = jumpTo.mock.calls[0]?.[0] as {
      center: { lng: number; lat: number };
      zoom: number;
    };
    // On its origin, and up by half of the key's 30 px, which lies along the foot.
    expect(camera.center.lng).toBeCloseTo(SILHOUETTE.origin.lng, 9);
    expect(
      (camera.center.lat - SILHOUETTE.origin.lat) * 1000 * 2 ** (camera.zoom - 12),
    ).toBeCloseTo(-15, 6);
    // The farthest corner sits ~70 px out; the ring's room is 200 − 15 − 48 px: zoom in a little.
    expect(camera.zoom).toBeGreaterThan(12);
    unmount();
    expect(jumpTo).toHaveBeenLastCalledWith({ center: { lng: -72.7, lat: 43.8 }, zoom: 12 });
  });

  it('frames it again when the frame changes size, until they’ve moved the map', () => {
    let camera = { center: { lng: -72.7, lat: 43.8 }, zoom: 12 };
    const base = overlayMap();
    const heard = new Set<() => void>();
    const jumpTo = vi.fn((to: typeof camera) => {
      camera = to;
    });
    const map = {
      ...base,
      getCenter: () => camera.center,
      getZoom: () => camera.zoom,
      jumpTo,
      on: (type: string, listener: () => void) => type === 'resize' && heard.add(listener),
      off: (_type: string, listener: () => void) => heard.delete(listener),
    };
    const { unmount } = render(
      <InstrumentOverlay
        map={map}
        mode={{
          kind: 'where',
          label: 'Glass',
          question: 'Where was it like glass?',
          where: undefined,
          onChange: vi.fn(),
        }}
        silhouette={SILHOUETTE}
        marks={NO_MARKS}
      />,
    );
    const resize = () =>
      act(() => {
        for (const listener of heard) listener();
      });
    expect(jumpTo).toHaveBeenCalledTimes(1);
    resize();
    expect(jumpTo).toHaveBeenCalledTimes(2);
    camera = { ...camera, zoom: camera.zoom + 1 };
    resize();
    expect(jumpTo).toHaveBeenCalledTimes(2);
    // *Show the whole lake* gives it back, and it's kept in the frame again.
    frameRing(map, SILHOUETTE);
    expect(jumpTo).toHaveBeenCalledTimes(3);
    resize();
    expect(jumpTo).toHaveBeenCalledTimes(4);
    unmount();
    expect(heard.size).toBe(0);
    expect(jumpTo).toHaveBeenLastCalledWith({ center: { lng: -72.7, lat: 43.8 }, zoom: 12 });
  });

  it('centers it under what lies over the frame’s top, and lets the map further out where it has to', () => {
    let camera = { center: { lng: -72.7, lat: 43.8 }, zoom: 12 };
    let floor = 11.9;
    // What *Zoom out* reads as the map moves, which is the last it hears.
    let floorAtMove = 0;
    const map = {
      ...overlayMap(),
      getCenter: () => camera.center,
      getZoom: () => camera.zoom,
      getMinZoom: () => floor,
      setMinZoom: (zoom: number) => {
        floor = zoom;
      },
      jumpTo: (to: typeof camera) => {
        camera = to;
        floorAtMove = floor;
      },
    };
    const { unmount } = render(
      <InstrumentOverlay
        map={map}
        mode={{
          kind: 'where',
          label: 'Glass',
          question: 'Where was it like glass?',
          where: undefined,
          onChange: vi.fn(),
        }}
        silhouette={SILHOUETTE}
        marks={NO_MARKS}
        headRoom={200}
      />,
    );
    // 400 px less the 200 and the key's 30 leaves the ring 37, for a lake that reaches 71.
    expect(camera.zoom).toBeCloseTo(12 + Math.log2(37 / Math.hypot(50, 50)), 6);
    expect(floor).toBe(camera.zoom);
    // The middle of the pane is up the lake, so the lake is 85 px down it once it's that size: 100 for
    // what lies over the top, 15 back for the key.
    expect((camera.center.lat - 43.8) * 1000 * 2 ** (camera.zoom - 12)).toBeCloseTo(85, 6);
    unmount();
    expect(camera).toEqual({ center: { lng: -72.7, lat: 43.8 }, zoom: 12 });
    expect(floor).toBe(11.9);
    expect(floorAtMove).toBe(11.9);
  });

  it('leaves a removed map alone, and frames nothing it can’t measure', () => {
    const jumpTo = vi
      .fn()
      .mockImplementationOnce(() => {})
      .mockImplementation(() => {
        throw new Error('removed');
      });
    const map = { ...overlayMap(), getZoom: () => 12, jumpTo };
    const { unmount } = render(
      <InstrumentOverlay
        map={map}
        mode={{
          kind: 'where',
          label: 'Glass',
          question: 'Where was it like glass?',
          where: undefined,
          onChange: vi.fn(),
        }}
        silhouette={SILHOUETTE}
        marks={NO_MARKS}
      />,
    );
    expect(() => unmount()).not.toThrow();
    const projection = mapProjection(overlayMap());
    expect(ringCamera(projection, { ...SILHOUETTE, rings: [] }, 12)).toBeNull();
    expect(frameRing(overlayMap(), SILHOUETTE)).toBeNull();
  });

  it('leaves the map’s key its place along the foot, where there is a key', () => {
    const ringOver = (marks: typeof NO_MARKS) => {
      const { container, unmount } = render(
        <InstrumentOverlay
          map={{ ...overlayMap(), getZoom: () => 12, jumpTo: vi.fn() }}
          mode={{
            kind: 'where',
            label: 'Glass',
            question: 'Where was it like glass?',
            where: undefined,
            onChange: vi.fn(),
          }}
          silhouette={SILHOUETTE}
          marks={marks}
        />,
      );
      const height = container.querySelector('clipPath rect')?.getAttribute('height');
      unmount();
      return Number(height);
    };
    const { height } = mapProjection(overlayMap());
    expect(ringOver(NO_MARKS)).toBe(height);
    const pin = { id: 'a', coord: { lat: 43.8, lng: -72.7 }, name: 'A', kind: 'putIn' as const };
    expect(ringOver({ ...NO_MARKS, pins: [pin] } as typeof NO_MARKS)).toBe(height - 30);
  });

  it('stops short of the frame’s edge by the ring, and on a phone by the zoom buttons too', () => {
    // Half of what the key's 30 px leave, less the ring's own 48.
    expect(ringReachPx({ width: 900, height: 700 })).toBe(287);
    expect(ringReachPx({ width: 844, height: 390 })).toBe(132);
    // What lies over its top is no room for the ring.
    expect(ringReachPx({ width: 844, height: 390 }, 60)).toBe(102);
    for (const width of [320, 360, 390]) {
      const lettersOut = ringReachPx({ width, height: 520 }) + 38;
      // The northeast pair's outer edge, against the column's inner one.
      expect(width / 2 + lettersOut * Math.SQRT1_2 + 11).toBeLessThanOrEqual(width - 56 + 1e-9);
    }
  });
});
