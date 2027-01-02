import {
  canReadLibrary,
  type DraftPhoto,
  type LibraryAccess,
  photoWindow,
  placeAlongTracks,
  putOnTheMap,
  reportCandidate,
  reportEndMs,
  reportsInTimeOrder,
  sameDayWindow,
  selectedValues,
  spotRule,
  TAKEN_TOO_FAR,
} from '@skating/core';
import { randomUUID } from 'expo-crypto';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppState, Image, Linking, Pressable, ScrollView } from 'react-native';
import { Button, Text, XStack, YStack } from 'tamagui';
import { deleteDraftPhotoFiles, isPersistedUri, persistDraftPhoto } from '../../lib/draftPhotos';
import { setHazardPrefill } from '../../lib/hazardPrefill';
import { getPicks, openLibraryGridRequest, setPicks, usePicks } from '../../lib/libraryPicks';
import {
  askLibraryAccess,
  chooseMorePhotos,
  type LibraryItem,
  libraryPhotos,
  onLibraryChange,
  READS_LIBRARY,
  readLibraryAccess,
  readLibraryPhoto,
} from '../../lib/photoLibrary';
import { putOnMap, takenOffMap } from '../../lib/photoPlacement';
import { toDraftPhoto } from '../../lib/sheetPhotos';
import { updateSheet, useSheet } from '../../lib/sheetStore';
import { trackPointsFor } from '../../lib/trackPoints';
import { pickPhotos } from '../photoPipeline';
import { LakeMap } from './LakeMap';
import { SheetChip } from './SheetChip';
import { QuestionBlock, SheetHint, SheetSection, SubLabel } from './SheetSection';
import type { SectionProps } from './sectionProps';

/** How many of the library's photos the reel shows before *same day* widens it. */
const REEL_MAX = 30;

/**
 * *Photos* (A10 §8): **Photos from your skate** on iOS — the library queried for the skate's window
 * (the end time, and the start when there is one, padded; *same day* as the wider option), each a
 * tap to include — and the system picker on both phones. Nothing asks for the library until the
 * person reaches for it (A10-8, D207): the permission's state is read without a prompt, and the
 * prompt is a tap on *Show photos from your skate*. Android reads no library at all; its picker
 * already shows Google Photos. Nothing leaves the roll and nothing uploads until Post. An
 * included photo carries its capture time and its location, read on device; one on the lake is
 * placed by it, one with no location on a Report opened from a recording is placed where the track
 * was when the shutter fired, and any other can be placed by a tap on the lake. *This is a hazard*
 * hands the photo and its location to the map's capture.
 *
 * Nothing uploads from here: the queue uploads at flush, checkpointing each object, so a photo
 * picked with no signal costs nothing until it can post.
 */
