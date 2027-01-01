import { useEffect, useRef } from 'react';
import { useBackToClose, useOverlaysClose } from '@/lib/useBackToClose';
import { useIsPhone } from '@/lib/usePhoneLayout';
import { cn } from '@/lib/utils';
import { type LatestPhonePane, useChromeStore } from '@/stores/chromeStore';
import { ToggleGroup, ToggleGroupItem } from '../../kit/toggle-group';
import { useEscapeToClose } from '../lake/lakeNav';

/** The browser's own key for this page in its history: the same one when Back returns to it. */
function historyKey(): string | null {
  const state = window.history.state as { __TSR_key?: unknown } | null;
  return typeof state?.__TSR_key === 'string' ? state.__TSR_key : null;
}

/** The page last left, and the column it showed. */
let left: { key: string; pane: LatestPhonePane } | null = null;

/**
 * Latest on a phone (board 9.7) shows one column at a time: the reports, the filters, or
 * Recommended with *Wanted near you*. This is the switch between them — a kit ToggleGroup (a mode
 * always has a value; ←→ move along it) across the top of the page, the filters' count beside their
 * name so a narrowed feed says so. Esc from the filters or Wanted goes back to the reports (one Esc
 * per screen), as does a phone's Back, and leaving Latest leaves the reports chosen for next time — but Back to the same
 * page (from a bounty Wanted opened) finds the column it was left on.
 *
 * The pane lives in `useChromeStore` so the frame's columns read it without a prop chain.
 */
export function LatestPhoneBar({
  filterCount,
  inert = false,
  className,
}: {
  /** How many filters are on (`activeFilterCount`), shown beside their name. */
  filterCount: number;
  /** A report is open over the page: the bar keeps its place under it, and takes no press. */
  inert?: boolean;
  className?: string;
}) {
  const phone = useIsPhone();
  const pane = useChromeStore((s) => s.latestPhonePane);
  const setPane = useChromeStore((s) => s.setLatestPhonePane);

  const away = phone && pane !== 'feed';
  const toReports = () => setPane('feed');
  useEscapeToClose(away, toReports);
  useBackToClose({ open: away, onClose: toReports, enabled: useOverlaysClose() });
  /** This page's key, kept up as it's on screen: when this unmounts, the browser is on the next. */
  const here = useRef<{ path: string; key: string | null } | null>(null);
  useEffect(() => {
    // Latest pressed again while it's up, or a search, is the same page under a new key.
    if (here.current?.path === window.location.pathname) here.current.key = historyKey();
  });
  useEffect(() => {
    const page = { path: window.location.pathname, key: historyKey() };
    here.current = page;
    const chrome = useChromeStore.getState();
    if (page.key !== null && left?.key === page.key) chrome.setLatestPhonePane(left.pane);
    return () => {
      const { latestPhonePane } = useChromeStore.getState();
      left = page.key === null ? null : { key: page.key, pane: latestPhonePane };
      chrome.setLatestPhonePane('feed');
    };
  }, []);

  return (
    <div
      data-slot="latest-phone-bar"
      data-page-bar=""
      inert={inert || undefined}
      className={cn('shrink-0 md:hidden', className)}
    >
      <ToggleGroup
        aria-label="Latest columns"
        value={pane}
        onValueChange={(next) => setPane(next as LatestPhonePane)}
        className="w-full"
      >
        <ToggleGroupItem value="feed" data-attr="latest-pane-feed" className="flex-1">
          Reports
        </ToggleGroupItem>
        <ToggleGroupItem value="filters" data-attr="latest-pane-filters" className="flex-1">
          Filters
          {filterCount > 0 && (
            <span data-slot="latest-filter-count" className="ml-(--space-1_5)">
              {filterCount}
              <span className="sr-only"> on</span>
            </span>
          )}
        </ToggleGroupItem>
        <ToggleGroupItem value="wanted" data-attr="latest-pane-wanted" className="flex-1">
          Wanted
        </ToggleGroupItem>
      </ToggleGroup>
    </div>
  );
}
