import { type ReactNode, useMemo } from 'react';

import { useIsPhone } from '@/lib/usePhoneLayout';

import { RequestLakePane } from '../actions/RequestLakePane';
import { useCoversMapFoot } from '../map/mapCover';
import { exploreMapSpec } from '../map/mapSpec';
import { useMapSpec } from '../map/useMapSpec';
import { ActionPane } from './ActionPane';
import { InViewList } from './InViewList';
import { LakeSidebar, SidebarBody } from './LakeSidebar';
import { useEscapeToClose, usePageNav } from './lakeNav';
import type { ExploreSearch } from './lakeSearch';

/**
 * `/` — nothing chosen (board 1.1): the lakes in view, beside the layout's region map, labeled.
 * `?act=request` is the request-a-lake flow over the sidebar (agent J's; its way back is here).
 *
 * On a phone, nothing chosen is the bare map (board 9.1): its names are what there is to press. The
 * request flow is a strip over the map it asks you to press.
 */
export function ExplorePage({ search }: { search: ExploreSearch }) {
  const nav = usePageNav();
  const phone = useIsPhone();
  useMapSpec(useMemo(() => exploreMapSpec(), []));
  const close = () => nav.replace(nav.with({ act: null }));
  useEscapeToClose(search.act !== undefined, close);

  if (search.act === 'request') {
    const pane = (
      <ActionPane act="request" backTo="Explore" onBack={close}>
        <RequestLakePane />
      </ActionPane>
    );
    return phone ? (
      <RequestStrip>{pane}</RequestStrip>
    ) : (
      <LakeSidebar label="Request a lake" body={<SidebarBody>{pane}</SidebarBody>} />
    );
  }
  if (phone) return null;
  return (
    // Until the browser has said it's a phone, a phone draws the bare map, never the laptop's list.
    <div className="contents max-md:hidden">
      <InViewList />
    </div>
  );
}

/** The request flow along a phone's map: what to press has to stay in view. */
function RequestStrip({ children }: { children: ReactNode }) {
  const covers = useCoversMapFoot();
  return (
    <div ref={covers} data-slot="request-strip" className="absolute inset-x-0 bottom-0 bg-bg">
      {children}
    </div>
  );
}
