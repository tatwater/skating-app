import {
  type HistoryState,
  useCanGoBack,
  useNavigate,
  useRouter,
  useRouterState,
} from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { ANALYTICS_ENUMS, type PanelViewSource, useAnalytics } from '@/lib/analytics';
import { PAGE_TAKEN } from '@/lib/pageScroll';
import { useChromeStore } from '@/stores/chromeStore';

/**
 * How an inset card (a report, a hazard, a bounty) is reached and left (B03 §1.8, "Navigation
 * mechanics"). A card is a **route**, not a component over its opener, so three things that a
 * dialog gets for free have to be done by hand here:
 *
 * - **Where it came from.** A door into a card says so in the navigation state
 *   (`state={panelLinkState('water_body')}`); a card reached with no state and no in-app history was
 *   deep-linked (an email, a notification tap, a pasted link).
 * - **How it closes.** Esc and "Back to Mascoma Lake" return to the lake. Opened from that lake's own
 *   sidebar or a pin on its map, that is a step back in history (its bay and its tab with it), past
 *   any card whose lake's next pin was pressed; anything else — a deep link above all — navigates to
 *   the lake with `replace`, never back, which would leave the app or land on a page that isn't the
 *   one the bar names. A card still loading goes back to the lake it opened over. A hazard opened from a
 *   report goes back to that report, and the bar says so (`stepsToReport`).
 * - **Where focus goes after.** The card's opener unmounted when the route changed, so focus is put
 *   back by hand on the row that opened it (`data-panel-trigger`), or on the lake's sidebar, or on
 *   the page. A card left for another page, by its author's name say, was never closed: that page may
 *   list the same card, and isn't scrolled down to it.
 */

/** The navigation state a door into a card passes. Read back with {@link panelSourceOf}. */
interface PanelLinkState {
  panelSource?: unknown;
  panelLake?: unknown;
  panelSteps?: unknown;
  panelReport?: unknown;
  panelOver?: unknown;
  panelListBehind?: unknown;
}

const SOURCES: ReadonlySet<string> = new Set(ANALYTICS_ENUMS.panel_view_source);

/** The door a card was opened through, if the navigation said; anything else is `undefined`. */
export function panelSourceOf(state: unknown): PanelViewSource | undefined {
  if (typeof state !== 'object' || state === null) return undefined;
  const source = (state as PanelLinkState).panelSource;
  return typeof source === 'string' && SOURCES.has(source)
    ? (source as PanelViewSource)
    : undefined;
}

/**
 * The state a door into a card passes, so the card can count where it was opened from and knows
 * whether Back can be a step back: `<Link to="/report/$id" state={panelLinkState('water_body')} />`.
 * A lake's own doors name the lake and its bay too, so the card still knows them after a reload, or
 * on the way back from a page with no map.
 */
export function panelLinkState(source: PanelViewSource, lake?: PanelLake): HistoryState {
  return {
    panelSource: source,
    ...(lake !== undefined ? { panelLake: lake } : {}),
  } as HistoryState;
}

/** The lake (and bay) page the card was opened from, if the door named one. */
export function panelLakeOf(state: unknown): PanelLake | null {
  if (typeof state !== 'object' || state === null) return null;
  const lake = (state as PanelLinkState).panelLake;
  if (typeof lake !== 'object' || lake === null) return null;
  const { bodyId, subAreaId } = lake as Record<string, unknown>;
  if (typeof bodyId !== 'string') return null;
  return { bodyId, ...(typeof subAreaId === 'string' ? { subAreaId } : {}) };
}

/**
 * The state the picture of a report's map passes (`ReportPicture`): its full page was opened from the same
 * report over `page`, and goes back there. It names no door, since the report was counted as it opened there.
 */
export function pictureLinkState(page: string, listBehind = false): HistoryState {
  return { panelOver: page, ...(listBehind ? { panelListBehind: true } : {}) } as HistoryState;
}

/** The same, from where the picture is now: `listBehind` says the report over `page` was opened from its list. */
export function usePictureLinkState(page: string): HistoryState {
  return pictureLinkState(
    page,
    useRouterState({ select: (s) => panelSourceOf(s.location.state) === 'latest' }),
  );
}

/**
 * From the full map of a report that's just been deleted, to Latest. A step back would be to the same report over
 * it: where that was opened from the list, the list is the page before, and no step from there leads to either.
 */
