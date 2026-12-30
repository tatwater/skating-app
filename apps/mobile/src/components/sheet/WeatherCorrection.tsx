import {
  fToC,
  mphToKph,
  PRECIP_LABELS,
  PRECIP_TYPES,
  type ReportConditionsInput,
  SKY_CONDITIONS,
  SKY_LABELS,
  shownTemperature,
  shownWind,
  TEMPERATURE_UNIT,
  WIND_UNIT,
} from '@skating/core';
import { useState } from 'react';
import { Platform } from 'react-native';
import { Button, Text, XStack, YStack } from 'tamagui';
import { useUnits } from '../../lib/unitsStore';
import { Input } from '../ThemedInputs';
import { SheetChip } from './SheetChip';

/**
 * A keypad with a minus on it, which the decimal pad has on neither platform: in Celsius a skating day
 * is mostly below zero. No `inputMode` beside it, which would win.
 */
const BELOW_ZERO_KEYPAD = Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'numeric';

/**
 * The weather, corrected by the author (founder call, 2026-09-21): the archive's hour is the
 * starting point, the author changes what they saw, and the block stores as `source: 'user'` — a
 * person's observation over a model's, the rule the autofill has always kept.
 *
 * The boxes are in the units they read in. One they leave alone keeps the exact figure it opened with,
 * rather than the rounded one it shows.
 */
export function WeatherCorrection({
  initial,
  onChange,
  onDone,
}: {
  initial: ReportConditionsInput;
  onChange: (next: ReportConditionsInput) => void;
  onDone: () => void;
}) {
  const units = useUnits();
  const [opened] = useState(() => {
    const { airTempC: c, windSpeedKph: kph } = initial;
    return {
      air: { shown: c === undefined ? '' : String(shownTemperature(c, units)), metric: c },
      wind: { shown: kph === undefined ? '' : String(shownWind(kph, units)), metric: kph },
    };
  });
  const [air, setAir] = useState(opened.air.shown);
  const [wind, setWind] = useState(opened.wind.shown);
  const [windDir, setWindDir] = useState(initial.windDir ?? '');
  const [sky, setSky] = useState(initial.sky);
  const [precip, setPrecip] = useState(initial.precip);

  const emit = (patch: {
    air?: string;
    wind?: string;
    windDir?: string;
    sky?: ReportConditionsInput['sky'];
    precip?: ReportConditionsInput['precip'];
  }) => {
    const t = patch.air ?? air;
    const w = patch.wind ?? wind;
    const d = patch.windDir ?? windDir;
    const s = 'sky' in patch ? patch.sky : sky;
    const p = 'precip' in patch ? patch.precip : precip;
    /** A box's number, stored metric: the exact one it opened with, until it says something else. */
    const read = (
      text: string,
      was: { shown: string; metric: number | undefined },
      fromUs: (n: number) => number,
    ) => {
      if (text === was.shown) return was.metric;
      if (text.trim() === '' || !Number.isFinite(Number(text))) return undefined;
      return units === 'metric' ? Number(text) : fromUs(Number(text));
    };
    const airTempC = read(t, opened.air, fToC);
    const windSpeedKph = read(w, opened.wind, mphToKph);
    onChange({
      ...(airTempC !== undefined ? { airTempC } : {}),
      ...(windSpeedKph !== undefined ? { windSpeedKph } : {}),
      ...(d.trim() ? { windDir: d.trim().toUpperCase() } : {}),
      ...(s !== undefined ? { sky: s } : {}),
      ...(p !== undefined ? { precip: p } : {}),
      source: 'user',
    });
  };

  return (
    <YStack gap="2-5" padding="3" borderRadius="xs" backgroundColor="surfaceMuted">
      <XStack gap="2">
        <YStack flex={1} gap="1">
          <Text color="foregroundMuted" fontSize={11}>
            Air {TEMPERATURE_UNIT[units]}
          </Text>
          <Input
            keyboardType={BELOW_ZERO_KEYPAD}
            value={air}
            onChangeText={(v) => {
              setAir(v);
              emit({ air: v });
            }}
          />
        </YStack>
        <YStack flex={1} gap="1">
          <Text color="foregroundMuted" fontSize={11}>
            Wind {WIND_UNIT[units]}
          </Text>
          <Input
            keyboardType="decimal-pad"
            inputMode="decimal"
            value={wind}
            onChangeText={(v) => {
              setWind(v);
              emit({ wind: v });
            }}
          />
        </YStack>
        <YStack flex={1} gap="1">
          <Text color="foregroundMuted" fontSize={11}>
            From
          </Text>
          <Input
            placeholder="NW"
            autoCapitalize="characters"
            value={windDir}
            onChangeText={(v) => {
              setWindDir(v);
              emit({ windDir: v });
            }}
          />
        </YStack>
      </XStack>
      <XStack gap={6} flexWrap="wrap">
        {SKY_CONDITIONS.map((s) => (
          <SheetChip
            key={s}
            compact
            label={SKY_LABELS[s]}
            tier={sky === s ? 'solid' : undefined}
            onPress={() => {
              const next = sky === s ? undefined : s;
              setSky(next);
              emit({ sky: next });
            }}
          />
        ))}
      </XStack>
      <XStack gap={6} flexWrap="wrap">
        {PRECIP_TYPES.map((p) => (
          <SheetChip
            key={p}
            compact
            label={PRECIP_LABELS[p]}
            tier={precip === p ? 'solid' : undefined}
            onPress={() => {
              const next = precip === p ? undefined : p;
              setPrecip(next);
              emit({ precip: next });
            }}
          />
        ))}
      </XStack>
      <Button size="sm" alignSelf="flex-start" onPress={onDone}>
        Done
      </Button>
    </YStack>
  );
}
