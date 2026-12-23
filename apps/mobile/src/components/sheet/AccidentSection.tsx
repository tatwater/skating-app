import DateTimePicker from '@react-native-community/datetimepicker';
import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  ACCIDENT_EXIT_LABELS,
  ACCIDENT_EXITS,
  ACCIDENT_NOTE_MAX_CHARS,
  ACCIDENT_OUTCOME_LABELS,
  ACCIDENT_OUTCOMES,
  ACCIDENT_QUESTIONS,
  ACCIDENT_REASON_LABELS,
  ACCIDENT_REASONS,
  ACCIDENT_RESCUE_MAX_CHARS,
  ACCIDENT_WHO,
  ACCIDENT_WHO_LABELS,
  type AccidentInput,
  formatSkateTime,
  isGraveOutcome,
  selectedValues,
} from '@skating/core';
import { useQuery } from 'convex/react';
import { useEffect, useState } from 'react';
import { Linking } from 'react-native';
import { Button, Text, XStack, YStack } from 'tamagui';
import {
  accidentSpotOf,
  pinsHeldElsewhere,
  placedSpotFor,
  withAccidentSpot,
} from '../../lib/accidentPin';
import { removeAccidentSection } from '../../lib/accidentPinActions';
import {
  accidentAtFor,
  accidentNeedsEnd,
  addAccident,
  rebasedAccidentAt,
  setAccidentAt,
  tapAccidentList,
  tapAccidentOutcome,
  writeAccidentText,
} from '../../lib/accidentSheet';
import { listDrafts, listHazardItems } from '../../lib/draftStore';
import { getSheet } from '../../lib/sheetStore';
import { AccidentRow } from '../AccidentRow';
import { useOfflineDrafts } from '../OfflineDraftsContext';
import { TextArea } from '../ThemedInputs';
import { useToast } from '../Toast';
import { AccidentSpot, useCanPin } from './AccidentSpot';
import { AccidentWaitWords } from './AccidentWait';
import { SheetChip } from './SheetChip';
import { SheetHint, SheetSection, SubLabel } from './SheetSection';
import type { SectionProps } from './sectionProps';

const DAY = 24 * 60 * 60 * 1000;

/**
 * *Someone went through the ice* (D503). Not one of the sheet's counted sections: one quiet row until
 * it is added, and nothing but who went in is asked for by *Post*. What readers see of it is
 * `accidentRows`; how everyone is stays with the author and staff.
 */
export function AccidentSection(props: SectionProps & { needed: boolean }) {
  const { report, setReport } = props;
  if (report.sheet.scalars.accident !== undefined) return <Section {...props} />;
  return (
    <YStack borderTopWidth={1} borderTopColor="border">
      <AccidentRow onAdd={() => setReport((r) => ({ ...r, sheet: addAccident(r.sheet) }))} />
    </YStack>
  );
}

