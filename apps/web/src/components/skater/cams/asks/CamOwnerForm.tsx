import type { LakeCamView } from '../useLakeCams';

export interface CamOwnerFormProps {
  cam: LakeCamView;
  onDone: () => void;
  onClose: () => void;
}

/** *It's my camera*: an owner's ask. The form itself is built on its own. */
export function CamOwnerForm(_props: CamOwnerFormProps) {
  return null;
}
