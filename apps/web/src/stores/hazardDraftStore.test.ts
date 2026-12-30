import { beforeEach, describe, expect, it } from 'vitest';
import {
  EMPTY_HAZARD_DRAFT,
  type HazardDraft,
  readPersistedDraft,
  useHazardDraftStore,
} from './hazardDraftStore';

const initial = useHazardDraftStore.getState();

const DRAFT: HazardDraft = {
  ...EMPTY_HAZARD_DRAFT,
  step: 'details',
  note: 'thin strip by the point',
};

beforeEach(() => {
  localStorage.clear();
  useHazardDraftStore.setState(
    { ...initial, owner: null, bound: false, draft: null, photoFiles: [] },
    true,
  );
});

describe('owner binding', () => {
  it('is unbound until the first bind, and a sign-out bind still counts', () => {
    expect(useHazardDraftStore.getState().bound).toBe(false);
    useHazardDraftStore.getState().bindOwner(null);
    expect(useHazardDraftStore.getState()).toMatchObject({ owner: null, bound: true });
  });

  it('restores the bound owner draft', () => {
    localStorage.setItem('gli-hazard-draft', JSON.stringify({ owner: 'user_a', draft: DRAFT }));
    useHazardDraftStore.getState().bindOwner('user_a');
    expect(useHazardDraftStore.getState().draft).toEqual(DRAFT);
  });

  it('a stretch of shore kept from when it was drawn past its ends comes back ending where marked', () => {
    const corners = [
      { lat: 44, lng: -72 },
      { lat: 44, lng: -71.999 },
      { lat: 44.001, lng: -71.999 },
    ];
    const shape = { geometryKind: 'polygon', vertices: corners, bufferMeters: 10 } as const;
    const kept = (drawKind: 'shore' | 'area') => {
      const draft: HazardDraft = { ...DRAFT, drawKind, shape };
      localStorage.setItem('gli-hazard-draft', JSON.stringify({ owner: 'user_a', draft }));
      return readPersistedDraft(localStorage, 'user_a')?.shape;
    };
    expect(kept('shore')).toEqual({ ...shape, bufferMeters: 0 });
    // An area's width is its author's.
    expect(kept('area')).toEqual(shape);
  });

  it("discards another account's stored draft, storage included", () => {
    localStorage.setItem('gli-hazard-draft', JSON.stringify({ owner: 'user_a', draft: DRAFT }));
    useHazardDraftStore.getState().bindOwner('user_b');
    expect(useHazardDraftStore.getState().draft).toBeNull();
    expect(localStorage.getItem('gli-hazard-draft')).toBeNull();
  });

  it('restores nothing when signed out, and leaves the owner draft stored', () => {
    localStorage.setItem('gli-hazard-draft', JSON.stringify({ owner: 'user_a', draft: DRAFT }));
    useHazardDraftStore.getState().bindOwner(null);
    expect(useHazardDraftStore.getState().draft).toBeNull();
    // Signed out is not an account mismatch: user_a may sign back in on this browser.
    expect(localStorage.getItem('gli-hazard-draft')).not.toBeNull();
  });

  it('rebinding the same owner is a no-op (does not clobber an open draft)', () => {
    useHazardDraftStore.getState().bindOwner('user_a');
    useHazardDraftStore.getState().setDraft(DRAFT);
    useHazardDraftStore.getState().bindOwner('user_a');
    expect(useHazardDraftStore.getState().draft).toEqual(DRAFT);
  });
});

