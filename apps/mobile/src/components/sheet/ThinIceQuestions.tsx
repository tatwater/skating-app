import {
  type ReportSheetState,
  sheetReachChoices,
  sheetThinIce,
  THIN_ICE_COMPANIES,
  THIN_ICE_COMPANY_LABELS,
  THIN_ICE_GEAR,
  THIN_ICE_GEAR_LABELS,
  THIN_ICE_QUESTIONS,
  THIN_ICE_REACH_LABELS,
  type ThinIceContext,
} from '@skating/core';
import { Text, XStack, YStack } from 'tamagui';
import { audienceMoved, tapCompany, tapGear, tapReach } from '../../lib/thinIceSheet';
import { SheetChip } from './SheetChip';
import { SheetHint, SubLabel } from './SheetSection';
import type { SectionProps } from './sectionProps';

/**
 * What the author was set up for, asked wherever the report will carry the thin-ice warning (D502), by
 * the one rule that puts it there. Every part is optional and nothing about it
 * holds up a post. The answers stay in the sheet while the reading changes, and go only with a thin
 * one (`toReportInput`).
 */
export function ThinIceQuestions({
  sheet,
  dispatch,
}: {
  sheet: ReportSheetState;
  dispatch: SectionProps['dispatch'];
}) {
  if (sheetThinIce(sheet) === null) return null;
  const context = sheet.scalars.thinIceContext;
  const set = (value: ThinIceContext | undefined) =>
    dispatch({ type: 'setScalar', key: 'thinIceContext', value });
  return (
    <YStack gap="2" paddingTop="2" borderTopWidth={1} borderTopColor="border">
      {/* *How was it?* is a screen away by now, so a pick this reading changed is said here too. */}
      {audienceMoved(sheet) ? <SheetHint>{THIN_ICE_QUESTIONS.audienceMoved}</SheetHint> : null}
      <Text color="foreground" fontSize={14} fontWeight="600">
        {THIN_ICE_QUESTIONS.title}
      </Text>
      <SheetHint>{THIN_ICE_QUESTIONS.lead}</SheetHint>
      <SubLabel>{THIN_ICE_QUESTIONS.reach}</SubLabel>
      <XStack gap={6} flexWrap="wrap">
        {sheetReachChoices(sheet).map((reach) => (
          <SheetChip
            key={reach}
            label={THIN_ICE_REACH_LABELS[reach]}
            tier={context?.reach === reach ? 'solid' : undefined}
            onPress={() => set(tapReach(context, reach))}
          />
        ))}
      </XStack>
      <SubLabel>{THIN_ICE_QUESTIONS.gear}</SubLabel>
      <XStack gap={6} flexWrap="wrap">
        {THIN_ICE_GEAR.map((gear) => (
          <SheetChip
            key={gear}
            label={THIN_ICE_GEAR_LABELS[gear]}
            tier={context?.gear?.includes(gear) ? 'solid' : undefined}
            onPress={() => set(tapGear(context, gear))}
          />
        ))}
      </XStack>
      <SubLabel>{THIN_ICE_QUESTIONS.company}</SubLabel>
      <XStack gap={6} flexWrap="wrap">
        {THIN_ICE_COMPANIES.map((company) => (
          <SheetChip
            key={company}
            label={THIN_ICE_COMPANY_LABELS[company]}
            tier={context?.company === company ? 'solid' : undefined}
            onPress={() => set(tapCompany(context, company))}
          />
        ))}
      </XStack>
    </YStack>
  );
}
