import { useNetInfo } from '@react-native-community/netinfo';
import { api } from '@skating/convex/api';
import {
  addEarlierVisit,
  addLake,
  isFlushable,
  isHazardItemFlushable,
  isHeldDraft,
  isMinor,
  type MinimumSetTerm,
  POST_TITLE_MAX_CHARS,
  type PostSheet,
  postRefusals,
  type ReportRefusal,
  removeReport,
  reportsInTimeOrder,
  SHEET_SECTION_COUNT,
  type SheetReport,
  type SheetSection,
  sectionsFilled,
  sheetReducer,
  updateReport,
  WATCH_MAKERS,
  WATCH_WORDS,
  type WatchMakerId,
} from '@skating/core';
import { useQuery } from 'convex/react';
import { randomUUID } from 'expo-crypto';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Dimensions,
  type HostInstance,
  ScrollView,
  type ScrollViewInstance,
} from 'react-native';
import { type TamaguiElement, Text, XStack, YStack } from 'tamagui';
import { spotLeftOff } from '../../lib/accidentPinActions';
import { reportToWaitOn } from '../../lib/accidentSheet';
import {
  DRAFT_SYNCING_MESSAGE,
  postSheet,
  saveSheetAsDraft,
  saveSheetEdit,
} from '../../lib/sheetActions';
import { setOnScreenReport, setSheet, updateSheet, useSheet } from '../../lib/sheetStore';
import { watchPostingOpen } from '../../lib/watchSkates';
import { LeavingNotice, useIsLeaving } from '../LeavingNotice';
import { useOfflineDrafts } from '../OfflineDraftsContext';
import { Input, TextArea } from '../ThemedInputs';
import { useLimitToast, useToast } from '../Toast';
import { AccidentWaitModal } from './AccidentWait';
import { BodyPicker } from './BodyPicker';
import { LakeMap } from './LakeMap';
import { NoteNudges } from './NoteNudges';
import { ReportSections } from './ReportSections';
import { Eyebrow, StatusSquare } from './SheetSection';
import { SheetScroll } from './sheetScroll';
import { useSheetBody } from './useSheetBody';

/** The report went and the server refused its accident's spot (D503), so nobody thinks it's on the map (D3). */
const SPOT_LEFT_OFF =
  'Your report is up, but the spot isn’t on the map. You can see why under Waiting to send.';

/** Which section a minimum-set term points at, for the *needed* mark (D189). */
const TERM_SECTION: Record<MinimumSetTerm, SheetSection | null> = {
  body: null,
  endTime: 'endTime',
  // The accident section sits outside the sheet's counted ones (D503).
  accidentWho: null,
  howWasIt: 'howWasIt',
  observation: 'iceAndSurface',
};

/**
 * The report sheet (A10 §4 / D187, re-skinned A10-6 / D206) — one page, every door. The header
 * with *Drafts* and *Waiting* as boxed counts; **sticky report tabs** under it — *Post* for the
 * words, one tab per Report in time order, *+* for another — so the author always knows which
 * lake they are describing and can switch at will (founder call 2026-09-23); the words; then
 * **one Report at a time**: the active tab's lake header and its section stack. A sticky action
 * bar — the active Report's filled count, *Save draft*, *Post* — above the tab bar, so posting
 * never needs a scroll to the bottom. On the edit door the buttons are *Cancel* / *Save changes*.
 *
 * The state is the store's (`sheetStore`), not this screen's, so the hand-off to the map for
 * *mark one here* and the body picker over it leave nothing behind.
 */
export function ReportSheet({
  onDone,
  notice = null,
}: {
  onDone: () => void;
  /** Why another door did not replace this sheet — shown while its changes are still unsaved. */
  notice?: string | null;
}) {
  const post = useSheet();
  if (post === null) return null;
  return <SheetBody post={post} onDone={onDone} notice={post.dirty ? notice : null} />;
}

/** What the report tabs take of the top of the column, which they stay up over. */
const TABS_ROOM = 44;