describe('draft lifecycle', () => {
  it('persists words and geometry for the bound owner; photos stay in memory', () => {
    useHazardDraftStore.getState().bindOwner('user_a');
    useHazardDraftStore.getState().setDraft(DRAFT);
    useHazardDraftStore.getState().setPhotoFiles([new File(['x'], 'ice.jpg')]);
    expect(readPersistedDraft(localStorage, 'user_a')).toEqual({ ...DRAFT, photoCount: 1 });
    const raw = localStorage.getItem('gli-hazard-draft') ?? '';
    expect(raw).not.toContain('ice.jpg');
  });

  it('updateDraft merges into the open draft and re-persists', () => {
    useHazardDraftStore.getState().bindOwner('user_a');
    useHazardDraftStore.getState().setDraft(DRAFT);
    useHazardDraftStore.getState().updateDraft({ note: 'twelve' });
    expect(useHazardDraftStore.getState().draft?.note).toBe('twelve');
    expect(readPersistedDraft(localStorage, 'user_a')?.note).toBe('twelve');
  });

  it('updateDraft with no open draft is a no-op', () => {
    useHazardDraftStore.getState().updateDraft({ note: 'x' });
    expect(useHazardDraftStore.getState().draft).toBeNull();
  });

  it('clearDraft ends the flow: memory, photos and storage', () => {
    useHazardDraftStore.getState().bindOwner('user_a');
    useHazardDraftStore.getState().setDraft(DRAFT);
    useHazardDraftStore.getState().setPhotoFiles([new File(['x'], 'ice.jpg')]);
    useHazardDraftStore.getState().clearDraft();
    const state = useHazardDraftStore.getState();
    expect(state.draft).toBeNull();
    expect(state.photoFiles).toEqual([]);
    expect(localStorage.getItem('gli-hazard-draft')).toBeNull();
  });
});

describe('readPersistedDraft', () => {
  it('fills missing fields from the empty draft, so an older shape still restores', () => {
    const partial = { step: 'what', note: 'old' };
    localStorage.setItem('gli-hazard-draft', JSON.stringify({ owner: 'user_a', draft: partial }));
    expect(readPersistedDraft(localStorage, 'user_a')).toEqual({
      ...EMPTY_HAZARD_DRAFT,
      note: 'old',
    });
  });

  it('is null for a mangled record', () => {
    localStorage.setItem('gli-hazard-draft', JSON.stringify({ owner: 'user_a' }));
    expect(readPersistedDraft(localStorage, 'user_a')).toBeNull();
  });
});

describe('restore rules (agent J)', () => {
  it('a restored draft is never mid-placement, never mid-nudge, and says it was restored', () => {
    localStorage.setItem(
      'gli-hazard-draft',
      JSON.stringify({
        owner: 'user_a',
        draft: { ...DRAFT, placing: true, nearbyHazardId: 'h1', step: 'confirm', photoCount: 2 },
      }),
    );
    useHazardDraftStore.getState().bindOwner('user_a');
    const state = useHazardDraftStore.getState();
    expect(state.restored).toBe(true);
    expect(state.draft).toMatchObject({
      placing: false,
      nearbyHazardId: null,
      step: 'details',
      photoCount: 2,
    });
  });

  it('a mangled stored draft restores nothing', () => {
    localStorage.setItem('gli-hazard-draft', JSON.stringify({ owner: 'user_a', draft: 'nope' }));
    expect(readPersistedDraft(localStorage, 'user_a')).toBeNull();
  });

  it('clearing ends the restored state too', () => {
    localStorage.setItem('gli-hazard-draft', JSON.stringify({ owner: 'user_a', draft: DRAFT }));
    useHazardDraftStore.getState().bindOwner('user_a');
    useHazardDraftStore.getState().clearDraft();
    expect(useHazardDraftStore.getState().restored).toBe(false);
  });
});

