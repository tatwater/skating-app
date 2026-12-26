import {
  createFileRoute,
  notFound,
  useCanGoBack,
  useRouter,
  useRouterState,
} from '@tanstack/react-router';
import { SettingsPage } from '../components/skater/settings/SettingsPage';
import {
  FROM_SETTINGS_LIST,
  homeSearchSchema,
  isSettingsSection,
  type SettingsSection,
} from '../components/skater/settings/sections';

/**
 * `/settings/$section` (B03 §1.5, D242): the section is the path, validated here — a section that
 * doesn't exist is the 404, not a crash. `/settings/home` takes `?edit=true` (change home, 7.18) and
 * `?travel=true` (traveling, 7.19); a bad value degrades to the home summary.
 */
export const Route = createFileRoute('/_skater/settings/$section')({
  params: {
    parse: ({ section }): { section: SettingsSection } => {
      if (!isSettingsSection(section)) throw notFound();
      return { section };
    },
    stringify: ({ section }) => ({ section }),
  },
  validateSearch: homeSearchSchema,
  component: SettingsRoute,
});

function SettingsRoute() {
  const { section } = Route.useParams();
  const { edit, travel } = Route.useSearch();
  const router = useRouter();
  const canGoBack = useCanGoBack();
  const fromList = useRouterState({ select: (s) => FROM_SETTINGS_LIST in s.location.state });
  return (
    <SettingsPage
      section={section}
      homeView={section !== 'home' ? 'summary' : edit ? 'edit' : travel ? 'travel' : 'summary'}
      onNavigate={(href, options) =>
        options?.replace ? router.history.replace(href) : router.history.push(href)
      }
      // A step back when the list is one step back; from an email's link, or an edit inside the
      // section, the list takes this page's place instead.
      onBack={() =>
        fromList && canGoBack ? router.history.back() : router.history.replace('/settings')
      }
    />
  );
}
