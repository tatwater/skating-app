import type { LatLng } from '@skating/core';
import { type ReactNode, useMemo, useState } from 'react';
import { Button } from '@/components/kit/button';
import { Input } from '@/components/kit/input';
import { PinChip } from './PinChip';
import { PIN_HANDFUL, PINS_MORE, pinNames, pinsFrom, pinsNamed, pinsShown } from './pinList';
import { SheetHint } from './SheetPanel';
import type { SheetAccessPoint, SheetBody } from './useSheetBody';

const WORDS = {
  launch: { more: 'More launches', find: 'Find a launch by name, town, or a place near it' },
  lot: { more: 'More parking', find: 'Find parking by name, town, or a place near it' },
} as const;

/**
 * A lake's launches or its lots, as chips: a handful by name, and the rest behind *More*, where they can be
 * looked for. A big lake has seventy, and all of them at once was several screens of names to get past.
 *
 * **Nothing here changes places under a finger.** The order is settled when the question comes up and kept:
 * choosing one doesn't make it the nearest to what's chosen. It's worked out again only for another lake's,
 * or when `near` is somewhere they've said since (`resettle`), which is another question's answer.
 */
export function PinChoices({
  what,
  pins,
  body,
  near,
  resettle = '',
  chosenId,
  onChoose,
  pointable,
  children,
}: {
  what: keyof typeof WORDS;
  pins: readonly SheetAccessPoint[];
  body: SheetBody | null;
  /** Nearest to here first; the lake's own order without it. */
  near: LatLng | undefined;
  resettle?: string;
  chosenId: string | undefined;
  onChoose: (id: string | undefined) => void;
  pointable: boolean;
  /** Chips that go with them, after the handful. */
  children?: ReactNode;
}) {
  const [count, setCount] = useState(PIN_HANDFUL);
  const [search, setSearch] = useState('');
  const settledFor = `${resettle}|${pins.map((p) => p.id).join()}`;
  // Not when `near` alone changes: choosing one is what moves it.
  const [settled, setSettled] = useState({ for: settledFor, near });
  if (settled.for !== settledFor) setSettled({ for: settledFor, near });
  const ordered = useMemo(() => pinsFrom(pins, settled.near), [pins, settled.near]);
  const names = useMemo(() => pinNames(pins, body), [pins, body]);
  const looking = count > PIN_HANDFUL;
  const found = useMemo(
    () => (looking ? pinsNamed(ordered, names, body, search) : ordered),
    [looking, ordered, names, body, search],
  );
  // What they've chosen is there whatever they look for next.
  const chosen = ordered.find((p) => p.id === chosenId);
  const shown = pinsShown(found, count, chosenId);
  if (chosen !== undefined && !found.includes(chosen)) shown.push(chosen);
  // One further down that's here because it's chosen isn't among the rest.
  const rest = found.filter((p) => !shown.includes(p)).length;
  const words = WORDS[what];
  return (
    <>
      {looking ? (
        <Input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label={words.find}
          placeholder={words.find}
          data-attr={`${what}-search`}
        />
      ) : null}
      <div className="flex flex-wrap gap-1.5">
        {shown.map((p) => (
          <PinChip
            key={p.id}
            pinId={p.id}
            pointable={pointable}
            compact
            label={names.get(p.id) ?? p.name}
            {...(chosenId === p.id ? { tier: 'solid' as const } : {})}
            onClick={() => onChoose(chosenId === p.id ? undefined : p.id)}
          />
        ))}
        {children}
        {rest > 0 ? (
          <Button
            size="xs"
            className="self-center"
            data-attr={`${what}-more`}
            onClick={() => setCount((n) => n + PINS_MORE)}
          >
            {`${words.more} · ${rest}`}
          </Button>
        ) : null}
      </div>
      {looking && found.length === 0 ? (
        <SheetHint>
          {what === 'launch'
            ? 'No launch here by that name. Try a place near it, or choose it on the map.'
            : 'No parking here by that name. Try a place near it, or choose it on the map.'}
        </SheetHint>
      ) : null}
    </>
  );
}
