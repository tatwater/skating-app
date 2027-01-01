import { useRouter } from 'expo-router';
import { Text, YStack } from 'tamagui';

import type { ReportHazardRow, ReportHazardsView } from '../lib/reportHazardsView';
import { Section } from './detailUi';

/** The hazards on a report's page: its own, then the ones its author marked that day apart from it (D655). */
export function ReportHazards({ view }: { view: ReportHazardsView }) {
  if (view.filed.length + view.also.length === 0) return null;
  return (
    <Section label="Hazards">
      <YStack gap="2">
        {view.filed.map((row) => (
          <Row key={row.id} row={row} />
        ))}
        {view.also.length > 0 ? (
          <YStack gap="2">
            <Text color="foregroundMuted" fontSize={13} fontWeight="600">
              {view.alsoLabel}
            </Text>
            {view.also.map((row) => (
              <Row key={row.id} row={row} />
            ))}
          </YStack>
        ) : null}
      </YStack>
    </Section>
  );
}

function Row({ row }: { row: ReportHazardRow }) {
  const router = useRouter();
  const open = () => router.navigate({ pathname: '/hazard/[id]', params: { id: row.id } });
  return (
    <YStack gap="0-5" onPress={open} accessible accessibilityRole="button">
      <Text color="foreground" textDecorationLine="underline">
        {row.label}
      </Text>
      <Text color="foregroundMuted" fontSize={13}>
        {row.detail}
      </Text>
      {row.words !== undefined ? <Text color="foreground">{row.words}</Text> : null}
      {row.too !== undefined ? (
        <Text color="foregroundMuted" fontSize={13}>
          {row.too}
        </Text>
      ) : null}
    </YStack>
  );
}
