import { AUDIT_REASON_MAX } from '@skating/core';
import { type ReactNode, useState } from 'react';
import { isFailed, type Loadable } from '@/components/admin/reads/consoleReads';
import { Avatar } from '@/components/kit/avatar';
import { Tag } from '@/components/kit/badge';
import { Button } from '@/components/kit/button';
import { Input } from '@/components/kit/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/kit/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/kit/tooltip';
import { cn } from '@/lib/utils';
import { listWords } from '@/lib/words';
import { historyWhen } from '../../../shell/consoleTime';
import { IN_NO_TOWN_WORDS, NOT_COMPUTED_WORDS } from '../../frame/bodyModel';
import { ReasonAsk } from '../access/ReasonAsk';
import { CouldntRead, LoadingLine } from '../tabStates';
import { stateName } from './namesModel';

/**
 * **Pinning a town** (boards *5.4.2 Names | Pin a Town*, *| Pins | States*): the Location block's
 * towns and states with the pins beside the shoreline rule's, and the picker. A pinned town carries
 * who pinned it and when, and its ×; a town the rule found carries nothing. A pin that puts the body
 * in a state the rule doesn't says so under that state. Adding asks no reason; taking one out does,
 * and says when the state goes with it. Everything arrives as props; the wiring is `NamesTab`'s.
 */

/** A pin as `bodyPins.pins` reads it. */
export interface PinView {
  key: string;
  /** `null`: its key names no loaded town now (kept, shown by its key). */
  name: string | null;
  state: string | null;
  openWater: boolean;
  pinnedAt: number | null;
  pinnedBy: { displayName: string; profileImageUrl?: string } | null;
}

/** A town the picker offers (`bodyPins.townsNear`, `bodyPins.findTowns`). */
export interface TownOffer {
  key: string;
  name: string;
  state: string;
  /** Meters from the water; `null` for a search's match. */
  meters: number | null;
}

export interface PinsData {
  keys: readonly string[];
  pins: readonly PinView[];
  /** The rule's towns alone; `null` until computed. */
  ruleTowns: readonly { name: string; state: string | null }[] | null;
  ruleStates: readonly string[];
  states: readonly string[];
  max: number;
}

export interface PinsProps {
  data: Loadable<PinsData>;
  /** The picker's reads, asked once it opens; a search's, once something is typed. */
  near: Loadable<{ towns: readonly TownOffer[]; capped: boolean }>;
  found: Loadable<{ towns: readonly TownOffer[]; capped: boolean }> | null;
  search: string;
  onSearch: (text: string) => void;
  pickerOpen: boolean;
  onPickerOpen: (open: boolean) => void;
  /** The body, as the dialog names it ("Mascoma Lake"). */
  bodyName: string;
  now: number;
  timeZone?: string;
  /** Pin a town; absent for a viewer who can't edit names. Resolves whether it landed. */
  onPin?: (town: TownOffer) => Promise<boolean>;
  /** Unpin one, with why. Resolves whether it landed. */
  onUnpin?: (pin: PinView, reason: string) => Promise<boolean>;
}

const MILE_METERS = 1609.344;

/** "0.3 mi", "12 mi"; a town at the water's edge, "at the water". */
export function milesWords(meters: number): string {
  const miles = meters / MILE_METERS;
  if (miles < 0.05) return 'at the water';
  return `${miles < 10 ? miles.toFixed(1) : Math.round(miles)} mi from the water`;
}

/** A pin's town, as its row and its dialog name it. */
export const pinName = (pin: Pick<PinView, 'key' | 'name'>): string => pin.name ?? pin.key;

/**
 * Whether unpinning `pin` takes the body out of its state: the rule doesn't put it there, and no
 * other pin does.
 */
export function unpinDropsState(pin: PinView, data: PinsData): boolean {
  if (pin.state === null || data.ruleStates.includes(pin.state)) return false;
  return !data.pins.some((p) => p.key !== pin.key && p.state === pin.state);
}

