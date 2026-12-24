import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faTriangleExclamation } from '@fortawesome/sharp-light-svg-icons';
import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { formatAlertLine, type NwsAlert } from '@skating/core';
import { useQuery } from 'convex/react';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import { Button } from '@/components/kit/button';
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/kit/dialog';
import { Note } from '@/components/kit/note';
import { WarningLineAction } from '@/components/kit/warning-line';
import { cn } from '@/lib/utils';

/** The strip's last line: who is speaking, and how wide their area is. */
export const NWS_FOOT =
  'Issued by the US National Weather Service. Alerts cover a wider area than this lake.';

/** The strip's kicker, and the title of the dialog that holds every alert in full. */
export const ALERTS_TITLE = 'Weather alerts';

/**
 * How many alerts the strip draws. They arrive most severe first, so none left out is more severe
 * than these (alerts of one severity come in the order of their NWS ids, which says nothing of
 * which matters more); the rest are a press away, and the button says how many there are.
 */
export const ALERTS_IN_STRIP = 2;

/** Lines an alert's own line, and its headline, may each take in the strip. */
const STRIP_LINE_COUNT = 2;

/** The clamp to {@link STRIP_LINE_COUNT} lines: a whole class name, so Tailwind finds it. */
const STRIP_LINES = 'line-clamp-2';

/** The button's words: every alert when some aren't drawn, the rest of the words otherwise. */
export function alertsMoreLabel(count: number): string {
  return count > ALERTS_IN_STRIP ? `Read all ${count} alerts` : 'Read more';
}

/**
 * Whether any clamped line under `root` is cut: its words run past the lines it was given. Asked of
 * the rendered elements, since how much fits depends on the column's width and the face.
 *
 * **Half a line, never a pixel.** A cut hides one whole line or more, and the box shows at most
 * {@link STRIP_LINE_COUNT}, so half a line is the least a cut can be mistaken for. Less than that
 * is the face: its letters stand a little taller than the line they sit on, by one pixel at a
 * 16 px root and by two at 28 px, where an allowance of one pixel read two whole lines as cut.
 */
export function anyLineCut(root: HTMLElement): boolean {
  return [...root.querySelectorAll<HTMLElement>('[data-clamp]')].some(
    (el) =>
      el.scrollHeight - el.clientHeight > Math.max(1, el.clientHeight / (2 * STRIP_LINE_COUNT)),
  );
}

/** The one seam the measure goes through, so a test without layout can say what it would find. */
export const alertMeasure = { cut: anyLineCut };

/**
 * The NWS alerts on a lake (board 1.12), **above the tabs** — a warning from the forecast office
 * outranks both our observations and anybody's forecast, and a tabbed alert is one you can be a tab
 * away from not seeing (A06c §2.5). Amber, attributed, and in the Weather Service's own words: the
 * headline is theirs, never paraphrased. Renders nothing when there's no active alert — almost
 * always, and that is the point.
 *
 * **The strip is bounded; the alerts aren't.** It sits in the sidebar's header, above the body
 * that scrolls, so a flood watch that names thirty zones (or a state with a dozen alerts out) would
 * push the tabs off the screen. So it draws the {@link ALERTS_IN_STRIP} most severe, each line cut
 * to two lines, and whenever anything is left out — an alert, or the end of a line — a button under
 * the list opens every alert in full, uncut. Cutting a line is not paraphrasing it: the words
 * shown are still theirs, and the button says how many alerts there are.
 *
 * **The button never goes from under a reader.** What is left out changes while the page is open
 * (the column widens, an alert ends), so the button can lose its reason while its dialog is open or
 * while it holds the focus. It stays for as long as either lasts; and a dialog that closes with
 * nothing left to read gives the focus to the strip, never to the page.
 */
export function AlertStripView({
  alerts,
  container,
}: {
  alerts: readonly NwsAlert[];
  /** A story's frame for the dialog; the page otherwise. */
  container?: HTMLElement | null;
}) {
  if (alerts.length === 0) return null;
  return <AlertStripDrawn alerts={alerts} {...(container !== undefined ? { container } : {})} />;
}

