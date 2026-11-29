import { createFileRoute, redirect } from '@tanstack/react-router';

import { RETIRED_PASS_PAGES } from '../components/admin/corpus/taskLanes';

/**
 * `/admin/recurrence` → the Corpus mode's Recurrence lane (B01-7d, GR48, D305): the patterns are
 * promoted, suppressed and unsuppressed there now, in the Pre-Season Pass's group, each with its undo;
 * the automatic hazard merges this page also listed are undone on the lit hazard's Body console tab and
 * in History. Kept for every link that already points here (the old sidebar's and the console's
 * legacy menu, a bookmark).
 */
export const Route = createFileRoute('/admin/recurrence')({
  beforeLoad: () => {
    throw redirect({
      to: '/admin/corpus',
      search: RETIRED_PASS_PAGES['/admin/recurrence'],
      replace: true,
    });
  },
});
