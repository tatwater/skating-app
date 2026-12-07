import { Button } from '@/components/ui/button';
import { useRole } from '@/lib/useRole';
import { LockedPress } from './machinery/LockedPress';

export const FILL_HISTORY = 'Fill history';

/**
 * **Seasons' *Fill history*** — every season a watched site has no lows for, from Open-Meteo's
 * archive: an expensive run (D425). An admin who holds expensive runs presses it; one without it
 * sees it disabled, still focusable, with what it needs as its tooltip and its description
 * (`LockedPress`). A refusal that still reaches the server is the page's toast (`useSaidMutation`).
 */
export function FillHistoryPress({ busy, onPress }: { busy: boolean; onPress: () => void }) {
  const { can } = useRole();
  return <FillHistoryPressView busy={busy} onPress={onPress} canRun={can('machinery.expensive')} />;
}

/** The press from its gate — what the page draws, and what a story or a test draws. */
export function FillHistoryPressView({
  busy,
  onPress,
  canRun,
}: {
  busy: boolean;
  onPress: () => void;
  canRun: boolean;
}) {
  if (!canRun) {
    return (
      <LockedPress
        label={FILL_HISTORY}
        render={
          <Button
            variant="outline"
            size="sm"
            data-slot="fill-history-press"
            // Focusable while disabled sets `aria-disabled`, not the `disabled` the old button dims.
            className="data-disabled:cursor-not-allowed data-disabled:opacity-50"
            disabled
            focusableWhenDisabled
          />
        }
      />
    );
  }
  return (
    <Button
      variant="outline"
      size="sm"
      data-slot="fill-history-press"
      disabled={busy}
      onClick={onPress}
    >
      {FILL_HISTORY}
    </Button>
  );
}
