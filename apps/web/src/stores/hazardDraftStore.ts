import {
  type HazardDraft as HazardShapeDraft,
  type HazardType,
  type LatLng,
  type SeenAnswer,
  type ShoreBandRefusal,
  shoreBandDraft,
} from '@skating/core';
import { create } from 'zustand';
import { localStore, readJson, removeKey, writeJson } from './storage';

/**
 * The hazard flow's draft (§2.1) — what you saw → where (spot, line, area, shore) → size, photos
 * and note → confirm the nearby one (boards 3.1–3.8).
 *
 * Words and geometry persist to **owner-bound** localStorage so the draft survives a tab switch, a
 * reload, and the stack inside a report (board 5.10.1). Photos are `File` handles and cannot survive
 * a reload — they stay in memory, and the flow says so if a restore comes back wordy but photoless.
 *
 * Owner-binding follows `sheetStore`'s rule: a draft belongs to the account that wrote it, and a
 * different account on a shared browser must never see it restore. A draft also belongs to **one
 * lake**: opening the flow on another lake starts a new one rather than carrying a shape drawn on
 * Mascoma onto a pond in Maine, and the one on Mascoma is set aside until the flow opens there again.
 *
 * The geometry is `@skating/core`'s hazard draft, untouched — the same state machine mobile and the
 * old form use, so "what counts as a postable hazard" has one definition (`draftToShape`).
 */

/**
 * The flow is one screen that fills in as it goes (the boards' order): `what` until a type is
 * picked, `where` until something is placed, then `details`. `confirm` is the nearby-hazard nudge
 * (3.8), raised at Post when an open hazard of the same family already sits here.
 */
export type HazardFlowStep = 'what' | 'where' | 'details' | 'confirm';

/** How the skater is drawing it — the four "Draw it as" chips (3.2–3.6). */
export type HazardDrawKind = 'spot' | 'line' | 'area' | 'shore';

/**
 * The shore-following pick (3.6): up to two clicks near the shore, the band's half-width, and which
 * way round the lake ("Long way around" ↔ "Shortest distance"). The derived band itself lands in
 * `shape` as an ordinary polygon — snapping is an input convenience, not a stored relationship.
 */
export interface ShorePick {
  taps: LatLng[];
  halfWidthMeters: number;
  theOtherWay: boolean;
  /** Why the last derive was refused (an off-shore tap, two shorelines …), if it was. */
  refusal: ShoreBandRefusal | null;
  /** Meters of shoreline the band follows, once derived. */
  arcLengthMeters: number | null;
}

export interface HazardDraft {
  /**
   * This draft, as distinct from the next one on the same lake: stamped when the flow starts one
   * (`startDraft`). A Post that lands late clears only the draft it filed, never a newer draft that
   * has since taken the slot. Absent on a draft stored before it existed.
   */
  draftId?: string;
  /**
   * When it was begun: a draft posted long after was seen then, unless its author says otherwise. Absent
   * on one stored before it existed.
   */
  startedAt?: number;
  /** When they saw it, once they've said (a hazard of its own; one in a report goes by the report). */
  seen?: SeenAnswer;
  step: HazardFlowStep;
  /** The lake the draft was drawn on. A draft for another lake doesn't restore here. */
  waterBodyId: string | null;
  hazardType: HazardType | null;
  /**
   * The kind it was last drawn as, kept while another's being picked: a size that's that kind's own is
   * nobody's answer. Absent on a draft stored before it existed.
   */
  drawnAs?: HazardType;
  drawKind: HazardDrawKind | null;
  /** For a crossing marked when a ridge was just posted: that ridge. */
  crossesHazardId?: string;
  /** Core's draft geometry (`point_radius` · `line` · `polygon`), sizes included. */
  shape: HazardShapeDraft | null;
  /**
   * The corners of an area not closed yet: nothing to drag, and the drawing carries on from them. Not
   * set on what another way of drawing left behind, whose points were never an area's corners.
   */
  ringOpen?: boolean;
  /** Set only while `drawKind` is `shore`. */
  shore: ShorePick | null;
  /**
   * A stretch of shore that was drawn, and left behind when the kind became one that isn't drawn along the
   * shore: there again for a kind that is.
   */
  stretch?: { shape: HazardShapeDraft; shore: ShorePick };
  /** True while the map is the input (a sub-mode; left by a click, never by Esc). */
  placing: boolean;
  note: string;
  /**
   * How many photos were attached when the draft was last written. The files themselves never
   * persist; the count is what lets a restored draft say how many didn't come back.
   */
  photoCount: number;
  /** The open hazard the nudge offered (3.8), while it's on screen. */
  nearbyHazardId: string | null;
  /**
   * The nearby hazard this skater said was a *different* one. Rides along to `hazards.create` so
   * auto-merge can't overrule a person who was looking at it (D80).
   */
  dismissedDuplicateOf: string | null;
  /** True when the flow is stacked inside the report sheet (board 5.10.1). */
  stackedInReport: boolean;
}

