import { createFileRoute, redirect } from '@tanstack/react-router';
import { DEFAULT_SETTINGS_SECTION } from '../components/skater/settings/sections';

/**
 * `/settings` → `/settings/account` (B03 §1.5): the first section is where a bare link lands. The
 * address's query goes along, so what a Strava callback sent back (`?strava=failed`) is still there
 * to be said.
 */
export const Route = createFileRoute('/_skater/settings/')({
  beforeLoad: () => {
    throw redirect({
      to: '/settings/$section',
      params: { section: DEFAULT_SETTINGS_SECTION },
      search: true,
      replace: true,
    });
  },
});
