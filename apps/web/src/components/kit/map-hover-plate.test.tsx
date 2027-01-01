import { render } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MapHoverPlate, plateAround, plateFlip, platePlace } from './map-controls';

/**
 * The hover plate stays inside its pane: it flips to its point's left past the right edge (when the
 * left has more room) and below it past the top — and where it fits, it never moves.
 */

const coord = fc.double({ min: 0, max: 800, noNaN: true });
const size = fc.double({ min: 1, max: 300, noNaN: true });

describe('plateFlip', () => {
  it('never moves a plate that fits up and right of its point', () => {
    fc.assert(
      fc.property(coord, coord, size, size, (x, y, w, h) => {
        const pane = { width: x + 12 + w + 1, height: 900 };
        expect(plateFlip({ x, y: y + h + 12 }, { width: w, height: h }, pane, 12)).toEqual({
          x: false,
          y: false,
        });
      }),
    );
  });

  it('flips left past the right edge only when the left has more room', () => {
    expect(
      plateFlip({ x: 280, y: 200 }, { width: 160, height: 40 }, { width: 300, height: 300 }, 12),
    ).toEqual({ x: true, y: false });
    // Too wide either way, but more room on the right: it stays.
    expect(
      plateFlip({ x: 40, y: 200 }, { width: 400, height: 40 }, { width: 300, height: 300 }, 12).x,
    ).toBe(false);
  });

  it('flips below past the top', () => {
    expect(
      plateFlip({ x: 20, y: 30 }, { width: 100, height: 40 }, { width: 300, height: 300 }, 12),
    ).toEqual({ x: false, y: true });
  });

  it('flips nothing in a pane with no size (not laid out yet)', () => {
    expect(
      plateFlip({ x: 280, y: 0 }, { width: 160, height: 40 }, { width: 0, height: 0 }, 12),
    ).toEqual({ x: false, y: false });
  });
});

describe('plateAround', () => {
  const pane = { width: 400, height: 400 };
  const plate = { width: 100, height: 50 };
  const at = { x: 200, y: 200 };
  const mark = (x: number, y: number) => ({
    left: x - 10,
    top: y - 10,
    right: x + 10,
    bottom: y + 10,
  });
  const upRight = mark(250, 160);
  const upLeft = mark(150, 160);
  const downRight = mark(250, 240);
  const downLeft = mark(150, 240);
  const flip = (marks: ReturnType<typeof mark>[], boxes: ReturnType<typeof mark>[] = []) =>
    plateAround(at, plate, pane, 12, boxes, marks).flip;

  it('stays up and to the right, and goes to the next corner free of a mark', () => {
    expect(flip([])).toEqual({ x: false, y: false });
    expect(flip([upRight])).toEqual({ x: true, y: false });
    expect(flip([upRight, upLeft])).toEqual({ x: false, y: true });
    expect(flip([upRight, upLeft], [downRight])).toEqual({ x: true, y: true });
  });

  it('stays where it was with no corner free, or none that holds it', () => {
    expect(flip([upRight, upLeft, downRight, downLeft])).toEqual({ x: false, y: false });
    const corner = plateAround({ x: 50, y: 390 }, plate, pane, 12, [], [mark(100, 350)]);
    expect(corner).toEqual({ flip: { x: false, y: false }, dx: 0, dy: 0 });
  });
});

