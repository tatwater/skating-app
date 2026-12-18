import { createFileRoute, Outlet, useRouter, useRouterState } from '@tanstack/react-router';
import { Suspense } from 'react';
import { PublicHome } from '../components/public/PublicHome';
import { BootScreen } from '../components/skater/BootScreen';
import { useEntryRoute } from '../lib/entryRouteContext';
import { SkaterLayout } from '../lib/skaterChunks';
import { skaterRootSearchSchema } from '../lib/skaterSearch';

/**
 * The pathless skater layout (B03 §1.0, D242): validates the root search params (`?post=`,
 * `?postBody=`) so the report sheet can open over any skater page and over nothing else, and
 * mounts the skater layout (`components/skater/SkaterLayout`: the shell, the one persistent region
 * map, the dialogs no one page owns) around the page.
 *
 * **Signed out, `/` is the public home page instead** (B07 §7.1): the gate lets a visitor stay on
 * `/` and nowhere else under this layout, so a signed-out render here is always the home page. The
 * layout's code is loaded on demand (`lib/skaterChunks`), so the visitor downloads none of it;
 * signed in, it was warmed while the gate held, and if it's still on its way the page's own boot
 * shape holds a moment longer.
 */
export const Route = createFileRoute('/_skater')({
  validateSearch: skaterRootSearchSchema,
  component: SkaterRoute,
});

function SkaterRoute() {
  const route = useEntryRoute();
  const router = useRouter();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  if (route === 'auth') return <PublicHome onNavigate={(href) => router.history.push(href)} />;
  return (
    <Suspense fallback={<BootScreen pathname={pathname} />}>
      <SkaterLayout>
        {/* A page whose code is still on its way (Explore, loaded on demand) leaves its column
            empty a moment, never the shell and the map. */}
        <Suspense fallback={null}>
          <Outlet />
        </Suspense>
      </SkaterLayout>
    </Suspense>
  );
}
