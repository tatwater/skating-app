import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faMinus, faPlus } from '@fortawesome/sharp-regular-svg-icons';
import { resizeSpot, spotSizeWords, type Where } from '@skating/core';
import { Button } from '@/components/kit/button';
import { useUnits } from '@/lib/units';

/**
 * How much water a marked spot is said of, set as a hazard's size is (`SizeQuestion`): a step down, what it
 * comes to, a step up, with its circle on the map. Only for what goes on the map as a hazard: of anything
 * else the spot is as near as anyone needs.
 */
export function SpotSize({
  where,
  onChange,
}: {
  where: Where | undefined;
  onChange: (where: Where | undefined) => void;
}) {
  const units = useUnits();
  const point = where?.point;
  if (point === undefined || point.byName === true) return null;
  const smaller = resizeSpot(where, -1);
  const bigger = resizeSpot(where, 1);
  const end = smaller === where ? 'the smallest' : bigger === where ? 'the biggest' : null;
  return (
    <fieldset
      aria-label="How much water"
      data-slot="spot-size"
      className="m-0 flex min-w-0 items-center gap-(--space-2_5) border-0 p-0"
    >
      <Button
        size="icon-sm"
        aria-label="Smaller"
        data-attr="where-spot-smaller"
        disabled={smaller === where}
        // It turns off under the finger that pressed it: the keyboard stays where it was.
        focusableWhenDisabled
        onClick={() => onChange(smaller)}
      >
        <FontAwesomeIcon icon={faMinus} aria-hidden="true" />
      </Button>
      <span role="status" className="min-w-36 text-center text-row text-fg1">
        {spotSizeWords(point.radiusMeters, units)}
        {end !== null ? <span className="sr-only">, {end}</span> : null}
      </span>
      <Button
        size="icon-sm"
        aria-label="Bigger"
        data-attr="where-spot-bigger"
        disabled={bigger === where}
        focusableWhenDisabled
        onClick={() => onChange(bigger)}
      >
        <FontAwesomeIcon icon={faPlus} aria-hidden="true" />
      </Button>
    </fieldset>
  );
}
