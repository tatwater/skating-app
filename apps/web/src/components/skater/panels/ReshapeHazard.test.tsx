import { RESHAPE_CLOSED_WORDS } from '@skating/core';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ConvexError } from 'convex/values';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { convexReact, fakes, resetFakes } from '../testMocks';

vi.mock('convex/react', () => convexReact);
const toasts = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('../../kit/toast', async (load) => ({
  ...(await load<typeof import('../../kit/toast')>()),
  toast: toasts.toast,
}));
/** The map itself is `InstrumentMap`'s to test; what's asked of the lake around it is seen here. */
const map = vi.hoisted(() => ({ input: null as { hazards: { id: string }[] } | null }));
vi.mock('../sheet/InstrumentMap', () => ({
  InstrumentMap: ({ input }: { input: never }) => {
    map.input = input;
    return null;
  },
}));

import { ReshapeHazard } from './ReshapeHazard';

const LINE = {
  geometryKind: 'line',
  geometry: {
    type: 'LineString',
    coordinates: [
      [-72.156, 43.63],
      [-72.144, 43.63],
    ],
  },
  bufferMeters: 10,
};
const PIECES = {
  geometryKind: 'polygon',
  geometry: {
    type: 'MultiPolygon',
    coordinates: [[], []].map(() => [
      [...LINE.geometry.coordinates, [-72.15, 43.633], [-72.156, 43.63]],
    ]),
  },
  bufferMeters: 0,
};
const open = (over: object = {}) => ({
  open: true,
  until: Date.now() + 3_600_000,
  drawing: LINE,
  basedOn: null,
  crossings: [],
  ...over,
});
const BBOX = { minLat: 43.63, maxLat: 43.63, minLng: -72.156, maxLng: -72.144 };

beforeEach(() => {
  resetFakes();
  toasts.toast.mockClear();
  map.input = null;
  fakes.queries.set('waterBodies:get', {
    available: true,
    body: {
      _id: 'w1',
      name: 'Mascoma Lake',
      polygon: {
        type: 'Polygon',
        coordinates: [
          [
            [-72.16, 43.62],
            [-72.14, 43.62],
            [-72.14, 43.64],
            [-72.16, 43.64],
            [-72.16, 43.62],
          ],
        ],
      },
      interiorPoint: { lat: 43.63, lng: -72.15 },
    },
  });
  fakes.queries.set('hazards:listForBody', [
    { _id: 'h1', status: 'active', type: 'pressure_ridge', bbox: BBOX, ...LINE },
    { _id: 'h2', status: 'active', type: 'pressure_ridge', bbox: BBOX, ...LINE },
  ]);
});
afterEach(() => vi.useRealTimers());

const page = () => <ReshapeHazard hazardId="h1" waterBodyId="w1" type="pressure_ridge" />;
const offer = (answer: unknown) => fakes.queries.set('hazardReshape:offer', answer);
const BUTTON = { name: 'Move or redraw it' };
const drawn = () => map.input?.hazards.map((h) => h.id);

describe('on a hazard’s own page', () => {
  it('says nothing until the server has, or to anyone it isn’t theirs to change', () => {
    const { container, rerender } = render(page());
    expect(container).toBeEmptyDOMElement();
    offer(null);
    rerender(page());
    expect(container).toBeEmptyDOMElement();
  });

  it('gives the reason it stays put, in a line where the button would be', () => {
    offer({ open: false, why: 'answered' });
    const { rerender, container } = render(page());
    expect(screen.getByText(RESHAPE_CLOSED_WORDS.answered)).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
    // The page says already that it's off the map.
    offer({ open: false, why: 'off_map' });
    rerender(page());
    expect(container).toBeEmptyDOMElement();
  });

  it('goes by its own clock too: a page left open past the time stops offering it', () => {
    vi.useFakeTimers();
    offer(open({ until: Date.now() + 90_000 }));
    render(page());
    expect(screen.getByRole('button', BUTTON)).toBeInTheDocument();
    // The page's clock moves as each minute turns, so up to a minute past the time.
    act(() => void vi.advanceTimersByTime(150_000));
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText(RESHAPE_CLOSED_WORDS.time)).toBeInTheDocument();
  });
});

