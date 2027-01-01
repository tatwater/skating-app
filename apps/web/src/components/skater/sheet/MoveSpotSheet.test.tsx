import {
  type HazardShape,
  haversineMeters,
  middleOfDrawing,
  onlyCarried,
  RESHAPE_CLOSED_WORDS,
  SPOT_CLOSED_WORDS,
} from '@skating/core';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ConvexError } from 'convex/values';
import { type ReactNode, useEffect } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { convexReact, fakes, resetFakes } from '../testMocks';

vi.mock('convex/react', () => convexReact);
const toasts = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@/components/kit/toast', async (load) => ({
  ...(await load<typeof import('@/components/kit/toast')>()),
  toast: toasts.toast,
}));
type At = { lat: number; lng: number };
const map = vi.hoisted(() => ({
  pick: null as null | ((at: At) => void),
  label: '',
  hazards: [] as string[],
}));
vi.mock('./InstrumentMap', () => ({
  InstrumentMap: (props: {
    input: { hazards: { id: string }[] };
    onPick: (at: At) => void;
    onMap: (map: unknown) => void;
    label: string;
    children: ReactNode;
  }) => {
    map.pick = props.onPick;
    map.label = props.label;
    map.hazards = props.input.hazards.map((h) => h.id);
    const { onMap } = props;
    useEffect(() => {
      onMap({
        project: ([lng, lat]: [number, number]) => ({ x: lng * 1e5, y: lat * 1e5 }),
        unproject: ([x, y]: [number, number]) => ({ lng: x / 1e5, lat: y / 1e5 }),
        getContainer: () => ({ clientWidth: 600, clientHeight: 400 }),
        getZoom: () => 14,
        getCenter: () => ({ lat: 43.63, lng: -72.15 }),
        doubleClickZoom: { enable: () => {}, disable: () => {} },
        on: () => {},
        off: () => {},
      });
    }, [onMap]);
    return <>{props.children}</>;
  },
}));

import { ACCIDENT_WEB_WORDS as W } from '@/lib/accidentWords';
import { anythingSending } from '@/lib/sends';
import { ReshapeHazard } from '../panels/ReshapeHazard';
import { WAITING_FOR_SIGNAL } from '../StillWaiting';
import { closeTopSheetLayer } from './sheetLayers';

const HERE: At = { lat: 43.63, lng: -72.15 };
const THERE: At = { lat: 43.631, lng: -72.149 };
const DRAWING = {
  geometryKind: 'point_radius',
  geometry: { type: 'Point', coordinates: [HERE.lng, HERE.lat] },
  radiusMeters: 40,
};
const OFFER = {
  open: true,
  spot: true,
  until: Date.now() + 3_600_000,
  drawing: DRAWING,
  basedOn: null,
  crossings: [],
};
const pin = (id: string) => ({
  _id: id,
  status: 'active',
  type: 'thin_ice',
  bbox: { minLat: 43.63, maxLat: 43.63, minLng: -72.15, maxLng: -72.15 },
  ...DRAWING,
});
const offer = (answer: unknown) => fakes.queries.set('hazardReshape:offer', answer);
const saves = (fn: () => Promise<unknown>) => {
  const spy = vi.fn(fn);
  fakes.mutations.set('hazardReshape:reshape', spy);
  return spy;
};

beforeEach(() => {
  resetFakes();
  toasts.toast.mockClear();
  map.pick = null;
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
      interiorPoint: HERE,
    },
  });
  fakes.queries.set('hazards:listForBody', [pin('h1'), pin('h2')]);
  offer(OFFER);
});

const onMoved = vi.fn();
const page = (within = false) => (
  <ReshapeHazard
    hazardId="h1"
    waterBodyId="w1"
    type="thin_ice"
    {...(within ? { within: { container: null, onMoved } } : {})}
  />
);
const open = async () => {
  fireEvent.click(screen.getByRole('button', { name: W.moveSpot }));
  const sheet = await screen.findByRole('dialog', { name: 'Where was it?' });
  await waitFor(() => expect(map.pick).not.toBeNull());
  return within(sheet);
};
const tap = (at: At) => act(() => map.pick?.(at));