function AlertStripDrawn({
  alerts,
  container,
}: {
  alerts: readonly NwsAlert[];
  container?: HTMLElement | null;
}) {
  const strip = useRef<HTMLElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(false);
  // The button holds the focus.
  const [held, setHeld] = useState(false);

  const measure = useCallback(() => {
    if (list.current !== null) setCut(alertMeasure.cut(list.current));
  }, []);

  // Asked whenever the alerts change, after layout and before paint.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measured when the alerts change.
  useLayoutEffect(measure, [measure, alerts]);

  // And whenever the list's box changes size, or a face loads and reflows it.
  useLayoutEffect(() => {
    const el = list.current;
    if (el === null) return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(el);
    // Absent under jsdom; a layout effect never runs without a document.
    const fonts = document.fonts as FontFaceSet | undefined;
    fonts?.addEventListener?.('loadingdone', measure);
    return () => {
      observer.disconnect();
      fonts?.removeEventListener?.('loadingdone', measure);
    };
  }, [measure]);

  // Something is left out of the strip: an alert, or the end of a line.
  const rest = alerts.length > ALERTS_IN_STRIP || cut;
  const more = rest || open || held;
  return (
    <section
      ref={strip}
      // Where the focus goes when the dialog closes and its button has gone.
      tabIndex={-1}
      aria-label="National Weather Service alerts"
      data-slot="lake-alerts"
      className="border-0 border-b border-solid border-line px-gutter py-(--space-4) outline-none"
    >
      <Dialog open={open} onOpenChange={setOpen}>
        <Note tone="warn" className="flex flex-col gap-(--space-2) text-fg1">
          <span className="flex items-center gap-(--space-2) text-kick font-semibold tracking-kick text-warn uppercase">
            <FontAwesomeIcon
              icon={faTriangleExclamation}
              aria-hidden="true"
              className="h-[1.1em]"
            />
            {ALERTS_TITLE}
          </span>
          <ul ref={list} className="m-0 flex list-none flex-col gap-(--space-2) p-0">
            {alerts.slice(0, ALERTS_IN_STRIP).map((alert) => (
              <AlertItem key={alert.id} alert={alert} clamped />
            ))}
          </ul>
          {more && (
            <span className="text-assist">
              <DialogTrigger
                data-attr="lake-alerts-more"
                onFocus={() => setHeld(true)}
                // A window that loses the focus blurs the button and leaves it the active
                // element: still held, or it would be gone when the reader comes back.
                onBlur={(event) => setHeld(document.activeElement === event.currentTarget)}
                render={<WarningLineAction />}
              >
                {alertsMoreLabel(alerts.length)}
              </DialogTrigger>
            </span>
          )}
          <span className="text-assist text-fg2">{NWS_FOOT}</span>
        </Note>
        <DialogContent
          {...(container !== undefined ? { container } : {})}
          // The words, not the Close under them: the arrow keys scroll a long list from here.
          initialFocus={body}
          // Back to the button; to the strip when nothing is left to read and the button goes.
          finalFocus={rest ? true : strip}
          data-slot="lake-alerts-dialog"
          className="w-sheet-md"
        >
          <DialogHeader>
            <DialogTitle>{ALERTS_TITLE}</DialogTitle>
            <DialogDescription>{NWS_FOOT}</DialogDescription>
          </DialogHeader>
          <DialogBody
            ref={body}
            tabIndex={0}
            className="outline-none focus-visible:shadow-[inset_0_0_0_1px_var(--fg3)]"
          >
            <ul className="m-0 flex list-none flex-col gap-(--space-4) p-0">
              {alerts.map((alert) => (
                <AlertItem key={alert.id} alert={alert} />
              ))}
            </ul>
          </DialogBody>
          <DialogFooter>
            <DialogClose render={<Button />}>Close</DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

/**
 * One alert: the event and its area, then NWS's headline. `clamped` cuts each to the strip's lines.
 * A run with no break in it wraps: clipped at the column's edge it would be cut with no line past
 * the clamp, so nothing would say there is more.
 */
function AlertItem({ alert, clamped = false }: { alert: NwsAlert; clamped?: boolean }) {
  const clamp = clamped ? { 'data-clamp': '' } : {};
  return (
    <li className="flex flex-col gap-(--space-1)">
      <strong
        {...clamp}
        className={cn('font-medium text-fg [overflow-wrap:anywhere]', clamped && STRIP_LINES)}
      >
        {formatAlertLine(alert)}
      </strong>
      {alert.headline ? (
        <span
          {...clamp}
          className={cn(
            'text-assist text-fg1 [overflow-wrap:anywhere] [text-wrap:pretty]',
            clamped && STRIP_LINES,
          )}
        >
          {alert.headline}
        </span>
      ) : null}
    </li>
  );
}

export function AlertStrip({ waterBodyId }: { waterBodyId: string }) {
  const alerts = useQuery(api.weatherAlerts.listForBody, {
    waterBodyId: waterBodyId as Id<'waterBodies'>,
  });
  return <AlertStripView alerts={alerts ?? []} />;
}