function Section({
  report,
  dispatch,
  setReport,
  editing,
  needed,
}: SectionProps & { needed: boolean }) {
  const { sheet } = report;
  const accident = sheet.scalars.accident as AccidentInput;
  const toast = useToast();
  const { refresh } = useOfflineDrafts();
  const canPin = useCanPin();
  const [open, setOpen] = useState(true);
  const [unsure, setUnsure] = useState(false);
  const [picking, setPicking] = useState(false);
  const [end] = selectedValues(sheet, 'endTime');
  const set = (value: AccidentInput) => dispatch({ type: 'setScalar', key: 'accident', value });
  usePlacedSpot({ report, setReport, editing });

  // They gave an o'clock and never a date, so the date follows the end time when that moves.
  useEffect(() => {
    const at = rebasedAccidentAt(accident.at, end?.ms, Date.now());
    if (at !== null)
      dispatch(
        { type: 'setScalar', key: 'accident', value: setAccidentAt(accident, at) },
        { quiet: true },
      );
  }, [accident, end?.ms, dispatch]);

  const remove = () => {
    // The pin may be warning someone by now, so it isn't taken back with the words (D3).
    if (removeAccidentSection(report.id)) toast('The spot stays on the map.');
    refresh();
  };
  const [before, after] = ACCIDENT_QUESTIONS.emergency.split('911');

  return (
    <SheetSection
      label={ACCIDENT_QUESTIONS.row}
      summary={accident.who.map((w) => ACCIDENT_WHO_LABELS[w]).join(' · ')}
      collapsed={!open}
      onToggle={() => setOpen(!open)}
      gap={needed}
    >
      <Text
        color="foreground"
        fontSize={14}
        fontWeight="600"
        onPress={() => void Linking.openURL('tel:911').catch(() => {})}
        accessibilityRole="link"
      >
        {before}
        <Text color="danger" fontWeight="700" textDecorationLine="underline">
          911
        </Text>
        {after}
      </Text>

      <SubLabel>{ACCIDENT_QUESTIONS.who}</SubLabel>
      <XStack gap={6} flexWrap="wrap">
        {ACCIDENT_WHO.map((who) => (
          <SheetChip
            key={who}
            label={ACCIDENT_WHO_LABELS[who]}
            tier={accident.who.includes(who) ? 'solid' : undefined}
            onPress={() => set(tapAccidentList(accident, 'who', who))}
          />
        ))}
      </XStack>
      {accident.who.includes('companion') ? (
        <SheetHint>{ACCIDENT_QUESTIONS.companion}</SheetHint>
      ) : null}

      <SubLabel>{ACCIDENT_QUESTIONS.at}</SubLabel>
      <XStack gap={6} flexWrap="wrap">
        <SheetChip
          compact
          label={accident.at !== undefined ? formatSkateTime(accident.at) : 'A time'}
          tier={accident.at !== undefined ? 'solid' : undefined}
          onPress={() => setPicking(true)}
        />
        <SheetChip
          compact
          label={ACCIDENT_QUESTIONS.atUnsure}
          tier={unsure && accident.at === undefined ? 'solid' : undefined}
          onPress={() => {
            setUnsure(!unsure || accident.at !== undefined);
            setPicking(false);
            set(setAccidentAt(accident, undefined));
          }}
        />
      </XStack>
      {picking ? (
        <DateTimePicker
          value={new Date(accident.at ?? end?.ms ?? Date.now())}
          mode="time"
          onChange={(event, date) => {
            setPicking(false);
            if (event.type === 'dismissed' || !date) return;
            setUnsure(false);
            set(setAccidentAt(accident, accidentAtFor(date, end?.ms, Date.now())));
          }}
        />
      ) : null}
      <SheetHint>{ACCIDENT_QUESTIONS.atHint}</SheetHint>
      {unsure && accidentNeedsEnd(sheet) ? (
        <SheetHint>Then just say when you came off the ice, under When.</SheetHint>
      ) : null}

      <SubLabel>{ACCIDENT_QUESTIONS.outcome}</SubLabel>
      <XStack gap={6} flexWrap="wrap">
        {ACCIDENT_OUTCOMES.map((outcome) => (
          <SheetChip
            key={outcome}
            label={ACCIDENT_OUTCOME_LABELS[outcome]}
            tier={accident.outcome === outcome ? 'solid' : undefined}
            onPress={() => set(tapAccidentOutcome(accident, outcome))}
          />
        ))}
      </XStack>
      <SheetHint>{ACCIDENT_QUESTIONS.outcomeHint}</SheetHint>
      {isGraveOutcome(accident.outcome) ? <AccidentWaitWords report={report} /> : null}

      {canPin ? (
        <>
          <SubLabel>{ACCIDENT_QUESTIONS.where}</SubLabel>
          <AccidentSpot
            report={report}
            editing={editing}
            offerNow={isGraveOutcome(accident.outcome)}
          />
        </>
      ) : null}

      <SubLabel>{ACCIDENT_QUESTIONS.why}</SubLabel>
      <XStack gap={6} flexWrap="wrap">
        {ACCIDENT_REASONS.map((reason) => (
          <SheetChip
            key={reason}
            label={ACCIDENT_REASON_LABELS[reason]}
            tier={accident.whyWeak?.includes(reason) ? 'solid' : undefined}
            onPress={() => set(tapAccidentList(accident, 'whyWeak', reason))}
          />
        ))}
      </XStack>
      <TextArea
        placeholder={ACCIDENT_QUESTIONS.whyNote}
        accessibilityLabel={ACCIDENT_QUESTIONS.whyNote}
        value={accident.whyNote ?? ''}
        maxLength={ACCIDENT_NOTE_MAX_CHARS}
        onChangeText={(text) => set(writeAccidentText(accident, 'whyNote', text))}
      />

      <SubLabel>{ACCIDENT_QUESTIONS.out}</SubLabel>
      <XStack gap={6} flexWrap="wrap">
        {ACCIDENT_EXITS.map((exit) => (
          <SheetChip
            key={exit}
            label={ACCIDENT_EXIT_LABELS[exit]}
            tier={accident.gotOut?.includes(exit) ? 'solid' : undefined}
            onPress={() => set(tapAccidentList(accident, 'gotOut', exit))}
          />
        ))}
      </XStack>
      <TextArea
        placeholder={ACCIDENT_QUESTIONS.outNote}
        accessibilityLabel={ACCIDENT_QUESTIONS.outNote}
        value={accident.gotOutNote ?? ''}
        maxLength={ACCIDENT_NOTE_MAX_CHARS}
        onChangeText={(text) => set(writeAccidentText(accident, 'gotOutNote', text))}
      />

      <SubLabel>{ACCIDENT_QUESTIONS.rescue}</SubLabel>
      <TextArea
        placeholder={ACCIDENT_QUESTIONS.rescueHint}
        accessibilityLabel={ACCIDENT_QUESTIONS.rescue}
        value={accident.rescue ?? ''}
        maxLength={ACCIDENT_RESCUE_MAX_CHARS}
        onChangeText={(text) => set(writeAccidentText(accident, 'rescue', text))}
      />
      <SheetHint>{ACCIDENT_QUESTIONS.rescueThanks}</SheetHint>

      <SheetHint>{ACCIDENT_QUESTIONS.foot}</SheetHint>
      <XStack>
        <Button size="sm" variant="quiet" onPress={remove}>
          {ACCIDENT_QUESTIONS.remove}
        </Button>
      </XStack>
    </SheetSection>
  );
}

