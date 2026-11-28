import { createFileRoute, redirect } from '@tanstack/react-router';

/**
 * `/admin/water` → the Corpus mode's Duplicates lane (B01-7b, D305): its duplicates are decided
 * there now, a pair at a time; a lake is found and opened from the library and the palette, so the
 * page's lookup and its curated list went with it. Kept for every link that already points here
 * (the old sidebar's, a bookmark, the old editor's way back). The `/admin/water` tree stays in the
 * old shell for the per-lake editor (`admin.water.$id`).
 */
export const Route = createFileRoute('/admin/water/')({
  beforeLoad: () => {
    throw redirect({ to: '/admin/corpus', search: { lane: 'duplicates' }, replace: true });
  },
});
