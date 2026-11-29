import { Link, Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import { useEffect } from 'react';
import { useRole } from '../../lib/useRole';
import { Splash } from '../Splash';

/**
 * The operator surface's shell (D37) — a role-gated `/admin` tree inside the web app (not a second
 * app). It gates the whole tree at **moderator**, redirects a moderator off the **admin-only**
 * children (`/admin/tuning`, `/admin/imports`, `/admin/seasons` — constants and machinery), renders the sidebar (hiding links
 * the caller can't use), and hosts the child pages via `<Outlet/>`.
 *
 * The client gate is a **UX** boundary, not a security one: every underlying Convex function
 * hard-gates on `role` server-side, so a member who forces the route is refused by the data
 * regardless. What this buys is that they never see operator chrome while that happens.
 *
 * It lives here rather than in `routes/admin.tsx` because the route file is transformed by the
 * TanStack Start plugin, which strips exports that aren't part of the route contract — so a component
 * defined there can be *rendered* but not imported, including by a test. Thin route, real module.
 */
export function AdminLayout() {
  const { isModerator, isAdmin, isLoading } = useRole();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  useEffect(() => {
    if (isLoading) return;
    if (!isModerator) {
      void navigate({ to: '/' });
    } else if (!isAdmin && ADMIN_ONLY_PREFIXES.some((p) => pathname.startsWith(p))) {
      void navigate({ to: '/admin' });
    }
  }, [isLoading, isModerator, isAdmin, pathname, navigate]);

  // Hold on a splash while resolving the role or mid-redirect, so we never flash operator chrome.
  if (isLoading || !isModerator) return <Splash />;
  if (!isAdmin && ADMIN_ONLY_PREFIXES.some((p) => pathname.startsWith(p))) return <Splash />;

  const items = NAV.filter((item) => isAdmin || !item.adminOnly);

  return (
    <div className="flex flex-col gap-6 md:flex-row">
      <nav className="flex gap-1 overflow-x-auto border-border border-b pb-2 text-sm md:w-48 md:flex-col md:border-none md:pb-0">
        {items.map((item) => (
          <Link
            key={item.to}
            to={item.to}
            activeOptions={item.exact ? { exact: true } : undefined}
            className={`${linkClass} whitespace-nowrap`}
            activeProps={{ className: `${activeClass} whitespace-nowrap` }}
          >
            {item.label}
          </Link>
        ))}
      </nav>
      <div className="min-w-0 flex-1">
        <Outlet />
      </div>
    </div>
  );
}

/** Paths only an admin may reach — a moderator is bounced back to the dashboard. */
const ADMIN_ONLY_PREFIXES = ['/admin/tuning', '/admin/imports', '/admin/seasons'];

interface NavItem {
  to: string;
  label: string;
  adminOnly?: boolean;
  exact?: boolean;
}
const NAV: NavItem[] = [
  // The console's Overview took `/admin`; the old dashboard stands at `/admin/dashboard` until the
  // modes that replace it land, and the Overview line is the way back to the console.
  { to: '/admin', label: 'Overview', exact: true },
  { to: '/admin/dashboard', label: 'Dashboard' },
  // Flags are decided in the Inbox now (B01-5e); the old page redirects there.
  // People replaced the old user pages; the line is the way back to it in the console.
  { to: '/admin/people', label: 'People' },
  // The Water bodies index retired to the Corpus's Duplicates lane (B01-7b); its editor stays.
  // Its own entry, never a tab inside another page: this is the *intake* queue — what the merge
  // could not settle — and burying it one click deep is how 2,010 stored rows went unseen for a
  // campaign. See `admin.water.review.tsx`.
  { to: '/admin/water/review', label: 'Intake review' },
  // The corpus-lifecycle page (A07b): what the machines shelved and what came back. Its own entry
  // for the same reason as the intake queue — a page nobody can reach is a page nobody judges the
  // rollover from.
  { to: '/admin/water/standing', label: 'Standing' },
  // Skaters asking for lakes are decided in the Inbox now (B01-5c); the old page redirects there.
  // The community's place names are decided in the Corpus's Place names lane now (B01-7c); the old
  // page redirects there. Known features are read and demoted in the Corpus's Known features lane
  // now (B01-7d); the old page redirects there.
  { to: '/admin/recurrence', label: 'Hazard identity' },
  // D160's dark instrument. It has to be *reachable* to be an instrument at all — a page nobody can
  // navigate to is a page nobody judges the model from, which is the whole reason it was built.
  { to: '/admin/ice-calibration', label: 'Ice calibration' },
  { to: '/admin/seasons', label: 'Seasons', adminOnly: true },
  // Support tickets are answered in the Inbox now (B01-5f); the old page redirects there.
  { to: '/admin/tuning', label: 'Tuning', adminOnly: true },
  { to: '/admin/imports', label: 'Imports', adminOnly: true },
];

const linkClass =
  'block rounded-md px-3 py-1.5 text-foreground-muted hover:bg-surface-muted hover:text-foreground';
const activeClass = 'block rounded-md px-3 py-1.5 bg-surface-muted font-medium text-foreground';
