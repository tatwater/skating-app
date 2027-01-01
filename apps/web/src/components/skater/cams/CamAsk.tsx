import { CamFlagForm } from './asks/CamFlagForm';
import { CamOwnerForm } from './asks/CamOwnerForm';
import type { CamAskKind } from './CamViewer';
import type { LakeCamView } from './useLakeCams';

const FORMS = { wrong: CamFlagForm, mine: CamOwnerForm } as const satisfies Record<
  CamAskKind,
  unknown
>;

/**
 * What somebody has to say about the camera that's open. The forms place themselves: over the lake's
 * sidebar with the camera still beside it, or on a phone in a sheet of their own, in the camera's place.
 */
export function CamAsk({
  kind,
  cam,
  onClose,
}: {
  kind: CamAskKind;
  cam: LakeCamView;
  onClose: () => void;
}) {
  const Form = FORMS[kind];
  return <Form key={cam._id} cam={cam} onDone={onClose} onClose={onClose} />;
}
