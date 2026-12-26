import type { ReactNode } from 'react';

import { BackButton } from '../lake/ActionPane';
import { LakeSidebar, SidebarBody } from '../lake/LakeSidebar';

/** The imagery as a phone's sheet holds it: its way back, then the timeline. */
export function ImagerySheet({
  backTo,
  onBack,
  children,
}: {
  backTo: string;
  onBack: () => void;
  children: ReactNode;
}) {
  return (
    <LakeSidebar
      label="Latest imagery"
      body={
        <SidebarBody className="gap-(--space-4) px-(--space-5) pt-0">
          {/* The whole row, up to the sheet's ×. */}
          <BackButton
            backTo={backTo}
            onBack={onBack}
            className="mt-0 mr-(--space-7) justify-start"
          />
          {children}
        </SidebarBody>
      }
    />
  );
}
