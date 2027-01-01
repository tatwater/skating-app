import { api } from '@skating/convex/api';
import { useMutation } from 'convex/react';

import { useUnsentFlag } from '../unsentWords';
import { FlagDialogView, type FlagTarget } from './FlagDialogView';

/** The live flag: `contentFlags.flag`. */
export function FlagDialog({
  target,
  targetId,
  label,
  size,
}: {
  target: FlagTarget;
  targetId: string;
  label?: string;
  size?: 'sm' | 'xs';
}) {
  const flag = useMutation(api.contentFlags.flag);
  const unsent = useUnsentFlag(target, targetId);
  return (
    <FlagDialogView
      target={target}
      unsent={unsent}
      {...(label !== undefined ? { label } : {})}
      {...(size !== undefined ? { size } : {})}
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