/** Under a state the rule doesn't give: which pins hold the body in it ("Added by the pin in X"). */
export function stateNote(state: string, data: PinsData): string | null {
  if (data.ruleStates.includes(state)) return null;
  const by = data.pins.filter((p) => p.state === state).map(pinName);
  if (by.length === 0) return null;
  const pins = by.length === 1 ? 'the pin' : 'the pins';
  return `${data.ruleStates.length === 0 ? 'Held' : 'Added'} by ${pins} in ${listWords(by)}`;
}

/** The pin count at the Location head ("1 of 8 pins"). */
export const pinCountWords = (n: number, max: number): string => `${n} of ${max} pins`;

export const FULL_WORDS = 'A body holds eight pins at most. Unpin one first.';
/** Under the near towns when the read stopped before every one (`bodyPins.townsNear`'s `capped`). */
export const NEAR_CAPPED_WORDS = 'Not every nearby town fits here. Search by name for the rest.';
/** Under a search's matches when it stopped before every one (`bodyPins.findTowns`' `capped`). */
export const FOUND_CAPPED_WORDS = 'There may be more matches. Type more of the name to narrow it.';

/** The Towns row: the rule's towns, then each pin with who pinned it and when, and its ×. */
export function PinnedTowns({
  data,
  now,
  timeZone,
  onUnpinAsk,
}: {
  /** `undefined` while it loads. */
  data: PinsData | undefined;
  now: number;
  timeZone?: string;
  onUnpinAsk?: (pin: PinView) => void;
}) {
  if (data === undefined) return <LoadingLine width="7rem" />;
  const rule = data.ruleTowns;
  return (
    <span data-slot="pinned-towns" className="flex flex-col gap-(--space-2)">
      {rule === null ? (
        <span className="text-fg3">{NOT_COMPUTED_WORDS}</span>
      ) : rule.length === 0 ? (
        <span className="text-fg3">
          {data.pins.length > 0 ? 'None by the shoreline rule' : IN_NO_TOWN_WORDS}
        </span>
      ) : (
        rule.map((t, i) => (
          // Two towns may share a name across a state line, so the position joins the key.
          // biome-ignore lint/suspicious/noArrayIndexKey: the rule's order is its identity
          <span key={`${i}:${t.name}`}>{t.name}</span>
        ))
      )}
      {data.pins.map((pin) => (
        <span
          key={pin.key}
          data-slot="pin-row"
          className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-(--space-2) gap-y-(--space-1)"
        >
          <span className={cn(pin.name === null && 'font-(family-name:--family-mono) text-fg2')}>
            {pinName(pin)}
          </span>
          {onUnpinAsk ? (
            <Button
              size="icon-xs"
              variant="bare"
              aria-label={`Unpin ${pinName(pin)}`}
              onClick={() => onUnpinAsk(pin)}
            >
              ×
            </Button>
          ) : (
            <span />
          )}
          <span
            data-slot="pin-line"
            className="col-span-2 flex items-center gap-(--space-1_5) text-assist leading-list text-fg3"
          >
            {pin.openWater ? (
              'Open water between towns · the pin is kept'
            ) : pin.name === null ? (
              'This town isn’t loaded now · the pin is kept'
            ) : (
              <>
                Pinned
                {pin.pinnedBy !== null && (
                  <span className="inline-flex items-center gap-(--space-1) text-fg2">
                    <Avatar
                      name={pin.pinnedBy.displayName}
                      src={pin.pinnedBy.profileImageUrl}
                      size="sm"
                      aria-hidden="true"
                    />
                    {pin.pinnedBy.displayName}
                  </span>
                )}
                {pin.pinnedAt !== null && <span>{historyWhen(pin.pinnedAt, now, timeZone)}</span>}
              </>
            )}
          </span>
        </span>
      ))}
    </span>
  );
}

