import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  ACCIDENT_MARK,
  ACCIDENT_QUESTIONS,
  ACCIDENT_READ,
  ACCIDENT_RESCUE_MAX_CHARS,
  ACCIDENT_STORY_TITLE,
  accidentHereLine,
  accidentPinLine,
  type FeedCardData,
  flushErrorMessage,
} from '@skating/core';
import { useMutation, useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Button, Paragraph, Text, XStack, YStack } from 'tamagui';
import { hideFromAccidentStrip } from '../lib/accidentStripStore';
import { rescueToSave, type AccidentStory as Story } from '../lib/accidentView';
import { cachedBodyTimeZone } from '../lib/bodyCache';
import { useSignedInArgs } from '../lib/signedInArgs';
import { Badge, Section } from './detailUi';
import { FeedCard } from './FeedCard';
import { SheetHint } from './sheet/SheetSection';
import { TextArea } from './ThemedInputs';
import { useToast } from './Toast';

/** The lake's own zone for an accident's day (D503), from the phone's copy when there is no signal. */
export function useAccidentTimeZone(waterBodyId: string | undefined): string {
  return useLakeTimeZone(waterBodyId) ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** The lake's own, `null` for one whose isn't known, and `undefined` until that's been asked. */
export function useLakeTimeZone(waterBodyId: string | undefined): string | null | undefined {
  const live = useQuery(
    api.waterBodies.timeZone,
    waterBodyId !== undefined ? { waterBodyId: waterBodyId as Id<'waterBodies'> } : 'skip',
  );
  return live ?? (waterBodyId !== undefined ? cachedBodyTimeZone(waterBodyId) : null) ?? live;
}

/** The first mark on a card or a row, ahead of *Don't go* (D503). */
export function AccidentMark() {
  return <Badge tone="danger">{ACCIDENT_MARK}</Badge>;
}

/**
 * *What happened* on a report (D503): the author's answers in core's words, and for the author, who
 * helped, to add or change any time later. How everyone is isn't here, on their own page either.
 */
export function AccidentStorySection({
  story,
  reportId,
  rescue,
  canEdit,
}: {
  story: Story;
  reportId: string;
  /** Who helped, as it stands, for the author to change. */
  rescue: string | undefined;
  canEdit: boolean;
}) {
  return (
    <Section label={ACCIDENT_STORY_TITLE}>
      <YStack gap="2">
        <YStack>
          <Text color="foreground" fontWeight="600" fontSize={16}>
            {story.lead}
          </Text>
          <Text color="foregroundMuted" fontSize={13}>
            {story.when}
          </Text>
        </YStack>
        {story.rows.map((row) => (
          <YStack key={row.label}>
            <Text color="foregroundMuted" fontSize={12}>
              {row.label}
            </Text>
            {row.value ? <Text color="foreground">{row.value}</Text> : null}
            {row.note ? <Paragraph color="foreground">{row.note}</Paragraph> : null}
          </YStack>
        ))}
        {story.rescueLine ? (
          <Text color="foregroundMuted" fontSize={12}>
            {story.rescueLine}
          </Text>
        ) : null}
        {canEdit ? <RescueEditor reportId={reportId} rescue={rescue} /> : null}
      </YStack>
    </Section>
  );
}

function RescueEditor({ reportId, rescue }: { reportId: string; rescue: string | undefined }) {
  const setRescue = useMutation(api.accidents.setRescue);
  const toast = useToast();
  /** What is being written, or `null` while the box is closed. */
  const [text, setText] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  if (text === null)
    return (
      <XStack>
        <Button size="sm" variant="outlined" onPress={() => setText(rescue ?? '')}>
          {rescue === undefined ? ACCIDENT_QUESTIONS.rescueLater : 'Change who helped'}
        </Button>
      </XStack>
    );
  const save = async () => {
    setSaving(true);
    try {
      await setRescue({ reportId: reportId as Id<'reports'>, rescue: rescueToSave(text) });
      setText(null);
    } catch (error) {
      // What they wrote stays in the box.
      toast(flushErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };
  return (
    <YStack gap="2">
      <TextArea
        value={text}
        onChangeText={setText}
        maxLength={ACCIDENT_RESCUE_MAX_CHARS}
        placeholder={ACCIDENT_QUESTIONS.rescue}
        accessibilityLabel={ACCIDENT_QUESTIONS.rescue}
      />
      <SheetHint>{ACCIDENT_QUESTIONS.rescueThanks}</SheetHint>
      <XStack gap="2">
        <Button
          size="sm"
          backgroundColor="primary"
          color="primaryForeground"
          disabled={saving}
          onPress={() => void save()}
        >
          {saving ? 'Saving…' : 'Save'}
        </Button>
        <Button size="sm" variant="quiet" disabled={saving} onPress={() => setText(null)}>
          Cancel
        </Button>
      </XStack>
    </YStack>
  );
}

function ReadLink({ onPress }: { onPress: () => void }) {
  return (
    <Text color="primary" onPress={onPress} accessibilityRole="link">
      {ACCIDENT_READ}
    </Text>
  );
}

/** One card of the strip above Latest: the report's own card, to read or to put away on this phone. */
export function AccidentStripCard({
  data,
  now,
  onOpen,
}: {
  data: FeedCardData;
  now: number;
  onOpen: () => void;
}) {
  return (
    <YStack
      gap="2"
      padding="2"
      borderWidth={2}
      borderColor="danger"
      borderRadius="4"
      backgroundColor="surface"
    >
      <FeedCard data={data} now={now} onOpen={onOpen} />
      <XStack justifyContent="space-between" alignItems="center" paddingHorizontal="2">
        <ReadLink onPress={onOpen} />
        <Button size="sm" variant="quiet" onPress={() => hideFromAccidentStrip(data.reportId)}>
          Hide
        </Button>
      </XStack>
    </YStack>
  );
}

/** The lake page's line about a recent one. With none it says nothing at all (D3). */
export function AccidentHere({ waterBodyId }: { waterBodyId: string }) {
  const accident = useQuery(api.accidents.forBody, {
    waterBodyId: waterBodyId as Id<'waterBodies'>,
  });
  return accident ? <AccidentLine accident={accident} /> : null;
}

/** That someone went through, when, and the way to their report. `where` is for one read off its lake's page. */
export function AccidentLine({
  accident,
  where,
}: {
  accident: NonNullable<FunctionReturnType<typeof api.accidents.forBody>>;
  where?: string;
}) {
  const router = useRouter();
  return (
    <YStack gap="1" padding="3" borderWidth={1} borderColor="danger" borderRadius="4">
      <Text color="foreground" fontWeight="600">
        {accidentHereLine(accident, accident.timeZone, Date.now(), where)}
      </Text>
      <ReadLink
        onPress={() =>
          router.navigate({ pathname: '/report/[id]', params: { id: accident.reportId } })
        }
      />
    </YStack>
  );
}

/** What the pin itself says, in the hazard drawer, with its report while there is one to read. */
export function AccidentPinNote({
  waterBodyId,
  wentThroughAt,
  reportId,
}: {
  waterBodyId: string;
  wentThroughAt: number;
  reportId: string | undefined;
}) {
  const router = useRouter();
  const timeZone = useAccidentTimeZone(waterBodyId);
  const report = useQuery(
    api.reports.get,
    useSignedInArgs(reportId !== undefined ? { reportId: reportId as Id<'reports'> } : 'skip'),
  );
  // Its report was taken down: the pin stays and this line goes with the story (D503).
  if (report === null) return null;
  return (
    <YStack gap="1">
      <Text color="foreground" fontWeight="600">
        {accidentPinLine(wentThroughAt, timeZone, Date.now())}
      </Text>
      {report && reportId !== undefined ? (
        <ReadLink
          onPress={() => router.navigate({ pathname: '/report/[id]', params: { id: reportId } })}
        />
      ) : null}
    </YStack>
  );
}
