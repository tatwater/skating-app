import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import type { PublicAccessVerdict } from '@skating/core';
import { useMutation } from 'convex/react';
import { useMemo } from 'react';
import {
  isFailed,
  type Loadable,
  read,
  retryAll,
  useConsoleReadSet,
} from '@/components/admin/reads/consoleReads';
import { useRole } from '@/lib/useRole';
import { PICK_WHAT } from '../../consoleWords';
import type { BodyTabProps, BodyTabRegistration } from '../../frame/tabRegistry';
import { useLatestPick } from '../latestPick';
import { useTickingNow } from '../tabParts';
import { useTabAction } from '../useTabAction';
import { AccessView } from './AccessView';
import {
  type AccessData,
  accessFrom,
  accessMapScene,
  type LotRow,
  RULING_HISTORY_LIMIT,
  rulingFrom,
  rulingWithPick,
} from './accessModel';
import { useAccessTask } from './useAccessTask';
import { useLotCard } from './useLotCard';

/**
 * Body › Access, wired. Reads: the body's record (the ruling, the posted rule), its access in one
 * round trip (`accessPoints.accessForBody`: put-ins, lots, alerts), its landmarks for where a launch
 * is (`landmarks.listForBody`), the launches only reports tell of with the hidden ones
 * (`putIns.forStaff`, `body.read`), and the ruling's history for who ruled, what stood before and how
 * many rulings came earlier (`bodyConsole.history` by verb, `audit.read`). Writes, each behind its
 * capability and announced for undo: the ruling (`waterBodies.setPublicAccess`, `access.rule` — no
 * public access asks its reason), and a mapped launch made official in place (`putIns.promote`)
 * or hidden (`putIns.hide`) and put back (`putIns.unhide`), `body.access`. Placing a put-in or a lot and linking a lot to a
 * put-in are map tasks on the console map (`useAccessTask`, B01-6b), `body.access` too; the
 * posted-rules editor is still to come.
 */
/**
 * The Access tab's reads and its data — memoized on the reads, so the map's `useData` keeps its
 * identity until one changes. The record or the access read failing is the tab's failure; the
 * landmarks and the history each say so in place.
 */
export function useAccessRead(bodyId: string): {
  data: Loadable<AccessData>;
  retry: () => void;
  pending: boolean;
  /** The body's outline, once read: what a put-in placed on the map snaps to. */
  outline: GeoJSON.Polygon | GeoJSON.MultiPolygon | null;
} {
  const waterBodyId = bodyId as Id<'waterBodies'>;
  const { can, isLoading } = useRole();
  const readsAudit = can('audit.read');
  const { reads, retry, pending } = useConsoleReadSet({
    body: read(api.waterBodies.get, { waterBodyId }),
    access: read(api.accessPoints.accessForBody, { waterBodyId }),
    landmarks: read(api.landmarks.listForBody, { waterBodyId }),
    spots: can('body.read') ? read(api.putIns.forStaff, { waterBodyId }) : null,
    rulings: readsAudit
      ? read(api.bodyConsole.history, {
          waterBodyId,
          action: 'set_public_access',
          limit: RULING_HISTORY_LIMIT,
        })
      : null,
  });
  const { body: got, access, landmarks, spots, rulings } = reads;
  const body = isFailed(got) ? got : got?.available ? got.body : undefined;
  // While the role loads, the history is on its way, not withheld.
  const history = readsAudit ? rulings : isLoading ? undefined : 'hidden';
  const data = useMemo<Loadable<AccessData>>(() => {
    if (isFailed(body) || isFailed(access)) return retryAll([body, access].filter(isFailed));
    if (body === undefined || access === undefined) return undefined;
    return accessFrom(
      access,
      rulingFrom(body.publicAccess, bodyId, history),
      body.postedAccess,
      landmarks,
      spots,
    );
  }, [body, access, landmarks, spots, history, bodyId]);
  const outline =
    body !== undefined && !isFailed(body)
      ? ((body.polygon as GeoJSON.Polygon | GeoJSON.MultiPolygon | undefined) ?? null)
      : null;
  return { data, retry, pending, outline };
}

/** The drawing's data: the tab's, once its record and access are read. */
export function useAccessData(bodyId: string): AccessData | undefined {
  const { data } = useAccessRead(bodyId);
  return isFailed(data) ? undefined : data;
}

