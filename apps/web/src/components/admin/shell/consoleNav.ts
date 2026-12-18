import type { Capability } from '@skating/core';
import type { GoLetter } from '@/lib/keys';

/**
 * Where the console's two shells meet while the old admin pages retire one mode at a time (B01,
 * the founder's transition call: rail option (a)).
 *
 * **One predicate decides three things** (`usesOldShell`): which shell `routes/admin.tsx` draws
 * (the old gate and sidebar, or the console), whether `AuthGate` wraps the page in the old
 * `AppShell`, and whether `<html>` carries `data-surface="admin"` — `lib/theme.ts`'s init script
 * keeps its own copy of {@link OLD_SHELL_TREES}, since a string constant can't import it, and
 * `oldShellPredicate.test.tsx` holds the two copies and all three behaviors to one answer.
 *
 * **Narrowing it is how a mode lands.** An old page retires in the PR that lands the last lane it
 * serves, and its code goes in that same PR (D305): its tree leaves {@link OLD_SHELL_TREES} (and
 * the init script's copy), its entry leaves {@link LEGACY_PAGES}, and its route (or a redirect,
 * where links in the wild may hold it), its components and the tests that pinned them are deleted
 * together, never kept for a later sweep. A page that still serves something no lane replaces
 * stays. The list empties with the last old page, and the whole mechanism — this predicate, the
 * init script's removal, the `.dark` sync — goes with it.
 */

/** The old admin pages still standing: each the root of a tree that draws in the old shell. */
export const OLD_SHELL_TREES = [
  '/admin/dashboard',
  '/admin/water',
  '/admin/ice-calibration',
  '/admin/seasons',
  '/admin/tuning',
] as const;

/** Whether `path` is `tree` or under it — `/administer` is not under `/admin`. */
function under(path: string, tree: string): boolean {
  return path === tree || path.startsWith(`${tree}/`);
}

/** Whether `path` is anywhere in the console's tree, old pages and new. */
export function isConsolePath(path: string): boolean {
  return under(path, '/admin');
}

/** Whether `path` is an old admin page still standing: the old gate, sidebar and `AppShell`. */
export function usesOldShell(path: string): boolean {
  return OLD_SHELL_TREES.some((tree) => under(path, tree));
}

// ── The rail ─────────────────────────────────────────────────────────────────────────────────

/** A mode the console has built: one rail item, one letter after G. */
export type ConsoleMode = {
  id: 'overview' | 'inbox' | 'corpus' | 'people' | 'machinery';
  /** The rail's name for it, capitalized. */
  name: string;
  to: string;
  /** Matched exactly, not as a tree (Overview is `/admin`, which every mode sits under). */
  exact?: boolean;
  /** Other trees the mode owns beside `to` (Corpus owns each body's console, `/admin/body/…`). */
  also?: readonly string[];
  goKey: GoLetter;
  /** The capability the mode's page reads with; without it the item isn't drawn. */
  capability: Capability;
};

/**
 * The modes built so far, in the rail's order. The rail lists a mode only once it exists — never
 * a placeholder for one still to come.
 */
export const CONSOLE_MODES: readonly ConsoleMode[] = [
  {
    id: 'overview',
    name: 'Overview',
    to: '/admin',
    exact: true,
    goKey: 'O',
    capability: 'inbox.read',
  },
  {
    id: 'inbox',
    name: 'Inbox',
    // The lanes, the list and the open item are one page; the item is a search param (`?item=`).
    to: '/admin/inbox',
    goKey: 'I',
    // Every Inbox read gates on `inbox.read` (`inbox.lanes`, `inbox.listPage`, `inbox.item`, …);
    // Support's rows add `inbox.support.read`, asked lane by lane inside the page.
    capability: 'inbox.read',
  },
  {
    // Built as "Bodies" and renamed Corpus (D293): the library of every body, and later its
    // tasks. `/admin/bodies` is gone, not redirected.
    id: 'corpus',
    name: 'Corpus',
    to: '/admin/corpus',
    // The library and each body's console are one mode: the rail stays on Corpus inside a body.
    also: ['/admin/body'],
    goKey: 'C',
    // `body.read` is the capability map's line for reading a body (the operator view); the old
    // Water bodies page reads with it too, and so does every read the library makes —
    // `bodies.listPage`, `bodies.listSummary` and `bodies.preview` each gate on it.
    capability: 'body.read',
  },
  {
    id: 'people',
    name: 'People',
    // The list and each person's page are one tree (`/admin/people/$id` draws beside the list).
    to: '/admin/people',
    goKey: 'P',
    // Every People read gates on `people.read` (`people.lanes`, `people.listPage`, `people.person`).
    capability: 'people.read',
  },
  {
    // The pipelines at work (D218, D340): each pipeline's page joins the mode's sidebar only once it
    // is built, and `/admin/machinery` opens on Health (B01-8e-2), whose needs-a-hand count is the
    // badge. Admins only: the rail never draws an item whose page would refuse.
    id: 'machinery',
    name: 'Machinery',
    to: '/admin/machinery',
    goKey: 'M',
    // Every Machinery read gates on `machinery.read` (`machineryRuns.lanes`, `listPage`, `campaign`,
    // `run`, `events`); the writes on a corpus run add `machinery.corpus`.
    capability: 'machinery.read',
  },
];

/** The mode `path` is in, if it's one the console has built. */
export function modeAt(path: string): ConsoleMode | undefined {
  const bare = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
  return CONSOLE_MODES.find((m) =>
    m.exact ? bare === m.to : [m.to, ...(m.also ?? [])].some((tree) => under(bare, tree)),
  );
}

/**
 * **Dev's Refresh page** (B07 §5): dev takes production's copy from here. Not a mode — it exists
 * only on dev — so it sits apart from {@link CONSOLE_MODES}: the rail draws it below the modes only
 * where the backend says it is dev (`deployment.current`) and the viewer may read it, and the
 * layout sends anyone who reaches it elsewhere back to the Overview. The server refuses its every
 * function off dev regardless.
 */
export const REFRESH_PAGE = {
  name: 'Refresh',
  to: '/admin/refresh',
  goKey: 'R',
  capability: 'refresh.read',
} as const satisfies { name: string; to: string; goKey: GoLetter; capability: Capability };

/** Whether `path` is the Refresh page. */
export function isRefreshPath(path: string): boolean {
  return under(path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path, REFRESH_PAGE.to);
}

/** An old page, linked from the rail's Legacy menu until its mode lands. */
export type LegacyPage = {
  label: string;
  to: string;
  /** The capability its old route reads with — the same line its old sidebar drew. */
  capability: Capability;
};

/**
 * The Legacy menu: every old page still standing, in the old sidebar's order, so nothing the old
 * console could do is out of reach while the new one fills in. Each is under exactly one of
 * {@link OLD_SHELL_TREES}, and every tree has at least one (`consoleNav.test.ts`).
 */
export const LEGACY_PAGES: readonly LegacyPage[] = [
  // The old dashboard, moved off `/admin` when the Overview took it: everything it drew (the queue
  // tiles, app health, the base map's provenance, the recent actions) stays reachable until the
  // modes that replace it land (Instruments, Machinery).
  { label: 'Dashboard', to: '/admin/dashboard', capability: 'inbox.read' },
  { label: 'Standing', to: '/admin/water/standing', capability: 'corpus.read' },
  { label: 'Ice calibration', to: '/admin/ice-calibration', capability: 'instruments.calibration' },
  { label: 'Seasons', to: '/admin/seasons', capability: 'season.read' },
  { label: 'Tuning', to: '/admin/tuning', capability: 'instruments.tuning' },
];
