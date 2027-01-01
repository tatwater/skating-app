import type { ComponentProps } from 'react';

import { Field, FieldDescription, FieldLabel, Input } from '@/components/kit/input';

/** One line of the camera form: its label, its field, and a hint when it needs one. */
export function CamText({
  label,
  hint,
  maxLength,
  onText,
  ...input
}: {
  label: string;
  hint?: string;
  maxLength: number;
  onText: (text: string) => void;
} & Omit<ComponentProps<typeof Input>, 'maxLength' | 'onChange'>) {
  return (
    <Field>
      <FieldLabel>{label}</FieldLabel>
      <Input {...input} maxLength={maxLength} onChange={(e) => onText(e.currentTarget.value)} />
      {hint !== undefined && <FieldDescription>{hint}</FieldDescription>}
    </Field>
  );
}
