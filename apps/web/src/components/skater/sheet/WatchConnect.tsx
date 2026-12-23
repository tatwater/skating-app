import type { WatchMakerId } from '@skating/core';
import { type ComponentType, useState } from 'react';
import { Button } from '@/components/kit/button';
import { cn } from '@/lib/utils';
import { WATCH_ROW_WORDS, WATCH_SCREEN_COPY } from '@/lib/watchWords';
import { GarminMark, MarkBox } from '../settings/brandMarks';
import { WatchExplainer } from '../settings/WatchExplainer';
import { WatchMakerTile } from '../settings/WatchTile';

/** The box both of these draw their words in: the size the photo card's drop zone is. */
const BOX = 'flex min-h-0 flex-1 flex-col overflow-y-auto border border-solid border-line';

/**
 * Side by side, the cards are a share of the window's height, so on a short one (a laptop's, under
 * its browser's bars) the prompt lies down: the tile at the left, the words and *Connect* beside it,
 * so *Connect* stays in view. It asks its own box how tall it is, which only that layout fixes;
 * stacked, the box is as tall as the prompt.
 */
const SIZED = '@min-[40rem]/which-lake:[container:prompt/size]';
const SHORT_START = '[@container_prompt_(max-height:16.5rem)]:items-start';
const SHORT_ROW = `[@container_prompt_(max-height:16.5rem)]:flex-row [@container_prompt_(max-height:16.5rem)]:p-(--space-2) [@container_prompt_(max-height:16.5rem)]:text-left ${SHORT_START}`;

/**
 * What fills *Which lake?*'s first card for someone who may connect their watch and hasn't: the
 * prompt to. *Connect* opens the explainer Settings opens, over the sheet, and its
 * *Continue* leaves for the same sign-in. The maker's tile is Settings' own, at Settings' size, its
 * app named beneath it as the explainer names it.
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
  const copy = WATCH_SCREEN_COPY[provider];
  const [explaining, setExplaining] = useState(false);
  return (
    <>
      <div data-slot="watch-connect" className={cn(BOX, SIZED)}>
        <div
          className={cn(
            'm-auto flex flex-col items-center gap-(--space-4) p-(--space-4) text-center',
            SHORT_ROW,
          )}
        >
          <div className="flex shrink-0 flex-col items-center gap-(--space-2_5)">
            <WatchMakerTile provider={provider} />
            <span className="text-assist leading-none font-medium tracking-[0.02em] whitespace-nowrap text-fg1">
              {copy.appName}
            </span>
          </div>
          <div className={cn('flex min-w-0 flex-col items-center gap-(--space-3)', SHORT_START)}>
            <p className="m-0 max-w-64 text-row leading-body font-medium text-fg [text-wrap:balance]">
              {copy.prompt}
            </p>
            <Button
              size="sm"
              variant="primary"
              data-attr="which-lake-watch-connect"
              onClick={() => setExplaining(true)}
            >
              {WATCH_ROW_WORDS.connect}
            </Button>
          </div>
        </div>
      </div>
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

/** Each maker's small mark, as Settings' *Coming soon* row draws it. */
const SOON_MARKS: Record<WatchMakerId, ComponentType> = { garmin: GarminMark };

/**
 * The same space for someone who can't connect yet (not invited, most often): that it's coming, under
 * the mark as Settings' *Coming soon* row draws it, dimmed in its box. Nothing to press.
 */
export function WatchSoon({ provider }: { provider: WatchMakerId }) {
  const Mark = SOON_MARKS[provider];
  return (
    <div data-slot="watch-soon" className={BOX}>
      <div className="m-auto flex flex-col items-center gap-(--space-3) p-(--space-4) text-center">
        <MarkBox soon>
          <Mark />
        </MarkBox>
        <p className="m-0 text-row leading-body font-medium text-fg2">
          {WATCH_SCREEN_COPY[provider].soon}
        </p>
      </div>
    </div>
  );
}