/** The State row with each state the pins add (or hold) noted under it. */
export function PinnedStates({ data }: { data: PinsData }) {
  return (
    <span className="flex flex-col gap-(--space-1_5)">
      {data.states.map((s) => {
        const note = stateNote(s, data);
        return (
          <span key={s} className="flex flex-col">
            <span>
              {stateName(s)}
              <Tag className="ms-(--space-2)">{s}</Tag>
            </span>
            {note !== null && (
              <span data-slot="state-note" className="text-assist leading-list text-fg3">
                {note}
              </span>
            )}
          </span>
        );
      })}
    </span>
  );
}

/** The Location head's end: the pin count and *Pin a town*, which opens the picker. */
export function PinHead({ pins }: { pins: PinsProps }) {
  const { data, onPin } = pins;
  if (onPin === undefined || data === undefined || isFailed(data)) return null;
  const full = data.keys.length >= data.max;
  const button = (
    <Button size="xs" disabled={full} focusableWhenDisabled={full}>
      Pin a town
    </Button>
  );
  return (
    <span className="flex items-center gap-(--space-2_5)">
      {data.keys.length > 0 && (
        <span
          data-slot="pin-count"
          className="font-(family-name:--family-mono) text-kick leading-none tracking-micro text-fg3 uppercase"
        >
          {pinCountWords(data.keys.length, data.max)}
        </span>
      )}
      {full ? (
        <Tooltip>
          <TooltipTrigger render={button} />
          <TooltipContent>{FULL_WORDS}</TooltipContent>
        </Tooltip>
      ) : (
        <Popover open={pins.pickerOpen} onOpenChange={pins.onPickerOpen}>
          <PopoverTrigger render={button} />
          <PopoverContent align="end" className="w-[21.25rem]" aria-label="Pin a town">
            <TownPicker pins={pins} data={data} onPin={onPin} />
          </PopoverContent>
        </Popover>
      )}
    </span>
  );
}

function Kicker({ children }: { children: ReactNode }) {
  return (
    <span className="px-(--space-3) pt-(--space-2_5) pb-(--space-1) text-kick leading-none font-semibold tracking-kick text-fg3 uppercase">
      {children}
    </span>
  );
}

function Offer({
  name,
  state,
  line,
  action,
}: {
  name: string;
  state: string;
  line: string;
  action?: ReactNode;
}) {
  return (
    <li
      data-slot="town-offer"
      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-(--space-2_5) gap-y-(--space-0_5) border-0 border-t border-dotted border-line px-(--space-3) py-(--space-2)"
    >
      <span className="text-row leading-list text-fg">
        {name}
        <Tag className="ms-(--space-2)">{state}</Tag>
      </span>
      <span className="row-span-2">{action}</span>
      <span className="text-assist leading-list text-fg3">{line}</span>
    </li>
  );
}

