import { UNITS, UNITS_LABELS, UNITS_SETTING, type Units } from '@skating/core';

import { RadioGroup, RadioRow } from '../../kit/radio';
import { Section } from '../../kit/section-slug';
import { Block, BlockText } from './SettingsParts';

/** **Units** (Settings › Account): one choice for everything read and typed. Saves on the pick. */
export function UnitsSection({
  units,
  onChange,
}: {
  units: Units;
  onChange: (units: Units) => void;
}) {
  return (
    <Section title={UNITS_SETTING.label}>
      <Block>
        <BlockText>{UNITS_SETTING.hint}</BlockText>
        <RadioGroup
          aria-label={UNITS_SETTING.label}
          value={units}
          onValueChange={(next) => onChange(next as Units)}
        >
          {UNITS.map((option) => (
            <RadioRow
              key={option}
              value={option}
              label={UNITS_LABELS[option]}
              data-attr={`settings-units-${option}`}
            />
          ))}
        </RadioGroup>
      </Block>
    </Section>
  );
}