export function AccessTab({ bodyId, lit = null, onLitChange }: BodyTabProps) {
  const waterBodyId = bodyId as Id<'waterBodies'>;
  const { can } = useRole();
  const { data, retry, pending, outline } = useAccessRead(bodyId);
  const setPublicAccess = useMutation(api.waterBodies.setPublicAccess);
  const hide = useMutation(api.putIns.hide);
  const unhide = useMutation(api.putIns.unhide);
  const promote = useMutation(api.putIns.promote);
  const { act, attempt, words } = useTabAction(bodyId);
  const now = useTickingNow(3_600_000);

  const target = { targetType: 'waterbody' as const, targetId: bodyId };
  const ruled = (v: PublicAccessVerdict | null) =>
    v === 'open'
      ? 'Ruled accessible'
      : v === 'none'
        ? 'Ruled no public access'
        : 'Cleared the ruling';
  const loaded = data !== undefined && !isFailed(data) ? data : null;
  // The map tasks (B01-6b): a put-in or a lot placed, a lot linked, each saved with Undo.
  const tasks = useAccessTask({
    bodyId,
    parent: outline,
    lots: loaded?.lots ?? NO_LOTS,
    onLitChange,
  });
  const canPlace = can('body.access');
  // A lot's card, open while one of the body's lots is lit (its mark on the map lights it).
  // Its *Move* is a map task, which takes the card's place until it saves or is discarded.
  const card = useLotCard({
    bodyId,
    lit,
    lots: loaded?.lots ?? NO_LOTS,
    now,
    onLitChange,
    onMove: tasks.moveLot,
  });
  // **The latest press wins** (`useLatestPick`): the ruling pressed shows at once, presses are sent
  // one at a time in press order (one waiting behind the write out is replaced by a newer one), and
  // the record is drawn again once every press has been answered. Ruling
  // no public access is a press once its reason is confirmed; its dialog waits on its own answer.
  // One write for the buttons and the reason dialog, answering in the store's one shape: a refusal
  // is a toast naming the body, and the dialog that waited on it stays open over its reason.
  const send = (verdict: PublicAccessVerdict | null, reason: string | undefined) =>
    attempt(
      () => setPublicAccess({ waterBodyId, verdict, ...(reason ? { reason } : {}) }),
      { title: ruled(verdict), target },
      PICK_WHAT.ruling,
    );
  const rule = useLatestPick<PublicAccessVerdict | null, string>(
    `access-ruling:${bodyId}`,
    loaded?.ruling.verdict ?? null,
    { send, words: words(PICK_WHAT.ruling) },
  );
  const shown = useMemo(() => {
    if (data === undefined || isFailed(data)) return data;
    const ruling = rulingWithPick(data.ruling, rule.shown, now);
    return ruling === data.ruling ? data : { ...data, ruling };
  }, [data, rule.shown, now]);

  return (
    <AccessView
      data={shown}
      onRetry={retry}
      retryPending={pending}
      lit={lit}
      now={now}
      canPlace={canPlace}
      task={tasks.task}
      card={tasks.draft?.kind === 'moveLot' ? null : card}
      {...(canPlace
        ? { onAddPutIn: tasks.addPutIn, onAddLot: tasks.addLot, onLinkLot: tasks.linkLot }
        : {})}
      onRule={
        can('access.rule')
          ? async (verdict, reason) => {
              const sent = rule.press(verdict, reason);
              // Replaced before it was sent (a newer press): it was never a write, and no refusal.
              if (sent !== null) return (await sent)?.landed ?? true;
              // The verdict already shows (another moderator's ruling landed while the dialog was
              // open): a confirmed reason is still sent, never dropped as though it were saved.
              if (reason === undefined) return true;
              return (await send(verdict, reason)).landed;
            }
          : undefined
      }
      // `putIns.promote`: the launch made official on its own row — its point, bay, lot and walk
      // kept. No name is sent: the control asks for none, and the name the row shows may be the
      // server's own wording ("Northwest side launch", `resolvePutInName`) or the tab's placeholder —
      // neither is the launch's own, and sending it would store it as one.
      onMakeOfficial={
        can('body.access')
          ? (p) =>
              void act(() => promote({ putInId: p.id as Id<'putIns'> }), {
                title: `Made ${p.name} official`,
                target,
              })
          : undefined
      }
      onHide={
        can('body.access')
          ? async (p, reason) => {
              const title = `Hid ${p.name}`;
              // Its undo is the hide's own, so a later change to the lake doesn't take it away.
              const sent = await attempt(
                () => hide({ waterBodyId, coord: p.at, reason }),
                ({ putInId, actionId, undoNeedsReason }) => ({
                  title,
                  target: { targetType: 'putIn', targetId: putInId },
                  actionId,
                  undoNeedsReason,
                }),
                title,
              );
              return sent.landed;
            }
          : undefined
      }
      onPutBack={
        can('body.access')
          ? (h) => {
              const title = `Put back ${h.name}`;
              void attempt(
                () => unhide({ putInId: h.id as Id<'putIns'> }),
                ({ actionId, undoNeedsReason }) => ({
                  title,
                  target: { targetType: 'putIn', targetId: h.id },
                  actionId,
                  undoNeedsReason,
                }),
                title,
              );
            }
          : undefined
      }
    />
  );
}

/** No lots read yet: one constant, so the task's lots keep their identity. */
const NO_LOTS: readonly LotRow[] = [];

/** The Access tab's registration in the frame's registry. */
export const ACCESS_TAB: BodyTabRegistration<AccessData> = {
  Wiring: AccessTab,
  map: { useData: useAccessData, describe: accessMapScene },
};
