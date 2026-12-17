import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { useMutation } from 'convex/react';
import { useEffect, useMemo, useState } from 'react';
import { toast } from '@/components/kit/toast';
import { useRole } from '@/lib/useRole';
import { viewerZone } from '@/lib/viewerZone';
import { firstName } from '../../../history/historyFilter';
import { isFailed, read, useConsoleReads } from '../../../reads/consoleReads';
import { ID_SHAPE, useClockFor } from '../../../reads/readArgs';
import { useUndo } from '../../../shell/undo';
import { changedMeanwhile, sendFor, useBodyHold } from '../../frame/currentBody';
import { stateName } from './namesModel';
import {
  type PinsData,
  type PinsProps,
  type PinView,
  pinName,
  type TownOffer,
  unpinDropsState,
} from './TownPins';

/** How long the picker waits after a keystroke before it searches. */
export const SEARCH_SETTLE_MS = 250;

/** The most states one search reads (`bodyPins.findTowns` refuses more). */
const SEARCH_STATES = 4;

/** The words a pin write says (receipts and the amber *changed meanwhile* toast). */
export const PIN_WORDS = {
  pinned: (town: string) => `Pinned in ${town}`,
  pinnedLine: (body: string, town: string, state: string) =>
    `${body} now lists under ${town}, ${state}`,
  unpinned: (town: string) => `Unpinned from ${town}`,
  leftLine: (body: string, place: string) => `${body} left ${place}’s lists`,
  moved: (by: string | null) =>
    `${by === null ? 'Someone' : firstName(by)} changed this body’s pins a moment ago.`,
  movedPin: 'They’re reloaded here. Pin again if it still applies.',
  movedUnpin: 'They’re reloaded here. Unpin again if it still applies.',
  what: 'The pins',
};

/** A pin write built on a list that moved: said amber, never as a refusal; the list reloads itself. */
export function sayPinsMoved(by: string | null, unpin: boolean): void {
  toast({
    tone: 'warn',
    timeout: 0,
    title: PIN_WORDS.moved(by),
    description: unpin ? PIN_WORDS.movedUnpin : PIN_WORDS.movedPin,
  });
}

/**
 * **The Names tab's pins, wired** (boards *5.4.2 Names | Pin a Town*, *| Pins | States*): who pinned
 * each town (`bodyPins.pins`), the picker's reads — the towns near the water once it opens
 * (`bodyPins.townsNear`), a search once something is typed (`bodyPins.findTowns`, in the body's
 * states and the near towns', four at most) — and the one write, `waterBodies.setModeratorTowns`,
 * naming the list it was built on. Adding asks no reason; unpinning carries the dialog's. A list
 * another staffer moved meanwhile is an amber toast naming them; anything else refused is the write
 * path's red one. `undefined` for an id that can't be a body.
 */
export function useTownPins(bodyId: string): PinsProps | undefined {
  const valid = ID_SHAPE.test(bodyId);
  const waterBodyId = bodyId as Id<'waterBodies'>;
  const { can } = useRole();
  const canEdit = can('body.identity');
  const now = useClockFor(bodyId);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [settled, setSettled] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setSettled(search.trim()), SEARCH_SETTLE_MS);
    return () => clearTimeout(t);
  }, [search]);
  const first = useConsoleReads({
    pins: valid ? read(api.bodyPins.pins, { waterBodyId }) : null,
    near: valid && canEdit && pickerOpen ? read(api.bodyPins.townsNear, { waterBodyId }) : null,
  });
  const data = first.pins as PinsProps['data'];
  const near = first.near as PinsProps['near'];
  const states = useMemo(() => {
    const own = data === undefined || isFailed(data) ? [] : data.states;
    const nearBy = near === undefined || isFailed(near) ? [] : near.towns;
    return [...new Set([...own, ...nearBy.map((t) => t.state)])].slice(0, SEARCH_STATES);
  }, [data, near]);
  const typed = pickerOpen && settled !== '' && states.length > 0;
  const second = useConsoleReads({
    found: typed ? read(api.bodyPins.findTowns, { search: settled, states }) : null,
  });
  const setTowns = useMutation(api.waterBodies.setModeratorTowns);
  const hold = useBodyHold();
  const { announce } = useUndo();
  const target = { targetType: 'waterbody' as const, targetId: bodyId };
  const bodyName = hold.subject ?? 'This body';
  const loaded: PinsData | null = data === undefined || isFailed(data) ? null : data;

  const send = async (
    keys: string[],
    reason: string | undefined,
    receipt: { title: string; description: string },
    unpin: boolean,
  ): Promise<boolean> => {
    if (loaded === null) return false;
    const expected = [...loaded.keys];
    try {
      return await sendFor(hold, {
        body: bodyId,
        write: () =>
          setTowns({
            waterBodyId,
            townKeys: keys,
            expected,
            ...(reason !== undefined ? { reason } : {}),
          }),
        receipt: (subject) => announce({ ...receipt, target, subject }),
        what: PIN_WORDS.what,
      });
    } catch (err) {
      // The one throw `sendFor` passes on: the list moved underneath. The read reloads it.
      const moved = changedMeanwhile(err);
      if (moved !== null) sayPinsMoved(moved.by, unpin);
      return false;
    }
  };

  if (!valid) return undefined;
  const onPin = async (town: TownOffer) => {
    if (loaded === null) return false;
    return send(
      [...loaded.keys, town.key],
      undefined,
      {
        title: PIN_WORDS.pinned(town.name),
        description: PIN_WORDS.pinnedLine(bodyName, town.name, town.state),
      },
      false,
    );
  };
  const onUnpin = async (pin: PinView, reason: string) => {
    if (loaded === null) return false;
    const drops = unpinDropsState(pin, loaded);
    return send(
      loaded.keys.filter((k) => k !== pin.key),
      reason,
      {
        title: PIN_WORDS.unpinned(pinName(pin)),
        description: PIN_WORDS.leftLine(
          bodyName,
          drops && pin.state !== null ? stateName(pin.state) : pinName(pin),
        ),
      },
      true,
    );
  };
  return {
    data,
    near,
    found: typed ? (second.found as PinsProps['found']) : null,
    search,
    onSearch: setSearch,
    pickerOpen,
    onPickerOpen: (open) => {
      setPickerOpen(open);
      if (!open) setSearch('');
    },
    bodyName,
    now,
    timeZone: viewerZone(),
    ...(canEdit ? { onPin, onUnpin } : {}),
  };
}
