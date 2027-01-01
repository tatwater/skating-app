import { useState } from 'react';
import { useIsPhone } from '@/lib/usePhoneLayout';
import { cn } from '@/lib/utils';
import { InsetCard, QUESTION_OVER_PAGE } from '../panels/InsetCard';
import { CamFlagForm } from './asks/CamFlagForm';
import { CamOwnerForm } from './asks/CamOwnerForm';
import { type CamAskKind, camAskKey } from './CamViewer';
import type { LakeCamView } from './useLakeCams';

const ASKS = {
  wrong: { label: 'Something’s wrong', Form: CamFlagForm },
  mine: { label: 'It’s my camera', Form: CamOwnerForm },
} as const satisfies Record<CamAskKind, unknown>;

/**
 * What somebody has to say about the camera that's open, in the inset card a report opens in: over the
 * lake's sidebar, with the camera still beside it. On a phone it's a sheet of its own in the camera's
 * place, so nothing is ever drawn over a player.
 */
export function CamAsk({
  kind,
  cam,
  lakeName,
  onClose,
}: {
  kind: CamAskKind;
  cam: LakeCamView;
  lakeName: string;
  onClose: () => void;
}) {
  const phone = useIsPhone();
  const [column, setColumn] = useState<HTMLElement | null>(null);
  const { label, Form } = ASKS[kind];
  return (
    <div
      ref={setColumn}
      data-slot="cam-ask-column"
      className={
        phone
          ? 'contents'
          : cn(
              'absolute inset-y-0 left-0 isolate z-(--z-icard) w-(--size-sidebar) max-w-full overflow-hidden',
              QUESTION_OVER_PAGE,
            )
      }
    >
      {column !== null && (
        <InsetCard
          key={kind}
          backTo={lakeName}
          onClose={onClose}
          returnKey={camAskKey(kind)}
          label={label}
          container={phone ? null : column}
        >
          <Form key={cam._id} cam={cam} onDone={onClose} onClose={onClose} />
        </InsetCard>
      )}
    </div>
  );
}
