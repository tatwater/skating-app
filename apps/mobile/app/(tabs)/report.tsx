import { api } from '@skating/convex/api';
import { useQuery } from 'convex/react';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, Paragraph, Spinner, YStack } from 'tamagui';
import { ReportSheet } from '../../src/components/sheet/ReportSheet';
import { useToast } from '../../src/components/Toast';
import { parkForNewDoor } from '../../src/lib/doorParking';
import { saveSheetAsDraft } from '../../src/lib/sheetActions';
import {
  type DoorParams,
  doorHref,
  doorKey,
  locateTabSheet,
  openDoor,
} from '../../src/lib/sheetDoors';
import { getSheet, setSheet, updateSheet } from '../../src/lib/sheetStore';
import type { SkateDoorClosed } from '../../src/lib/watchSkates';

/** A door's answer: a sheet, nothing (gone), or the skate door's words for why not (B09 §7.1). */
function isClosed(answer: object | null): answer is SkateDoorClosed {
  return answer !== null && 'closed' in answer;
}

/**
 * The center "＋ Report" tab (D28) — **the report sheet is the page** (A10-3, founder call
 * 2026-09-21): no overview, no second tap. Every door lands here with its params
 * (`sheetDoors.ts`): a lake's drawer, a finished recording, an unreported skate, a draft, a
 * published Report to edit; the tab alone opens on the lake under your feet, or with the picker.
 * Drafts and *Waiting to send* are separate screens behind the sheet's header buttons.
 *
 * The sheet's state lives in `sheetStore`, not here, so leaving for the map (*mark one here*) and
 * coming back finds it as it was. A door only opens a new sheet when it is a *different* door
 * from the one open — returning to the tab never wipes a half-written report. Every navigate to a
 * door carries its own stamp (`doorHref`'s `at`), because the tab keeps its last params: without
 * it, the same lake's *Add a report* after a Post would be the door already consumed, and the
 * focus path below would open the tab's own door in its place.
 */