export const EMPTY_HAZARD_DRAFT: HazardDraft = {
  step: 'what',
  waterBodyId: null,
  hazardType: null,
  drawKind: null,
  shape: null,
  shore: null,
  placing: false,
  note: '',
  photoCount: 0,
  nearbyHazardId: null,
  dismissedDuplicateOf: null,
  stackedInReport: false,
};

const DRAFT_KEY = 'gli-hazard-draft';

interface PersistedHazardDraft {
  owner: string;
  /** The draft that was open; `null` once it ended while others were still set aside. */
  draft: HazardDraft | null;
  /** The other lakes' drafts, set aside. Absent on a record stored before each lake kept its own. */
  aside?: HazardDraft[];
}

/** Another lake's draft, with what the store holds beside an open one. */
interface DraftSetAside {
  draft: HazardDraft;
  restored: boolean;
  photoFiles: File[];
}

/** Is there anything in it to lose? A flow opened and left untouched isn't worth keeping. */
function hasAnswers(draft: HazardDraft): boolean {
  return (
    draft.hazardType !== null ||
    draft.shape !== null ||
    draft.note.trim() !== '' ||
    draft.photoCount > 0
  );
}

interface HazardDraftState {
  /** The Clerk userId the draft belongs to; `null` until bound (page load, signed out). */
  owner: string | null;
  /**
   * True once the skater layout has bound an owner (`useHazardDraftOwnerBinding`), signed out
   * included. The flow opens only after it, so it never opens — or restores — on a guess.
   */
  bound: boolean;
  /** `null` means no draft exists. */
  draft: HazardDraft | null;
  /**
   * True when `draft` came back from storage rather than being opened in this page's life — the
   * flow tells the skater their photos didn't come with it. Ends with the draft.
   */
  restored: boolean;
  /** In-memory only — a reload keeps the words, never the files. */
  photoFiles: File[];
  /** Half-told hazards on other lakes, by lake. */
  aside: Readonly<Record<string, DraftSetAside>>;
  /**
   * Binds the draft to the signed-in account. A stored draft belonging to someone else is
   * discarded, storage included.
   */
  bindOwner: (owner: string | null) => void;
  /**
   * Opens the flow on `fresh`'s lake: the draft already there, else `fresh`. Whatever was open on
   * another lake is set aside, photos and all.
   */
  openDraft: (fresh: HazardDraft & { waterBodyId: string }) => void;
  /** Opens (or replaces) the flow's draft and persists it for the bound owner. */
  setDraft: (draft: HazardDraft) => void;
  /** Merges a partial update into the open draft. No-op when no draft is open. */
  updateDraft: (patch: Partial<HazardDraft>) => void;
  setPhotoFiles: (files: File[]) => void;
  /** Ends the flow: its draft leaves memory and storage, photos too. Other lakes keep theirs. */
  clearDraft: () => void;
  /** Ends one draft by its id, open or set aside: what was filed must never come back. */
  endDraft: (draftId: string) => void;
}

/**
 * A restored draft is never mid-placement: the map it was listening to is gone, and coming back to a
 * map that silently eats the next click would be a trap. The nudge is asked again at Post. A stretch of
 * shore kept from when one was drawn past its ends comes back ending where it was marked.
 */
function restore(stored: unknown): HazardDraft | null {
  if (!stored || typeof stored !== 'object') return null;
  const draft: HazardDraft = {
    ...EMPTY_HAZARD_DRAFT,
    ...stored,
    placing: false,
    nearbyHazardId: null,
  };
  if (draft.drawKind === 'shore' && draft.shape?.geometryKind === 'polygon') {
    draft.shape = shoreBandDraft(draft.shape.vertices);
  }
  return draft.step === 'confirm' ? { ...draft, step: 'details' } : draft;
}

/** The stored record, if it's this account's: only the bound owner's drafts come back. */
function ownRecord(
  storage: Storage | undefined,
  owner: string | null,
): PersistedHazardDraft | null {
  if (owner === null) return null;
  const stored = readJson<PersistedHazardDraft>(storage, DRAFT_KEY);
  return stored?.owner === owner ? stored : null;
}