function SheetBody({
  post,
  onDone,
  notice,
}: {
  post: PostSheet;
  onDone: () => void;
  notice: string | null;
}) {
  const router = useRouter();
  const leaving = useIsLeaving();
  const profile = useQuery(api.profiles.current, {});
  const offline = useNetInfo().isConnected === false;
  const { drafts, hazardItems, refresh } = useOfflineDrafts();
  const [busy, setBusy] = useState<'post' | 'draft' | null>(null);
  const [refusals, setRefusals] = useState<ReportRefusal[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  /** The Report *Post* is asking them to wait on (D503), while it asks. */
  const [waitingOn, setWaitingOn] = useState<string | null>(null);
  const limitToast = useLimitToast();
  const toast = useToast();
  const [picking, setPicking] = useState<
    { kind: 'add' } | { kind: 'set'; reportId: string } | null
  >(null);
  const [activeId, setActiveId] = useState<string>(post.reports[0]?.id ?? '');
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrolledTo = useRef(0);
  const showStart = useCallback((box: TamaguiElement | null) => {
    const column = scrollRef.current?.getInnerViewRef();
    if (box === null || column == null) return;
    // On a phone it's always the native one.
    (box as unknown as HostInstance).measureLayout(column, (_x, y) => {
      const start = Math.max(0, y - TABS_ROOM);
      if (start < scrolledTo.current) scrollRef.current?.scrollTo({ y: start, animated: true });
    });
  }, []);
  /** When a finger was last on it; `null` while one is. */
  const touched = useRef<number | null>(Number.NEGATIVE_INFINITY);
  const column = useMemo(
    () => ({
      show: showStart,
      at: () => scrolledTo.current,
      untouched: () => (touched.current === null ? 0 : Date.now() - touched.current),
    }),
    [showStart],
  );
  const lifted = () => {
    touched.current = Date.now();
  };
  const [wordsEnd, setWordsEnd] = useState(0);
  const editing = post.mode.kind === 'edit';
  const minor = profile ? isMinor(profile.dateOfBirth, Date.now()) : false;
  const held = drafts.filter(isHeldDraft).length;
  const waiting =
    drafts.filter((d) => isFlushable(d) || d.status === 'error').length +
    hazardItems.filter((i) => isHazardItemFlushable(i) || i.status === 'error').length;
  const proseMaxHeight = Math.round(Dimensions.get('window').height * 0.3);

  // A watch skate's Reports (B09 §7, §9): the device beside each one's lake, and whether this
  // person may post from that maker's skates yet, said before they write and again at *Post*. The
  // server asks again where the Report links its skate; its answer is the one that holds.
  const linksASkate = !editing && post.reports.some((r) => r.activityId !== undefined);
  const watchSkates = useQuery(api.deliveries.myWatchSkates, linksASkate ? {} : 'skip');
  const heldSkate = (r: SheetReport | undefined) =>
    r?.activityId === undefined
      ? undefined
      : watchSkates?.find((w) => w.activityId === r.activityId);
  const heldMaker: WatchMakerId | undefined = post.reports
    .map((r) => heldSkate(r)?.provider)
    .find((p) => p !== undefined);
  const flags = useQuery(api.featureFlags.current, heldMaker !== undefined ? {} : 'skip');
  const connection = useQuery(
    api.connections.status,
    heldMaker !== undefined ? { provider: heldMaker } : 'skip',
  );
  const postingClosed =
    heldMaker !== undefined &&
    flags !== undefined &&
    connection !== undefined &&
    !watchPostingOpen(flags, heldMaker, connection?.invited ?? false)
      ? WATCH_WORDS.postingClosed(WATCH_MAKERS[heldMaker].brand)
      : null;

  const ordered = useMemo(() => reportsInTimeOrder(post), [post]);
  // The tab a removed Report leaves behind falls back to the first.
  const active = post.reports.find((r) => r.id === activeId) ?? post.reports[0];
  useEffect(() => setOnScreenReport(active?.id), [active?.id]);
  useEffect(() => {
    if (active && active.id !== activeId) setActiveId(active.id);
  }, [active, activeId]);

  const gapsFor = useCallback(
    (reportId: string): ReadonlySet<SheetSection> => {
      const set = new Set<SheetSection>();
      for (const r of refusals) {
        if (r.reportId !== reportId) continue;
        for (const term of r.gaps) {
          const section = TERM_SECTION[term];
          if (section) set.add(section);
        }
      }
      return set;
    },
    [refusals],
  );

  const onPost = async (toldToWait = false) => {
    setWaitingOn(null);
    setMessage(null);
    const now = Date.now();
    const found = postRefusals(post, now);
    setRefusals(found);
    if (found.length > 0) {
      const first = found[0] as ReportRefusal;
      setMessage(
        first.bodyName && post.reports.length > 1
          ? `${first.bodyName}: ${first.message}`
          : first.message,
      );
      // Land on the leg that needs something.
      if (post.reports.some((r) => r.id === first.reportId)) setActiveId(first.reportId);
      return;
    }
    // Posting from a watch skate isn't open to them yet (B09 §9): a toast in the server's own words
    // (D268), and the sheet stays as it is, to save as a draft.
    if (postingClosed !== null) {
      toast(postingClosed);
      return;
    }
    // Someone was badly hurt or died: the reminders once more, and never a gate (D503).
    const wait = reportToWaitOn(post);
    if (wait !== null && !toldToWait) {
      setWaitingOn(wait);
      return;
    }
    setBusy('post');
    try {
      if (editing) {
        const reportId = await saveSheetEdit(post, now);
        if (spotLeftOff(post)) toast(SPOT_LEFT_OFF);
        setSheet(null);
        onDone();
        router.navigate({ pathname: '/report/[id]', params: { id: reportId } });
        return;
      }
      const outcome = await postSheet(post, now);
      refresh();
      if (outcome.kind === 'refused') {
        toast(outcome.message);
        return;
      }
      if (outcome.kind === 'posted' && spotLeftOff(post)) toast(SPOT_LEFT_OFF);
      setSheet(null);
      onDone();
      if (outcome.kind === 'posted') {
        router.navigate({ pathname: '/report/[id]', params: { id: outcome.reportId } });
      } else {
        router.navigate('/queue');
      }
    } catch (error) {
      // A limit's refusal (a photo on the edit, B07-2) is a toast in its own words (D268).
      if (limitToast(error)) return;
      toast(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  };

  const onSaveDraft = async () => {
    setWaitingOn(null);
    setMessage(null);
    setBusy('draft');
    try {
      await saveSheetAsDraft(post, Date.now());
      refresh();
      setSheet(null);
      onDone();
      router.navigate('/drafts');
    } catch (error) {
      // A draft that is sending right now says so; anything else is the generic line.
      setMessage(
        error instanceof Error && error.message === DRAFT_SYNCING_MESSAGE
          ? error.message
          : "Couldn't save this draft. Please try again.",
      );
    } finally {
      setBusy(null);
    }
  };

  // The edit door was entered from the Report's page; leaving it goes back there, so a closed sheet
  // is never a blank tab (the tab only opens a door when its params change).
  const leaveEdit = () => {
    setSheet(null);
    onDone();
    if (post.mode.kind === 'edit') {
      router.navigate({ pathname: '/report/[id]', params: { id: post.mode.reportId } });
    }
  };

  const onCancel = () => {
    if (!post.dirty) {
      leaveEdit();
      return;
    }
    Alert.alert('Leave without saving?', 'What you wrote here will be gone.', [
      { text: 'Keep writing', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: leaveEdit },
    ]);
  };

  /** *+ Another report*: one button, two answers (founder call 2026-09-23). */
  const onAnotherReport = () => {
    const name = active?.bodyName;
    Alert.alert('Another report', 'The same lake at another time, or a different lake?', [
      {
        text: name ? `${name}, another time` : 'The same lake, another time',
        onPress: () => {
          if (!active) return;
          let addedId: string | null = null;
          updateSheet((p) => {
            const next = addEarlierVisit(p, active.id, Date.now(), randomUUID);
            addedId = next.reports.find((r) => !p.reports.some((q) => q.id === r.id))?.id ?? null;
            return next;
          });
          if (addedId) setActiveId(addedId);
        },
      },
      { text: 'A different lake', onPress: () => setPicking({ kind: 'add' }) },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  // The header's two doors — *Drafts* and *Waiting to send* — on every create sheet, the leaving
  // user's included: their queue is their own unsent work and this is the only screen that reaches
  // it (D62 amendment; the queue stays even when posting has closed).
  const queueBadges = (
    <XStack gap="2">
      <CountBadge label="Drafts" count={held} onPress={() => router.navigate('/drafts')} />
      <CountBadge
        label="Waiting"
        count={waiting}
        live={waiting > 0}
        onPress={() => router.navigate('/queue')}
      />
    </XStack>
  );
  const header = (
    <XStack alignItems="center" gap="2" minHeight={44} paddingVertical={4} paddingHorizontal={14}>
      <Text
        flexShrink={1}
        color="foreground"
        fontSize={14}
        fontWeight="600"
        letterSpacing={1.4}
        textTransform="uppercase"
      >
        {editing ? 'Edit your report' : 'Post a report'}
      </Text>
      <XStack flex={1} />
      {editing ? null : queueBadges}
    </XStack>
  );

  if (minor) {
    return (
      <YStack padding="4">
        <Text color="foregroundMuted" fontSize={14}>
          Reports are shared publicly with the community, so posting opens when you turn 18. You can
          keep reading reports in the meantime.
        </Text>
      </YStack>
    );
  }
  if (leaving && !editing) {
    return (
      <YStack gap="3">
        {header}
        <YStack paddingHorizontal={14}>
          <LeavingNotice />
        </YStack>
      </YStack>
    );
  }
  if (!active) return null;
  const filled = sectionsFilled(active.sheet);
  // The words are the Post's: a thickness in them is this lake's only when it is the one lake.
  const only = post.reports.length === 1 ? active : null;
  const number = ordered.findIndex((r) => r.id === active.id) + 1;

  return (
    <YStack flex={1}>
      <ScrollView
        ref={scrollRef}
        onScroll={({ nativeEvent }) => {
          scrolledTo.current = nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={32}
        onTouchStart={() => {
          touched.current = null;
        }}
        onTouchEnd={lifted}
        onTouchCancel={lifted}
        // The first child is the header; the second — the report tabs — sticks under the top edge.
        stickyHeaderIndices={[1]}
        contentContainerStyle={{ paddingBottom: 24 }}
        keyboardShouldPersistTaps="handled"
      >
        {header}
        <ReportTabs
          ordered={ordered}
          activeId={active.id}
          gapReportIds={new Set(refusals.map((r) => r.reportId))}
          editing={editing}
          onPost={() => scrollRef.current?.scrollTo({ y: 0, animated: true })}
          onSelect={(id) => {
            setActiveId(id);
            scrollRef.current?.scrollTo({ y: wordsEnd, animated: true });
          }}
          onAdd={onAnotherReport}
        />
        {/* Measured from the top of the page: the header and the tabs grow with large text. */}
        <YStack onLayout={({ nativeEvent: { layout } }) => setWordsEnd(layout.y + layout.height)}>
          {!editing && offline ? (
            <XStack
              gap="2"
              alignItems="center"
              paddingHorizontal={14}
              paddingVertical={6}
              borderBottomWidth={1}
              borderBottomColor="border"
              backgroundColor="surface"
            >
              <StatusSquare state="needed" />
              <Text color="foregroundMuted" fontSize={11.5} flex={1}>
                No signal — a post waits on your phone and sends on its own when you're back in
                range.
              </Text>
            </XStack>
          ) : null}
          {/* The words: the community's subject-line habit, then the story (D186). The Post's, not a lake's. */}
          <YStack
            gap="1"
            margin={12}
            marginBottom={0}
            padding={12}
            paddingBottom={8}
            borderRadius="xs"
            borderWidth={1}
            borderColor="border"
            backgroundColor="surface"
          >
            <Input
              placeholder="Title — Crystal Lake, Enfield 12/6"
              value={post.title}
              maxLength={POST_TITLE_MAX_CHARS}
              onChangeText={(title) => updateSheet((p) => ({ ...p, title, dirty: true }))}
              borderWidth={0}
              paddingHorizontal={10}
              fontWeight="600"
              fontSize={17}
            />
            <TextArea
              placeholder="How was it? Write it the way you'd tell a friend — the chips below are for the hard numbers."
              value={post.body}
              onChangeText={(body) => updateSheet((p) => ({ ...p, body, dirty: true }))}
              autoFocus={post.door === 'page' && !post.dirty}
              borderWidth={0}
              paddingHorizontal={10}
              minHeight={88}
              maxHeight={proseMaxHeight}
              fontSize={14}
            />
            <NoteNudges
              text={`${post.title}\n${post.body}`}
              scope={only?.id ?? post.draftId}
              figureFor={only?.sheet ?? null}
              onAddFigure={(action) =>
                updateSheet((p) =>
                  updateReport(p, active.id, (r) => ({
                    ...r,
                    sheet: sheetReducer(r.sheet, action),
                  })),
                )
              }
            />
          </YStack>
        </YStack>

        {postingClosed !== null ? (
          <Text color="foregroundMuted" fontSize={13} paddingHorizontal={14} paddingTop={12}>
            {postingClosed}
          </Text>
        ) : null}
        <ReportHeader
          post={post}
          credit={heldSkate(active)?.credit}
          reportId={active.id}
          number={number}
          filled={filled}
          onPickBody={() => setPicking({ kind: 'set', reportId: active.id })}
        />
        {/* Keyed by the Report: the sections hold their own affordance state (which where card is
            up, which reading is being typed), and an unkeyed swap would carry the previous leg's
            state onto this one. */}
        <SheetScroll value={column}>
          <ReportSections
            key={active.id}
            report={active}
            gaps={gapsFor(active.id)}
            accidentNeeded={refusals.some(
              (r) => r.reportId === active.id && r.gaps.includes('accidentWho'),
            )}
            editing={editing}
            keptLine={post.mode.kind === 'edit' ? post.mode.gettingOnNote : undefined}
          />
        </SheetScroll>

        {notice ? (
          <Text color="warning" fontSize={13} paddingHorizontal={14} paddingTop={12}>
            {notice}
          </Text>
        ) : null}
        {message ? (
          <Text color="danger" fontSize={13} paddingHorizontal={14} paddingTop={12}>
            {message}
          </Text>
        ) : null}
      </ScrollView>

      {/* The action bar, above the tab bar: the active Report's count, then the two buttons. */}
      <XStack
        alignItems="center"
        gap="2"
        paddingHorizontal={12}
        paddingVertical={8}
        borderTopWidth={1}
        borderTopColor="border"
        backgroundColor="surface"
      >
        <YStack width={64}>
          <Text
            color="foregroundMuted"
            fontFamily="mono"
            fontSize={9.5}
            letterSpacing={1}
            textTransform="uppercase"
            numberOfLines={1}
          >
            {ordered.length > 1 ? `${number} ` : ''}
            {(active.bodyName ?? 'lake').split(' ')[0]}
          </Text>
          <Text color="foreground" fontFamily="mono" fontSize={12} fontWeight="700">
            {filled} / {SHEET_SECTION_COUNT}
          </Text>
        </YStack>
        {editing ? (
          <ActionButton label="Cancel" onPress={onCancel} disabled={busy !== null} />
        ) : (
          <ActionButton
            label={busy === 'draft' ? 'Saving…' : 'Save draft'}
            onPress={() => void onSaveDraft()}
            disabled={busy !== null}
          />
        )}
        <ActionButton
          primary
          flex={1.4}
          label={
            busy === 'post' ? (editing ? 'Saving…' : 'Posting…') : editing ? 'Save changes' : 'Post'
          }
          onPress={() => void onPost()}
          disabled={busy !== null}
        />
      </XStack>

      <AccidentWaitModal
        report={post.reports.find((r) => r.id === waitingOn) ?? null}
        editing={editing}
        onSave={() => void onSaveDraft()}
        onPost={() => void onPost(true)}
        onClose={() => setWaitingOn(null)}
      />
      <BodyPicker
        open={picking !== null}
        onClose={() => setPicking(null)}
        onPick={(body) => {
          const now = Date.now();
          if (picking?.kind === 'add') {
            let addedId: string | null = null;
            updateSheet((p) => {
              const next = addLake(
                p,
                { waterBodyId: body.waterBodyId, bodyName: body.name },
                now,
                randomUUID,
              );
              addedId = next.reports[next.reports.length - 1]?.id ?? null;
              return next;
            });
            if (addedId) setActiveId(addedId);
          } else if (picking?.kind === 'set') {
            const reportId = picking.reportId;
            updateSheet((p) =>
              updateReport(p, reportId, (r) => ({
                ...r,
                bodyName: body.name,
                // Through the reducer: another lake's peer ghosts go with the lake.
                sheet: sheetReducer(r.sheet, { type: 'setBody', waterBodyId: body.waterBodyId }),
                coord: undefined,
              })),
            );
          }
          setPicking(null);
        }}
      />
    </YStack>
  );
}

/** *Drafts 2* — a boxed count; lit in ice when there is something waiting to send. */
function CountBadge({
  label,
  count,
  live = false,
  onPress,
}: {
  label: string;
  count: number;
  live?: boolean;
  onPress: () => void;
}) {
  return (
    <XStack
      minHeight={24}
      paddingHorizontal={8}
      alignItems="center"
      gap={6}
      borderWidth={1}
      borderRadius="xs"
      borderColor={live ? 'primary' : 'border'}
      opacity="press:0.7"
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={count > 0 ? `${label}, ${count}` : label}
    >
      <Text
        color={live ? 'primary' : 'foregroundMuted'}
        fontSize={11}
        fontWeight="700"
        letterSpacing={0.8}
        textTransform="uppercase"
      >
        {label}
      </Text>
      {count > 0 ? (
        <Text color="foreground" fontFamily="mono" fontSize={11} fontWeight="600">
          {count}
        </Text>
      ) : null}
    </XStack>
  );
}

/** The sticky tabs: *Post* (the words), one per Report in time order, *+*. */
function ReportTabs({
  ordered,
  activeId,
  gapReportIds,
  editing,
  onPost,
  onSelect,
  onAdd,
}: {
  ordered: readonly SheetReport[];
  activeId: string;
  gapReportIds: ReadonlySet<string>;
  editing: boolean;
  onPost: () => void;
  onSelect: (id: string) => void;
  onAdd: () => void;
}) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}>
      <XStack
        minHeight={34}
        borderBottomWidth={1}
        borderBottomColor="border"
        backgroundColor="surface"
        minWidth={Dimensions.get('window').width}
      >
        <Tab label="✎ Post" onPress={onPost} />
        {ordered.map((r, i) => (
          <Tab
            key={r.id}
            label={`${ordered.length > 1 ? `${i + 1} ` : ''}${r.bodyName ?? 'Which lake?'}`}
            on={r.id === activeId}
            needed={gapReportIds.has(r.id)}
            onPress={() => onSelect(r.id)}
          />
        ))}
        {editing ? null : <Tab label="+" onPress={onAdd} accessibilityLabel="Another report" />}
      </XStack>
    </ScrollView>
  );
}

function Tab({
  label,
  on = false,
  needed = false,
  onPress,
  accessibilityLabel,
}: {
  label: string;
  on?: boolean;
  needed?: boolean;
  onPress: () => void;
  accessibilityLabel?: string;
}) {
  return (
    <XStack
      alignItems="center"
      gap={4}
      paddingHorizontal={12}
      borderRightWidth={1}
      borderRightColor="border"
      borderBottomWidth={2}
      borderBottomColor={`${on ? 'primary' : 'transparent'}`}
      marginBottom={-1}
      backgroundColor={on ? 'background' : 'transparent'}
      opacity="press:0.7"
      onPress={onPress}
      accessibilityRole="tab"
      accessibilityState={{ selected: on }}
      accessibilityLabel={accessibilityLabel ?? label}
    >
      <Text
        color={on ? 'foreground' : 'foregroundMuted'}
        fontSize={12}
        fontWeight={on ? '600' : '400'}
      >
        {label}
      </Text>
      {needed ? (
        <Text color="warning" fontSize={12} accessibilityElementsHidden>
          ·
        </Text>
      ) : null}
    </XStack>
  );
}

function ActionButton({
  label,
  onPress,
  disabled = false,
  primary = false,
  flex = 1,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  primary?: boolean;
  flex?: number;
}) {
  return (
    <XStack
      flex={flex}
      minHeight={38}
      paddingVertical={4}
      alignItems="center"
      justifyContent="center"
      borderRadius="xs"
      borderWidth={1}
      borderColor={primary ? 'foreground' : 'borderStrong'}
      backgroundColor={primary ? 'foreground' : 'transparent'}
      opacity={`${disabled ? 0.5 : 1} press:0.7`}
      onPress={disabled ? undefined : onPress}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      accessibilityLabel={label}
    >
      <Text
        color={primary ? 'background' : 'foreground'}
        fontSize={13}
        fontWeight="700"
        letterSpacing={1}
        textTransform="uppercase"
        textAlign="center"
      >
        {label}
      </Text>
    </XStack>
  );
}

/**
 * The lake a Report stack is about: its number, its name (a tap picks or changes it, on a create),
 * its silhouette as a mark, its section meter, and *remove* when the Post has more than one. A
 * body-less capture reads as what it is — resolved at flush — with the picker one tap away.
 */
function ReportHeader({
  post,
  credit,
  reportId,
  number,
  filled,
  onPickBody,
}: {
  post: PostSheet;
  /** The device a watch skate was recorded on, beside its lake (*Garmin fēnix 8*, B09 §7). */
  credit: string | undefined;
  reportId: string;
  number: number;
  filled: number;
  onPickBody: () => void;
}) {
  const report = post.reports.find((r) => r.id === reportId);
  const editing = post.mode.kind === 'edit';
  const body = useSheetBody(report);
  const name = report?.bodyName ?? body?.name;
  const silhouette = useMemo(() => body?.silhouette ?? null, [body]);
  if (!report) return null;
  return (
    <XStack alignItems="center" gap={10} paddingHorizontal={12} paddingTop={14} paddingBottom={8}>
      {silhouette ? (
        <YStack width={46} height={38}>
          <LakeMap data={silhouette} height={38} />
        </YStack>
      ) : null}
      <YStack flex={1} gap={2}>
        <Text
          color="foreground"
          fontSize={16}
          fontWeight="600"
          onPress={editing ? undefined : onPickBody}
          accessibilityRole={editing ? undefined : 'button'}
        >
          {name ?? (report.coord ? 'The lake you were on' : 'Which lake?')}
          {editing ? '' : '  ›'}
        </Text>
        {credit !== undefined ? (
          <Text color="foregroundMuted" fontSize={12}>
            {credit}
          </Text>
        ) : null}
        {name === undefined && report.coord ? (
          <Text color="foregroundMuted" fontSize={11}>
            Matched from your location when it posts — or pick it by name.
          </Text>
        ) : (
          <XStack gap={2}>
            {Array.from({ length: SHEET_SECTION_COUNT }, (_, k) => k).map((k) => (
              <YStack
                key={k}
                width={12}
                height={3}
                backgroundColor={k < filled ? 'foreground' : 'surfaceMuted'}
              />
            ))}
          </XStack>
        )}
      </YStack>
      <Eyebrow>
        {post.reports.length > 1 ? `${number} · ` : ''}
        {filled} / {SHEET_SECTION_COUNT}
      </Eyebrow>
      {post.reports.length > 1 && !editing ? (
        <Text
          color="foregroundMuted"
          fontSize={12}
          onPress={() => updateSheet((p) => removeReport(p, reportId))}
          accessibilityRole="button"
        >
          Remove
        </Text>
      ) : null}
    </XStack>
  );
}
