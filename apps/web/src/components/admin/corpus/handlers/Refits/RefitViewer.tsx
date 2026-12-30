import { type ReactElement, type ReactNode, useLayoutEffect, useRef, useState } from 'react';

import { Button } from '@/components/kit/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/kit/dialog';
import { FactList } from '@/components/kit/fact-list';
import { Kbd } from '@/components/kit/kbd';
import { PersonLockup } from '@/components/kit/person-lockup';
import { Section } from '@/components/kit/section-slug';

import { LinkChip } from '../../../inbox/blocks/LinkChip';
import { dayMonth } from '../../../shell/consoleTime';
import { RefitMapBar } from '../../map/RefitMap';
import type { RefitShow } from '../../map/refitScene';
import { dayMonthYear, MAP_WORDS, OutlineChoices } from './refitParts';
import {
  campaignProse,
  drewBy,
  type OutlinePick,
  type RefitLever,
  type RefitsItem,
  viewerRows,
} from './refitsModel';
import { REFIT_WORDS as W } from './refitWords';

/**
 * **The re-fit's map, opened large** (board 4.6's `?map=1`, the kit's viewer dialog): the stage on
 * the left — the switch and the map's key on its bar, the map filling the rest — and beside it the
 * bay, who drew it, what the campaign did with its figures, the choice of outlines and the bar's one
 * button in the foot. The pick and the switch are the inspector's, so closing it keeps both. Esc, a
 * press on the scrim or *Close* closes it.
 */
export function RefitViewer({
  open,
  onOpenChange,
  item,
  show,
  onShowChange,
  map,
  bodyLink,
  bodyLinkLabel,
  pick,
  onPick,
  decided,
  lever,
  pending,
  onApply,
  timeZone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  item: RefitsItem;
  show: RefitShow;
  onShowChange: (show: RefitShow) => void;
  map: (show: RefitShow, height: number) => ReactNode;
  bodyLink: ReactElement;
  bodyLinkLabel: string;
  pick: OutlinePick | null;
  onPick: (pick: OutlinePick) => void;
  decided: boolean;
  lever: RefitLever | null;
  pending: boolean;
  onApply: () => void;
  timeZone?: string;
}) {
  const hasRefit = item.refitOutline !== null && item.drawnOutline !== null;
  const kicker = [item.lake, item.cause === null ? null : dayMonth(item.cause.at, timeZone)]
    .filter((p) => p !== null)
    .join(' · ');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="viewer"
        data-slot="refit-viewer"
        className="grid grid-cols-[minmax(0,1fr)_minmax(20rem,26rem)] overflow-hidden"
        onKeyDown={(event) => {
          // ⏎ applies the pick here as in the pane — never from a control, which keeps its own Enter.
          const target = event.target as HTMLElement;
          if (event.key !== 'Enter' || event.repeat || event.defaultPrevented) return;
          if (target.closest('button, a, input, textarea, [role="radio"]') !== null) return;
          if (lever === null || pending) return;
          event.preventDefault();
          onApply();
        }}
      >
        <div
          data-slot="refit-viewer-stage"
          className="flex min-h-0 min-w-0 flex-col border-0 border-r border-solid border-line"
        >
          <RefitMapBar
            show={show}
            onShowChange={onShowChange}
            hasRefit={hasRefit}
            words={MAP_WORDS}
          />
          <Stage>{(height) => map(show, height)}</Stage>
        </div>
        <aside data-slot="refit-viewer-side" className="flex min-h-0 min-w-0 flex-col">
          <div className="flex shrink-0 flex-col gap-(--space-3) border-0 border-b border-solid border-line px-gutter py-(--space-4)">
            <div className="flex items-center gap-(--space-3)">
              <span className="min-w-0 truncate text-kick leading-none font-semibold tracking-kick text-fg3 uppercase">
                {kicker}
              </span>
              <DialogClose
                render={<Button size="xs" className="ms-auto" data-slot="refit-viewer-close" />}
              >
                {W.close}
                <Kbd>Esc</Kbd>
              </DialogClose>
            </div>
            <div className="flex min-w-0 items-center gap-(--space-3)">
              <DialogTitle className="m-0 min-w-0 truncate text-disp leading-none font-semibold tracking-disp text-fg normal-case">
                {item.bay.name}
              </DialogTitle>
              <span className="ms-auto shrink-0">
                <LinkChip link={bodyLink} label={bodyLinkLabel} slot="refit-viewer-body" />
              </span>
            </div>
            <div className="flex min-w-0 items-center gap-(--space-3)">
              <PersonLockup name={drewBy(item)} src={item.drew.by?.profileImageUrl} size="sm" />
              <span className="text-kick leading-none font-medium tracking-kick text-fg2 uppercase">
                {W.drewIt(dayMonthYear(item.drew.at, timeZone))}
              </span>
            </div>
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-(--space-5_5) overflow-y-auto px-gutter pt-(--space-4) pb-(--space-6)">
            <Section title={W.whatTheCampaignDid} data-slot="refit-viewer-campaign">
              <div className="flex flex-col gap-(--space-3)">
                <p className="m-0 text-row leading-snug text-fg1">{campaignProse(item)}</p>
                {viewerRows(item).length > 0 && <FactList rows={viewerRows(item)} />}
              </div>
            </Section>
            <Section title={W.theTwoOutlines} data-slot="refit-viewer-outlines">
              <OutlineChoices item={item} pick={pick} onPick={onPick} readOnly={decided} />
            </Section>
          </div>
          {lever !== null && (
            <div className="flex shrink-0 border-0 border-t border-solid border-line px-gutter py-(--space-3)">
              <Button
                data-slot="refit-viewer-apply"
                className="w-full"
                title={lever.what}
                loading={pending}
                disabled={pending}
                onClick={onApply}
              >
                {lever.label}
                <Kbd>⏎</Kbd>
              </Button>
            </div>
          )}
        </aside>
      </DialogContent>
    </Dialog>
  );
}

/** The stage's map at the stage's own height, measured (and re-measured as the viewer resizes). */
function Stage({ children }: { children: (height: number) => ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const read = () => setHeight(el.clientHeight);
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} data-slot="refit-viewer-map" className="relative min-h-0 flex-1">
      {height > 0 && children(height)}
    </div>
  );
}
