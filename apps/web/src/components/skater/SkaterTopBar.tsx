import { useRouter, useRouterState } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';

import { useAnalytics } from '@/lib/analytics';
import { useChromeStore } from '@/stores/chromeStore';

import { AvatarMenu } from './AvatarMenu';
import { activeTopLevel } from './chrome';
import { GlobalSearch } from './GlobalSearch';
import { NotificationsMenu } from './NotificationsMenu';
import { SkaterTopBarView } from './SkaterTopBarView';
import { useNewReportHere } from './sheet/newReportHere';
import { reportSheetLinkState } from './sheet/sheetHostModel';

/**
 * The skater top bar, wired: the lit link follows the route, New report opens the sheet over the
 * current page (`?post=new`, D242) on the lake that page is about, and a navigation closes whichever overlay was open — the back
 * button included.
 */
export function SkaterTopBar() {
  const router = useRouter();
  const { capture } = useAnalytics();
  const location = useRouterState({ select: (s) => s.location });
  const { pathname, searchStr } = location;
  const newReportHref = useNewReportHere(pathname, searchStr);

  // A new page (not a new query on the same one) leaves no overlay hanging over it.
  const lastPath = useRef(pathname);
  useEffect(() => {
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    useChromeStore.getState().setOverlay(null);
  }, [pathname]);

  return (
    <SkaterTopBarView
      active={activeTopLevel(pathname)}
      onNavigate={(href) => router.history.push(href)}
      onNewReport={() => {
        // The door records itself, and says so in the state so the sheet's host doesn't count it again.
        capture('report_sheet_opened', { entry: 'top_bar' });
        router.history.push(newReportHref, reportSheetLinkState());
      }}
      search={<GlobalSearch />}
      notifications={<NotificationsMenu />}
      avatar={<AvatarMenu />}
    />
  );
}
