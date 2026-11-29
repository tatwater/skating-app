import { Radio as RadioPrimitive } from '@base-ui/react/radio';

import { Badge } from '@/components/kit/badge';
import { RadioGroup } from '@/components/kit/radio';
import { cn } from '@/lib/utils';

import type { Loadable } from '../../../reads/consoleReads';
import { OutlineThumb } from '../../map/OutlineThumb';
import type { LakeChoice } from './placeNamesModel';
import { PLACE_NAME_WORDS as W } from './placeNameWords';

/**
 * **Lake cards** — a kit candidate (B01-7c; board 4.7's *Which lake*): a choice among lakes, each a
 * card with the lake's own outline over its name and states, wearing *Now* and *Suggested* (Review 11
 * rule 3). The pick is a 1 px bright edge (Review 9 rule 7), the outline brightened; picking moves the
 * pick and never applies it — the bar's *Set <lake>* does. Arrow keys move the pick, as any radio
 * group's. A decided name's cards are read only.
 */

/** The card's thumbnail side, px (the board's 118). */
export const LAKE_THUMB = 118;

export function LakeCards({
  choices,
  value,
  onValueChange,
  readOnly = false,
  outlineOf,
}: {
  choices: readonly LakeChoice[];
  value: string | null;
  onValueChange: (id: string) => void;
  readOnly?: boolean;
  /** Each lake's outline: loading, failed, or the shore (`null`: none on file). */
  outlineOf: (id: string) => Loadable<GeoJSON.Polygon | GeoJSON.MultiPolygon | null>;
}) {
  return (
    <RadioGroup
      data-slot="lake-cards"
      aria-label={W.pickTheLake}
      value={value}
      readOnly={readOnly}
      onValueChange={(v) => onValueChange(v as string)}
      className="flex-row flex-wrap gap-(--space-2_5)"
    >
      {choices.map((c) => (
        <RadioPrimitive.Root
          key={c.id}
          value={c.id}
          aria-label={c.name}
          data-slot="lake-card"
          data-now={c.now ? '' : undefined}
          data-suggested={c.suggested ? '' : undefined}
          className={cn(
            'group/lake flex w-[7.5rem] min-w-0 flex-col items-stretch text-start',
            'cursor-pointer inset-ring inset-ring-line2 outline-none',
            'transition-[background-color,box-shadow] duration-(--duration-fast) ease-standard',
            'data-checked:bg-lift-05 data-checked:inset-ring-fg focus-visible:shadow-focus',
            'lit:not-data-checked:bg-lift-03 data-readonly:cursor-default data-readonly:lit:bg-transparent',
          )}
        >
          <span className="block border-0 border-b border-solid border-line bg-panel group-data-checked/lake:bg-lift-03">
            <OutlineThumb
              outline={outlineOf(c.id)}
              size={LAKE_THUMB}
              label={W.lakeThumb(c.name)}
              className="group-data-checked/lake:[&_path]:stroke-fg"
            />
          </span>
          <span className="flex min-w-0 flex-col gap-(--space-1) px-(--space-2_5) pt-(--space-2) pb-(--space-2_5)">
            <span className="min-w-0 text-row leading-snug font-medium break-words text-fg">
              {c.name}
            </span>
            {c.states.length > 0 && (
              <span className="font-(family-name:--family-mono) text-mono-sm leading-snug text-fg3">
                {c.states.join(' · ')}
              </span>
            )}
            {(c.now || c.suggested) && (
              <span className="mt-(--space-1) flex gap-(--space-1)">
                {c.now && (
                  <Badge variant="outline" tone="lit" data-slot="lake-now">
                    {W.now}
                  </Badge>
                )}
                {c.suggested && (
                  <Badge variant="outline" data-slot="lake-suggested">
                    {W.suggested}
                  </Badge>
                )}
              </span>
            )}
          </span>
        </RadioPrimitive.Root>
      ))}
    </RadioGroup>
  );
}
