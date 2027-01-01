import { type OfferedOrder, pinNames } from '@skating/core';
import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Button } from '@/components/kit/button';
import { Input } from '@/components/kit/input';
import { ListOrder } from './ListOrder';
import { PinChip } from './PinChip';
import { PINS_MORE, pinsNamed, pinsShown, settlePins } from './pinList';
import { SheetHint } from './SheetPanel';
import { useSheetPhone } from './sheetLayout';
import { useAimedElsewhere } from './useAimedElsewhere';
import type { SheetAccessPoint, SheetBody } from './useSheetBody';

/** The same on a phone, where the rest of it was cut off. Its label says all of it still. */
const FIND_SHORT = 'Name, town, or a place nearby';
const WORDS = {
  launch: { more: 'More launches', find: 'Find a launch by name, town, or a place near it' },
  lot: { more: 'More parking', find: 'Find parking by name, town, or a place near it' },
} as const;

/**
 * A lake's launches or its lots, as chips: a handful by name, and the rest behind *More*, where they can be
 * looked for. A big lake has seventy, and all of them at once was several screens of names to get past.
 *
 * **Nothing here changes places under a finger** (D612). The order is settled when the question comes up and
 * kept: choosing one doesn't make it the nearest to what's chosen. When `by` is somewhere they've said since
 * (`resettle`), which is another question's answer, the likeliest by that come in after what's there. So what
 * the list says it starts with is where it was settled from first.
 *
 * *More* opens the search with the rest of them, so that's where it leaves them: the field in sight and
 * typed into, with what it finds under it, and not the button, which is now a screen further down.
 */
export function PinChoices({
  what,
  pins,
  body,
  by,
  says = true,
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
  by: OfferedOrder | undefined;
  /** Whether that's said over them: not for the launch they're nearest to being one of them. */
  says?: boolean;
  resettle?: string;
  chosenId: string | undefined;
  onChoose: (id: string | undefined) => void;
  pointable: boolean;
  /** Chips that go with them, after the handful. */
  children?: ReactNode;
}) {
  const [looking, setLooking] = useState(false);
  const [search, setSearch] = useState('');
  const settledFor = `${resettle}|${pins.map((p) => p.id).join()}`;
  // What the last render showed, which is what has to stay where it is in this one. A search's finds are
  // only over it, for as long as there are words in the box.
  const onScreen = useRef<string[]>([]);
  // Not when `by` alone changes: choosing one is what moves it.
  const [settled, setSettled] = useState(() => ({
    for: settledFor,
    ...settlePins(pins, by?.near, []),
    order: says && pins.length > 1 ? by : undefined,
  }));
  if (settled.for !== settledFor)
    setSettled({
      for: settledFor,
      ...settlePins(pins, by?.near, onScreen.current),
      // What was there stays first, so it's in order of what it was.
      order: pins.some((p) => onScreen.current.includes(p.id))
        ? settled.order
        : says && pins.length > 1
          ? by
          : undefined,
    });
  const { ordered, count } = settled;
  const names = useMemo(() => pinNames(pins, body), [pins, body]);
  const found = useMemo(
    () => (looking ? pinsNamed(ordered, names, body, search) : ordered),
    [looking, ordered, names, body, search],
  );
  // What they've chosen is there whatever they look for next.
  const shown = pinsShown(found, count, chosenId, { ordered, names });
  // One further down that's here because it's chosen isn't among the rest.
  const rest = found.filter((p) => !shown.includes(p)).length;
  const words = WORDS[what];
  const searching = looking && search.trim() !== '';
  useLayoutEffect(() => {
    if (!searching) onScreen.current = shown.map((p) => p.id);
  });
  const phone = useSheetPhone();
  const field = useRef<HTMLInputElement>(null);
  const chips = useRef<HTMLDivElement>(null);
  const aimedElsewhere = useAimedElsewhere(chips);
  /** What's on the screen stays on it, in its place, whatever is chosen or taken back, and so many more. */
  const keep = (more: number) => {
    if (searching) {
      setSettled({ ...settled, count: count + more });
      return;
    }
    const { ordered } = settlePins(settled.ordered, undefined, onScreen.current);
    setSettled({ ...settled, ordered, count: onScreen.current.length + more });
  };
  const more = () => {
    // Drawn before the press is over, or a phone won't bring its keyboard up for it.
    flushSync(() => {
      setLooking(true);
      keep(PINS_MORE);
    });
    if (looking) return;
    field.current?.focus({ preventScroll: true });
    // A phone's keyboard takes the bottom of the screen, so the field goes to the top of it.
    field.current?.scrollIntoView?.({ block: phone ? 'start' : 'nearest' });
  };
  return (
    <div data-hold-box="" className="flex flex-col gap-2">
      {looking ? (
        <Input
          ref={field}
          className="scroll-mt-(--space-4)"
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label={words.find}
          placeholder={phone ? FIND_SHORT : words.find}
          data-attr={`${what}-search`}
        />
      ) : null}
      {/* What a search finds is in order of the words. */}
      {searching ? null : <ListOrder order={settled.order} now={by?.near} />}
      <div className="flex flex-wrap gap-1.5">
        {/* A second press on *More* isn't one on the chip that's there now. */}
        <div ref={chips} className="contents" {...aimedElsewhere}>
          {shown.map((p) => (
            <PinChip
              key={p.id}
              pinId={p.id}
              pointable={pointable}
              compact
              label={names.get(p.id) ?? p.name}
              {...(chosenId === p.id ? { tier: 'solid' as const } : {})}
              onClick={() => {
                keep(0);
                onChoose(chosenId === p.id ? undefined : p.id);
              }}
            />
          ))}
          {children}
        </div>
        {rest > 0 ? (
          <Button
            size="xs"
            className="self-center"
            data-attr={`${what}-more`}
            {...(looking ? {} : { 'data-holds-box': '' })}
            onClick={more}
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
    </div>
  );
}
