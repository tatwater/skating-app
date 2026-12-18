import { api } from '@skating/convex/api';
import { seasonOf } from '@skating/core';
import { Link, Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import { useMutation, useQuery } from 'convex/react';
import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { useConnection } from '@/lib/useConnection';
import { useRole } from '@/lib/useRole';
import { Splash } from '../../Splash';
import { ListWritersProvider } from '../body/tabs/listWriter';
import { LiveImageSource } from '../inbox/blocks/emailImages/LiveImageSource';
import { inboxRailCount, localMidnight } from '../inbox/lanes/laneModel';
import { useInboxLanes } from '../inbox/list/inboxReads';
import { machineryRailCount } from '../machinery/frame/healthFrame';
import { HealthSummaryContext, useHealthSummaryRead } from '../machinery/healthSummary';
import { liveStateOf, OverviewLamp } from '../overview/overviewStatus';
import { minuteOf } from '../reads/readArgs';
import { ConsolePalette } from './ConsolePalette';
import { ConsoleShell, type RailMode } from './ConsoleShell';
import { ConsoleUserMenu } from './ConsoleUserMenu';
import { CONSOLE_MODES, isRefreshPath, LEGACY_PAGES, modeAt, REFRESH_PAGE } from './consoleNav';
import { seasonTape } from './consoleTime';
import { colleaguesFrom, useHeartbeat, useHeldRead, useMinuteNow } from './presence';
import type { MenuViewer } from './UserMenuView';
import { UndoProvider, useUndoServer } from './undo';

/**
 * The console's layout (B01): the shell around every page the console has built, wired to the
 * router, the role and Convex. The old admin pages still standing keep their own gate and sidebar
 * (`AdminRoot` picks); this is the new one.
 *
 * - **The gate.** A member is sent home and never sees console chrome; while the role resolves it
 *   holds on the splash. A mode the viewer's role can't use (D217) sends them to the Overview, and so
 *   does the Refresh page anywhere the backend doesn't say it is dev.
 *   This is a UX boundary: every Convex function behind a page gates itself.
 * - **The surface.** `<html data-surface="admin">` while the console is mounted — the init script
 *   states it before paint, this re-states it after hydration and after a hop from an old page —
 *   and gives back whatever was there when it unmounts.
 * - **The keys**: ⌘K and the search trigger open the palette; G then a letter goes to a mode, the
 *   Legacy menu or the app (the kit shell's go-mode).
 * - **The viewer's menu** (`ConsoleUserMenu`) is the circle at the rail's foot: their profile, the
 *   theme, Sign out.
 * - **Undo** is mounted here once, above the splash: `useUndo()` and History work on every page.
 *   Its toasts draw in the app's one dock at the root (`AppToaster`).
 * - **The season tape** draws the watch's record (`seasonWatch.tape`) — its marks and the day of the
 *   watch — over the calendar; **the faces** are the colleagues on staff in the console now
 *   (`console.colleagues`); and while the tab is open and visible this page says so once a minute
 *   (`console.heartbeat`). Each is asked for only with its capability.
 * - **The emailed images' source** (`LiveImageSource`) is mounted here once, under Clerk: a ticket's
 *   kept images are fetched from the deployment's staff route with the viewer's own token.
 * - **Health's summary** (`machineryHealth.summary`, B01-8e-2) is read here once for the whole
 *   console, paced to ten minutes, and handed down (`HealthSummaryContext`): the rail's Machinery
 *   badge, Machinery's frame and the Health page read it; nobody else asks it again.
 */
export function ConsoleLayout() {
  const { isModerator, isLoading, can, userId } = useRole();
  const profile = useQuery(api.profiles.current, {});
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [paletteOpen, setPaletteOpen] = useState(false);
  const server = useUndoServer();
  useAdminSurface();
  const now = useMinuteNow();
  const minute = minuteOf(now);

  // The season the tape draws, sent: a read keyed on nothing would keep its cached season across
  // 1 July, and the tape drops facts for another season than its own.
  const tapeFacts = useQuery(
    api.seasonWatch.tape,
    can('season.summary') ? { season: seasonOf(now) } : 'skip',
  );
  const canColleagues = can('console.colleagues');
  // Held through each minute's new subscription, so the faces don't blink out as it loads.
  const colleagueRows = useHeldRead(
    useQuery(api.console.colleagues, canColleagues ? { now: minute } : 'skip'),
    !canColleagues,
  );
  // The rail's Inbox count: every open item the viewer may read — amber, and nothing at all when
  // nothing waits or the items are still being prepared (`inboxRailCount`). Read as the Inbox reads
  // it (`useInboxLanes`): through the console's read layer, so a failed read takes down the count and
  // nothing else, and held through each minute's new subscription, so the count never blinks out —
  // but never past a failure, so a stale number is never shown as current.
  const inboxLanes = useInboxLanes(
    minute,
    localMidnight(minute),
    !isLoading && can('inbox.read'),
  ).shown;
  // Health's summary, read once for the console (`useHealthSummaryRead`: paced to Machinery's ten
  // minutes): the rail's Machinery badge, Machinery's frame and the Health page all draw from it.
  const health = useHealthSummaryRead(!isLoading && can('machinery.read'));
  const beat = useMutation(api.console.heartbeat);
  useHeartbeat(!isLoading && can('console.presence'), () => beat({}));
  // The page under the shell is one element for the layout's life: the minute's re-render redraws
  // the tape and the faces, never the page (the router still redraws it on a route change).
  const outlet = useMemo(() => <Outlet />, []);

  // Dev's Refresh page is on the rail only where the backend says it is dev: the tier as the
  // deployment states it (`deployment.current`), never the bundle's own idea of where it runs.
  const tier = useQuery(api.deployment.current, {})?.tier;
  const onRefresh = isRefreshPath(pathname);
  const showRefresh = tier === 'dev' && can(REFRESH_PAGE.capability);

  const mode = modeAt(pathname);
  const modeRefused = mode !== undefined && !can(mode.capability);
  // Off dev (once the tier is known) or without its capability, the Refresh page isn't there.
  const refreshRefused =
    onRefresh && (!can(REFRESH_PAGE.capability) || (tier !== undefined && tier !== 'dev'));
  const turnedAway = !isLoading && (!isModerator || modeRefused || refreshRefused);

  useEffect(() => {
    if (!turnedAway) return;
    // A moderator refused one mode goes to the Overview; anyone refused the Overview goes home.
    const home = !isModerator || mode?.to === '/admin' ? '/' : '/admin';
    void navigate({ to: home });
  }, [turnedAway, isModerator, mode, navigate]);

  // Redrawn when the record changes and each minute — cheap, and today's mark turns at midnight.
  const tape = useMemo(() => seasonTape(now, undefined, tapeFacts), [tapeFacts, now]);
  const colleagues = useMemo(() => colleaguesFrom(colleagueRows ?? []), [colleagueRows]);

  const modes: RailMode[] = CONSOLE_MODES.filter((m) => can(m.capability)).map((m) => ({
    ...m,
    current: m.id === mode?.id,
    ...(m.id === 'inbox' && inboxRailCount(inboxLanes)),
    ...(m.id === 'machinery' && machineryRailCount(health.summary)),
  }));
  const legacy = LEGACY_PAGES.filter((p) => can(p.capability));

  // **The queues' owners outlive the splash**: the pick store, the list writers and Undo sit above
  // it, so a write still out while the viewer's role reloads keeps its queue to come back to. A
  // reload that ends with the viewer turned away takes them with the console; a write still out
  // then says its answer through its own sender, in the app's one dock (`AppToaster`).
  return (
    <UndoProvider server={server}>
      {/* The whole-list save queues live here, above every page: a pressed save outlives its page. */}
      <ListWritersProvider>
        <LiveImageSource>
          <HealthSummaryContext.Provider value={health}>
            {isLoading || turnedAway ? (
              <Splash />
            ) : (
              <ConsoleShell
                modes={modes}
                legacy={legacy}
                onLegacy={(page) => void navigate({ to: page.to })}
                {...(showRefresh && { refresh: { current: onRefresh } })}
                linkFor={routerLink}
                account={
                  <ConsoleUserMenu
                    viewer={menuViewerOf(profile)}
                    canOpenOwnPage={can('people.read')}
                    linkFor={routerLink}
                  />
                }
                {...(userId !== undefined ? { viewerId: userId } : {})}
                tape={tape}
                colleagues={colleagues}
                onSearch={() => setPaletteOpen(true)}
                onCommandKey={() => setPaletteOpen((o) => !o)}
                lamp={<ConnectionLamp />}
                overlays={
                  <ConsolePalette
                    open={paletteOpen}
                    onOpenChange={setPaletteOpen}
                    can={can}
                    onGo={({ to }) => void navigate({ to })}
                  />
                }
              >
                {outlet}
              </ConsoleShell>
            )}
          </HealthSummaryContext.Provider>
        </LiveImageSource>
      </ListWritersProvider>
    </UndoProvider>
  );
}

/** The router's link for a path the rail or the viewer's menu opens. */
const routerLink = (to: string) => <Link to={to} />;

/**
 * The viewer as their menu draws them, from the profile the gate already reads. Past the gate it is
 * always read (the splash holds while it loads, and no profile turns the viewer away), so the menu's
 * loading and failed heads are for a read that changes under it — never a guess.
 */
export function menuViewerOf(
  profile:
    | { _id: string; displayName: string; profileImageUrl?: string | undefined }
    | null
    | undefined,
): MenuViewer {
  if (profile === undefined) return { state: 'loading' };
  if (profile === null) return { state: 'failed' };
  return {
    state: 'ready',
    id: profile._id,
    name: profile.displayName,
    ...(profile.profileImageUrl !== undefined && { src: profile.profileImageUrl }),
  };
}

/**
 * The status bar's lamp: the connection to the server, in the live mark's words (*Convex live*,
 * *Convex checking*, *Convex not live*), so the bar and the audit feed's mark never disagree.
 */
function ConnectionLamp() {
  const { status } = useConnection();
  return <OverviewLamp state={liveStateOf(status)} />;
}

/**
 * Puts `data-surface="admin"` on `<html>` while the console is mounted — the token sheet resolves
 * its maps on `:root` only, and Base UI's portals render under `<body>` where only the root's
 * attribute reaches them.
 *
 * On unmount another surface's value comes back (a skater page the console was opened over), but
 * `admin` itself never outlives the console: when the init script stated it for this page's first
 * paint, it was the console's too, and the old page a hop lands on wants the attribute absent.
 * (Unmounts run before the next screen's layout effects, so a skater shell still states its own.)
 */
export function useAdminSurface(): void {
  useLayoutEffect(() => {
    const root = document.documentElement;
    const previous = root.getAttribute('data-surface');
    root.setAttribute('data-surface', 'admin');
    return () => {
      if (previous === null || previous === 'admin') root.removeAttribute('data-surface');
      else root.setAttribute('data-surface', previous);
    };
  }, []);
}
