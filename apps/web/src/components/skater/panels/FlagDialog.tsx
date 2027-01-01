import { api } from '@skating/convex/api';
import { useMutation } from 'convex/react';
import type { ReactNode } from 'react';

import { useUnsentFlag } from '../unsentWords';
import { FlagDialogView, type FlagTarget } from './FlagDialogView';

/** The live flag: `contentFlags.flag`. */
export function FlagDialog({
  target,
  targetId,
  label,
  size,
  inViewer,
}: {
  target: FlagTarget;
  targetId: string;
  label?: string;
  size?: 'sm' | 'xs';
  inViewer?: boolean;
}) {
  const flag = useMutation(api.contentFlags.flag);
  const unsent = useUnsentFlag(target, targetId);
  return (
    <FlagDialogView
      target={target}
      unsent={unsent}
      {...(label !== undefined ? { label } : {})}
      {...(size !== undefined ? { size } : {})}
      {...(inViewer !== undefined ? { inViewer } : {})}
      onSubmit={async (reason, note) => {
        await flag({
          targetType: target,
          targetId,
          reason,
          ...(note !== undefined ? { note } : {}),
        });
      }}
    />
  );
}

/** A photo's flag, for the viewer it's open in: `null` for a photo that isn't this reader's to flag. */
export type FlagPhoto = (photoId: string) => ReactNode;

/** The live one. */
export const flagPhoto: FlagPhoto = (photoId) => (
  <FlagDialog target="photo" targetId={photoId} label="Flag this photo" inViewer />
);
