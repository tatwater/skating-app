import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  ACCIDENT_QUESTIONS,
  applyDraftMapClick,
  CAPTURE_OFFLINE_WORDS,
  type CapturedHazardOutcome,
  CONFIRMATION_OFFLINE_WORDS,
  CONFIRMATION_RETRYING_WORDS,
  capturedHazardOutcome,
  classifyFlushError,
  createQueuedConfirmation,
  createQueuedHazard,
  type DraftPhoto,
  DUPLICATE_NUDGE_CONFIRM,
  DUPLICATE_NUDGE_DISTINCT,
  deriveShoreBand,
  draftPlacementCount,
  draftToShape,
  duplicateNudge,
  findDuplicateCandidate,
  HAZARD_BUFFER_STEPS_M,
  HAZARD_OFF_WATER_WORDS,
  HAZARD_TYPE_LABELS,
  HAZARD_TYPE_PRESETS,
  HAZARD_TYPES,
  type HazardDraft,
  type HazardShape,
  type HazardType,
  hazardOnWater,
  isPassageMarker,
  type LatLng,
  offersShoreBand,
  photosNearPoint,
  pointDraftForType,
  polygonBBox,
  relativeWhen,
  resizeDraft,
  SHORE_BAND_DEFAULT_HALF_WIDTH_M,
  shoreBandDraft,
  shoreBandRefusalText,
  stepSize,
  switchDraftKind,
  unbroken,
  undoDraftPlacement,
} from '@skating/core';
import { useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { randomUUID } from 'expo-crypto';
import * as Location from 'expo-location';
import { usePathname, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Image, Modal, Pressable } from 'react-native';
import { Button, H4, Paragraph, ScrollView, Text, useTheme, XStack, YStack } from 'tamagui';
import {
  type AccidentAsk,
  draftForAsk,
  takeAccidentAsk,
  useAccidentAsk,
} from '../lib/accidentDraw';
import { keepDrawnSpot } from '../lib/accidentPinActions';
import { cachedBodyPolygon } from '../lib/bodyCache';
import { deleteDraftPhotoFiles, persistDraftPhoto } from '../lib/draftPhotos';
import { deleteHazardItem, getHazardItem, saveHazardItem } from '../lib/draftStore';
import { queueAfterServerFailure, sendCapturedHazard } from '../lib/flushService';
import { takeHazardPrefill } from '../lib/hazardPrefill';
import { useSheet } from '../lib/sheetStore';
import {
  draftForWhere,
  focusForWhere,
  offTheLake,
  onTheLake,
  takeWhereAsk,
  useWhereAsk,
  type WhereAsk,
  whereToKeep,
} from '../lib/whereDraw';
import { useIsLeaving } from './LeavingNotice';
import { useMapSelection } from './MapSelectionContext';
import { pickPhotos, processPhoto } from './photoPipeline';
import { useToast } from './Toast';
import { WhereMarkBar } from './WhereMarkBar';

/**
 * On-ice hazard capture (Phase 09a, D51 §Mobile) — the FAB, the type sheet, and the adjust bar.
 *
 * Designed against one governing constraint: **cold hands, gloves, bright sun, one hand, possibly
 * moving, no signal, phone in a pocket.** Two rules fall out and drive every decision here:
 *
 * 1. **No required typing anywhere in the flow.** There is no note field on this path at all.
 * 2. **The hazard is committable after two taps** — FAB, then the type. Picking the type drops the
 *    pin at the skater's GPS with that type's own default radius, and it is immediately valid and
 *    postable. Everything after that (resize, move, trace a line) is optional, because a
 *    mitten-fumble that hits Done early must still produce a useful pin.
 *
 * That second rule is why even a pressure ridge starts as a circle here (`pointDraftForType`) rather
 * than the polyline it starts as on web: one GPS fix is one vertex, and a one-vertex line isn't
 * storable. Tracing is an *upgrade* you opt into, not a precondition for being useful.
 *
 * The type sheet closes as soon as a type is picked, collapsing to a compact bar — you have to be
 * able to see the ice and the pin. Nothing here is a blocking modal once the pin exists, because the
 * skater may be moving.
 */

/** Steppers, not a slider. Sliders are miserable with gloves on. */
export function HazardCapture() {
  const router = useRouter();
  // A pending deletion closes hazard authoring (D62 amendment). Checked before anything else so the
  // button never appears — being handed a draw tool and refused at submit is the failure this avoids.
  const leaving = useIsLeaving();
  const confirmHazard = useMutation(api.hazardConfirmations.confirm);
  const showToast = useToast();
  const deletePhoto = useMutation(api.photos.remove);
  const removeBlob = useMutation(api.photos.removeBlob);
  const {
    onIceWaterBodyId,
    highlightWaterBodyId,
    hazardDraft,
    setHazardDraft,
    hazardDraftType,
    setHazardDraftType,
    setHazardOutline,
    hazardDropMode,
    setHazardDropMode,
    hazardCaptureNonce,
    hazardShoreTaps,
    setHazardShoreTaps,
    focus,
    setFocus,
  } = useMapSelection();

  const [picking, setPicking] = useState(false);
  /**
   * Opened from the report sheet's *mark one here* (A10 §6.1). Two things differ from the FAB:
   * the pin is placed by a map tap unless the skater is on that very ice (a GPS fix from the couch
   * would drop the pin on the couch), and Done returns to the sheet, whose state waited in its
   * store. The FAB's own rule — on the ice you are standing on, and nowhere else — is untouched:
   * this is the sheet vouching for the lake, the way the drawer's report button always did.
   */
  const fromSheet = useRef(false);
  /** A photo that is the hazard (A10-7): its location becomes the pin once a type is chosen. */
  const prefillCoord = useRef<LatLng | null>(null);
  /** The open sheet's photos already attached here — the prefill's, and each suggestion taken. */
  const [suggestedAdded, setSuggestedAdded] = useState<string[]>([]);
  // The prefill rides the nonce: taken on the ask it came with (`hazardPrefill`, a module note —
  // the sheet is on the Report tab, off this provider), never re-read on a re-render.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the nonce is the trigger; `marking` is read as it stands.
  useEffect(() => {
    if (hazardCaptureNonce === 0) return;
    // One left up by the phone's own Back: they've gone on to something else.
    if (marking !== null) reset();
    fromSheet.current = true;
    const prefill = takeHazardPrefill();
    if (prefill) {
      prefillCoord.current = prefill.coord ?? null;
      if (prefill.photos.length > 0) setPhotos((p) => [...p, ...prefill.photos]);
      if (prefill.sourceIds.length > 0) setSuggestedAdded((s) => [...s, ...prefill.sourceIds]);
    }
    setPicking(true);
  }, [hazardCaptureNonce]);
  const [showAllTypes, setShowAllTypes] = useState(false);
  const [saving, setSaving] = useState(false);
  const [locating, setLocating] = useState(false);
  const [addingPhotos, setAddingPhotos] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  /**
   * The pin the nudge is offering, and the one the skater has already ruled out (D80, layer 1).
   * The second survives the submit it unblocks: it goes to the server with the pin, on record that a
   * person who was standing on the ice looked at the other and said theirs was different.
   */
  const [nudge, setNudge] = useState<{ hazardId: string; type: HazardType; at: number } | null>(
    null,
  );
  const [dismissedDuplicateOf, setDismissedDuplicateOf] = useState<string | null>(null);
  /**
   * The lake the pin belongs to, **captured the instant a type is chosen** rather than read live at
   * Done time. `targetBodyId` below is derived from map state that changes underfoot — navigating back
   * to `/` clears the highlight and `onIceWaterBodyId` can go null — so reading it at submit let Done
   * silently bail (no lake ⇒ `post()` returns, having looked like it did nothing). Freezing it here is
   * what makes "Done always means Done" true: the pin can't lose the lake it was dropped on.
   */
  const [capturedBodyId, setCapturedBodyId] = useState<string | null>(null);
  /**
   * Photos, held as offline draft photos from the moment they're picked.
   *
   * They're copied straight into persistent storage rather than staged in memory or left in the
   * picker cache, because on the ice the offline path is the *likely* one — and a hazard that queues
   * for hours must not have its images evicted by the OS before it sends. It also means one shape
   * feeds both paths: upload these uris now, or hand the same records to the queue.
   */
  /**
   * Snap-to-shoreline state (A05b), held here rather than on the draft: Decision 3 stores a snapped
   * band as an **ordinary polygon**, so the band half-width is an input to deriving that ring, not a
   * property of it. Putting it on the draft would give one shape two widths that could disagree.
   */
  const [shoreHalfWidth, setShoreHalfWidth] = useState(SHORE_BAND_DEFAULT_HALF_WIDTH_M);
  const [shoreOtherWay, setShoreOtherWay] = useState(false);
  const [shoreError, setShoreError] = useState<string | null>(null);
  const [shoreArcLength, setShoreArcLength] = useState<number | null>(null);
  const [photos, setPhotos] = useState<DraftPhoto[]>([]);
  /**
   * The live photo list, mirrored into a ref so `post()` hands the queue the files as they stand,
   * not a stale closure's list (the queue's flush uploads them, B07).
   */
  const photosRef = useRef<DraftPhoto[]>([]);
  photosRef.current = photos;
  // Latest draft, for the async GPS handler below to read without a stale closure — the context's
  // `setHazardDraft` takes a value, not an updater, so we can't check "is it still unplaced?" inside it.
  const hazardDraftRef = useRef(hazardDraft);
  hazardDraftRef.current = hazardDraft;

  // Flag against the lake the skater is standing on; fall back to whichever lake they have open, so
  // the affordance still works when browsing from the couch.
  const targetBodyId = onIceWaterBodyId ?? highlightWaterBodyId;
  /**
   * The body's live hazards, for the draw-time nudge. The same query the map and the on-ice banner are
   * already subscribed to, so this adds no traffic and — the part that matters here — it is served
   * from the client's cache with no signal, which is exactly when duplicates get filed.
   */
  const liveHazards = useQuery(
    api.hazards.listForBody,
    targetBodyId ? { waterBodyId: targetBodyId as Id<'waterBodies'> } : 'skip',
  );

  /**
   * The open sheet's photos near this pin (A10-7, hazard → photo): a hazard with a location already
   * knows which of the day's photos are of it. Offered, never attached on their own; a tap copies
   * the file into the hazard's own storage like a picked one.
   */
  const pinCoord =
    hazardDraft?.geometryKind === 'point_radius' && hazardDraft.coord ? hazardDraft.coord : null;
  const openSheet = useSheet();
  const theme = useTheme();
  const primaryColor = theme.primary?.val ?? '#1fc9ec';
  const nearby = useMemo(() => {
    if (!openSheet || !pinCoord) return [];
    const all = [...openSheet.reports.flatMap((r) => r.photos), ...(openSheet.photos ?? [])];
    return photosNearPoint(all, pinCoord).filter((p) => !suggestedAdded.includes(p.id));
  }, [openSheet, pinCoord, suggestedAdded]);
  async function addSuggested(photo: DraftPhoto) {
    setSuggestedAdded((s) => [...s, photo.id]);
    const id = randomUUID();
    try {
      const [fullUri, thumbUri] = await Promise.all([
        persistDraftPhoto(photo.fullUri, `hazard-${id}-full.jpg`),
        persistDraftPhoto(photo.thumbUri, `hazard-${id}-thumb.jpg`),
      ]);
      setPhotos((p) => [...p, { id, fullUri, thumbUri, placeOnMap: false }]);
    } catch {
      // The copy failed: the photo is still on offer, and the sheet's own file is untouched.
      setSuggestedAdded((s) => s.filter((x) => x !== photo.id));
      setError("Couldn't attach that photo — try picking it instead.");
    }
  }

  /** Clear the draft state without touching photo files — the queue path keeps the files it owns. */
  function resetDraftState() {
    setPhotos([]);
    setCapturedBodyId(null);
    setHazardShoreTaps(null);
    setShoreError(null);
    setShoreArcLength(null);
    setShoreOtherWay(false);
    setShoreHalfWidth(SHORE_BAND_DEFAULT_HALF_WIDTH_M);
    setHazardDraft(null);
    setHazardDraftType(null);
    setHazardDropMode(false);
    setPicking(false);
    setShowAllTypes(false);
    setLocating(false);
    setError(null);
    // **The nudge state goes with the draft, and forgetting this is a real bug rather than untidiness.**
    // A dismissal is a statement about *this* pin and *that* one; carrying it into the next capture
    // would skip the duplicate check entirely for an unrelated hazard and then send a stale exclusion
    // to the server, suppressing a merge nobody declined. The whole session runs on one mounted
    // component, so nothing else clears it.
    setNudge(null);
    setDismissedDuplicateOf(null);
    // The photo → hazard prefill (A10-7) is the same kind of leak: a capture canceled before its
    // type was chosen never consumed the coordinate, and the next capture — the FAB, on another
    // lake — would drop its pin at the canceled photo. It and the attached-photo ids end here.
    prefillCoord.current = null;
    setSuggestedAdded([]);
    setAccident(null);
    setMarking(null);
  }

  /**
   * **The accident section's spot** (D503): the same draw, asked for by the report sheet, which holds
   * the type and gets the shape back. No type picker, no fix (they are home, or on shore, or should be
   * off that ice), no photos and no nudge; *Done* files nothing, since the section has its own button
   * for that. The ask names its lake, so this works before the lake loads, or with no signal.
   */
  const asked = useAccidentAsk();
  const [accident, setAccident] = useState<AccidentAsk | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the ask is the trigger; `reset` is a new function every render.
  useEffect(() => {
    if (asked === null) return;
    const ask = takeAccidentAsk();
    if (ask === null) return;
    reset();
    const draft = draftForAsk(ask);
    setAccident(ask);
    setCapturedBodyId(ask.waterBodyId ?? null);
    setHazardDraftType(ask.type);
    setHazardDraft(draft);
    setHazardDropMode(ask.shape === undefined);
    fromSheet.current = true;
  }, [asked]);

  /**
   * **Where something was**, for a question of the report sheet's (`whereDraw`). The same draw again, and only
   * ever a spot: the map listens the whole time, so each tap moves it, and *Done* hands the place back.
   */
  const askedWhere = useWhereAsk();
  const [marking, setMarking] = useState<WhereAsk | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the ask is the trigger; `reset` is a new function every render.
  useEffect(() => {
    if (askedWhere === null) return;
    const ask = takeWhereAsk();
    if (ask === null) return;
    reset();
    setMarking(ask);
    setCapturedBodyId(ask.waterBodyId ?? null);
    setHazardDraftType(ask.type ?? null);
    setHazardDraft(draftForWhere(ask));
  }, [askedWhere]);
  useEffect(() => {
    if (marking !== null && !hazardDropMode) setHazardDropMode(true);
  }, [marking, hazardDropMode, setHazardDropMode]);
  // A tap off the lake says so, and the spot stays where it was. One that just missed it is on its shore.
  const lastMark = useRef<HazardDraft | null>(null);
  useEffect(() => {
    if (marking === null || hazardDraft === null) {
      lastMark.current = null;
      return;
    }
    if (offTheLake(marking, hazardDraft)) {
      showToast(HAZARD_OFF_WATER_WORDS);
      setHazardDraft(lastMark.current ?? draftForWhere(marking));
      return;
    }
    const settled = onTheLake(marking, hazardDraft);
    if (settled !== hazardDraft) setHazardDraft(settled);
    lastMark.current = settled;
  }, [marking, hazardDraft, setHazardDraft, showToast]);
  // To the landmark or the bay they picked. The lake's own page frames all of it as it opens, over this; any
  // other page is somewhere they've gone since, and its own to frame.
  const pathname = usePathname();
  const onItsPage =
    pathname === (marking?.waterBodyId === undefined ? '/' : `/water/${marking.waterBodyId}`);
  const markFocus = useMemo(
    () => (marking === null || !onItsPage ? null : focusForWhere(marking)),
    [marking, onItsPage],
  );
  useEffect(() => {
    if (markFocus !== null && focus !== markFocus) setFocus(markFocus);
  }, [markFocus, focus, setFocus]);

  // The lake, from the phone's own copy, while nothing else has framed the map. Online the lake page
  // does it too, and to the same place.
  useEffect(() => {
    const bodyId = accident?.waterBodyId ?? marking?.waterBodyId;
    if (bodyId === undefined || focus !== null || markFocus !== null) return;
    const polygon = cachedBodyPolygon(bodyId);
    if (!polygon) return;
    const bounds = polygonBBox(polygon);
    setFocus({
      lat: (bounds.minLat + bounds.maxLat) / 2,
      lng: (bounds.minLng + bounds.maxLng) / 2,
      bounds,
    });
  }, [accident, marking, markFocus, focus, setFocus]);
  // The sheet was closed, or the section taken off, while the map was up: nothing wants the spot.
  const wanted =
    (accident === null ||
      openSheet?.reports.some(
        (r) => r.id === accident.reportId && r.sheet.scalars.accident !== undefined,
      ) === true) &&
    (marking === null || openSheet?.reports.some((r) => r.id === marking.reportId) === true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `reset` is a new function every render.
  useEffect(() => {
    if (!wanted) reset();
  }, [wanted]);

  /**
   * What's drawn, on its lake (D508): brought to the shore when it only reaches the water, `null` when
   * none of it does, with the reason said and the map listening for a better spot. A lake whose
   * outline isn't on the phone yet is the server's to answer for.
   */
  function shapeOnLake(): HazardShape | null {
    const shape = hazardDraft ? draftToShape(hazardDraft) : null;
    const outline = capturedBodyId ? cachedBodyPolygon(capturedBodyId) : null;
    if (!shape || !outline) return shape;
    const held = hazardOnWater(shape, outline);
    if (held === null) {
      setError(HAZARD_OFF_WATER_WORDS);
      setHazardDropMode(true);
    }
    return held;
  }

  /** The map previews it on the same outline, read again at each placement: the lake can load late. */
  // biome-ignore lint/correctness/useExhaustiveDependencies: a placement is the trigger.
  useEffect(() => {
    setHazardOutline(capturedBodyId ? cachedBodyPolygon(capturedBodyId) : null);
  }, [capturedBodyId, hazardDropMode, setHazardOutline]);

  /** A new spot answers the refusal of the last one. */
  // biome-ignore lint/correctness/useExhaustiveDependencies: the draft is the trigger.
  useEffect(() => {
    setError((was) => (was === HAZARD_OFF_WATER_WORDS ? null : was));
  }, [hazardDraft]);

  function keepSpot() {
    const shape = shapeOnLake();
    if (!accident || !shape) return;
    keepDrawnSpot(accident.reportId, shape);
    resetDraftState();
    returnToSheet();
  }

  function keepMark() {
    const where = marking && whereToKeep(marking, hazardDraft);
    if (!where) return;
    marking?.keep(where);
    resetDraftState();
    router.navigate('/report');
  }

  /** *Cancel* goes back to the sheet that asked, with the spot as it was. */
  function cancel() {
    const back = accident !== null || marking !== null;
    reset();
    if (back) router.navigate('/report');
  }

  /** Back to the sheet that asked for this pin (the bundle prompt will offer it, D55). */
  function returnToSheet() {
    if (!fromSheet.current) return;
    fromSheet.current = false;
    router.navigate('/report');
  }

  /**
   * Full reset for an *abandoned* capture (Cancel, or the type sheet's `onRequestClose`): free the
   * persisted photo files too. Without this, photos picked then canceled leak their full+thumb copies
   * into app storage forever — `removePhoto` frees a single removal, but bailing out skipped the rest.
   */
  function reset() {
    deleteDraftPhotoFiles(photosRef.current.flatMap((p) => [p.fullUri, p.thumbUri]));
    resetDraftState();
    fromSheet.current = false;
  }

  /**
   * Authoring closes while a deletion is pending (D62 amendment), and the render below returns `null`
   * for it — but **returning `null` is not unmounting**, so every `useState` above survives, and a
   * pending deletion can be canceled, which makes this a round trip rather than an exit.
   *
   * The nudge state is what must not survive it. A dismissal that outlived the read-only window would
   * be inherited by the next capture, which would then skip duplicate detection entirely and send an
   * unrelated exclusion to the server — the same leak as carrying one across a completed post, reached
   * by a door that never runs `resetDraftState`.
   *
   * Only the nudge state is cleared here, deliberately. Freeing the draft and its photo files on a
   * pending deletion is arguably right too, but that is a D62 behavior question rather than this
   * phase's, and guessing at it in a hazard-identity change is how unrelated things break.
   */
  useEffect(() => {
    if (!leaving) return;
    setNudge(null);
    setDismissedDuplicateOf(null);
  }, [leaving]);

  /**
   * Get a fix fast, or `null`. Prefers the last known fix — it returns *instantly* on a cold receiver,
   * and a pin you can nudge beats a spinner you can't dismiss — then falls back to a fresh fix under a
   * hard timeout so the bar never hangs on a receiver that won't lock (tree cover, a true cold start).
   */
  async function acquireCoord(): Promise<{ lat: number; lng: number } | null> {
    try {
      const last = await Location.getLastKnownPositionAsync({ maxAge: 60_000 });
      if (last) return { lat: last.coords.latitude, lng: last.coords.longitude };
    } catch {
      // fall through to a fresh fix
    }
    try {
      const pos = await Promise.race([
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 8000)),
      ]);
      if (pos) return { lat: pos.coords.latitude, lng: pos.coords.longitude };
    } catch {
      // no fix
    }
    return null;
  }

  /**
   * Two taps in hand ⇒ derive the band. Re-runs on width and direction, which is what makes both of
   * those live controls rather than a re-pick — on the ice, "start over" is the expensive option.
   *
   * The polygon comes from the **offline body cache**, not a query: the skater this is for is
   * standing on the lake, and on the lake there is frequently no signal. The cache holds every body
   * whose detail has been opened, which on arrival is the one under their feet.
   */
  useEffect(() => {
    if (!hazardDraftType || !hazardShoreTaps || hazardShoreTaps.length < 2 || !capturedBodyId) {
      return;
    }
    const polygon = cachedBodyPolygon(capturedBodyId);
    if (!polygon) {
      setShoreError('This lake’s outline isn’t on the phone yet. Trace it as a line instead.');
      setShoreArcLength(null);
      return;
    }
    const [a, b] = hazardShoreTaps as [{ lat: number; lng: number }, { lat: number; lng: number }];
    const result = deriveShoreBand(polygon, a, b, {
      halfWidthMeters: shoreHalfWidth,
      theOtherWay: shoreOtherWay,
    });
    if (!result.ok) {
      setShoreError(shoreBandRefusalText(result.reason));
      setShoreArcLength(null);
      return;
    }
    setShoreError(null);
    setShoreArcLength(result.band.arcLengthMeters);
    setHazardDraft(shoreBandDraft(result.band.vertices));
  }, [
    hazardDraftType,
    hazardShoreTaps,
    capturedBodyId,
    shoreHalfWidth,
    shoreOtherWay,
    setHazardDraft,
  ]);

  async function chooseType(type: HazardType) {
    // Freeze the lake now, while we still have it — see `capturedBodyId`.
    setCapturedBodyId(targetBodyId);
    setHazardDraftType(type);
    setPicking(false);
    setError(null);
    // A type change abandons a snap: the band was derived for the old type, and the new one may not
    // offer snapping at all. Keeping the ring would leave a ridge shaped exactly like a shoreline.
    setHazardShoreTaps(null);
    setShoreError(null);
    setShoreArcLength(null);
    // It abandons a nudge dismissal for the same reason: matching is per **type family**, so the pin
    // the skater ruled out may not even be a candidate for what they are now drawing. Re-asking is one
    // tap; carrying a stale exclusion across a retype is a silent no.
    setNudge(null);
    setDismissedDuplicateOf(null);
    // Show the pin's adjust bar *immediately*, armed for a map tap, so tap 2 is never a dead tap while
    // a cold GPS receiver spins up: the sheet has closed and without this the screen would show only
    // the reappeared FAB, reading as "nothing happened" — and a gloved re-tap restarts the whole flow.
    const draft = pointDraftForType(type);
    // A photo's location places the pin outright (A10-7): the skater is still free to move it.
    const placed = prefillCoord.current;
    prefillCoord.current = null;
    if (placed && draft.geometryKind === 'point_radius') {
      setHazardDraft({ ...draft, coord: placed });
      setHazardDropMode(false);
      return;
    }
    setHazardDraft(draft);
    setHazardDropMode(true);
    if (fromSheet.current && onIceWaterBodyId !== targetBodyId) {
      // Not standing on it: the map tap is the placement, and a fix would be the wrong place.
      setError('Tap the map where the hazard is.');
      return;
    }
    setLocating(true);
    try {
      const coord = await acquireCoord();
      if (coord) {
        // Only place if the draft is still the unplaced one we started — a fix that lands *after* the
        // skater already tapped the map themselves must not yank the pin off where they put it.
        const current = hazardDraftRef.current;
        if (current?.geometryKind === 'point_radius' && current.coord === null) {
          setHazardDraft(applyDraftMapClick(current, coord));
        }
        setHazardDropMode(false);
      } else {
        // Keep the (unplaced) draft in drop mode and ask for a tap instead of failing outright.
        setError('Couldn’t get your location — tap the map where the hazard is.');
      }
    } finally {
      setLocating(false);
    }
  }

  /**
   * Post it — through the queue, so it is on the phone before it is sent (B07).
   *
   * There is deliberately **no "save for later" button**: on the ice, "am I online?" is not a
   * question the skater should have to answer, and a hazard that didn't get filed because someone
   * picked the wrong button is a hazard the next skater doesn't see. So Done always means Done — a
   * dropped connection or a failure inside the server leaves it in the queue to send, and only a
   * real server rejection (a minor trying to post, a removed lake) surfaces as an error worth
   * reading.
   *
   * The key is minted at capture, and travels with the queued item: that's what makes a lost-ack
   * retry return the original pin instead of dropping a second one beside it.
   */
  async function addPhotos() {
    setAddingPhotos(true);
    setError(null);
    try {
      const assets = await pickPhotos();
      const added = await Promise.all(
        assets.map(async (asset) => {
          const processed = await processPhoto(asset);
          const id = randomUUID();
          // Copy the stripped output out of the evictable picker cache immediately.
          const [fullUri, thumbUri] = await Promise.all([
            persistDraftPhoto(processed.fullUri, `hazard-${id}-full.jpg`),
            persistDraftPhoto(processed.thumbUri, `hazard-${id}-thumb.jpg`),
          ]);
          // No `placeOnMap` opt-in here, unlike report photos: the hazard already *has* a location,
          // and a photo's EXIF coord contradicting the footprint the alert measures against would be
          // worse than useless. The coord is dropped rather than carried (D42).
          return { id, fullUri, thumbUri, placeOnMap: false } satisfies DraftPhoto;
        }),
      );
      setPhotos((prev) => [...prev, ...added]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t add that photo.');
    } finally {
      setAddingPhotos(false);
    }
  }

  function removePhoto(id: string) {
    setPhotos((prev) => {
      const gone = prev.find((p) => p.id === id);
      if (gone) deleteDraftPhotoFiles([gone.fullUri, gone.thumbUri]);
      return prev.filter((p) => p.id !== id);
    });
  }

  /**
   * Reclaim what a refused send uploaded (the queue's flush checkpoints each id on its item): a
   * created row (row + both blobs) or, for a partial upload, the bare blobs that never got a row —
   * so nothing is stranded server-side. Best-effort; mirrors `usePhotoDrafts.reclaim`.
   */
  function reclaimUploads(uploaded: readonly DraftPhoto[]) {
    for (const p of uploaded) {
      if (p.photoId) {
        void deletePhoto({ photoId: p.photoId as Id<'photos'> }).catch(() => {});
      } else {
        if (p.fullStorageId)
          void removeBlob({ storageId: p.fullStorageId as Id<'_storage'> }).catch(() => {});
        if (p.thumbStorageId)
          void removeBlob({ storageId: p.thumbStorageId as Id<'_storage'> }).catch(() => {});
      }
    }
  }

  /**
   * `dismissed` is an argument rather than a state read so *"no, this is a different hazard"* files the
   * pin in the same tap that dismisses the nudge — §2.1 promises one tap and no argument, and a second
   * Done press is the argument, just quieter. It also avoids the real bug in the alternative: a
   * `setState` isn't visible to the call that follows it, so re-posting from the handler would re-raise
   * the nudge it just answered. On mobile that matters twice over, since this fires with a cold phone
   * in a glove.
   */
  async function post(dismissed: string | null = dismissedDuplicateOf) {
    if (!hazardDraftType || !capturedBodyId) return;
    const shape = shapeOnLake();
    if (!shape) return;

    // **The nudge** (D80, layer 1), and mobile is where it earns its keep: two skaters, one ridge, no
    // signal, both flagging it. `liveHazards` is `undefined` when the query has never loaded, in which
    // case the nudge simply doesn't fire and the pin is filed — failing open, because a skater on the
    // ice must never be blocked by something we couldn't check.
    const candidate =
      dismissed === null && liveHazards
        ? findDuplicateCandidate(
            {
              type: hazardDraftType,
              geometryKind: shape.geometryKind,
              geometry: shape.geometry,
              ...(shape.radiusMeters !== undefined ? { radiusMeters: shape.radiusMeters } : {}),
              ...(shape.bufferMeters !== undefined ? { bufferMeters: shape.bufferMeters } : {}),
            },
            liveHazards.map((h) => ({
              id: h._id,
              type: h.type,
              geometryKind: h.geometryKind,
              geometry: h.geometry as HazardShape['geometry'],
              ...(h.radiusMeters !== undefined ? { radiusMeters: h.radiusMeters } : {}),
              ...(h.bufferMeters !== undefined ? { bufferMeters: h.bufferMeters } : {}),
              ...(h.clippedFootprint !== undefined
                ? { clippedFootprint: h.clippedFootprint as HazardShape['geometry'] }
                : {}),
              bbox: h.bbox,
              firstReportedAt: h.firstReportedAt,
            })),
          )
        : null;
    if (candidate) {
      setNudge({
        hazardId: candidate.hazard.id,
        type: candidate.hazard.type,
        at: candidate.hazard.firstReportedAt,
      });
      return;
    }

    setSaving(true);
    setError(null);
    // **Saved on the phone before anything is sent** (B07, D3): the hazard goes into the queue
    // first and is sent through the queue's own flush, so closing the app at any point leaves it
    // there to send, and a failure inside the server is tried again on the queue's rule rather than
    // costing the person their pin. The key is minted here, at capture, and travels with the item:
    // a lost-ack retry returns the original pin instead of dropping a second one beside it.
    const item = createQueuedHazard({
      id: randomUUID(),
      idempotencyKey: randomUUID(),
      now: Date.now(),
      type: hazardDraftType,
      shape,
      waterBodyId: capturedBodyId,
      // The persisted photo files: the queue's flush uploads them, checkpointing each id.
      photos: photosRef.current,
      // And the dismissal, which is the decision most likely to be made offline and the one that
      // must not be lost: without it nothing records that the skater already looked at the other one
      // and said it was different.
      ...(dismissed ? { dismissedDuplicateOf: dismissed } : {}),
    });
    try {
      const result = await sendCapturedHazard(item);
      // `null`: a drain had it already, or it waits its turn — either way it is in the queue.
      const outcome: CapturedHazardOutcome =
        result === null
          ? { kind: 'kept', words: CAPTURE_OFFLINE_WORDS }
          : capturedHazardOutcome(result);
      if (outcome.kind === 'refused') {
        // A real rejection (a minor posting, a removed lake) — retrying won't help. The queue's
        // copy goes, with what its flush uploaded; the draft stays up with the reason so the skater
        // can read it and Cancel (which frees the files, still the capture's).
        const parked = getHazardItem(item.id);
        if (parked?.kind === 'hazard') reclaimUploads(parked.photos);
        deleteHazardItem(item.id);
        setError(outcome.message);
        return;
      }
      // Posted or kept, the queue owns the files now: a posted hazard's flush freed them, a kept
      // one sends them. Reset the draft state WITHOUT freeing them.
      resetDraftState();
      if (outcome.kind === 'posted') {
        if (outcome.notice !== undefined) {
          // What a limit left off, in the app's toast (D268).
          showToast(outcome.notice);
        } else {
          // A brief toast, never a blocking modal — the skater may be moving.
          setToast('Hazard posted. Thanks.');
          setTimeout(() => setToast(null), 3000);
        }
      } else {
        // Kept on the phone, and never words that say others can see it (D3).
        setToast(outcome.words);
        setTimeout(() => setToast(null), 5000);
      }
      returnToSheet();
    } finally {
      setSaving(false);
    }
  }

  /**
   * Turn the duplicate into the corroboration it was about to replace. Queues on a transient failure
   * exactly as the drawer's confirm does — this fires with a skater standing on ice, which is the
   * likeliest place in the app to have no signal, and a confirmation dropped there is a confirmation
   * the next person never gets.
   */
  async function confirmExisting(hazardId: string) {
    setSaving(true);
    setError(null);
    const observedAt = Date.now();
    try {
      await confirmHazard({
        hazardId: hazardId as Id<'hazards'>,
        verdict: 'still_there',
        via: 'duplicate_nudge',
        observedAt,
      });
      reset();
      setToast('Confirmed. Thanks — that helps more than a second pin.');
      setTimeout(() => setToast(null), 3000);
    } catch (e) {
      // A failure inside the server is queued and tried again on the queue's rule (B07), as a
      // captured hazard is: the vote is not lost to one internal error.
      const kind = classifyFlushError(e);
      if (kind === 'permanent') {
        setNudge(null);
        setError(
          e instanceof ConvexError
            ? String(e.data)
            : 'Couldn’t confirm that one — file yours instead if you prefer.',
        );
        setSaving(false);
        return;
      }
      const item = createQueuedConfirmation({
        id: randomUUID(),
        now: observedAt,
        hazardId,
        verdict: 'still_there',
        via: 'duplicate_nudge',
        observedAt,
      });
      if (kind === 'server') queueAfterServerFailure(item);
      else saveHazardItem(item);
      reset();
      setToast(kind === 'server' ? CONFIRMATION_RETRYING_WORDS : CONFIRMATION_OFFLINE_WORDS);
      setTimeout(() => setToast(null), 4000);
    } finally {
      setSaving(false);
    }
  }

  const isLine = hazardDraft?.geometryKind === 'line';
  const isArea = hazardDraft?.geometryKind === 'polygon';
  const snapping = hazardShoreTaps !== null;
  /**
   * Two taps in hand, so the ± stepper is on the band's half-width — **including after a refusal**.
   * Narrowing is the way out of the commonest refusal (a band wide enough to close on itself), so a
   * flag that went false on an error would hand that button back to the draft's own size and leave the
   * skater with no way through except starting over. Not gated on `isArea` either: a first refused snap
   * leaves the draft the circle it started as.
   */
  const banding = snapping && hazardShoreTaps.length === 2;
  /** A band actually came back — the only state that can honestly quote a length of shoreline. */
  const snapped = banding && shoreError === null && shoreArcLength !== null;
  const offersShore = hazardDraftType !== null && offersShoreBand(hazardDraftType);
  const placements = hazardDraft ? draftPlacementCount(hazardDraft) : 0;
  // `capturedBodyId` is part of this so Done can never be enabled when `post()` would bail on a
  // missing lake — the button being tappable must guarantee the tap actually files something.
  const postable =
    hazardDraft !== null &&
    draftToShape(hazardDraft) !== null &&
    (capturedBodyId !== null || accident !== null);
  const otherTypes = HAZARD_TYPES.filter(
    (t) => !(HAZARD_TYPE_PRESETS as readonly string[]).includes(t),
  );

  // Nothing here can land while a deletion is pending (D62 amendment), so the FAB, the type picker
  // and the adjust bar all go together — offering the draw tool and refusing the submit is precisely
  // the sequence the read-only rule exists to prevent.
  if (leaving) return null;

  return (
    <>
      {toast ? (
        <YStack
          position="absolute"
          top={72}
          left={16}
          right={16}
          backgroundColor="success"
          borderRadius="4"
          padding="3"
          zIndex={40}
        >
          <Text color="successForeground">{toast}</Text>
        </YStack>
      ) : null}

      {/* The FAB — **on the ice you are standing on, and nowhere else** (founder, 2026-08-25).
          ⚠ This reverses the original call, which was that it should appear wherever there was a lake
          to attach to, on the reasoning that off-ice it is "simply the ordinary way to flag one". Two
          things falsified that. It covered the freeze-up scrubber and the drawer's own content while
          browsing, which is when a red circle is least earned; and a hazard flagged from a lake you
          are only *reading about* is a claim about ice nobody is standing on.
          Panning away now leaves `BackToLakeButton` and no FAB — you can get back to your ice, and
          the affordance for reporting on it comes back with you. */}
      {onIceWaterBodyId && onIceWaterBodyId === highlightWaterBodyId && !hazardDraft && !picking ? (
        <Button
          position="absolute"
          bottom={132}
          right={16}
          zIndex={30}
          size="hazard"
          backgroundColor="danger"
          color="dangerForeground"
          circular
          onPress={() => setPicking(true)}
          accessibilityLabel="Flag a hazard"
        >
          ⚠
        </Button>
      ) : null}

      <Modal visible={picking} animationType="slide" transparent onRequestClose={reset}>
        <YStack flex={1} justifyContent="flex-end" backgroundColor="rgba(0,0,0,0.35)">
          <YStack
            backgroundColor="surface"
            borderTopLeftRadius="6"
            borderTopRightRadius="6"
            padding="4"
            gap="3"
            maxHeight="80%"
          >
            <H4 color="foreground">What did you see?</H4>
            <ScrollView>
              <YStack gap="2-5">
                {/* The three types that are ~80% of real reports get big one-tap tiles (research §6). */}
                {HAZARD_TYPE_PRESETS.map((preset) => (
                  <Button
                    key={preset}
                    size="hazard"
                    backgroundColor="danger"
                    color="dangerForeground"
                    onPress={() => chooseType(preset)}
                  >
                    {HAZARD_TYPE_LABELS[preset]}
                  </Button>
                ))}
                {/* A crossing is the one *positive* marker — where you got across. It reads green so
                    it can't be mistaken for one more danger tile (research §4). */}
                <Button
                  size="hazard"
                  backgroundColor="success"
                  color="successForeground"
                  onPress={() => chooseType('ridge_crossing')}
                >
                  {HAZARD_TYPE_LABELS.ridge_crossing}
                </Button>
                {showAllTypes ? (
                  otherTypes
                    .filter((t) => t !== 'ridge_crossing')
                    .map((other) => (
                      <Button key={other} size="xl" onPress={() => chooseType(other)}>
                        {HAZARD_TYPE_LABELS[other]}
                      </Button>
                    ))
                ) : (
                  <Button size="xl" variant="quiet" onPress={() => setShowAllTypes(true)}>
                    More…
                  </Button>
                )}
              </YStack>
            </ScrollView>
            <Button variant="quiet" onPress={reset}>
              Cancel
            </Button>
          </YStack>
        </YStack>
      </Modal>

      {/* The adjust bar — everything here is optional. It sits above the drawer peek and never
          blocks the map, because the pin is already valid and the skater may be moving. */}
      {hazardDraft && marking !== null && !picking ? (
        <WhereMarkBar
          ask={marking}
          draft={hazardDraft}
          onResize={setHazardDraft}
          onCancel={cancel}
          onDone={keepMark}
        />
      ) : hazardDraft && hazardDraftType && !picking ? (
        <YStack
          position="absolute"
          bottom={0}
          left={0}
          right={0}
          zIndex={35}
          backgroundColor="surface"
          borderTopWidth={1}
          borderTopColor="border"
          padding="3"
          gap="2"
        >
          <XStack justifyContent="space-between" alignItems="center">
            <Text color="foreground" fontWeight="700">
              {accident ? ACCIDENT_QUESTIONS.where : HAZARD_TYPE_LABELS[hazardDraftType]}
            </Text>
            {/* Not while it sends (B07): the queue's copy names these photo files, and Cancel would
                delete them under it, leaving a hazard that can never upload them. */}
            <Button size="sm" variant="quiet" disabled={saving} onPress={cancel}>
              Cancel
            </Button>
          </XStack>

          {/* A line that isn't postable yet must always say so, not just while tracing — switching a
              valid pin to a line silently disables Done otherwise, which on the ice reads as the app
              being broken. */}
          {locating ? (
            <Paragraph color="foregroundMuted" fontSize={13}>
              Finding you… you can tap the map to drop the pin yourself if you already know where it
              is.
            </Paragraph>
          ) : shoreError ? (
            <Paragraph color="danger" fontSize={13} accessibilityRole="alert">
              {shoreError}
            </Paragraph>
          ) : snapping && hazardShoreTaps.length < 2 ? (
            <Paragraph color="foregroundMuted" fontSize={13}>
              {hazardShoreTaps.length === 0
                ? 'Tap one end of the affected shore.'
                : 'Now tap the other end.'}{' '}
              The band follows the lake’s own shoreline between them.
            </Paragraph>
          ) : snapped ? (
            <Paragraph color="foregroundMuted" fontSize={13}>
              Following {Math.round(shoreArcLength ?? 0)} m of shoreline. The part that falls on
              land is trimmed off.
            </Paragraph>
          ) : banding ? (
            // Two taps in, nothing back yet — the cache read and derive are synchronous, so this is
            // the frame between them. Never "N corners": nobody tapped those.
            <Paragraph color="foregroundMuted" fontSize={13}>
              Picking a stretch of shore…
            </Paragraph>
          ) : isArea && !postable ? (
            <Paragraph color="foregroundMuted" fontSize={13}>
              {placements} {placements === 1 ? 'corner' : 'corners'} — tap Draw and add
              {placements >= 2 ? ' another' : ' more'}; an area needs at least three, not all in a
              line, that don’t cross over each other.
            </Paragraph>
          ) : isLine && !postable ? (
            <Paragraph color="foregroundMuted" fontSize={13}>
              {placements} {placements === 1 ? 'point' : 'points'} — tap Trace and add at least one
              more, or go back to Just a spot.
            </Paragraph>
          ) : accident && !isLine && !isArea ? (
            <Paragraph color="foregroundMuted" fontSize={13}>
              {ACCIDENT_QUESTIONS.whereHint}
            </Paragraph>
          ) : hazardDropMode ? (
            <Paragraph color="foregroundMuted" fontSize={13}>
              {isLine
                ? `Tap the map along the hazard. ${placements} ${placements === 1 ? 'point' : 'points'}.`
                : isArea
                  ? `Tap each corner of the area. ${placements} ${placements === 1 ? 'corner' : 'corners'}.`
                  : 'Tap the map where the hazard is.'}
            </Paragraph>
          ) : (
            <Paragraph color="foregroundMuted" fontSize={13}>
              Dropped where you are. If you spotted it ahead, tap Move and put it where you saw it —
              don’t skate onto it to mark it.
            </Paragraph>
          )}

          {/* One stepper, two meanings, never both on screen (A05b Decision 3): on a snapped band it
              tunes the band half-width and the ring re-derives; otherwise it steps the draft's own
              size. Steppers, not a slider — sliders are miserable with gloves on. */}
          <XStack gap="2" alignItems="center" flexWrap="wrap">
            <Button
              size="xl"
              accessibilityLabel={isLine || snapping ? 'Narrower' : 'Smaller'}
              onPress={() =>
                snapping
                  ? setShoreHalfWidth((w) => stepSize(w, HAZARD_BUFFER_STEPS_M, -1))
                  : setHazardDraft(resizeDraft(hazardDraft, -1))
              }
            >
              −
            </Button>
            <Text color="foreground" fontSize={13} flex={1}>
              {/* `snapping` before the primitive: a refused snap can leave the draft a circle, *Re-pick*
                  leaves the last band until both ends are given again, and the
                  number under the stepper has to be the one the stepper is moving. */}
              {snapping
                ? `about ${shoreHalfWidth} m out from shore`
                : hazardDraft.geometryKind === 'point_radius'
                  ? `about ${hazardDraft.radiusMeters * 2} m across`
                  : hazardDraft.geometryKind === 'line'
                    ? `about ${hazardDraft.bufferMeters} m either side`
                    : `about ${hazardDraft.bufferMeters} m of give around the edge`}
            </Text>
            <Button
              size="xl"
              accessibilityLabel={isLine || snapping ? 'Wider' : 'Bigger'}
              onPress={() =>
                snapping
                  ? setShoreHalfWidth((w) => stepSize(w, HAZARD_BUFFER_STEPS_M, 1))
                  : setHazardDraft(resizeDraft(hazardDraft, 1))
              }
            >
              +
            </Button>
          </XStack>

          {/* Photos. Ice hazards are intensely visual and notoriously hard to describe — "folded
              ridges are hard to see" is a recurring cause of death (research §2/§6) — so a picture is
              the highest-value thing one skater leaves the next. Encouraged, plural, and entirely
              skippable: the pin is already valid without one. */}
          {nearby.length > 0 && !accident ? (
            <YStack gap="1-5">
              <Text
                color="foregroundMuted"
                fontSize={10}
                letterSpacing={1}
                textTransform="uppercase"
              >
                From your post, near this pin
              </Text>
              <XStack gap="2" flexWrap="wrap">
                {nearby.map((photo) => (
                  <Pressable
                    key={photo.id}
                    onPress={() => void addSuggested(photo)}
                    accessibilityRole="button"
                    accessibilityLabel="Attach this photo"
                  >
                    <Image
                      source={{ uri: photo.thumbUri }}
                      style={{
                        width: 56,
                        height: 56,
                        borderRadius: 2,
                        borderWidth: 1,
                        borderColor: primaryColor,
                      }}
                    />
                    <Text color="primary" fontSize={10} fontWeight="700" textAlign="center">
                      + Add
                    </Text>
                  </Pressable>
                ))}
              </XStack>
            </YStack>
          ) : null}
          {photos.length > 0 ? (
            <XStack gap="2" flexWrap="wrap">
              {photos.map((photo) => (
                <YStack key={photo.id} gap="1" alignItems="center">
                  <Image
                    source={{ uri: photo.thumbUri }}
                    style={{ width: 56, height: 56, borderRadius: 6 }}
                  />
                  <Button
                    size="xs"
                    variant="quiet"
                    disabled={saving}
                    onPress={() => removePhoto(photo.id)}
                  >
                    Remove
                  </Button>
                </YStack>
              ))}
            </XStack>
          ) : null}

          <XStack gap="2" flexWrap="wrap">
            {/* A snapped band is re-picked, never hand-adjusted: tap-to-place has no vertex
                dragging (that's terra-draw, and terra-draw can't run here), so "adjust" would mean
                re-tapping the whole ring. Re-picking two ends is the cheap, honest version. */}
            <Button
              size="lg"
              onPress={() => {
                // `banding`, not "banded": after a *refused* snap the taps are still armed, so leaving
                // them would feed the next tap in as a third shore pick instead of a fresh first one.
                if (banding) {
                  setShoreArcLength(null);
                  setShoreError(null);
                  setHazardShoreTaps([]);
                }
                setHazardDropMode(true);
              }}
            >
              {banding ? 'Re-pick' : isLine ? 'Trace' : isArea ? 'Draw' : 'Move'}
            </Button>
            {accident ? null : (
              <Button size="lg" disabled={addingPhotos || saving} onPress={addPhotos}>
                {addingPhotos ? 'Adding…' : photos.length > 0 ? '📷 Add another' : '📷 Photo'}
              </Button>
            )}
            {(isLine || (isArea && !banding)) && placements > 0 ? (
              <Button size="lg" onPress={() => setHazardDraft(undoDraftPlacement(hazardDraft))}>
                {isLine ? 'Undo point' : 'Undo corner'}
              </Button>
            ) : null}
            {/* Two ways round a lake, and "shorter" is right almost always and silently wrong on a
                small pond where the band you mean is most of the perimeter (Decision 4). Offered
                through a refusal too — it and the − stepper are two of the three ways out of one. */}
            {banding ? (
              <Button size="lg" onPress={() => setShoreOtherWay((other) => !other)}>
                Other way
              </Button>
            ) : null}
          </XStack>

          {/* Changing primitive is opt-in and always reversible; the pin stays valid throughout.
              An area is the advanced one (D51) and no type starts as one, which on the ice also
              protects the two-tap guarantee — three taps and a close is not a mitten-fumble away. */}
          <XStack gap="2" flexWrap="wrap">
            {!isArea ? (
              <Button
                size="md"
                variant="quiet"
                onPress={() =>
                  setHazardDraft(
                    switchDraftKind(hazardDraft, isLine ? 'point_radius' : 'line', hazardDraftType),
                  )
                }
              >
                {isLine ? 'Just a spot' : 'It’s a line'}
              </Button>
            ) : (
              <Button
                size="md"
                variant="quiet"
                onPress={() => {
                  setHazardShoreTaps(null);
                  setShoreError(null);
                  setShoreArcLength(null);
                  setHazardDraft(switchDraftKind(hazardDraft, 'point_radius', hazardDraftType));
                }}
              >
                Just a spot
              </Button>
            )}
            {!isArea ? (
              <Button
                size="md"
                variant="quiet"
                onPress={() => {
                  const next = switchDraftKind(hazardDraft, 'polygon', hazardDraftType);
                  setHazardDraft(next);
                  if (draftPlacementCount(next) < 3) setHazardDropMode(true);
                }}
              >
                It’s an area
              </Button>
            ) : null}
            {/* Snapping is only offered for the two types that are genuinely shore-shaped
                (Decision 1) — a ridge is linear but not *shore*-linear. */}
            {offersShore && !banding ? (
              <Button
                size="md"
                variant="quiet"
                onPress={() => {
                  setShoreError(null);
                  setShoreArcLength(null);
                  setShoreOtherWay(false);
                  setShoreHalfWidth(SHORE_BAND_DEFAULT_HALF_WIDTH_M);
                  setHazardShoreTaps([]);
                  setHazardDropMode(true);
                }}
              >
                Along the shore
              </Button>
            ) : null}
          </XStack>

          {error ? (
            <Text
              color="danger"
              fontSize={13}
              accessibilityRole="alert"
              accessibilityLiveRegion="assertive"
            >
              {error}
            </Text>
          ) : null}

          {/* The nudge (D80, layer 1). Confirming is the big button because it is the outcome that
              helps everyone; the way past is right beside it, one tap, and is never discouraged — a
              skater looking at something the map has wrong must not be argued with. */}
          {nudge ? (
            <YStack gap="2">
              <Paragraph color="foreground" fontSize={14}>
                {duplicateNudge(nudge.type, { reportedAgo: relativeWhen(nudge.at, Date.now()) })}
              </Paragraph>
              <Button
                size="hazard"
                backgroundColor="primary"
                color="primaryForeground"
                disabled={saving}
                onPress={() => confirmExisting(nudge.hazardId)}
              >
                {DUPLICATE_NUDGE_CONFIRM}
              </Button>
              <Button
                size="xl"
                disabled={saving}
                onPress={() => {
                  // One tap: dismiss *and* post. The id goes straight to `post` rather than being
                  // waited for through state, so the pin lands on this tap and not the next one.
                  setDismissedDuplicateOf(nudge.hazardId);
                  setNudge(null);
                  void post(nudge.hazardId);
                }}
              >
                {DUPLICATE_NUDGE_DISTINCT}
              </Button>
            </YStack>
          ) : (
            <Button
              size="hazard"
              backgroundColor={postable ? 'primary' : undefined}
              color={postable ? 'primaryForeground' : undefined}
              opacity={postable ? 1 : 0.5}
              disabled={!postable || saving}
              onPress={() => (accident ? keepSpot() : post())}
            >
              {saving ? 'Posting…' : 'Done'}
            </Button>
          )}
          {isPassageMarker(hazardDraftType) ? (
            <Paragraph color="foregroundMuted" fontSize={12}>
              A crossing marks where you got across — it’s {unbroken('not a promise it’s safe')},
              and ridges change hour to hour.
            </Paragraph>
          ) : null}
        </YStack>
      ) : null}
    </>
  );
}
