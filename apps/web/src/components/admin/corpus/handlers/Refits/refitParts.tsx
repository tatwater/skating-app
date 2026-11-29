import { FactList } from '@/components/kit/fact-list';
import { ToolbarKeyButton } from '@/components/kit/toolbar';

import { dayMonth } from '../../../shell/consoleTime';
import type { RefitMapWords } from '../../map/RefitMap';
import { ChoiceRows } from '../ChoiceRows';
import {
  holdsRows,
  type OutlinePick,
  outlineChoices,
  type RefitLever,
  type RefitsItem,
} from './refitsModel';
import { REFIT_WORDS as W } from './refitWords';

/** The pieces the inspector and its viewer share: the map's words, the choice, the bar's button. */

/** The map's words, from the handler's. */
export const MAP_WORDS: RefitMapWords = {
  asDrawn: W.asDrawn,
  refit: W.refit,
  both: W.both,
  whichOutline: W.whichOutline,
  expand: W.expand,
  loading: W.mapLoading,
  failed: W.mapFailed,
  noOutline: W.noOutline,
};

/** "3 Feb 2026": a day with its year, as the board's *Drawn* writes it, in the reader's zone. */
export function dayMonthYear(at: number, timeZone?: string): string {
  const year = new Intl.DateTimeFormat('en-US', { year: 'numeric', timeZone }).format(at);
  return `${dayMonth(at, timeZone)} ${year}`;
}

/** The choice of outlines, shared by the pane and the viewer. */
export function OutlineChoices({
  item,
  pick,
  onPick,
  readOnly,
}: {
  item: RefitsItem;
  pick: OutlinePick | null;
  onPick: (pick: OutlinePick) => void;
  readOnly: boolean;
}) {
  return (
    <ChoiceRows
      aria-label={W.pickAnOutline}
      value={pick}
      readOnly={readOnly}
      onValueChange={onPick}
      nowLabel={W.now}
      suggestedLabel={W.suggested}
      choices={outlineChoices(item).map((c) => ({
        value: c.value,
        label: c.label,
        name: c.label,
        now: c.now,
        suggested: c.suggested,
        disabled: !readOnly && c.disabled,
        children: <FactList rows={holdsRows(c.holds)} />,
      }))}
    />
  );
}

/** The bar's one button, naming the lever (⏎ in the pane). */
export function RefitButton({
  lever,
  pending,
  onPress,
  className,
}: {
  lever: RefitLever;
  pending: boolean;
  onPress: () => void;
  className?: string;
}) {
  return (
    <ToolbarKeyButton
      data-bar-item="apply"
      className={className}
      label={lever.label}
      hotkey="⏎"
      what={lever.what}
      loading={pending}
      disabled={pending}
      onClick={onPress}
    />
  );
}

/** The map's key: each line as it is drawn; the old shore by the day the campaign moved it. */
export function refitSceneLabels(item: Pick<RefitsItem, 'cause'>, timeZone?: string) {
  return {
    drawn: W.asDrawn,
    refit: W.refit,
    before:
      item.cause === null
        ? W.shoreBefore('the move')
        : W.shoreBefore(dayMonth(item.cause.at, timeZone)),
    now: W.shoreNow,
  };
}
