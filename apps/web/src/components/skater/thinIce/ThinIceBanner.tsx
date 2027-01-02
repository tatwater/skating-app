import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowUpRightFromSquare } from '@fortawesome/sharp-light-svg-icons';
import {
  THIN_ICE_IF_SOMEONE_GOES_IN,
  THIN_ICE_LINE,
  THIN_ICE_LINKS,
  THIN_ICE_MORE,
  THIN_ICE_TITLE,
  type ThinIceWarning,
  thinIceNotAllClear,
  thinIcePoints,
  thinIceWarningLead,
} from '@skating/core';
import { useRef } from 'react';
import { useUnits } from '@/lib/units';

import { Button } from '../../kit/button';
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '../../kit/dialog';
import { WarningLine, WarningLineAction } from '../../kit/warning-line';

/** Over the links: they go to people who aren't us. */
export const THIN_ICE_LINKS_HEAD = 'Other people’s guides';

/**
 * The thin-ice warning on an open report (D502): what was found, or that its author marked it (D655), what it can do, and the long text
 * behind one button. Above the author's words (D693: under their title), never in place of them. It can't be dismissed, and
 * nobody can turn it off; a report without it says nothing about the ice (D3).
 */
export function ThinIceBanner({
  thin,
  container,
  className,
}: {
  thin: ThinIceWarning;
  className?: string;
  /** A story's frame for the dialog; the page otherwise. */
  container?: HTMLElement | null;
}) {
  const units = useUnits();
  const bodyRef = useRef<HTMLDivElement>(null);
  return (
    <Dialog>
      <WarningLine
        data-attr="thin-ice-banner"
        {...(className !== undefined ? { className } : {})}
        lead={thinIceWarningLead(thin, units)}
        action={
          <DialogTrigger data-attr="thin-ice-more" render={<WarningLineAction />}>
            {THIN_ICE_MORE}
          </DialogTrigger>
        }
      >
        {THIN_ICE_LINE}
      </WarningLine>
      <DialogContent
        {...(container !== undefined ? { container } : {})}
        // The text, not its first link: that is at the end, and focus there would open it scrolled
        // past everything worth reading. The arrow keys scroll it from here.
        initialFocus={bodyRef}
        className="w-sheet-md"
      >
        <DialogHeader>
          <DialogTitle>{THIN_ICE_TITLE}</DialogTitle>
        </DialogHeader>
        <DialogBody
          ref={bodyRef}
          tabIndex={0}
          className="gap-(--space-4) outline-none focus-visible:shadow-[inset_0_0_0_1px_var(--fg3)]"
        >
          {thinIcePoints(units).map((point) => (
            <section key={point.heading} className="flex flex-col gap-(--space-0_5)">
              <h3 className="m-0 text-row leading-body font-semibold text-fg">{point.heading}</h3>
              <p className="m-0 [text-wrap:pretty]">{point.body}</p>
            </section>
          ))}
          <p
            data-slot="thin-ice-rescue"
            className="m-0 border border-solid border-warn bg-warn-wash p-(--space-3) font-medium text-fg [text-wrap:pretty]"
          >
            {THIN_ICE_IF_SOMEONE_GOES_IN}
          </p>
          <p className="m-0 [text-wrap:pretty]">{thinIceNotAllClear(units)}</p>
          <section className="flex flex-col gap-(--space-1_5) border-0 border-t border-solid border-line pt-(--space-4)">
            <h3 className="m-0 text-kick leading-none font-medium tracking-head text-fg3 uppercase">
              {THIN_ICE_LINKS_HEAD}
            </h3>
            <ul className="m-0 flex list-none flex-col p-0">
              {THIN_ICE_LINKS.map((link) => (
                <li key={link.url}>
                  <a
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-attr="thin-ice-guide"
                    className="inline-flex items-center gap-(--space-1_5) py-(--space-1) text-fg underline decoration-line2 underline-offset-[3px] outline-none hover:decoration-fg2 focus-visible:shadow-focus"
                  >
                    {link.label}
                    <FontAwesomeIcon
                      icon={faArrowUpRightFromSquare}
                      aria-hidden="true"
                      className="h-2.5 text-fg3"
                    />
                    <span className="sr-only">(opens in a new tab)</span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        </DialogBody>
        <DialogFooter>
          <DialogClose render={<Button />}>Close</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
