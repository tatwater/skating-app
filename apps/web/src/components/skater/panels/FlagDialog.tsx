import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { useMutation } from 'convex/react';
import { type ReactNode, useState } from 'react';

import { sending, useSendingOneOf } from '../../../lib/sends';
import { useSignedInArgs } from '../../../lib/signedInArgs';
import { useUnsentFlag } from '../unsentWords';
import { FlagDialogView } from './FlagDialogView';
import type { FlagTarget } from './flagReasons';
import type { SentFlag } from './SentFlags';
import { answerOf, useSpareRead } from './useSpareRead';

/** One being taken back, by what `lib/sends` calls it. */
const backOf = (flagId: string) => `flag:back:${flagId}`;

/**
 * The live flag: `contentFlags.flag`, `mine` and `retract`. A thread has one under each comment, so what was
 * sent is read only while its box is open. Flagging is whole without it: a read that fails is never what
 * stands between somebody and the form.
 */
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
  const retract = useMutation(api.contentFlags.retract);
  const unsent = useUnsentFlag(target, targetId);
  const [shown, setShown] = useState(false);
  const read = useSpareRead(
    api.contentFlags.mine,
    useSignedInArgs(shown ? { targetType: target, targetId } : 'skip'),
  );
  const sent = answerOf(read) as readonly SentFlag[] | undefined;
  const takingBack = useSendingOneOf((sent ?? []).map((f) => backOf(f.flagId)));
  return (
    <FlagDialogView
      target={target}
      unsent={unsent}
      sent={sent}
      takingBack={sent?.find((f) => backOf(f.flagId) === takingBack)?.flagId ?? null}
      unread={read instanceof Error}
      onShown={setShown}
      onTakeBack={async (flagId) => {
        await sending(backOf(flagId), retract({ flagId: flagId as Id<'contentFlags'> }));
      }}
      {...(label !== undefined ? { label } : {})}
      {...(size !== undefined ? { size } : {})}
      {...(inViewer !== undefined ? { inViewer } : {})}
      onSubmit={async (reason, note) => {
        await sending(
          'flag',
          flag({
            targetType: target,
            targetId,
            reason,
            ...(note !== undefined ? { note } : {}),
          }),
        );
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
