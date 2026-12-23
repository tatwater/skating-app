import { faRoute } from '@fortawesome/sharp-light-svg-icons';
import type { WatchMakerId } from '@skating/core';
import { type ComponentType, type ReactNode, useState } from 'react';
import { Button } from '@/components/kit/button';
import { cn } from '@/lib/utils';
import { WATCH_CARD_WORDS, WATCH_ROW_WORDS, WATCH_SCREEN_COPY } from '@/lib/watchWords';
import { GarminMark, MarkBox } from '../settings/brandMarks';
import { WatchExplainer } from '../settings/WatchExplainer';
import { WatchMakerTile } from '../settings/WatchTile';
import { Card } from './WhichLakeCards';

/**
 * The cards are a share of the window's height, so on a short one (a laptop's, under its browser's
 * bars) the prompt lies down: the tile at the left, the words and *Connect* beside it, so *Connect*
 * stays in view. On a phone the card is as tall as it needs to be.
 */
const SHORT_BOX = 'md:[@media(max-height:50.5rem)]:p-(--space-2)';
const SHORT_START = 'md:[@media(max-height:50.5rem)]:items-start';
const SHORT_ROW = `md:[@media(max-height:50.5rem)]:flex-row md:[@media(max-height:50.5rem)]:gap-(--space-4) md:[@media(max-height:50.5rem)]:text-left ${SHORT_START}`;

/** The box both of these cards draw their words in: the size the photo card's drop zone is. */
const BOX =
  'flex min-h-0 flex-1 flex-col overflow-y-auto border border-solid border-line p-(--space-4)';

/**
 * *Which lake?*'s first card for someone who may connect their watch and hasn't: the prompt to, with
 * the GPX import at its foot. *Connect* opens the explainer Settings opens, over the sheet, and its
 * *Continue* leaves for the same sign-in. The maker's tile is Settings' own, at Settings' size, its
 * app named beneath it as the explainer names it.
 *
 * Props only; `WatchSkates` decides who sees it and wires the connect.
 */
export function WatchConnectCard({
  provider,
  busy,
  onContinue,
  foot,
  container,
}: {
  provider: WatchMakerId;
  /** The connect is starting: *Continue* holds. */
  busy: boolean;
  onContinue: () => void;
  foot: ReactNode;
  /** The sheet, for the explainer to open over. */
  container?: HTMLElement | null;
}) {
  const copy = WATCH_SCREEN_COPY[provider];
  const [explaining, setExplaining] = useState(false);
  return (
    <Card icon={faRoute} title={WATCH_CARD_WORDS.title} sub={WATCH_CARD_WORDS.sub} foot={foot}>
      <div data-slot="watch-connect" className={cn(BOX, SHORT_BOX)}>
        <div
          className={cn('m-auto flex flex-col items-center gap-(--space-4) text-center', SHORT_ROW)}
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
        onOpenChange={setExplaining}
        onContinue={onContinue}
        {...(container != null ? { container } : {})}
      />
    </Card>
  );
}

/** Each maker's small mark, as Settings' *Coming soon* row draws it. */
const SOON_MARKS: Record<WatchMakerId, ComponentType> = { garmin: GarminMark };

/**
 * The same card for someone who can't connect yet (not invited, most often): that it's coming, under
 * the mark as Settings' *Coming soon* row draws it, dimmed in its box. Nothing to press but the GPX
 * import at the foot.
 */
export function WatchSoonCard({ provider, foot }: { provider: WatchMakerId; foot: ReactNode }) {
  const Mark = SOON_MARKS[provider];
  return (
    <Card icon={faRoute} title={WATCH_CARD_WORDS.title} sub={WATCH_CARD_WORDS.sub} foot={foot}>
      <div data-slot="watch-soon" className={BOX}>
        <div className="m-auto flex flex-col items-center gap-(--space-3) text-center">
          <MarkBox soon>
            <Mark />
          </MarkBox>
          <p className="m-0 text-row leading-body font-medium text-fg2">
            {WATCH_SCREEN_COPY[provider].soon}
          </p>
        </div>
      </div>
    </Card>
  );
}