describe('the sheet it opens', () => {
  const edit = async () => {
    fireEvent.click(screen.getByRole('button', BUTTON));
    return screen.findByRole('dialog', BUTTON);
  };

  it('has the hazard on its lake with the rest around it, its own mark taken up', async () => {
    offer(open());
    render(page());
    const sheet = await edit();
    expect(within(sheet).getByRole('button', { name: 'Save' })).toBeInTheDocument();
    await waitFor(() => expect(drawn()).toEqual(['h2']));
  });

  it('keeps the mark of one that has to be drawn again, to go by', async () => {
    offer(open({ drawing: PIECES }));
    render(page());
    await edit();
    await waitFor(() => expect(drawn()).toEqual(['h1', 'h2']));
  });

  it('closes on Close and on Esc, and the button has the focus again', async () => {
    offer(open());
    render(page());
    for (const leave of [
      (sheet: HTMLElement) =>
        fireEvent.click(within(sheet).getByRole('button', { name: /^Close/ })),
      (sheet: HTMLElement) => fireEvent.keyDown(sheet, { key: 'Escape' }),
    ]) {
      leave(await edit());
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(screen.getByRole('button', BUTTON)).toHaveFocus());
    }
  });

  it('someone answers on it meanwhile: said at once, and nothing more to draw', async () => {
    offer(open());
    const { rerender } = render(page());
    await edit();
    offer({ open: false, why: 'answered' });
    rerender(page());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(toasts.toast).toHaveBeenCalledExactlyOnceWith({
      title: RESHAPE_CLOSED_WORDS.answered,
      tone: 'bad',
    });
    expect(screen.getByText(RESHAPE_CLOSED_WORDS.answered)).toBeInTheDocument();
  });

  it('with no answer left on the page it stays open, and the save says why it can’t be', async () => {
    const refused = vi.fn().mockRejectedValue(new ConvexError('You can’t post hazards.'));
    fakes.mutations.set('hazardReshape:reshape', refused);
    offer(open());
    const { rerender } = render(page());
    const sheet = await edit();
    offer(null);
    rerender(page());
    expect(screen.getByRole('dialog', BUTTON)).toBe(sheet);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Wider' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(toasts.toast).toHaveBeenCalledExactlyOnceWith({
        title: 'You can’t post hazards.',
        tone: 'bad',
      }),
    );
  });

  it('a new answer from the server mid-drawing doesn’t start it over', async () => {
    fakes.mutations.set(
      'hazardReshape:reshape',
      vi.fn().mockResolvedValue({ changed: true, crossings: { moved: 0, removed: 0 } }),
    );
    offer(open());
    render(page());
    const sheet = await edit();
    offer(open({ basedOn: 99 }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Wider' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(fakes.mutations.get('hazardReshape:reshape')).toHaveBeenCalledWith(
        expect.objectContaining({ basedOn: null }),
      ),
    );
  });

  it('a crossing marked on it meanwhile is spoken of before the save, and sent with it', async () => {
    const mark = { lat: 43.63, lng: -72.15 };
    const send = vi.fn().mockResolvedValue({ changed: true, crossings: { moved: 1, removed: 0 } });
    fakes.mutations.set('hazardReshape:reshape', send);
    offer(open());
    const { rerender } = render(page());
    const sheet = await edit();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Wider' }));
    expect(within(sheet).queryByText(/The crossing you marked on it/)).toBeNull();
    offer(open({ crossings: [{ ...mark, radiusMeters: 8 }] }));
    rerender(page());
    expect(within(sheet).getByText(/The crossing you marked on it goes along/)).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(expect.objectContaining({ crossings: [mark] })),
    );
  });
});