describe('a hazard on each of two lakes', () => {
  const on = (waterBodyId: string, over: Partial<HazardDraft> = {}) => ({
    ...EMPTY_HAZARD_DRAFT,
    draftId: `draft-${waterBodyId}`,
    ...over,
    waterBodyId,
  });
  const told = (waterBodyId: string) =>
    on(waterBodyId, { hazardType: 'thin_ice', note: waterBodyId });
  const store = () => useHazardDraftStore.getState();
  const photo = new File(['x'], 'ice.jpg');
  const reload = () => {
    useHazardDraftStore.setState(
      { ...initial, owner: null, bound: false, draft: null, photoFiles: [], aside: {} },
      true,
    );
    store().bindOwner('user_a');
  };

  beforeEach(() => {
    store().bindOwner('user_a');
    store().openDraft(on('mascoma'));
    store().setDraft(told('mascoma'));
    store().setPhotoFiles([photo]);
  });

  it('starting one on another lake sets the first aside, and it comes back photos and all', () => {
    store().openDraft(on('morey'));
    expect(store()).toMatchObject({ draft: on('morey'), photoFiles: [] });
    store().setDraft(told('morey'));
    store().openDraft(on('mascoma'));
    expect(store().draft).toMatchObject({ note: 'mascoma', photoCount: 1 });
    expect(store()).toMatchObject({ photoFiles: [photo], restored: false });
    store().openDraft(on('morey'));
    expect(store().draft?.note).toBe('morey');
  });

  it('both come back after a reload, saying their photos didn’t', () => {
    store().openDraft(on('morey'));
    store().setDraft(told('morey'));
    reload();
    expect(store()).toMatchObject({ draft: { note: 'morey' }, restored: true });
    store().openDraft(on('mascoma'));
    expect(store()).toMatchObject({
      draft: { note: 'mascoma', photoCount: 1 },
      restored: true,
      photoFiles: [],
    });
  });

  it('a flow opened and left untouched isn’t kept', () => {
    store().openDraft(on('morey'));
    store().openDraft(on('mascoma'));
    expect(store().aside).toEqual({});
  });

  it('discarding one leaves the other, in storage too', () => {
    store().openDraft(on('morey'));
    store().setDraft(told('morey'));
    store().clearDraft();
    reload();
    expect(store().draft).toBeNull();
    store().openDraft(on('mascoma'));
    expect(store().draft?.note).toBe('mascoma');
    store().clearDraft();
    expect(localStorage.getItem('gli-hazard-draft')).toBeNull();
  });

  it('ends a draft by its id wherever it is, and no other', () => {
    store().openDraft(on('morey'));
    store().setDraft(told('morey'));
    store().endDraft('draft-mascoma');
    expect(store()).toMatchObject({ draft: { note: 'morey' }, aside: {} });
    store().endDraft('someone-else');
    expect(store().draft?.note).toBe('morey');
    store().endDraft('draft-morey');
    expect(store().draft).toBeNull();
  });

  it('one that posts after its author signs out is gone when they’re back, and the rest aren’t', () => {
    store().openDraft(on('morey'));
    store().setDraft(told('morey'));
    // Morey's is still sending, Mascoma's set aside.
    store().bindOwner(null);
    expect(store()).toMatchObject({ draft: null, aside: {} });
    store().endDraft('draft-morey');
    // Ending it brought nothing into the signed-out page.
    expect(store()).toMatchObject({ draft: null, aside: {} });
    store().bindOwner('user_a');
    expect(store().draft).toBeNull();
    store().openDraft(on('mascoma'));
    expect(store().draft?.note).toBe('mascoma');
    // And the last of them takes the record with it.
    store().bindOwner(null);
    store().endDraft('draft-mascoma');
    expect(localStorage.getItem('gli-hazard-draft')).toBeNull();
    store().endDraft('draft-mascoma');
  });

  it('one set aside that posts after its author signs out leaves the open one', () => {
    store().openDraft(on('morey'));
    store().setDraft(told('morey'));
    store().bindOwner(null);
    store().endDraft('draft-mascoma');
    store().clearDraft();
    store().bindOwner('user_a');
    expect(store()).toMatchObject({ draft: { note: 'morey' }, aside: {} });
  });

  it('another account sees neither, and neither outlives it', () => {
    store().openDraft(on('morey'));
    store().bindOwner('user_b');
    expect(store()).toMatchObject({ draft: null, aside: {} });
    expect(localStorage.getItem('gli-hazard-draft')).toBeNull();
  });
});