/**
 * A spot put on the map before the app was closed, taken up again (`placedSpotFor`): the report carries
 * it, and nobody is asked twice. With no signal it finds the ones still on this phone.
 */
function usePlacedSpot({
  report,
  setReport,
  editing,
}: Pick<SectionProps, 'report' | 'setReport' | 'editing'>) {
  const { waterBodyId } = report.sheet;
  const looking =
    !editing && waterBodyId !== undefined && accidentSpotOf(report.sheet) === undefined;
  const [end] = selectedValues(report.sheet, 'endTime');
  const [openedAt] = useState(() => Date.now());
  const around = end?.ms ?? report.sheet.scalars.accident?.at ?? openedAt;
  const own = useQuery(
    api.hazards.listBundleCandidates,
    looking
      ? {
          waterBodyId: waterBodyId as Id<'waterBodies'>,
          skateEndTime: around,
          skateStartTime: around - DAY,
        }
      : 'skip',
  );
  useEffect(() => {
    if (!looking || waterBodyId === undefined) return;
    const spot = placedSpotFor({
      waterBodyId,
      items: listHazardItems(),
      own: own ?? [],
      around,
      taken: pinsHeldElsewhere(listDrafts(), getSheet(), report.id),
    });
    if (spot === undefined) return;
    setReport((r) => ({ ...r, sheet: withAccidentSpot(r.sheet, spot) }), { quiet: true });
  }, [looking, waterBodyId, own, around, report.id, setReport]);
}