export function useLeaveForList(): () => void {
  const navigate = useNavigate();
  const router = useRouter();
  const canGoBack = useCanGoBack();
  const state = useRouterState({ select: (s) => s.location.state });
  const behind = canGoBack && (state as PanelLinkState | null)?.panelListBehind === true;
  return useCallback(() => {
    if (behind) router.history.go(-2);
    else void navigate({ to: '/latest', replace: true });
  }, [behind, navigate, router]);
}

/** The page a card's picture was pressed over, read once as it opens, like its door. */
export function usePanelOver(): string | null {
  const state = useRouterState({ select: (s) => s.location.state });
  const canGoBack = useCanGoBack();
  const [over] = useState(() => {
    const page = (state as PanelLinkState | null)?.panelOver;
    return canGoBack && typeof page === 'string' ? page : null;
  });
  return over;
}

/** The history entry we're at: the router's own name for it, the same again on Back, and new for every step on. */
export function useEntryKey(): string {
  return useRouterState({ select: ({ location }) => location.state.__TSR_key ?? location.href });
}

/** A count of steps back that could have been taken, or 0. */
const stepsIn = (steps: unknown): number =>
  typeof steps === 'number' && Number.isInteger(steps) && steps > 0 ? steps : 0;

/** How many steps back the lake's page is, or 0 if the door wasn't on it. */
function stepsToLake(state: unknown): number {
  if (panelSourceOf(state) === 'water_body') return 1;
  if (panelLakeOf(state) === null) return 0;
  return stepsIn((state as PanelLinkState).panelSteps);
}

/** How many steps back the report a hazard was opened from is, or 0 if it was from none. */
function stepsToReport(state: unknown): number {
  return stepsIn((state as PanelLinkState | null | undefined)?.panelReport);
}

/** The state a hazard's row in a report passes: the report is where its Back goes, over its lake or over Latest. */
export function reportRowState(): HistoryState {
  return { panelReport: 1 } as HistoryState;
}

/** What a hazard's bar calls the report it was opened from, which is where its close goes ({@link useClosePanel}). */
export const REPORT_BEHIND = 'the report';

/** That, if it was opened from one. Once the page is another's, it's still what it was. */
export function useReportBehind(): string | null {
  const canGoBack = useCanGoBack();
  const { pathname, state } = useRouterState({ select: (s) => s.location });
  const [card] = useState(pathname);
  const behind = useRef<string | null>(null);
  if (pathname === card)
    behind.current = canGoBack && stepsToReport(state) > 0 ? REPORT_BEHIND : null;
  return behind.current;
}

/**
 * The state a pin on the map passes. The map is the same one under every page, so what the pin was
 * pressed over is read from the page: a lake's own (`focus` is the lake and bay its map is on), or a
 * card that knows the way back to one, which the next card then does too, a step further. Over a report,
 * or a hazard opened from one, it knows the way back to the report as well.
 */
export function pinLinkState(
  page: { pathname: string; state: unknown },
  focus: PanelLake | null,
): HistoryState {
  const steps = stepsToLake(page.state);
  const lake = steps > 0 ? panelLakeOf(page.state) : null;
  const report = stepsToReport(page.state);
  const toReport: PanelLinkState = page.pathname.startsWith('/report/')
    ? { panelReport: 1 }
    : report > 0
      ? { panelReport: report + 1 }
      : {};
  if (lake !== null)
    return Object.assign(panelLinkState('map', lake), { panelSteps: steps + 1 }, toReport);
  if (focus === null || !page.pathname.startsWith('/water/'))
    return Object.assign(panelLinkState('map'), toReport);
  const { bodyId, subAreaId } = focus;
  const behind = { bodyId, ...(subAreaId !== undefined ? { subAreaId } : {}) };
  return { ...panelLinkState('map', behind), panelSteps: 1 } as HistoryState;
}

/** How a card was reached: its door, and the lake it lies over (`null` when it's over none). */
export interface PanelDoor {
  source: PanelViewSource | undefined;
  behind: PanelLake | null;
}

/**
 * The card's door, read once as it opens: the report sheet opened over a card replaces the
 * navigation's state, and the card was still opened the way it was. `held` is the lake the map was
 * on (`usePanelLoadingSpec`'s focus), for a door that names none: a pin pressed over a card that was
 * itself opened from no lake's page.
 */
