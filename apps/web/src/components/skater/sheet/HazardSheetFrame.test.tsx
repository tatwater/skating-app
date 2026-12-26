import { act, render, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import { EMPTY_HAZARD_DRAFT, useHazardDraftStore } from '@/stores/hazardDraftStore';

/** The frame alone: its flow and its map are tested on their own. */
vi.mock('../actions/HazardFlow', () => ({ HazardFlow: () => null }));
vi.mock('./InstrumentMap', () => ({ InstrumentMap: () => null }));
vi.mock('./InstrumentOverlay', () => ({ InstrumentOverlay: () => null }));
vi.mock('./useSheetBody', () => ({ useSheetBody: () => null }));

import { HazardSheetFrame } from './HazardSheetFrame';

const initial = useHazardDraftStore.getState();
beforeEach(() => useHazardDraftStore.setState(initial, true));

it('a hazard that comes back with its photo on it isn’t given that photo again', async () => {
  const [crack, ridge] = [new File(['x'], 'crack.jpg'), new File(['y'], 'ridge.jpg')];
  const on = (waterBodyId: string) => ({ ...EMPTY_HAZARD_DRAFT, waterBodyId });
  const store = () => useHazardDraftStore.getState();
  store().bindOwner('me');
  store().openDraft(on('mascoma'));
  store().setPhotoFiles([crack]);
  // Set aside for another lake's, so it isn't the open one as the frame arrives.
  store().openDraft(on('morey'));
  render(<HazardSheetFrame waterBodyId="mascoma" onClose={vi.fn()} seedPhotos={[crack, ridge]} />);
  expect(store().photoFiles).toEqual([]);
  act(() => store().openDraft(on('mascoma')));
  await waitFor(() => expect(store().photoFiles).toEqual([crack, ridge]));
});
