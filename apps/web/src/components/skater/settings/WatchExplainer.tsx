import type { IconDefinition } from '@fortawesome/fontawesome-svg-core';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faArrowUpRightFromSquare,
  faRoute,
  faTrashCan,
  faUser,
  faXmark,
} from '@fortawesome/sharp-light-svg-icons';
import type { WatchMakerId } from '@skating/core';
import { Button } from '@/components/kit/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/kit/dialog';
import { EXPLAINER_HEADS, WATCH_SCREEN_COPY } from '@/lib/watchWords';
import { GliTile, WatchMakerTile } from './WatchTile';

/**
 * **Before the maker's own sign-in** (board 3): what pressing *Connect* opens. Gli's icon beside the
 * maker's tile, what Gli gets, what it throws away, what other skaters see and how to stop, then
 * *Not now* or *Continue*, which mints the sign-in and leaves for the maker. The maker's trademark
 * line sits at its foot. Where the window (or the report sheet it opens over) is too short for all of
 * it, the points scroll and the foot stays, so *Continue* is always in view.
 *
 * Props only. `onContinue` is the connect itself (`connections.begin`, then off to the maker);
 * `busy` holds *Continue* while it starts, and a refusal reaches a toast from the caller.
 */
export function WatchExplainer({
  provider,
  open,
  busy,
  onOpenChange,
  onContinue,
  container,
}: {
  provider: WatchMakerId;
  open: boolean;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onContinue: () => void;
  /** A story's frame; the page otherwise. */
  container?: HTMLElement | null;
}) {
  const copy = WATCH_SCREEN_COPY[provider];
  const e = copy.explainer;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent container={container} data-slot="watch-explainer" className="w-[37.5rem]">
        <div data-slot="watch-explainer-body" className="min-h-0 overflow-y-auto">
          <div className="flex justify-end px-(--space-3_5) pt-(--space-3_5)">
            <DialogClose
              aria-label="Close"
              render={<Button variant="bare" size="icon-sm" />}
              data-attr="watch-explainer-close"
            >
              <FontAwesomeIcon icon={faXmark} />
            </DialogClose>
          </div>
          <div className="flex items-start justify-center" data-slot="watch-pair">
            <Labeled label="Gli">
              <GliTile />
            </Labeled>
            <span
              aria-hidden
              className="relative mt-[2.75rem] h-0 w-16 border-0 border-t border-dashed border-line2 after:absolute after:top-[-0.25rem] after:left-1/2 after:-ml-1 after:size-[0.4375rem] after:bg-acc after:content-['']"
            />
            <Labeled label={copy.appName}>
              <WatchMakerTile provider={provider} large />
            </Labeled>
          </div>
          <DialogTitle className="px-(--space-10) pt-(--space-4_5) text-center text-[1.3125rem] leading-[1.25] font-semibold tracking-normal normal-case [text-wrap:balance]">
            {e.title}
          </DialogTitle>
          <p className="m-0 px-[3rem] pt-(--space-2) text-center text-row leading-[1.55] text-fg1 [text-wrap:pretty]">
            {e.lede}
          </p>
          <div className="mx-(--space-6) mt-(--space-5) flex flex-col border-0 border-t border-solid border-line">
            <Point icon={faRoute} head={EXPLAINER_HEADS.get} body={e.get} />
            <Point icon={faTrashCan} head={EXPLAINER_HEADS.throwAway} body={e.throwAway} />
            <Point icon={faUser} head={EXPLAINER_HEADS.othersSee} body={e.othersSee} />
            <Point icon={faXmark} head={EXPLAINER_HEADS.stop} body={e.stop} />
          </div>
        </div>
        <div
          data-slot="watch-explainer-foot"
          // A phone gives the trademark line its own row, and the two buttons the next one.
          className="flex shrink-0 items-center gap-(--space-2_5) border-0 border-t border-solid border-line px-(--space-6) py-(--space-3) max-md:flex-wrap max-md:px-(--space-5) max-md:pb-(--space-4)"
        >
          <span className="mr-auto max-w-[18.75rem] text-[0.6875rem] leading-[1.4] text-fg3 max-md:w-full max-md:max-w-none">
            {e.trademark}
          </span>
          <DialogClose
            render={<Button className="max-md:flex-1" />}
            data-attr="watch-explainer-not-now"
          >
            Not now
          </DialogClose>
          <Button
            variant="primary"
            loading={busy}
            className="max-md:flex-1"
            onClick={onContinue}
            data-attr="watch-explainer-continue"
          >
            Continue
            <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Labeled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex w-[9.375rem] flex-col items-center gap-(--space-2_5)">
      {children}
      <span className="text-assist leading-none font-medium tracking-[0.02em] whitespace-nowrap text-fg1 normal-case">
        {label}
      </span>
    </div>
  );
}

/** One of the four. The last has no rule under it, and the space below it that the first has above. */
function Point({ icon, head, body }: { icon: IconDefinition; head: string; body: string }) {
  return (
    <div className="flex gap-(--space-3_5) border-0 border-b border-solid border-line py-(--space-3) last:border-b-0 last:pb-(--space-5)">
      <span className="flex size-7 flex-none items-center justify-center border border-solid border-line2 text-fg1">
        <FontAwesomeIcon icon={icon} className="size-3.25" />
      </span>
      <div className="min-w-0">
        <h3 className="m-0 mt-0.5 mb-1.5 text-[0.65625rem] leading-none font-semibold tracking-[0.2em] text-fg uppercase">
          {head}
        </h3>
        <p className="m-0 text-[0.84375rem] leading-normal text-fg1 [text-wrap:pretty]">{body}</p>
      </div>
    </div>
  );
}