export function usePanelDoor(held: PanelLake | null): PanelDoor {
  const state = useRouterState({ select: (s) => s.location.state });
  const [door] = useState(() => ({
    source: panelSourceOf(state),
    behind: panelLakeOf(state) ?? held,
  }));
  return door;
}

/** The kinds of card, and the key a row that opens one carries (`data-panel-trigger`). */
export type PanelKind = 'report' | 'hazard' | 'bounty';

export function panelTriggerKey(kind: PanelKind, id: string): string {
  return `${kind}:${id}`;
}

/** Spread on whatever opens a card, so focus can come back to it: `{...panelTriggerProps('report', id)}`. */
export function panelTriggerProps(kind: PanelKind, id: string): { 'data-panel-trigger': string } {
  return { 'data-panel-trigger': panelTriggerKey(kind, id) };
}

/** The lake a card belongs to, which is where Back goes. A bay rides as `?sub=`. */
export interface PanelLake {
  bodyId: string;
  subAreaId?: string;
}

/**
 * Where the card was opened from. `null` means "inside the app, but the door didn't say" — counted
 * as nothing rather than guessed (a mislabeled source is worse than a missing one).
 */
export function resolvePanelSource(state: unknown, canGoBack: boolean): PanelViewSource | null {
  return panelSourceOf(state) ?? (canGoBack ? null : 'deep_link');
}

/** How long a close holds off the next one: the browser's step back, and the lake drawn. */
export const CLOSING_MS = 1000;

/** When a card last closed: it outlives the card, for the page it leaves to. */
let cardClosedAt = Number.NEGATIVE_INFINITY;

/** Whether a card closed only a moment ago, so an Esc now is still the one that closed it. */
export function cardJustClosed(): boolean {
  return Date.now() - cardClosedAt < CLOSING_MS;
}

function sameLake(a: PanelLake, b: PanelLake | null): boolean {
  return a.bodyId === b?.bodyId && a.subAreaId === b.subAreaId;
}

/**
 * The close: back to the page of the lake (and the bay) the bar names, when the card was opened from
 * there, with history to pop; otherwise a `replace` navigation there.
 *
 * A hazard opened from a report goes back to the report, past any whose next pin was pressed.
 *
 * `lake` is the card's own: `undefined` while it loads, which means `behind`, the lake it was opened
 * over; `null` when it has none (it resolved to nothing), which means Explore, as the bar says. With `over`,
 * it's a step back to that page, whatever the lake.
 */
export function useClosePanel(
  lake: PanelLake | null | undefined,
  behind: PanelLake | null = null,
  over: string | null = null,
): () => void {
  const navigate = useNavigate();
  const router = useRouter();
  const canGoBack = useCanGoBack();
  const state = useRouterState({ select: (s) => s.location.state });
  const closedAt = useRef(Number.NEGATIVE_INFINITY);
  const steps = stepsToLake(state);
  const toReport = stepsToReport(state);
  return useCallback(() => {
    // Already leaving, with the page behind still on its way: a second Esc would step past it. Held
    // off for a moment only, so a close that somehow didn't land can always be tried again.
    const now = Date.now();
    if (now - closedAt.current < CLOSING_MS) return;
    closedAt.current = now;
    cardClosedAt = now;
    if (over !== null && canGoBack) {
      router.history.back();
      return;
    }
    if (toReport > 0 && canGoBack) {
      router.history.go(-toReport);
      return;
    }
    const to = lake === undefined ? behind : lake;
    if (to === null) {
      void navigate({ to: '/', replace: true });
      return;
    }
    if (steps > 0 && canGoBack && sameLake(to, behind)) {
      router.history.go(-steps);
      return;
    }
    void navigate({
      to: '/water/$id',
      params: { id: to.bodyId },
      search: to.subAreaId !== undefined ? { sub: to.subAreaId } : {},
      replace: true,
    });
  }, [lake, behind, over, steps, toReport, canGoBack, navigate, router]);
}

/**
 * Fires the card's `*_viewed` event once per card id, with the door it came through (D240: the
 * shape only — never the id).
 */
export function usePanelViewed(
  event: 'report_viewed' | 'hazard_viewed' | 'bounty_viewed',
  id: string,
): void {
  const analytics = useAnalytics();
  const canGoBack = useCanGoBack();
  const state = useRouterState({ select: (s) => s.location.state });
  const source = resolvePanelSource(state, canGoBack);
  const fired = useRef<string | null>(null);
  useEffect(() => {
    if (fired.current === id) return;
    fired.current = id;
    if (source !== null) analytics.capture(event, { source });
  }, [analytics, event, id, source]);
}