export default function ReportScreen() {
  const router = useRouter();
  const params = useLocalSearchParams() as DoorParams;
  const profile = useQuery(api.profiles.current, {});
  const [state, setState] = useState<'opening' | 'open' | 'gone' | 'failed'>(
    getSheet() ? 'open' : 'opening',
  );
  /**
   * The skate door's answer when it opened nothing (posted, too old, gone): its words are a toast
   * (D268), and the screen keeps only the ways on.
   */
  const [closed, setClosed] = useState<SkateDoorClosed | null>(null);
  const toast = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;
  /** The door that answered closed: not opened (or toasted) again when only the profile changes. */
  const closedFor = useRef<string | null>(null);
  /** Why a door did not replace the open sheet, shown on it until the next door. */
  const [heldBecause, setHeldBecause] = useState<string | null>(null);
  const openedFor = useRef<string | null>(getSheet() ? '' : null);
  // The door a failed opening retries — through `doorHref`, whose fresh stamp is a new door, so
  // *Try again* re-runs the opening below rather than a second copy of it.
  const retryDoor = useRef<Omit<DoorParams, 'at'>>({});
  const key = doorKey(params);
  // The door's params, read inside the effect through a ref: the effect keys on the door, and the
  // params object is a new identity every render.
  const paramsRef = useRef(params);
  paramsRef.current = params;

  useEffect(() => {
    if (profile === undefined) return;
    // A door already open, or the tab revisited with the sheet still there: leave it.
    if (openedFor.current === key && getSheet() !== null) return;
    if (openedFor.current !== null && key === '' && getSheet() !== null) return;
    if (closedFor.current === key) return;
    closedFor.current = null;
    let cancelled = false;
    openedFor.current = key;
    setHeldBecause(null);
    setClosed(null);
    // A share's report (A10-8 §8.7) is already the open sheet — built, and whatever was open before
    // it set aside, by the share handler. Adopt it: parking it here would send it to Drafts.
    if (paramsRef.current.share !== undefined && getSheet()?.draftId === paramsRef.current.share) {
      setState('open');
      return;
    }
    // A half-written sheet a new door would replace goes to Drafts first — a skater must never face
    // "finish now or lose it", least of all by tapping a lake. What cannot be parked (an edit of a
    // published report, or a park that failed) keeps the screen, with the reason on the sheet:
    // replacing it anyway would lose the changes without a word (`doorParking`).
    void parkForNewDoor(getSheet(), Date.now(), saveSheetAsDraft)
      .then((parking) => {
        if (cancelled) return undefined;
        if (parking.kind === 'held') {
          setHeldBecause(parking.message);
          setState('open');
          return undefined;
        }
        setState('opening');
        return openDoor(paramsRef.current, profile?.showPutInDefault, Date.now());
      })
      .then((sheet) => {
        if (cancelled || sheet === undefined) return;
        if (sheet === null || isClosed(sheet)) {
          setClosed(isClosed(sheet) ? sheet : null);
          if (isClosed(sheet)) {
            closedFor.current = key;
            toastRef.current(sheet.closed);
          }
          setState('gone');
          return;
        }
        setSheet(sheet);
        setState('open');
        // The tab's own door: the lake under your feet arrives after the sheet, never before it.
        if (sheet.door === 'page') void locateTabSheet(sheet.draftId, getSheet, updateSheet);
      })
      // A door that could not be read — the edit door's query, a draft read — is said so, with a
      // way back, rather than a spinner that never ends.
      .catch(() => {
        if (cancelled) return;
        const { at: _at, ...door } = paramsRef.current;
        retryDoor.current = door;
        setState('failed');
      });
    return () => {
      cancelled = true;
    };
  }, [key, profile]);

  // Coming back from the map with the sheet closed by Post: start fresh on the tab's own door.
  useFocusEffect(
    useCallback(() => {
      if (getSheet() === null && state === 'open') {
        openedFor.current = null;
        setState('opening');
        void openDoor({}, profile?.showPutInDefault, Date.now())
          .then((answer) => {
            // The tab's own door never names a skate, so it never answers with words.
            const sheet = isClosed(answer) ? null : answer;
            if (sheet) setSheet(sheet);
            setState(sheet ? 'open' : 'gone');
            if (sheet) void locateTabSheet(sheet.draftId, getSheet, updateSheet);
          })
          .catch(() => {
            retryDoor.current = {};
            setState('failed');
          });
      }
    }, [state, profile?.showPutInDefault]),
  );

  return (
    <SafeAreaView style={{ flex: 1 }} edges={['top', 'bottom']}>
      {state === 'gone' ? (
        <YStack flex={1} alignItems="center" justifyContent="center" gap="3" padding="4">
          {closed === null ? (
            <Paragraph color="foregroundMuted" textAlign="center">
              That report is no longer available.
            </Paragraph>
          ) : null}
          {closed?.reportId !== undefined ? (
            <Button
              onPress={() =>
                router.navigate({
                  pathname: '/report/[id]',
                  params: { id: closed.reportId as string },
                })
              }
            >
              See your report
            </Button>
          ) : null}
          {closed?.toList ? (
            <Button onPress={() => router.navigate('/you')}>See your skates</Button>
          ) : null}
          <Button onPress={() => router.navigate(doorHref({}))}>Start a new one</Button>
        </YStack>
      ) : state === 'failed' ? (
        <YStack flex={1} alignItems="center" justifyContent="center" gap="3" padding="4">
          <Paragraph color="foregroundMuted" textAlign="center">
            Couldn't open your sheet. Check your connection and try again.
          </Paragraph>
          <Button onPress={() => router.navigate(doorHref(retryDoor.current))}>Try again</Button>
        </YStack>
      ) : state === 'opening' && getSheet() === null ? (
        <YStack flex={1} alignItems="center" justifyContent="center" gap="3">
          <Spinner color="primary" />
          <Paragraph color="foregroundMuted">Opening your sheet…</Paragraph>
        </YStack>
      ) : (
        <ReportSheet
          notice={heldBecause}
          onDone={() => {
            openedFor.current = null;
            setHeldBecause(null);
          }}
        />
      )}
    </SafeAreaView>
  );
}
