import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import type { LatLng } from '@skating/core';
import { useMutation } from 'convex/react';
import type { ReactNode } from 'react';
import { toast } from '@/components/kit/toast';
import { useRole } from '@/lib/useRole';
import { viewerZone } from '@/lib/viewerZone';
import { read, useConsoleReads } from '../../../reads/consoleReads';
import { ID_SHAPE } from '../../../reads/readArgs';
import { useUndo } from '../../../shell/undo';
import { changedMeanwhile, sendFor, useBodyHold } from '../../frame/currentBody';
import { type LotRow, litId } from './accessModel';
import { LotCard } from './LotCard';
import {
  LOT_WORDS,
  type LotAmenity,
  type LotCardData,
  type LotExpected,
  removedLine,
} from './lotCardModel';

/** A lot write built on a lot another staffer moved: said amber, naming them; the card reloads. */
export function sayLotMoved(by: string | null, machine = false): void {
  toast({
    tone: 'warn',
    timeout: 0,
    title: LOT_WORDS.moved(by, machine),
    description: LOT_WORDS.movedLine,
  });
}

/**
 * A lot's edit as `accessPoints.setOfficialParking` takes it: every field, the bodies it serves
 * exactly, where it stands, and the lot it was built on.
 */
export function lotEdit({
  lotId,
  coord,
  fields,
  expected,
}: {
  lotId: string;
  coord: LatLng;
  fields: LotExpected;
  expected: LotExpected;
}) {
  return {
    parkingAreaId: lotId as Id<'parkingAreas'>,
    coord,
    ...(fields.name !== null ? { name: fields.name } : {}),
    amenities: fields.amenities as LotAmenity[],
    ...(fields.capacity !== null ? { capacity: fields.capacity } : {}),
    ...(fields.fee !== null ? { fee: fields.fee } : {}),
    waterBodyIds: fields.waterBodyIds as Id<'waterBodies'>[],
    exact: true,
    expected: { ...expected, waterBodyIds: expected.waterBodyIds as Id<'waterBodies'>[] },
  };
}

/** The lot the lit item names, when it is one of this body's lots. */
export function openLotOf(lit: string | null, lots: readonly LotRow[]): LotRow | null {
  if (lit === null) return null;
  return lots.find((l) => litId.lot(l.id) === lit) ?? null;
}

/**
 * **A lot's card, wired** (boards *5.4.4 Access | Edit a Lot*, *| Remove a Lot*): open while the lit
 * item is one of the body's lots — its mark on the map lights it — reading `accessPoints.lotCard`.
 * *Save* is `accessPoints.setOfficialParking` with every field, the bodies it serves exactly
 * (`exact`), and the lot it was built on (`expected`); *Remove lot* is `accessPoints.removeLot`
 * with the reason and `expected`. A lot another staffer moved meanwhile is an amber toast naming
 * them, and the card reloads; anything else refused is the write path's red toast. Each landed
 * write is announced for Undo on the lot. `body.access` edits; anyone else reads the card.
 */
export function useLotCard({
  bodyId,
  lit,
  lots,
  now,
  onLitChange,
  onMove,
}: {
  bodyId: string;
  lit: string | null;
  lots: readonly LotRow[];
  now: number;
  onLitChange?: ((lit: string | null) => void) | undefined;
  /** *Move*: the lot's spot becomes a task on the map (`useAccessTask`). */
  onMove?: ((lot: LotCardData) => void) | undefined;
}): ReactNode {
  const open = openLotOf(lit, lots);
  const parkingAreaId = open?.id as Id<'parkingAreas'> | undefined;
  const { can } = useRole();
  const canEdit = can('body.access');
  const r = useConsoleReads({
    lot:
      parkingAreaId !== undefined && ID_SHAPE.test(parkingAreaId)
        ? read(api.accessPoints.lotCard, { parkingAreaId })
        : null,
  });
  const setParking = useMutation(api.accessPoints.setOfficialParking);
  const removeLot = useMutation(api.accessPoints.removeLot);
  const hold = useBodyHold();
  const { announce } = useUndo();
  if (open === null || parkingAreaId === undefined) return null;
  const lot = r.lot as LotCardData | null | undefined;
  const target = { targetType: 'parkingArea' as const, targetId: parkingAreaId };
  const close = () => onLitChange?.(null);
  const send = async (
    write: () => Promise<unknown>,
    receipt: (subject?: string) => Promise<unknown>,
  ) => {
    try {
      return await sendFor(hold, { body: bodyId, write, receipt, what: LOT_WORDS.what });
    } catch (err) {
      // The one throw `sendFor` passes on: the lot moved underneath. Its read reloads the card.
      const moved = changedMeanwhile(err);
      if (moved !== null) sayLotMoved(moved.by, moved.machine);
      return false;
    }
  };
  const onSave = async (fields: LotExpected, expected: LotExpected) => {
    const card = lot ?? null;
    if (card === null) return false;
    const wasOfficial = card.source === 'official';
    return send(
      () => setParking(lotEdit({ lotId: parkingAreaId, coord: card.coord, fields, expected })),
      (subject) =>
        announce({
          title: LOT_WORDS.saved,
          ...(wasOfficial ? {} : { description: LOT_WORDS.nowOfficial }),
          target,
          subject,
        }),
    );
  };
  const onRemove = async (reason: string, expected: LotExpected) => {
    let answer: { actionId: string; putIns: number } | null = null;
    const landed = await send(
      async () => {
        answer = await removeLot({
          parkingAreaId,
          reason,
          expected: { ...expected, waterBodyIds: expected.waterBodyIds as Id<'waterBodies'>[] },
        });
        return answer;
      },
      (subject) => {
        const a = answer as { actionId: string; putIns: number } | null;
        return announce({
          title: LOT_WORDS.removed,
          description: removedLine(a?.putIns ?? 0),
          target,
          // Its undo puts the lot back, taking nothing from skaters: no reason asked.
          ...(a !== null ? { actionId: a.actionId, undoNeedsReason: false } : {}),
          subject,
        });
      },
    );
    if (landed) close();
    return landed;
  };
  return (
    <LotCard
      key={parkingAreaId}
      lot={lot}
      bodyId={bodyId}
      now={now}
      timeZone={viewerZone()}
      onBack={close}
      {...(canEdit ? { onSave, onRemove, ...(onMove ? { onMove } : {}) } : {})}
    />
  );
}
