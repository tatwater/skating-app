import { createFileRoute, redirect } from '@tanstack/react-router';

/**
 * `/admin/water/place-names` → the Corpus mode's Place names lane (B01-7c, D305): the community's
 * names are placed, dismissed and respelled there now, a name at a time, each with its undo. Kept for
 * every link that already points here (the old sidebar's and the console's legacy menu, a bookmark).
 */
export const Route = createFileRoute('/admin/water/place-names')({
  beforeLoad: () => {
    throw redirect({ to: '/admin/corpus', search: { lane: 'place-names' }, replace: true });
  },
});
