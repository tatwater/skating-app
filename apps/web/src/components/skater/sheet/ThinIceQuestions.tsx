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
} from '@skating/core';
import { useId } from 'react';
import { AnswerRow } from './AnswerRow';
import { patchThinIceContext, togglePick } from './accidentModel';
import { SheetHint } from './SheetPanel';

/**
 * The questions asked wherever the report will carry the thin-ice warning (D502), by the one rule that
 * puts it there: how far they went, with what, and with whom. Every one can be skipped, and none is ever a gap that holds a Post. The answers stay in the sheet if the reading is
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
  if (sheetThinIce(sheet) === null) return null;
  const context = sheet.scalars.thinIceContext ?? {};
  // Their own audience, further up the sheet, that these readings don't allow: said here, where the
  // reading that changed it was given.
  const [chosen] = selectedValues(sheet, 'suitability');
  const overruled = chosen !== undefined && !sheetAudienceChoices(sheet).includes(chosen);

  const set = (patch: Parameters<typeof patchThinIceContext>[1]) =>
    dispatch({
      type: 'setScalar',
      key: 'thinIceContext',
      value: patchThinIceContext(context, patch),
    });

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
      {/* Asked with what happened, when someone went through, and the one answer is both. */}
      {sheet.scalars.accident === undefined ? (
        <AnswerRow
          question={THIN_ICE_QUESTIONS.gear}
          options={THIN_ICE_GEAR}
          labels={THIN_ICE_GEAR_LABELS}
          chosen={(o) => context.gear?.includes(o) === true}
          onPick={(o) => set({ gear: togglePick(context.gear, o) })}
        />
      ) : null}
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