describe('moving the spot where someone went through (D563)', () => {
  it('is one tap on the lake and Save, with its own mark taken up', async () => {
    const save = saves(async () => ({ changed: true, crossings: { moved: 0, removed: 0 } }));
    render(page());
    const sheet = await open();
    expect(map.label).toBe('Mascoma Lake: where someone went through');
    await waitFor(() => expect(map.hazards).toEqual(['h2']));
    // Nothing of the drawing tools, the kind or the size.
    expect(sheet.queryByText('Thin ice')).toBeNull();
    expect(sheet.queryByRole('button', { name: /Wider|Larger|Line|Area/ })).toBeNull();
    expect(sheet.getByText(W.moveQuiet)).toBeInTheDocument();
    expect(sheet.getByRole('button', { name: 'Save' })).toBeDisabled();
    tap(THERE);
    expect(sheet.getByText(W.movePicked)).toBeInTheDocument();
    fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(save).toHaveBeenCalledExactlyOnceWith({
      hazardId: 'h1',
      ...DRAWING,
      geometry: { type: 'Point', coordinates: [THERE.lng, THERE.lat] },
      basedOn: null,
    });
    expect(toasts.toast).toHaveBeenCalledExactlyOnceWith({ title: W.moved });
  });

  it.each([
    [
      'line',
      'LineString',
      [
        [-72.151, 43.63],
        [-72.149, 43.63],
      ],
    ],
    [
      'polygon',
      'Polygon',
      [
        [
          [-72.151, 43.629],
          [-72.149, 43.629],
          [-72.149, 43.631],
          [-72.151, 43.631],
          [-72.151, 43.629],
        ],
      ],
    ],
    // One no way of drawing makes still goes whole, and is seen where it is and where it would go.
    [
      'polygon',
      'MultiPolygon',
      [-72.151, -72.149].map((west) => [
        [
          [west, 43.63],
          [west + 0.0005, 43.63],
          [west + 0.0005, 43.6305],
          [west, 43.63],
        ],
      ]),
    ],
  ])(
    'one drawn as a %s (%s) on the phone goes there whole, by the same one tap',
    async (geometryKind, type, coordinates) => {
      const save = saves(async () => ({ changed: true, crossings: { moved: 0, removed: 0 } }));
      const drawing = { geometryKind, geometry: { type, coordinates }, bufferMeters: 10 };
      offer({ ...OFFER, drawing });
      render(page());
      const sheet = await open();
      expect(sheet.queryByRole('button', { name: /Wider|Larger|Line|Area/ })).toBeNull();
      const drawn = () => {
        const [path, ...more] = document.querySelectorAll('[data-slot="instrument-draft"] path');
        expect(more).toEqual([]);
        return path?.getAttribute('d') ?? '';
      };
      const before = drawn();
      expect(before.match(/M/g)).toHaveLength(type === 'MultiPolygon' ? 2 : 1);
      // Nowhere near the water, with none of it reaching back.
      tap({ lat: 43.7, lng: -72.15 });
      expect(toasts.toast).toHaveBeenCalledOnce();
      tap(THERE);
      fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(save).toHaveBeenCalledOnce());
      const sent = (save.mock.calls as unknown[][])[0]?.[0] as typeof drawing & HazardShape;
      expect(sent).toMatchObject({ geometryKind, bufferMeters: 10 });
      expect(sent).not.toHaveProperty('radiusMeters');
      expect(onlyCarried(drawing as unknown as HazardShape, sent)).toBe(true);
      expect(haversineMeters(middleOfDrawing(sent), THERE)).toBeLessThan(1);
    },
  );

  it('off the lake isn’t taken, and back where it was there’s nothing to save', async () => {
    render(page());
    const sheet = await open();
    tap({ lat: 43.7, lng: -72.15 });
    expect(toasts.toast).toHaveBeenCalledExactlyOnceWith({
      title: expect.stringMatching(/off the lake/),
    });
    expect(sheet.getByRole('button', { name: 'Save' })).toBeDisabled();
    tap(THERE);
    expect(sheet.getByRole('button', { name: 'Save' })).toBeEnabled();
    tap(HERE);
    expect(sheet.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('leaves it where it was on Cancel, asking nothing', async () => {
    const save = saves(async () => null);
    render(page());
    const sheet = await open();
    tap(THERE);
    fireEvent.click(sheet.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(save).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole('button', { name: W.moveSpot })).toHaveFocus());
  });

  it('from the report’s form, tells the form where it is now, and Back closes this alone', async () => {
    saves(async () => ({ changed: true, crossings: { moved: 0, removed: 0 } }));
    render(page(true));
    await open();
    act(() => void closeTopSheetLayer());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(closeTopSheetLayer()).toBe(false);
    const sheet = await open();
    tap(THERE);
    fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onMoved).toHaveBeenCalledExactlyOnceWith(THERE));
  });

  it('closed while it waits for a signal: the page goes on saying so, and then that it’s moved', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    let land = (_: unknown) => {};
    saves(() => new Promise((done) => (land = done)));
    render(page());
    const sheet = await open();
    tap(THERE);
    fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
    expect(await sheet.findByText(WAITING_FOR_SIGNAL)).toBeInTheDocument();
    expect(anythingSending()).toBe(true);
    const out = document.querySelector('[data-attr="accident-spot-move-cancel"]');
    expect(out).toHaveTextContent('Close');
    fireEvent.click(out as Element);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const said = `Your changes haven’t been saved yet. ${WAITING_FOR_SIGNAL}`;
    expect(screen.getByText(said)).toBeInTheDocument();
    const button = screen.getByRole('button', { name: W.moveSpot });
    expect(button).toBeDisabled();
    await act(async () => land({ changed: true, crossings: { moved: 0, removed: 0 } }));
    expect(toasts.toast).toHaveBeenCalledExactlyOnceWith({ title: W.moved });
    expect(screen.queryByText(said)).toBeNull();
    expect(button).toBeEnabled();
    expect(anythingSending()).toBe(false);
    online.mockRestore();
  });

  it('a save that didn’t get there keeps what they picked; a no for good closes it', async () => {
    const save = saves(async () => {
      throw new TypeError('Failed to fetch');
    });
    render(page());
    const sheet = await open();
    tap(THERE);
    const press = () => fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
    press();
    await waitFor(() =>
      expect(toasts.toast).toHaveBeenLastCalledWith({ title: W.moveFailed, tone: 'bad' }),
    );
    expect(sheet.getByRole('button', { name: 'Save' })).toBeEnabled();
    save.mockRejectedValue(
      new ConvexError({ code: 'reshape_closed', message: SPOT_CLOSED_WORDS.moderated }),
    );
    press();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(toasts.toast).toHaveBeenLastCalledWith({
      title: SPOT_CLOSED_WORDS.moderated,
      tone: 'bad',
    });
  });

  it('says why it stays in words for what it is, and at once when that changes', async () => {
    const { rerender } = render(page());
    await open();
    offer({ open: false, why: 'answered', spot: true });
    rerender(page());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(toasts.toast).toHaveBeenCalledExactlyOnceWith({
      title: SPOT_CLOSED_WORDS.answered,
      tone: 'bad',
    });
    expect(screen.getByText(SPOT_CLOSED_WORDS.answered)).toBeInTheDocument();
    expect(screen.queryByText(RESHAPE_CLOSED_WORDS.answered)).toBeNull();
  });

  it('on the form, isn’t offered for a mark the server didn’t keep', () => {
    const { spot: _spot, ...plain } = OFFER;
    offer(plain);
    const { container } = render(page(true));
    expect(container).toBeEmptyDOMElement();
  });
});
