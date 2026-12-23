import {
  type ReportSheetState,
  type SheetAction,
  selectedValues,
  sheetAudienceChoices,
  sheetThinIce,
  THIN_ICE_COMPANIES,
  THIN_ICE_COMPANY_LABELS,
  THIN_ICE_GEAR,
  THIN_ICE_GEAR_LABELS,
  THIN_ICE_QUESTIONS,
  THIN_ICE_REACH_LABELS,
  THIN_ICE_REACHES,
  type ThinIceContext,
} from '@skating/core';
import { useId } from 'react';
import { SheetChip } from './SheetChip';
import { SheetHint, SubLabel } from './SheetPanel';

/**
 * The questions asked under 2″ (D502): how far they went, with what, and with whom. Every one can be
 * skipped, and none is ever a gap that holds a Post. The answers stay in the sheet if the reading is
 * corrected upward, and are sent only with a thin one (core `toReportInput`).
 */
export function ThinIceQuestions({
  sheet,
  dispatch,
}: {
  sheet: ReportSheetState;
  dispatch: (action: SheetAction) => void;
}) {
  const titleId = useId();
  if (!sheetThinIce(sheet)?.underTwo) return null;
  const context = sheet.scalars.thinIceContext ?? {};
  // Their own audience, further up the sheet, that these readings don't allow: said here, where the
  // reading that changed it was given.
  const [chosen] = selectedValues(sheet, 'suitability');
  const overruled = chosen !== undefined && !sheetAudienceChoices(sheet).includes(chosen);

  /** One answer given, changed or (absent) taken back; nothing said at all is no context. */
  const set = (patch: { [K in keyof ThinIceContext]: ThinIceContext[K] | undefined }) => {
    const next = Object.fromEntries(
      Object.entries({ ...context, ...patch }).filter(([, v]) => v !== undefined),
    ) as ThinIceContext;
    dispatch({
      type: 'setScalar',
      key: 'thinIceContext',
      value: Object.keys(next).length > 0 ? next : undefined,
    });
  };
  const gear = context.gear ?? [];

  return (
    <section
      aria-labelledby={titleId}
      data-slot="thin-ice-questions"
      className="mt-(--space-1_5) flex flex-col gap-(--space-2) border-0 border-s-(length:--stroke-note) border-solid border-warn ps-(--space-3)"
    >
      <h3 id={titleId} className="m-0 text-row leading-body font-semibold text-fg">
        {THIN_ICE_QUESTIONS.title}
      </h3>
      <SheetHint>{THIN_ICE_QUESTIONS.lead}</SheetHint>
      {overruled ? <SheetHint>{THIN_ICE_QUESTIONS.audienceMoved}</SheetHint> : null}
      <AnswerRow
        question={THIN_ICE_QUESTIONS.reach}
        options={THIN_ICE_REACHES}
        labels={THIN_ICE_REACH_LABELS}
        chosen={(o) => context.reach === o}
        onPick={(o) => set({ reach: context.reach === o ? undefined : o })}
      />
      <AnswerRow
        question={THIN_ICE_QUESTIONS.gear}
        options={THIN_ICE_GEAR}
        labels={THIN_ICE_GEAR_LABELS}
        chosen={(o) => gear.includes(o)}
        onPick={(o) => {
          const next = gear.includes(o) ? gear.filter((g) => g !== o) : [...gear, o];
          set({ gear: next.length > 0 ? next : undefined });
        }}
      />
      <AnswerRow
        question={THIN_ICE_QUESTIONS.company}
        options={THIN_ICE_COMPANIES}
        labels={THIN_ICE_COMPANY_LABELS}
        chosen={(o) => context.company === o}
        onPick={(o) => set({ company: context.company === o ? undefined : o })}
      />
    </section>
  );
}

/** One question and its chips, named for a reader as a group. */
function AnswerRow<T extends string>({
  question,
  options,
  labels,
  chosen,
  onPick,
}: {
  question: string;
  options: readonly T[];
  labels: Record<T, string>;
  chosen: (option: T) => boolean;
  onPick: (option: T) => void;
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset's own box and legend fight the chip row.
    <div role="group" aria-label={question} className="flex flex-col gap-2">
      <SubLabel>{question}</SubLabel>
      <div className="flex flex-wrap gap-1.5">
        {options.map((option) => (
          <SheetChip
            key={option}
            compact
            label={labels[option]}
            {...(chosen(option) ? { tier: 'solid' as const } : {})}
            onClick={() => onPick(option)}
          />
        ))}
      </div>
    </div>
  );
}