/** The picker: a search, the towns near the water (nearest first), and the body's own. */
function TownPicker({
  pins,
  data,
  onPin,
}: {
  pins: PinsProps;
  data: PinsData;
  onPin: (town: TownOffer) => Promise<boolean>;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const searchStates = [...new Set([...data.states, ...nearStates(pins.near)])].slice(0, 4);
  const pinned = new Set(data.keys);
  const adds = (state: string) =>
    data.states.includes(state) ? '' : ` · adds ${stateName(state)} to this body`;
  const pin = async (town: TownOffer) => {
    setBusy(town.key);
    try {
      if (await onPin(town)) pins.onPickerOpen(false);
    } finally {
      setBusy(null);
    }
  };
  const action = (town: TownOffer) => (
    <Button
      size="xs"
      loading={busy === town.key}
      disabled={busy !== null}
      onClick={() => void pin(town)}
    >
      Pin
    </Button>
  );
  const typed = pins.search.trim() !== '';
  // A read that stopped early says so under what it found — and in place of *No town to offer*,
  // which would read as all there is.
  const offers = (
    read: Loadable<{ towns: readonly TownOffer[]; capped: boolean }> | null,
    cappedWords: string,
  ) => {
    if (read === undefined) return <LoadingLine width="10rem" />;
    if (read === null) return null;
    if (isFailed(read)) return <CouldntRead />;
    const open = read.towns.filter((t) => !pinned.has(t.key));
    return (
      <>
        {open.length > 0 ? (
          <ul className="m-0 flex list-none flex-col p-0">
            {open.map((t) => (
              <Offer
                key={t.key}
                name={t.name}
                state={t.state}
                line={`${t.meters === null ? 'A loaded town' : `No shore · ${milesWords(t.meters)}`}${adds(t.state)}`}
                action={action(t)}
              />
            ))}
          </ul>
        ) : read.capped ? null : (
          <span className="px-(--space-3) py-(--space-2) text-assist text-fg3">
            No town to offer
          </span>
        )}
        {read.capped && (
          <span
            data-slot="town-offers-capped"
            className="px-(--space-3) py-(--space-2) text-assist text-fg3"
          >
            {cappedWords}
          </span>
        )}
      </>
    );
  };
  return (
    <div data-slot="town-picker" className="flex max-h-[28rem] flex-col overflow-y-auto">
      <div className="border-0 border-b border-solid border-line p-(--space-2_5)">
        <Input
          aria-label="Find a town"
          placeholder={`Find a town in ${listWords(searchStates.map(stateName)).replace(' and ', ' or ')}`}
          value={pins.search}
          onChange={(e) => pins.onSearch(e.target.value)}
        />
      </div>
      {typed ? (
        <>
          <Kicker>Matches</Kicker>
          {offers(pins.found, FOUND_CAPPED_WORDS)}
        </>
      ) : (
        <>
          <Kicker>Near this body</Kicker>
          {offers(pins.near, NEAR_CAPPED_WORDS)}
        </>
      )}
      <Kicker>Already this body’s</Kicker>
      <ul className="m-0 flex list-none flex-col p-0">
        {(data.ruleTowns ?? []).map((t, i) => (
          <Offer
            // biome-ignore lint/suspicious/noArrayIndexKey: the rule's order is its identity
            key={`rule:${i}`}
            name={t.name}
            state={t.state ?? ''}
            line="By the shoreline rule"
          />
        ))}
        {data.pins.map((p) => (
          <Offer key={p.key} name={pinName(p)} state={p.state ?? ''} line="Pinned" />
        ))}
      </ul>
      <span className="border-0 border-t border-solid border-line px-(--space-3) py-(--space-2_5) text-assist leading-list text-fg3">
        A pin lists the body under that town and its state, in skater search and in Bodies. Adding
        one asks no reason.
      </span>
    </div>
  );
}

const nearStates = (near: PinsProps['near']) =>
  near === undefined || isFailed(near) ? [] : near.towns.map((t) => t.state);

/** The unpin dialog: the reason, required, and whether the state goes with the pin. */
export function UnpinAsk({
  pin,
  data,
  bodyName,
  onClose,
  onUnpin,
}: {
  pin: PinView | null;
  data: PinsData | null;
  bodyName: string;
  onClose: () => void;
  onUnpin: (pin: PinView, reason: string) => Promise<boolean>;
}) {
  const name = pin === null ? '' : pinName(pin);
  const drops = pin !== null && data !== null && unpinDropsState(pin, data);
  const state = pin?.state == null ? '' : stateName(pin.state);
  return (
    <ReasonAsk
      open={pin !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`Unpin ${name}?`}
      description={
        drops
          ? `${bodyName} leaves ${name}’s lists. ${name} is its only town in ${state}, so the body also leaves ${state} in skater search and in the Bodies state tabs.`
          : `${bodyName} leaves ${name}’s lists.`
      }
      confirm="Unpin"
      label="Reason · kept in the audit log"
      placeholder="Why it’s coming out"
      maxLength={AUDIT_REASON_MAX}
      onConfirm={async (reason) => (pin === null ? false : onUnpin(pin, reason))}
    />
  );
}
