import type { WatchMakerId } from '@skating/core';
import { type ReactNode, useState } from 'react';
import { Button } from '@/components/kit/button';
import { cn } from '@/lib/utils';
import { WATCH_ROW_WORDS, WATCH_SCREEN_COPY } from '@/lib/watchWords';
import { WatchExplainer } from '../settings/WatchExplainer';
import { WatchMakerTile } from '../settings/WatchTile';

/**
 * Side by side, the cards are a share of the window's height, so on a short one (a laptop's, under
 * its browser's bars) the box closes its gaps up to keep *Connect* in view. It asks its own box how
 * tall it is, which only that layout fixes; stacked, the box is as tall as the prompt.
 */
const SIZED = '@min-[40rem]/which-lake:[container:prompt/size]';
const SHORT =
  '[@container_prompt_(max-height:11.5rem)]:gap-(--space-2) [@container_prompt_(max-height:11.5rem)]:p-(--space-2)';

/** The maker's tile and its app's name side by side, as the sheet says whose skates these are. */
export function WatchMakerName({ provider }: { provider: WatchMakerId }) {
  return (
    <div className="flex shrink-0 items-center gap-(--space-3)">
      <WatchMakerTile provider={provider} />
      <span className="text-body leading-none font-medium whitespace-nowrap text-fg">
        {WATCH_SCREEN_COPY[provider].appName}
      </span>
    </div>
  );
}

/**
 * The first card's box for a watch that isn't connected: the maker's tile and its app's name side by
 * side, then a line and what there is to press, if anything. One layout at every size, and the tile
 * the same whoever is looking, never dimmed.
 */
function WatchBox({
  slot,
  provider,
  line,
  action,
}: {
  slot: string;
  provider: WatchMakerId;
  line: string;
  action?: ReactNode;
}) {
  return (
    <div
      data-slot={slot}
      className={cn(
        'flex min-h-0 flex-1 flex-col overflow-y-auto border border-solid border-line',
        SIZED,
      )}
    >
      <div
        className={cn(
          'm-auto flex flex-col items-center gap-(--space-4) p-(--space-4) text-center',
          SHORT,
        )}
      >
        <WatchMakerName provider={provider} />
        <p className="m-0 max-w-64 text-row leading-body text-fg1 [text-wrap:balance]">{line}</p>
        {action}
      </div>
    </div>
  );
}

/**
 * What fills *Which lake?*'s first card for someone who may connect their watch and hasn't: the
 * prompt to. *Connect* opens the explainer Settings opens, over the sheet, and its
 * *Continue* leaves for the same sign-in.
 *
 * Props only; `WatchSkates` decides who sees it and wires the connect.
 */
export function WatchConnect({
  provider,
  busy,
  onContinue,
  onCancel,
  container,
}: {
  provider: WatchMakerId;
  /** The connect is starting: *Continue* holds. */
  busy: boolean;
  onContinue: () => void;
  /** The explainer closed: call off a connect that hasn't left yet. */
  onCancel: () => void;
  /** The sheet, for the explainer to open over. */
  container?: HTMLElement | null;
}) {
  const [explaining, setExplaining] = useState(false);
  return (
    <>
      <WatchBox
        slot="watch-connect"
        provider={provider}
        line={WATCH_SCREEN_COPY[provider].prompt}
        action={
          <Button
            size="sm"
            variant="primary"
            data-attr="which-lake-watch-connect"
            onClick={() => setExplaining(true)}
          >
            {WATCH_ROW_WORDS.connect}
          </Button>
        }
      />
      <WatchExplainer
        provider={provider}
        open={explaining}
        busy={busy}
        onOpenChange={(open) => {
          setExplaining(open);
          if (!open) onCancel();
        }}
        onContinue={onContinue}
        {...(container != null ? { container } : {})}
      />
    </>
  );
}

/**
 * The same space for someone who can't connect yet (not invited, most often): the prompt's own box,
 * saying it's coming, with nothing to press.
 */
export function WatchSoon({ provider }: { provider: WatchMakerId }) {
  return <WatchBox slot="watch-soon" provider={provider} line={WATCH_SCREEN_COPY[provider].soon} />;
}
