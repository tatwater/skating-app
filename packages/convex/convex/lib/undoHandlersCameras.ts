/**
 * **The lake cams' undos** (B10 §5, D226) — the code half of their `undoPolicy.ts` rows. An added camera
 * is removed, unless it answered a skater's request, whose own undo does it; every other write has what it replaced (`prev`) put back by `lib/lakeCams/staffWrites`,
 * through the rules the press goes by.
 *
 * **Which undo may lift an owner's "no".** Only the undo of the row that put it there: a takedown, or a
 * hiding that recorded one. The engine refuses either once anything later is on the camera, so it is
 * always the newest. The picture isn't put back with it, since it was deleted: the checker gets a new
 * one.
 *
 * No refusal is read for a page of History. An edit's undo can still be turned down in the write, in a
 * plain sentence: its lake has filled up or left the map, or somebody added the same camera since.
 */

import type { Doc, Id } from '../_generated/dataModel';
import type { ModerationAction } from './audit';
import { putBackCamera, removeCamera, type UndoneCameraWrite } from './lakeCams/staffWrites';
import { UNDO_POLICY } from './undoPolicy';
import type { UndoHandler } from './undoTypes';

/** An undo that puts `prev` back, its row written as `as`. It asks a reason when `as` takes away. */
const putsBack = (as: ModerationAction): UndoHandler => ({
  undoTakesAway: () => UNDO_POLICY[as].takesAway(),
  run: ({ ctx, actor, row, reason }) => putBackCamera(ctx, actor, row, as, reason),
});

/** Undone by itself, the skaters who sent it in would go on being told that it's up. */
export const ADDED_ON_REQUEST =
  'A skater sent this one in. Undo the approval of their request instead, and it goes with it.';

const cameraIdOf = (row: Doc<'moderationActions'>) => row.targetId as Id<'lakeCams'>;

export const CAMERA_UNDO_HANDLERS = {
  add_lake_cam: {
    blocked: (row) =>
      (row.metadata as { requestId?: string } | undefined)?.requestId !== undefined
        ? ADDED_ON_REQUEST
        : null,
    undoTakesAway: () => UNDO_POLICY.add_lake_cam.takesAway(),
    run: ({ ctx, actor, row, reason }) => removeCamera(ctx, actor, cameraIdOf(row), reason),
  },
  edit_lake_cam: putsBack('edit_lake_cam'),
  place_lake_cam: putsBack('place_lake_cam'),
  confirm_lake_cam: putsBack('place_lake_cam'),
  take_down_lake_cam: putsBack('put_back_lake_cam'),
  put_back_lake_cam: putsBack('take_down_lake_cam'),
  restore_lake_cam: putsBack('take_down_lake_cam'),
  hide_lake_cam: putsBack('unhide_lake_cam'),
  unhide_lake_cam: putsBack('hide_lake_cam'),
  say_lake_cam_off: putsBack('say_lake_cam_on'),
  say_lake_cam_on: putsBack('say_lake_cam_off'),
} satisfies Record<'add_lake_cam' | UndoneCameraWrite, UndoHandler>;