describe('platePlace', () => {
  /** Where the plate lands, as a box in its pane. */
  const box = (
    at: { x: number; y: number },
    plate: { width: number; height: number },
    pane: { width: number; height: number },
    boxes: Parameters<typeof platePlace>[4] = [],
  ) => {
    const { flip, dx, dy } = platePlace(at, plate, pane, 12, boxes);
    const left = (flip.x ? at.x - 12 - plate.width : at.x + 12) + dx;
    const top = (flip.y ? at.y + 12 : at.y - 12 - plate.height) + dy;
    return { left, top, right: left + plate.width, bottom: top + plate.height };
  };

  it('keeps a plate that fits its pane inside it, wherever its point is', () => {
    const wide = fc.integer({ min: 300, max: 900 });
    fc.assert(
      fc.property(
        wide,
        wide,
        fc.nat(100),
        fc.nat(100),
        fc.integer({ min: 40, max: 280 }),
        (w, h, x, y, plate) => {
          const at = { x: (x / 100) * w, y: (y / 100) * h };
          const put = box(at, { width: plate, height: 60 }, { width: w, height: h });
          expect(put.left).toBeGreaterThanOrEqual(0);
          expect(put.right).toBeLessThanOrEqual(w + 0.5);
          expect(put.top).toBeGreaterThanOrEqual(-0.5);
          expect(put.bottom).toBeLessThanOrEqual(h + 0.5);
          // And never over the point it's for.
          expect(put.top > at.y || put.bottom < at.y).toBe(true);
        },
      ),
    );
  });

  it('moves nothing that already fits', () => {
    expect(
      platePlace({ x: 40, y: 200 }, { width: 120, height: 40 }, { width: 390, height: 400 }, 12),
    ).toEqual({
      flip: { x: false, y: false },
      dx: 0,
      dy: 0,
    });
  });

  it('keeps off the zoom pair at the right, and lifts off the key at the foot', () => {
    const pane = { width: 390, height: 344 };
    const dock = { left: 330, top: 16, right: 374, bottom: 158 };
    const key = { left: 16, top: 232, right: 218, bottom: 296 };
    const plate = { width: 250, height: 67 };
    // Too wide for either side of its pin: in against the buttons.
    expect(box({ x: 160, y: 124 }, plate, pane, [dock, key])).toMatchObject({ left: 72, top: 45 });
    // Flipped to the left of a pin low at the right, it would lie across the key.
    expect(box({ x: 277, y: 262 }, plate, pane, [dock, key]).bottom).toBe(224);
  });

  it('moves nothing in a pane with no size', () => {
    expect(
      platePlace({ x: 9, y: 9 }, { width: 100, height: 40 }, { width: 0, height: 0 }, 12),
    ).toEqual({
      flip: { x: false, y: false },
      dx: 0,
      dy: 0,
    });
  });
});

describe('MapHoverPlate', () => {
  afterEach(() => vi.restoreAllMocks());

  /** Lays the plate out at `w × h` in a `pw × ph` pane. */
  function layout(w: number, h: number, pw: number, ph: number) {
    const pane = { clientWidth: pw, clientHeight: ph } as HTMLElement;
    vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockReturnValue(pane);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(w);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(h);
  }
  const plate = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-slot="map-hover-plate"]');

  it('sits up and right of its point where it fits', () => {
    layout(120, 40, 600, 400);
    const { container } = render(
      <MapHoverPlate at={{ x: 100, y: 200 }}>Relham Island</MapHoverPlate>,
    );
    const el = plate(container);
    expect(el?.style.left).toBe('112px');
    expect(el?.style.top).toBe('188px');
    expect(el?.className).toContain('-translate-y-full');
    expect(el).not.toHaveAttribute('data-flip-x');
  });

  it('flips to the left near the right edge and below near the top', () => {
    layout(160, 40, 300, 300);
    const { container } = render(
      <MapHoverPlate at={{ x: 280, y: 20 }}>Fairlee town launch</MapHoverPlate>,
    );
    const el = plate(container);
    expect(el).toHaveAttribute('data-flip-x');
    expect(el).toHaveAttribute('data-flip-y');
    expect(el?.style.left).toBe('268px');
    expect(el?.className).toContain('-translate-x-full');
    expect(el?.style.top).toBe('32px');
    expect(el?.className).not.toContain('-translate-y-full');
  });

  it('draws nothing with no point', () => {
    expect(render(<MapHoverPlate at={null}>x</MapHoverPlate>).container).toBeEmptyDOMElement();
  });
});
