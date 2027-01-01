import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  type CameraHiddenReason,
  cameraLink,
  cameraStanding,
  type OwnerNoSource,
} from '@skating/core';
import { useMutation } from 'convex/react';

import { useRole } from '@/lib/useRole';
import { useInspectorPane } from '../inspector/inspectorContext';
import { isFailed, read, useConsoleReadSet } from '../reads/consoleReads';
import { ReadNote } from '../reads/ReadNote';
import { said } from '../said';
import { useUndo } from '../shell/undo';
import { TakeDownView } from './TakeDownView';

/**
 * **Taking a lake cam down**, for the Inbox's owner mail and the lake's own page alike.
 *
 * - **Take it down** is the normal way: the picture stops and the camera stays as a link.
 * - **Hide it completely** is for an owner who wants no link either, and for a camera skaters should
 *   never find.
 *
 * Only what still applies is drawn: nothing at all for a viewer who can't, or for a camera that is
 * already down and hidden. `T` and `H` press them in the pane of the inspector around it
 * (`InspectorProvider`). `onDone` is called once a write has landed; the receipt, its Undo and a
 * refusal are toasts of their own.
 */
export function TakeDownCam({
  cameraId,
  cameraName,
  onDone,
}: {
  cameraId: Id<'lakeCams'>;
  cameraName: string;
  onDone: () => void;
}) {
  const may = useRole().can('body.cameras');
  const { reads } = useConsoleReadSet({
    cam: may ? read(api.lakeCamsStaff.get, { cameraId }) : null,
  });
  const { announce } = useUndo();
  const takeDown = useMutation(api.lakeCamsStaff.takeDown);
  const hide = useMutation(api.lakeCamsStaff.hide);
  const pane = useInspectorPane();

  const { cam } = reads;
  if (isFailed(cam)) return <ReadNote reads={[cam]}>This camera couldn’t be read.</ReadNote>;
  if (cam === undefined || cam === null) return null;
  const { camera } = cam;

  const notSaved = (description: string) => ({ title: `Not saved · ${cameraName}`, description });
  const target = { targetType: 'lakeCam', targetId: cameraId } as const;
  const noted = (note: string) => (note === '' ? {} : { note });

  return (
    <TakeDownView
      cameraName={cameraName}
      state={{
        standing: cameraStanding({ ...camera, kind: camera.source.kind }),
        hasLink: cameraLink(camera) !== null,
        isDown: camera.ownerNo !== undefined,
        isHidden: camera.hidden !== undefined,
      }}
      pane={pane}
      onTakeDown={async (how: OwnerNoSource, note) => {
        const sent = await said(() => takeDown({ cameraId, how, ...noted(note) }), notSaved);
        if (!sent.landed) return false;
        void announce({
          title: `Taken down · ${cameraName}`,
          target,
          actionId: sent.value.actionId,
          undoNeedsReason: false,
        });
        onDone();
        return true;
      }}
      onHide={async (reason: CameraHiddenReason, note) => {
        const sent = await said(() => hide({ cameraId, reason, ...noted(note) }), notSaved);
        if (!sent.landed) return false;
        void announce({ title: `Hidden · ${cameraName}`, target });
        onDone();
        return true;
      }}
    />
  );
}
