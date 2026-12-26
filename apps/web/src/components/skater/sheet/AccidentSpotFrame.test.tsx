import type { LatLng, SheetReport } from '@skating/core';
import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SheetBody } from './useSheetBody';

const h = vi.hoisted(() => ({
  phone: false,
  pick: null as null | ((c: { lat: number; lng: number }) => void),
  toast: vi.fn(),
  frame: null as null | { spotFor?: (c: { lat: number; lng: number }) => unknown },
}));
vi.mock('./sheetLayout', async (load) => ({
  ...(await load<typeof import('./sheetLayout')>()),
  useSheetPhone: () => h.phone,
}));
vi.mock('./InstrumentMap', () => ({
  InstrumentMap: ({ onPick }: { onPick: (c: { lat: number; lng: number }) => void }) => {
    h.pick = onPick;
    return null;
  },
}));
vi.mock('./PlacingFrame', () => ({
  PlacingFrame: (props: NonNullable<typeof h.frame>) => {
    h.frame = props;
    return null;
  },
}));
vi.mock('@/components/kit/toast', async (load) => ({
  ...(await load<typeof import('@/components/kit/toast')>()),
  toast: h.toast,
}));

import { AccidentSpotFrame } from './AccidentSpotFrame';

const body = {
  name: 'Mascoma Lake',
  polygon: {
    type: 'Polygon',
    coordinates: [
      [
        [-72.2, 43.6],
        [-72.1, 43.6],
        [-72.1, 43.7],
        [-72.2, 43.7],
        [-72.2, 43.6],
      ],
    ],
  },
  putIns: [],
  parking: [],
  hazards: [],
} as unknown as SheetBody;
const report = {
  id: 'r1',
  photos: [],
  sheet: { waterBodyId: 'wb1', scalars: {} },
} as unknown as SheetReport;
const ON: LatLng = { lat: 43.65, lng: -72.15 };
const OFF: LatLng = { lat: 43.65, lng: -72 };
const WORDS = { title: 'That’s off the lake. Pick a spot on the water.' };

function open(over: SheetBody | null = body) {
  const onPlace = vi.fn();
  render(
    <AccidentSpotFrame
      report={report}
      body={over}
      container={null}
      onPlace={onPlace}
      onClose={vi.fn()}
    />,
  );
  return onPlace;
}

beforeEach(() => {
  h.phone = false;
  h.toast.mockClear();
});

describe('where someone went through is on the lake (D508)', () => {
  it('a press off it says so and changes nothing', () => {
    const onPlace = open();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    act(() => h.pick?.(OFF));
    expect(h.toast).toHaveBeenCalledWith(WORDS);
    expect(onPlace).not.toHaveBeenCalled();
    act(() => h.pick?.(ON));
    expect(onPlace).toHaveBeenCalledWith(ON);
  });

  it('on a phone too, and anywhere is taken until the outline is here', () => {
    h.phone = true;
    open();
    expect(h.frame?.spotFor?.(OFF)).toBeNull();
    expect(h.toast).toHaveBeenCalledWith(WORDS);
    expect(h.frame?.spotFor?.(ON)).toEqual(ON);
    open(null);
    expect(h.frame?.spotFor?.(OFF)).toEqual(OFF);
  });
});
