import { createFileRoute, redirect } from '@tanstack/react-router';

/**
 * `/admin/water/review` → the Corpus mode's Duplicates lane (B01-7b, D305; founder, 2026-11-28: the
 * page retires without a Contested lane). Every intake reason it listed has its lane now — Name
 * conflicts and Class conflicts (7a), Duplicates for both duplicate reasons, Orphan bays — and the
 * two bodies still contested as water (`class-dissent`, D330) say so on their Body console's Names
 * tab. It opened on its duplicates, so it lands where `/admin/water` does. Kept for every link that
 * already points here (a bookmark, an old menu).
 */
export const Route = createFileRoute('/admin/water/review')({
  beforeLoad: () => {
    throw redirect({ to: '/admin/corpus', search: { lane: 'duplicates' }, replace: true });
  },
});
