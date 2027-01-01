import type { LakeCamView } from '../useLakeCams';

export interface CamFlagFormProps {
  cam: LakeCamView;
  onDone: () => void;
  onClose: () => void;
}

/** *Something's wrong* with a camera. The form itself is built on its own. */
export function CamFlagForm(_props: CamFlagFormProps) {
  return null;
}