/**
 * Whether Esc belongs to something above the card: a top-bar plate (search, the bell, the avatar
 * menu) or the New report sheet (`?post=`). One Esc per screen, and it closes the outermost thing.
 */
export function escBelongsElsewhere(): boolean {
  if (useChromeStore.getState().overlay !== null) return true;
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).has('post');
}

// ── Focus return ───────────────────────────────────────────────────────────────────────────────

/** Where focus goes when a card closes, best first. */
export interface FocusReturn {
  /** What held focus when the card opened, if it was outside the card. Usually gone by close. */
  opener: HTMLElement | null;
  /** The `data-panel-trigger` key of the row that opens this card; `null` for none, on a page stepped on to. */
  key: string | null;
}

/** An entry's place in the history, as the router counts it. */
const placeOf = (state: { __TSR_index?: number } | undefined) => state?.__TSR_index;

/**
 * Whether the page is being left for a later one in the history, rather than gone back from or replaced. Asked
 * as it's taken down: the router's last page drawn is still this one, and its history is where it's going.
 */
export function useSteppedOn(): () => boolean {
  const router = useRouter();
  return useCallback(() => {
    const from = placeOf(router.state.resolvedLocation?.state);
    const to = placeOf(router.history.location.state);
    return from !== undefined && to !== undefined && to > from;
  }, [router]);
}

/** The lake sidebar's root, the fallback when the row that opened the card isn't on the page. */
export const LAKE_SIDEBAR_SELECTOR = '[data-slot="lake-sidebar"]';
const PAGE_SELECTOR = '[data-slot="skater-page"]';

function focusable(el: Element | null): el is HTMLElement {
  return el instanceof HTMLElement && el.isConnected;
}

function focusEl(el: HTMLElement): void {
  // A region isn't tabbable; give it a programmatic stop so `focus()` lands.
  if (!el.hasAttribute('tabindex') && el.tabIndex < 0) el.setAttribute('tabindex', '-1');
  // The page keeps its place: the browser would bring a row half off the edge wholly on. Only one
  // out of sight altogether is scrolled to, since focus nobody can see is lost.
  el.focus({ preventScroll: true });
  const scroller = el.closest('[data-scroll-restoration-id]');
  if (scroller === null) return;
  const view = scroller.getBoundingClientRect();
  // Under a bar that sticks to the page's top, a row is as unseen as it is above it.
  const top = view.top + (Number.parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0);
  const row = el.getBoundingClientRect();
  if (row.bottom <= top || row.top >= view.bottom) {
    scroller.dispatchEvent(new CustomEvent(PAGE_TAKEN));
    el.scrollIntoView({ block: 'nearest' });
  }
}

/**
 * Finds the best target now: the opener if it survived, else the row with this card's key, else the
 * lake's sidebar. `null` when none is on the page yet (the lake page may still be loading its rows).
 */
export function focusReturnTarget(
  ret: FocusReturn,
  root: ParentNode = document,
): HTMLElement | null {
  if (focusable(ret.opener)) return ret.opener;
  const row =
    ret.key === null ? null : root.querySelector(`[data-panel-trigger="${CSS.escape(ret.key)}"]`);
  if (focusable(row)) return row;
  const sidebar = root.querySelector(LAKE_SIDEBAR_SELECTOR);
  return focusable(sidebar) ? sidebar : null;
}

/**
 * Puts focus back after a close. The lake's rows arrive a beat after its route mounts (they're a
 * Convex read), so this looks for a few frames before settling on the page itself — and gives up
 * if something else took focus in the meantime (the page knew better).
 */
export function restoreFocus(
  ret: FocusReturn,
  options: { frames?: number; schedule?: (fn: () => void) => void } = {},
): void {
  const { frames = 30, schedule = (fn) => requestAnimationFrame(fn) } = options;
  let left = frames;
  const tick = () => {
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    const target = focusReturnTarget(ret);
    if (target !== null) {
      focusEl(target);
      return;
    }
    left -= 1;
    if (left > 0) {
      schedule(tick);
      return;
    }
    const page = document.querySelector(PAGE_SELECTOR);
    if (focusable(page)) focusEl(page);
  };
  schedule(tick);
}
