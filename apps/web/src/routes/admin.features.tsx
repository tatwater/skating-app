import { createFileRoute, redirect } from '@tanstack/react-router';

import { RETIRED_PASS_PAGES } from '../components/admin/corpus/taskLanes';

/**
 * `/admin/features` → the Corpus mode's Known features lane (B01-7d, GR48; D305): known features are
 * read, demoted and put back there now, each with its undo — and drawn on their lake's Hazards tab.
 * Kept for every link that already points here (the old sidebar's and the console's legacy menu, a
 * bookmark, an old audit row).
 */
export const Route = createFileRoute('/admin/features')({
  beforeLoad: () => {
    throw redirect({
      to: '/admin/corpus',
      search: { lane: RETIRED_PASS_PAGES['/admin/features'].lane },
      replace: true,
    });
  },
});
