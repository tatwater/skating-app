import type { HistoryState } from '@tanstack/react-router';
import { createFileRoute, redirect, useNavigate, useRouter } from '@tanstack/react-router';
import { useEffect } from 'react';
import { SettingsPage } from '../components/skater/settings/SettingsPage';
import {
  DEFAULT_SETTINGS_SECTION,
  FROM_SETTINGS_LIST,
} from '../components/skater/settings/sections';
import { PHONE_QUERY, useIsPhone } from '../lib/usePhoneLayout';

/**
 * `/settings` (B03 §1.5): on a phone, the list of sections, which is its own page there; on anything
 * wider, `/settings/account`, since the list already stands beside every section. The address's query
 * goes along, so what a Strava callback sent back (`?strava=failed`) is still there to be said.
 *
 * The browser decides, never the server, which can't know the width: a press inside the app is
 * redirected before anything draws, and a page opened here directly moves on once it is awake (the
 * section's place holds a skeleton until then, which a phone never draws).
 */
const TO_ACCOUNT = {
  to: '/settings/$section',
  params: { section: DEFAULT_SETTINGS_SECTION },
  search: true,
  replace: true,
} as const;

/** Read from the window, not `useIsPhone`, whose first answer after a server render is a guess. */
function wide(): boolean {
  return typeof window !== 'undefined' && !window.matchMedia(PHONE_QUERY).matches;
}

export const Route = createFileRoute('/_skater/settings/')({
  beforeLoad: () => {
    if (wide()) throw redirect(TO_ACCOUNT);
  },
  component: SettingsListRoute,
});

function SettingsListRoute() {
  const router = useRouter();
  const navigate = useNavigate();
  const phone = useIsPhone();
  // On arrival, and again if the window grows past a phone's while the list is open.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `phone` is the cue to look again
  useEffect(() => {
    if (wide()) void navigate(TO_ACCOUNT);
  }, [phone, navigate]);
  return (
    <SettingsPage
      section={null}
      onNavigate={(href, options) =>
        options?.replace
          ? router.history.replace(href)
          : router.history.push(href, { [FROM_SETTINGS_LIST]: true } as HistoryState)
      }
    />
  );
}
