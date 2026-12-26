import { useIsPhone } from '@/lib/usePhoneLayout';
import { ActionPane, BackButton } from '../lake/ActionPane';
import { LakeSidebar, SidebarBody } from '../lake/LakeSidebar';
import type { PageNav } from '../lake/lakeNav';
import type { LakeAct } from '../lake/lakeSearch';
import { MapFloat } from '../map/MapFloat';
import { BountyPane } from './BountyPane';
import { HazardSheetHost } from './HazardSheetHost';
import { ImageryPane } from './ImageryPane';

/**
 * The lake's `?act=` actions (row 3): the imagery plate floated over the map (`MapFloat`; Esc
 * still the page's), the hazard flow in the New report sheet's frame over the page
 * (Review 2; `HazardSheetHost`), the bounty as the dialog its boards draw over the lake. The access
 * problem is agent D's and keeps C's placeholder until it lands.
 */
export function LakeAction({
  act,
  waterBodyId,
  lakeName,
  subAreaId,
  band,
  frame,
  backTo,
  nav,
  onBack,
}: {
  act: LakeAct;
  waterBodyId: string;
  lakeName: string;
  subAreaId?: string;
  band?: 'tc' | 'vh';
  frame?: string;
  backTo: string;
  nav: PageNav;
  onBack: () => void;
}) {
  const phone = useIsPhone();
  const sub = subAreaId !== undefined ? { subAreaId } : {};
  switch (act) {
    case 'bounty':
      return (
        <BountyPane
          waterBodyId={waterBodyId}
          lakeName={lakeName}
          {...sub}
          onClose={onBack}
          onPosted={(id) => nav.push(`/bounty/${id}`)}
        />
      );
    case 'hazard':
      // The New report sheet's frame (Review 2), not the sidebar pane: map left, questions right.
      return (
        <HazardSheetHost
          waterBodyId={waterBodyId}
          {...sub}
          reportOpen={new URLSearchParams(nav.search).has('post')}
          onClose={onBack}
        />
      );
    case 'imagery': {
      const pane = {
        waterBodyId,
        ...sub,
        ...(band !== undefined ? { band } : {}),
        ...(frame !== undefined ? { frame } : {}),
        onSearch: (edit: { band?: 'tc' | 'vh' | null; frame?: string | null }) =>
          nav.replace(
            nav.with(Object.fromEntries(Object.entries(edit).filter(([, v]) => v !== undefined))),
          ),
      };
      // On a phone the timeline is the drawer's content, under the lake it paints (`LakePage`).
      if (phone) {
        return (
          <LakeSidebar
            label="Latest imagery"
            body={
              <SidebarBody className="gap-(--space-4) px-(--space-5) pt-0">
                <BackButton backTo={backTo} onBack={onBack} className="self-start" />
                <ImageryPane {...pane} />
              </SidebarBody>
            }
          />
        );
      }
      // Floated over the map it paints (boards 3.14/3.15), not over the tabs: the sidebar stays.
      return (
        <MapFloat>
          <section
            aria-label="Latest imagery"
            data-slot="imagery-plate"
            className="w-[33rem] max-w-full border border-solid border-line2 bg-plate-solid p-(--space-4) shadow-plate"
          >
            <ImageryPane {...pane} onClose={onBack} />
          </section>
        </MapFloat>
      );
    }
    default:
      return <ActionPane act={act} backTo={backTo} onBack={onBack} />;
  }
}