/** Exported for tests: the draft that was open, restored. */
export function readPersistedDraft(
  storage: Storage | undefined,
  owner: string | null,
): HazardDraft | null {
  return restore(ownRecord(storage, owner)?.draft);
}

function readPersistedAside(
  storage: Storage | undefined,
  owner: string | null,
): Record<string, DraftSetAside> {
  const stored = ownRecord(storage, owner)?.aside;
  const aside: Record<string, DraftSetAside> = {};
  for (const each of Array.isArray(stored) ? stored : []) {
    const draft = restore(each);
    if (draft?.waterBodyId) aside[draft.waterBodyId] = { draft, restored: true, photoFiles: [] };
  }
  return aside;
}

export const useHazardDraftStore = create<HazardDraftState>()((set, get) => {
  /**
   * Takes one draft out of the stored record while no one is signed in. A Post still sending when its
   * author signed out has filed that draft, so it must not be there when they're back; the ones they
   * set aside stay, and none of it comes into memory.
   */
  const dropStored = (draftId: string) => {
    const stored = readJson<PersistedHazardDraft>(localStore(), DRAFT_KEY);
    if (!stored) return;
    const draft = stored.draft?.draftId === draftId ? null : (stored.draft ?? null);
    const aside = (Array.isArray(stored.aside) ? stored.aside : []).filter(
      (each) => each?.draftId !== draftId,
    );
    if (draft === null && aside.length === 0) removeKey(localStore(), DRAFT_KEY);
    else {
      writeJson(localStore(), DRAFT_KEY, {
        owner: stored.owner,
        draft,
        ...(aside.length > 0 ? { aside } : {}),
      });
    }
  };
  /** Writes what's in memory for the bound owner; nothing left to keep takes the record with it. */
  const persist = () => {
    const { owner, draft, aside } = get();
    // Signed out, memory holds nobody's drafts and the record is the last account's, waiting for them:
    // nothing in memory says anything about it.
    if (owner === null) return;
    const others = Object.values(aside).map((each) => each.draft);
    if (draft === null && others.length === 0) {
      removeKey(localStore(), DRAFT_KEY);
      return;
    }
    const record: PersistedHazardDraft = {
      owner,
      draft,
      ...(others.length > 0 ? { aside: others } : {}),
    };
    writeJson(localStore(), DRAFT_KEY, record);
  };
  return {
    owner: null,
    bound: false,
    draft: null,
    restored: false,
    photoFiles: [],
    aside: {},
    bindOwner: (owner) => {
      if (!get().bound) set({ bound: true });
      if (owner === get().owner) return;
      const restored = readPersistedDraft(localStore(), owner);
      if (owner !== null) {
        // Someone else's stored drafts must not outlive the account switch.
        const stored = readJson<PersistedHazardDraft>(localStore(), DRAFT_KEY);
        if (stored && stored.owner !== owner) removeKey(localStore(), DRAFT_KEY);
      }
      set({
        owner,
        draft: restored,
        restored: restored !== null,
        photoFiles: [],
        aside: readPersistedAside(localStore(), owner),
      });
    },
    openDraft: (fresh) => {
      const { draft, restored, photoFiles, aside } = get();
      if (draft?.waterBodyId === fresh.waterBodyId) return;
      const others: Record<string, DraftSetAside> = { ...aside };
      const back = others[fresh.waterBodyId];
      delete others[fresh.waterBodyId];
      if (draft?.waterBodyId && hasAnswers(draft)) {
        others[draft.waterBodyId] = { draft, restored, photoFiles };
      }
      set({
        draft: back?.draft ?? fresh,
        restored: back?.restored ?? false,
        photoFiles: back?.photoFiles ?? [],
        aside: others,
      });
      persist();
    },
    setDraft: (draft) => {
      set({ draft });
      persist();
    },
    updateDraft: (patch) => {
      const current = get().draft;
      if (current === null) return;
      get().setDraft({ ...current, ...patch });
    },
    setPhotoFiles: (photoFiles) => {
      set({ photoFiles });
      get().updateDraft({ photoCount: photoFiles.length });
    },
    clearDraft: () => {
      set({ draft: null, restored: false, photoFiles: [] });
      persist();
    },
    endDraft: (draftId) => {
      if (get().owner === null) dropStored(draftId);
      if (get().draft?.draftId === draftId) {
        get().clearDraft();
        return;
      }
      const kept = Object.entries(get().aside).filter(([, each]) => each.draft.draftId !== draftId);
      set({ aside: Object.fromEntries(kept) });
      persist();
    },
  };
});
