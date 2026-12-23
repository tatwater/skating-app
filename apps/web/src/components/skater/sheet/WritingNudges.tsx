import {
  inchesToCm,
  promiseIn,
  promiseNudge,
  type ReportSheetState,
  type SheetAction,
  selectedValues,
  thinFigureIn,
  thinFigureNudge,
} from '@skating/core';
import { type ReactNode, type RefObject, useState } from 'react';
import { create } from 'zustand';
import { Button } from '@/components/kit/button';
import { useDebounced } from '../useDebounced';

type NudgeKind = 'promise' | 'figure';

/** How long the writing has been still before a nudge speaks: never mid-sentence. */
export const NUDGE_DEBOUNCE_MS = 800;

export const NUDGE_ADD = 'Add it as an estimate';
/** What turns a nudge down: an offer is refused, a remark is heard. */
export const NUDGE_DISMISS: Record<NudgeKind, string> = { promise: 'Got it', figure: 'No thanks' };
export const NUDGE_ADDED = 'Added under Thickness, as an estimate.';

/**
 * The nudges an author turned down, by Report, for as long as this tab is open. Beside the sheet and
 * not in it: a nudge is ours, never part of what they wrote, and the story and the note share it.
 */
export const useDismissedNudges = create<{
  dismissed: Readonly<Record<string, true>>;
  dismiss: (reportId: string, kind: NudgeKind) => void;
}>((set) => ({
  dismissed: {},
  dismiss: (reportId, kind) =>
    set((s) => ({ dismissed: { ...s.dismissed, [`${reportId}:${kind}`]: true } })),
}));

/**
 * The reading the nudge adds, under a key of its own: the Thickness panel mints numbered ones, and a
 * blank editor may be open there on the next. Only ever offered with no reading, so it is never taken.
 */
export const NOTED_READING_KEY = 'reading:noted';

/**
 * Two quiet suggestions under the writing (D502): words that read as a promise about the ice (D3),
 * and a thin figure written in prose with no reading given, which the warning can't see. They only
 * suggest. Neither is a gap, neither holds a Post, and turning one down ends it for this Report.
 */
export function WritingNudges({
  reportId,
  sheet,
  text,
  dispatch,
  figure = true,
  field,
}: {
  reportId: string;
  sheet: ReportSheetState;
  text: string;
  dispatch: (action: SheetAction) => void;
  /** Off where a figure couldn't be laid to one lake: the story of a Post with several. */
  figure?: boolean;
  /** The writing's own field, where focus goes when a nudge leaves with its button. */
  field: RefObject<HTMLElement | null>;
}) {
  const still = useDebounced(text, NUDGE_DEBOUNCE_MS);
  const dismissed = useDismissedNudges((s) => s.dismissed);
  const dismiss = useDismissedNudges((s) => s.dismiss);
  const [added, setAdded] = useState(false);

  const open = (kind: NudgeKind) => dismissed[`${reportId}:${kind}`] !== true;
  // A new one waits for the pause and holds still while they write on; one taken out goes at once.
  const phrase = open('promise') && promiseIn(text) !== null ? promiseIn(still) : null;
  const measured = selectedValues(sheet, 'thickness').length > 0;
  // Said of the reading the nudge added, for as long as it is on the sheet.
  const noted =
    added &&
    sheet.fields.thickness.chips.some((c) => c.key === NOTED_READING_KEY && c.tier !== 'ghost');
  const inches =
    figure && !measured && open('figure') && thinFigureIn(text) !== null
      ? thinFigureIn(still)
      : null;

  const leave = (act: () => void) => () => {
    act();
    field.current?.focus();
  };

  return (
    <div data-slot="writing-nudges" className="flex flex-col">
      <Nudge
        kind="promise"
        words={phrase === null ? null : promiseNudge(phrase)}
        onDismiss={leave(() => dismiss(reportId, 'promise'))}
      />
      <Nudge
        kind="figure"
        words={inches !== null ? thinFigureNudge(inches) : noted ? NUDGE_ADDED : null}
        {...(inches !== null
          ? {
              onDismiss: leave(() => dismiss(reportId, 'figure')),
              action: (
                <Button
                  size="xs"
                  data-attr="nudge-add-reading"
                  onClick={leave(() => {
                    dispatch({
                      type: 'select',
                      field: 'thickness',
                      key: NOTED_READING_KEY,
                      value: { method: 'estimated', valueCm: inchesToCm(inches) },
                    });
                    setAdded(true);
                  })}
                >
                  {NUDGE_ADD}
                </Button>
              ),
            }
          : {})}
      />
    </div>
  );
}

/**
 * One nudge. Its live region is always in the page and only its words come and go, so a reader hears
 * them once, politely, after the pause, and never the buttons with them.
 */
function Nudge({
  kind,
  words,
  action,
  onDismiss,
}: {
  kind: NudgeKind;
  words: string | null;
  action?: ReactNode;
  onDismiss?: () => void;
}) {
  return (
    <div
      data-slot="writing-nudge"
      data-kind={kind}
      className={
        words === null
          ? undefined
          : 'mt-(--space-2) flex flex-col items-start gap-(--space-2) border-0 border-s-(length:--stroke-note) border-solid border-fg3 ps-(--space-3)'
      }
    >
      <p role="status" className="m-0 text-assist leading-body text-fg2 [text-wrap:pretty]">
        {words}
      </p>
      {words !== null && onDismiss !== undefined ? (
        <div className="flex flex-wrap items-center gap-(--space-2)">
          {action}
          <Button
            size="xs"
            variant="bare"
            className="text-assist"
            data-attr="nudge-dismiss"
            onClick={onDismiss}
          >
            {NUDGE_DISMISS[kind]}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