export function PhotosSection({
  report,
  body,
  dispatch,
  setReport,
  gaps,
  editing,
  timeZone,
}: SectionProps) {
  const sheet = report.sheet;
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reel, setReel] = useState<LibraryItem[] | null>(null);
  const [reelState, setReelState] = useState<'idle' | 'loading' | 'none' | 'failed'>('idle');
  const [access, setAccess] = useState<LibraryAccess | null>(READS_LIBRARY ? null : 'none');
  const [wide, setWide] = useState(false);
  const [placing, setPlacing] = useState<string | null>(null);
  const count = report.photos.length + report.keptPhotoIds.length;
  const summary = count > 0 ? `${count} ${count === 1 ? 'photo' : 'photos'}` : '';
  const [end] = selectedValues(sheet, 'endTime');
  const endMs = end?.ms;
  const startMs = sheet.scalars.skateStartTime;
  const outline = body?.polygon;
  const included = useMemo(() => new Set(report.photos.map((p) => p.id)), [report.photos]);

  // The window the library is asked for: the skate's, padded — or the whole local day.
  const window = useMemo(() => {
    if (endMs === undefined) return null;
    const activity = { startMs: startMs ?? endMs - 2 * 3600_000, endMs };
    return wide ? sameDayWindow(activity, timeZone) : photoWindow(activity);
  }, [endMs, startMs, wide, timeZone]);

  // The permission's state, read without a prompt — and read again on the way back from Settings.
  useEffect(() => {
    if (!READS_LIBRARY) return;
    let live = true;
    const read = () => void readLibraryAccess().then((a) => live && setAccess(a));
    read();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') read();
    });
    return () => {
      live = false;
      sub.remove();
    };
  }, []);

  const loadReel = useCallback(async () => {
    if (!window) return;
    setReelState('loading');
    try {
      const { photos } = await libraryPhotos(window, { offset: 0, limit: REEL_MAX });
      setReel(photos);
      setReelState(photos.length === 0 ? 'none' : 'idle');
    } catch {
      // Said as a failure, never as an empty roll (A10-7's reel read a throw as "no photos").
      setReel(null);
      setReelState('failed');
    }
  }, [window]);
  const readable = access !== null && canReadLibrary(access);
  useEffect(() => {
    if (readable && window && !sheet.collapsed.photos) void loadReel();
  }, [readable, window, loadReel, sheet.collapsed.photos]);

  /** The one prompt, from the person's tap. */
  const askForLibrary = async () => {
    setError(null);
    try {
      setAccess(await askLibraryAccess());
    } catch {
      setError("Couldn't ask for your photos — try again.");
    }
  };
  const chooseMore = async () => {
    try {
      await chooseMorePhotos();
    } catch {
      setError("Couldn't open the photo chooser — try again.");
    }
  };
  // What was shared changes after *Choose more* returns (the system sheet has no completion): the
  // library says so, and the reel reads again.
  useEffect(() => {
    if (access !== 'limited') return;
    return onLibraryChange(() => void loadReel());
  }, [access, loadReel]);

  // The track's timed points — a local recording's, or an imported GPX's held on the phone — for
  // placing a photo with no location of its own where the skater was when it was taken.
  const { trackDraftId, activityId } = report;
  const trackPoints = useMemo(
    () => trackPointsFor(trackDraftId, activityId),
    [trackDraftId, activityId],
  );
  const lakeTimeZone = body?.lakeTimeZone;
  /** Placement's view of this Report (D478): the lake, the track (clipped when the put-in is hidden), the lake's zone. */
  const candidate = useMemo(
    () => reportCandidate(report, { polygon: outline, track: trackPoints, timeZone: lakeTimeZone }),
    [report, outline, trackPoints, lakeTimeZone],
  );
  // What the phone learns after the photos — an import, the lake's zone or outline, the put-in
  // hidden or shown — places, moves or unplaces them again (`placeAlongTracks`; a new Post only).
  useEffect(() => {
    updateSheet((p) => placeAlongTracks(p, [candidate]));
  }, [candidate]);

  /** Turn a library photo into a draft photo: read on device, files copied out of the roll. */
  const include = async (item: LibraryItem) => {
    setError(null);
    setBusy(true);
    try {
      const asset = await readLibraryPhoto(item.assetId);
      const draft = await toDraftPhoto(
        { ...asset, creationTime: asset.creationTime ?? item.takenAtMs },
        candidate,
      );
      setReport((r) => ({ ...r, photos: [...r.photos, draft] }));
      setIncludedAsset(item.assetId, draft.id);
    } catch {
      setError("Couldn't read that photo from your library.");
    } finally {
      setBusy(false);
    }
  };
  // Which library photo became which draft — shared with the grid, so a second tap on either
  // removes rather than re-adds.
  const assetToDraft = usePicks(report.id);
  // Read at write time, not from the render: the grid may have written picks while a read awaited.
  const setIncludedAsset = (assetId: string, draftId: string) =>
    setPicks(report.id, { ...getPicks(report.id), [assetId]: draftId });

  /** *See all* (iOS): the full-screen grid, for the skate or the day (§8.5). */
  const post = useSheet();
  const openGrid = () => {
    const activity =
      endMs !== undefined ? { startMs: startMs ?? endMs - 2 * 3600_000, endMs } : null;
    const now = Date.now();
    const others = (post ? reportsInTimeOrder(post) : []).flatMap((r, i) => {
      const e = r.id === report.id ? undefined : reportEndMs(r);
      if (e === undefined) return [];
      const s = r.sheet.scalars.skateStartTime;
      return [{ number: i + 1, ...(s !== undefined ? { startMs: s } : {}), endMs: e }];
    });
    openLibraryGridRequest({
      reportId: report.id,
      timeZone,
      skate: activity,
      skateWindow: activity ? photoWindow(activity) : null,
      dayWindow: sameDayWindow(activity ?? { startMs: now, endMs: now }, timeZone),
      others,
      candidate,
    });
    router.push('/photo-library');
  };

  /** The system picker: no permission on either phone, and Google Photos is in it on Android. */
  const add = async () => {
    setError(null);
    setBusy(true);
    try {
      const assets = await pickPhotos();
      if (assets.length === 0) return;
      // Each on its own: one that will not read costs itself, and what landed stays (its files are
      // already copied for the draft).
      const settled = await Promise.allSettled(
        assets.map((asset) => toDraftPhoto(asset, candidate)),
      );
      const drafts: DraftPhoto[] = settled.flatMap((s) =>
        s.status === 'fulfilled' ? [s.value] : [],
      );
      if (drafts.length > 0) setReport((r) => ({ ...r, photos: [...r.photos, ...drafts] }));
      const missed = settled.length - drafts.length;
      if (missed > 0) {
        setError(
          missed === 1
            ? "One photo couldn't be read. The rest were added."
            : `${missed} photos couldn't be read. The rest were added.`,
        );
      }
    } catch {
      setError("Couldn't add those photos — try again.");
    } finally {
      setBusy(false);
    }
  };

  const remove = (id: string) =>
    setReport((r) => {
      const gone = r.photos.find((p) => p.id === id);
      if (gone) {
        // A photo already copied for a saved draft owns its files; drop them with it.
        const files = [gone.fullUri, gone.thumbUri].filter(isPersistedUri);
        if (files.length > 0) deleteDraftPhotoFiles(files);
      }
      return { ...r, photos: r.photos.filter((p) => p.id !== id) };
    });

  /**
   * Photo → hazard (A10-7): the map's capture with the pin where the photo was taken and the photo
   * attached. The capture gets its **own copy** of the files: it frees what it holds on Cancel and
   * the hazard queue frees it after a flush, and this Report's photo must outlive both.
   */
  const asHazard = async (photo: DraftPhoto) => {
    if (!body) return;
    setError(null);
    setBusy(true);
    try {
      const id = randomUUID();
      const [fullUri, thumbUri] = await Promise.all([
        persistDraftPhoto(photo.fullUri, `hazard-${id}-full.jpg`),
        persistDraftPhoto(photo.thumbUri, `hazard-${id}-thumb.jpg`),
      ]);
      setHazardPrefill({
        ...(photo.coord !== undefined ? { coord: photo.coord } : {}),
        photos: [{ id, fullUri, thumbUri, placeOnMap: false }],
        sourceIds: [photo.id],
      });
      router.navigate({
        pathname: '/water/[id]',
        params: { id: body.waterBodyId, hazard: String(Date.now()) },
      });
    } catch {
      setError("Couldn't hand that photo to the map — try again.");
    } finally {
      setBusy(false);
    }
  };

  const placingPhoto = placing ? report.photos.find((p) => p.id === placing) : undefined;

  return (
    <SheetSection
      label="Photos"
      summary={summary}
      collapsed={sheet.collapsed.photos}
      onToggle={() =>
        dispatch({ type: 'setCollapsed', section: 'photos', collapsed: !sheet.collapsed.photos })
      }
      gap={gaps.has('photos')}
    >
      {/* The reel (iOS): the library, for the skate's window — asked for only from a tap. */}
      {READS_LIBRARY && !editing && access !== null ? (
        <YStack gap="2">
          <SubLabel>
            {window
              ? `From your skate · ${clock(window.startMs)}–${clock(window.endMs)}${
                  readable && reel ? ` · ${reel.length} found` : ''
                }`
              : 'From your library'}
          </SubLabel>
          {access === 'ask' ? (
            <>
              <Button size="sm" alignSelf="flex-start" onPress={() => void askForLibrary()}>
                {window ? 'Show photos from your skate' : 'Show your photos'}
              </Button>
              <SheetHint>
                {window
                  ? 'Gli looks for the photos you took during these hours. Nothing is uploaded until you post.'
                  : 'Gli shows your photos by the day. Nothing is uploaded until you post.'}
              </SheetHint>
            </>
          ) : access === 'settings' ? (
            <>
              <SheetHint>
                Photo access is off for Gli. Turn it on in Settings to see them here.
              </SheetHint>
              <Button size="sm" alignSelf="flex-start" onPress={() => void Linking.openSettings()}>
                Open Settings
              </Button>
            </>
          ) : reelState === 'none' ? (
            <SheetHint>
              {wide ? 'No photos on your phone from that day.' : 'No photos from those hours.'}
            </SheetHint>
          ) : reelState === 'failed' ? (
            <SheetHint>Couldn't read your library just now.</SheetHint>
          ) : null}
          {readable ? (
            <XStack gap="2" flexWrap="wrap">
              {window ? (
                <SheetChip
                  compact
                  label={wide ? 'Just the skate' : 'The whole day'}
                  onPress={() => setWide((w) => !w)}
                />
              ) : null}
              {/* Before an end time, the grid opens on today (§8.5). */}
              <SheetChip compact label="See all" onPress={openGrid} />
              {access === 'limited' ? (
                <SheetChip compact label="Choose more" onPress={() => void chooseMore()} />
              ) : null}
            </XStack>
          ) : null}
          {reel && reel.length > 0 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <XStack gap={6}>
                {reel.map((item) => {
                  const draftId = assetToDraft[item.assetId];
                  const on = draftId !== undefined && included.has(draftId);
                  const placed = on && report.photos.find((p) => p.id === draftId)?.placeOnMap;
                  return (
                    <Pressable
                      key={item.assetId}
                      disabled={busy}
                      onPress={() => (on ? remove(draftId as string) : void include(item))}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: on }}
                      accessibilityLabel={`Photo from ${clock(item.takenAtMs)}`}
                    >
                      <YStack
                        width={74}
                        height={74}
                        borderRadius="xs"
                        borderWidth={1}
                        borderColor={on ? 'foreground' : 'border'}
                        overflow="hidden"
                      >
                        <Image source={{ uri: item.uri }} style={{ width: 74, height: 74 }} />
                        <YStack
                          position="absolute"
                          left={4}
                          top={4}
                          width={16}
                          height={16}
                          borderWidth={1}
                          borderRadius="xs"
                          borderColor={on ? 'foreground' : 'borderStrong'}
                          backgroundColor={on ? 'foreground' : 'background'}
                          alignItems="center"
                          justifyContent="center"
                        >
                          {on ? (
                            <Text
                              color="background"
                              fontSize={11}
                              fontWeight="700"
                              lineHeight="14px"
                            >
                              ✓
                            </Text>
                          ) : null}
                        </YStack>
                        {placed ? (
                          <YStack
                            position="absolute"
                            right={4}
                            bottom={4}
                            width={7}
                            height={7}
                            backgroundColor="primary"
                          />
                        ) : null}
                      </YStack>
                    </Pressable>
                  );
                })}
              </XStack>
            </ScrollView>
          ) : null}
          {reel && reel.length > 0 ? (
            <SheetHint>
              Tap to include. Nothing leaves your camera roll. A blue corner means it's placed on
              the lake.
            </SheetHint>
          ) : null}
        </YStack>
      ) : null}

      {/* What this Report carries, with a home for each. */}
      <XStack gap={6} flexWrap="wrap">
        {report.keptPhotoIds.map((photoId) => (
          <YStack key={photoId} gap="1" alignItems="center">
            <YStack
              width={72}
              height={72}
              borderRadius="xs"
              backgroundColor="surfaceMuted"
              alignItems="center"
              justifyContent="center"
            >
              <Text color="foregroundMuted" fontSize={11}>
                On the report
              </Text>
            </YStack>
            <Text
              color="foregroundMuted"
              fontSize={11}
              onPress={() =>
                setReport((r) => ({
                  ...r,
                  keptPhotoIds: r.keptPhotoIds.filter((id) => id !== photoId),
                }))
              }
            >
              Remove
            </Text>
          </YStack>
        ))}
        {report.photos.map((photo) => (
          <YStack key={photo.id} gap="1" alignItems="center" width={72}>
            <YStack
              borderRadius="xs"
              overflow="hidden"
              borderWidth={placing === photo.id ? 2 : 0}
              borderColor="primary"
            >
              <Image
                source={{ uri: photo.thumbUri }}
                style={{ width: 72, height: 72 }}
                accessibilityLabel="A photo you picked"
              />
              {photo.placeOnMap ? (
                <YStack
                  position="absolute"
                  right={4}
                  bottom={4}
                  width={7}
                  height={7}
                  backgroundColor="primary"
                />
              ) : null}
            </YStack>
            {/* Nothing to press until the lake's outline says which a photo's own location is. */}
            {photo.placeOnMap || ['own', 'pick'].includes(spotRule(photo, outline)) ? (
              <XStack gap={4}>
                <SheetChip
                  compact
                  label={photo.placeOnMap ? 'Placed' : 'Place'}
                  tier={photo.placeOnMap ? 'solid' : undefined}
                  onPress={() => {
                    if (photo.placeOnMap) {
                      setReport((r) => ({ ...r, photos: takenOffMap(r.photos, photo.id) }));
                    } else if (putOnTheMap(photo, outline).placeOnMap) {
                      const lake = report.sheet.waterBodyId;
                      setReport((r) => ({
                        ...r,
                        photos: putOnMap(r.photos, photo.id, outline, undefined, lake),
                      }));
                    } else setPlacing(placing === photo.id ? null : photo.id);
                  }}
                />
              </XStack>
            ) : spotRule(photo, outline) === 'none' ? (
              <Text color="foregroundMuted" fontSize={11} textAlign="center">
                {TAKEN_TOO_FAR}
              </Text>
            ) : null}
            <XStack gap={8}>
              <Text
                color="danger"
                fontSize={11}
                onPress={() => void asHazard(photo)}
                accessibilityRole="button"
              >
                Hazard
              </Text>
              <Text
                color="foregroundMuted"
                fontSize={11}
                onPress={() => remove(photo.id)}
                accessibilityRole="button"
              >
                Remove
              </Text>
            </XStack>
          </YStack>
        ))}
      </XStack>
      {placingPhoto && body?.silhouette ? (
        <QuestionBlock title="Where was this photo taken?" onDone={() => setPlacing(null)}>
          <LakeMap
            data={body.silhouette}
            point={placingPhoto.coord}
            height={190}
            onTap={(coord) => {
              setReport((r) => ({
                ...r,
                photos: putOnMap(r.photos, placingPhoto.id, outline, coord),
              }));
              setPlacing(null);
            }}
          />
          <SheetHint>Tap the water where you took it, or leave it unplaced.</SheetHint>
        </QuestionBlock>
      ) : null}
      <Button size="sm" alignSelf="flex-start" onPress={() => void add()} disabled={busy}>
        {busy ? 'Adding…' : READS_LIBRARY ? '+ Choose photos' : '+ Add photos'}
      </Button>
      {!READS_LIBRARY && !editing && count === 0 ? (
        <SheetHint>Opens your phone's photo picker. Your Google Photos are in it too.</SheetHint>
      ) : null}
      {report.photos.some((p) => p.coord) ? (
        <SheetHint>
          A photo's location is only sent if it's placed on the lake. Everything else in the file is
          stripped before it leaves your phone.
        </SheetHint>
      ) : null}
      {/* The web's words (`REMOVE_PHOTO_HINT`): true for a held photo too, which is withdrawn, not
          dropped, and nothing here says staff acted (B01-5e). */}
      {editing ? (
        <SheetHint>A photo you remove isn't shown with the report once you save.</SheetHint>
      ) : null}
      {error ? (
        <Text color="danger" fontSize={12}>
          {error}
        </Text>
      ) : null}
    </SheetSection>
  );
}

function clock(ms: number): string {
  return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(ms);
}
