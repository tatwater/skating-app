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
import { useId, useState } from 'react';
import { Button } from '@/components/kit/button';
import { Input } from '@/components/kit/input';
import { useUnits } from '@/lib/units';
import { SheetChip } from './SheetChip';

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
  const id = useId();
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
    <div
      data-slot="weather-correction"
      className="flex flex-col gap-(--space-2_5) border border-solid border-line2 bg-panel p-(--space-3)"
    >
      <div className="flex gap-(--space-2)">
        <label
          htmlFor={`${id}-air`}
          className="flex flex-1 flex-col gap-(--space-1) text-kick leading-none font-medium tracking-head text-fg3 uppercase"
        >
          Air {TEMPERATURE_UNIT[units]}
          <Input
            id={`${id}-air`}
            // A phone's decimal pad has no minus on it, and in Celsius most skating days need one.
            inputMode={units === 'metric' ? 'text' : 'decimal'}
            value={air}
            onChange={(e) => {
              setAir(e.target.value);
              emit({ air: e.target.value });
            }}
          />
        </label>
        <label
          htmlFor={`${id}-wind`}
          className="flex flex-1 flex-col gap-(--space-1) text-kick leading-none font-medium tracking-head text-fg3 uppercase"
        >
          Wind {WIND_UNIT[units]}
          <Input
            id={`${id}-wind`}
            inputMode="decimal"
            value={wind}
            onChange={(e) => {
              setWind(e.target.value);
              emit({ wind: e.target.value });
            }}
          />
        </label>
        <label
          htmlFor={`${id}-windDir`}
          className="flex flex-1 flex-col gap-(--space-1) text-kick leading-none font-medium tracking-head text-fg3 uppercase"
        >
          From
          <Input
            id={`${id}-windDir`}
            placeholder="NW"
            value={windDir}
            onChange={(e) => {
              setWindDir(e.target.value);
              emit({ windDir: e.target.value });
            }}
          />
        </label>
      </div>
      <div className="flex flex-wrap gap-(--space-1_5)">
        {SKY_CONDITIONS.map((s) => (
          <SheetChip
            key={s}
            compact
            label={SKY_LABELS[s]}
            {...(sky === s ? { tier: 'solid' as const } : {})}
            onClick={() => {
              const next = sky === s ? undefined : s;
              setSky(next);
              emit({ sky: next });
            }}
          />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-(--space-1_5)">
        {PRECIP_TYPES.map((p) => (
          <SheetChip
            key={p}
            compact
            label={PRECIP_LABELS[p]}
            {...(precip === p ? { tier: 'solid' as const } : {})}
            onClick={() => {
              const next = precip === p ? undefined : p;
              setPrecip(next);
              emit({ precip: next });
            }}
          />
        ))}
        <Button size="sm" className="ml-auto" data-attr="weather-correct-done" onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}
