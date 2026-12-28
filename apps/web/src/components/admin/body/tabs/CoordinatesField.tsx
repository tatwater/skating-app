import { haversineMeters, type LatLng } from '@skating/core';
import { useEffect, useRef, useState } from 'react';

import { Field, FieldDescription, FieldError, FieldLabel, Input } from '@/components/kit/input';
import { formatLatLng, parseLatLng } from '@/lib/latLngText';
import type { BBoxLike } from '@/lib/mapSurface';
import { useMapReach } from '../frame/mapTool';
import { formatDistance } from './places/placesModel';

/**
 * **A placed point's latitude and longitude, to read or to paste** (founder, 2026-12-28: numbers from
 * another map had no way in). It says where the dot is, as the map's own clicks and drags move it; a
 * coordinate pasted here puts the dot there and takes the map to it, ready to drag or save.
 *
 * - **A paste lands at once**; typed numbers land on Enter or on leaving the field, never at each key
 *   (`-7` on the way to `-74.55` is somewhere else). Esc puts back what the dot has.
 * - **⌘S with numbers still unread reads them and stops there**, so a save never sends the spot the
 *   dot was at before them.
 * - **What can't be read, or is nowhere near the lake, is said under the field** and moves nothing:
 *   most often a longitude that lost its minus sign. The task holds its save meanwhile (`onRefused`),
 *   so what is saved is never somewhere other than what the field says.
 */

/** Past this from the body's bounds a coordinate is a slip, not a far trailhead: 25 miles. */
export const FAR_FROM_LAKE_M = 40_234;

/** What a task says stands in its save's way while its coordinates are refused. */
export const COORDINATES_BLOCKER = 'Fix the coordinates, or press Esc in them to keep the dot';

/** Nearer than this to the body's bounds reads as at the lake, and goes unsaid. */
const BESIDE_LAKE_M = 15;

/** How far a point is outside a body's bounds, in meters; 0 inside them. */
export function metersOutside(p: LatLng, b: BBoxLike): number {
  const nearest = {
    lat: Math.min(b.maxLat, Math.max(b.minLat, p.lat)),
    lng: Math.min(b.maxLng, Math.max(b.minLng, p.lng)),
  };
  return haversineMeters(p, nearest);
}

/** Why some text can't be the point, in words, or the point. */
export function readPoint(
  text: string,
  bbox: BBoxLike | null,
): { point: LatLng } | { refusal: string } {
  const point = parseLatLng(text);
  if (point === null) return { refusal: 'Use a latitude and longitude, like 41.50222, -74.55150.' };
  const away = bbox === null ? 0 : metersOutside(point, bbox);
  if (away <= FAR_FROM_LAKE_M) return { point };
  const miles = Math.round(away / 1609.344).toLocaleString('en-US');
  return {
    refusal: `That’s ${miles} miles from this lake. ${
      point.lng > 0 && (bbox?.maxLng ?? 0) < 0
        ? 'Is the longitude missing its minus sign?'
        : 'Check the numbers.'
    }`,
  };
}

export function CoordinatesField({
  point,
  onPoint,
  onRefused,
  disabled = false,
}: {
  /** Where the dot is, or `null` before there is one. */
  point: LatLng | null;
  /** A coordinate read from the field: the dot goes there. */
  onPoint: (point: LatLng) => void;
  /** Whether the field holds something it refused: the save waits ({@link COORDINATES_BLOCKER}). */
  onRefused: (refused: boolean) => void;
  disabled?: boolean;
}) {
  const { bbox, jumpTo } = useMapReach();
  const [typed, setTypedState] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  // As typed now, for a blur in the same tick as the key that settled it (Esc).
  const typedNow = useRef<string | null>(null);
  const setTyped = (text: string | null) => {
    typedNow.current = text;
    setTypedState(text);
  };
  const shown = point === null ? '' : formatLatLng(point);
  // The dot moved on the map: the field says where it is, not what was half typed.
  const [lastShown, setLastShown] = useState(shown);
  if (lastShown !== shown) {
    setLastShown(shown);
    setTypedState(null);
    typedNow.current = null;
    setRefusal(null);
  }

  const refused = refusal !== null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: said when it changes, whatever closure hears it.
  useEffect(() => {
    if (!refused) return;
    onRefused(true);
    return () => onRefused(false);
  }, [refused]);

  /** Reads the text: the dot goes there, or the field says why not. */
  const settle = (text: string) => {
    const read = text.trim() === '' ? null : readPoint(text, bbox);
    if (read !== null && 'refusal' in read) {
      setTyped(text);
      setRefusal(read.refusal);
      return;
    }
    setTyped(null);
    setRefusal(null);
    if (read === null) return;
    onPoint(read.point);
    jumpTo(read.point);
  };

  const away = point === null || bbox === null ? 0 : metersOutside(point, bbox);
  return (
    <Field invalid={refused}>
      <FieldLabel>Coordinates</FieldLabel>
      <Input
        data-slot="coordinates-field"
        aria-label="Coordinates"
        value={typed ?? shown}
        disabled={disabled}
        placeholder="Or paste them from another map"
        autoComplete="off"
        spellCheck={false}
        className="font-(family-name:--family-mono) text-assist"
        onChange={(e) => {
          setTyped(e.target.value);
          setRefusal(null);
        }}
        onPaste={(e) => {
          // A whole coordinate replaces the field; anything else pastes as text does, to finish.
          const text = e.clipboardData.getData('text');
          if (parseLatLng(text) === null) return;
          e.preventDefault();
          settle(text);
        }}
        onBlur={() => {
          if (typedNow.current !== null) settle(typedNow.current);
        }}
        onKeyDown={(e) => {
          const saves = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's';
          if (e.key === 'Escape') {
            setTyped(null);
            setRefusal(null);
          } else if ((e.key === 'Enter' || saves) && typedNow.current !== null) {
            e.preventDefault();
            e.stopPropagation();
            settle(typedNow.current);
          }
        }}
      />
      {refused ? (
        <FieldError match role="alert" data-slot="coordinates-refusal">
          {refusal}
        </FieldError>
      ) : (
        away >= BESIDE_LAKE_M && (
          <FieldDescription data-slot="coordinates-away">
            {formatDistance(away)} from the lake
          </FieldDescription>
        )
      )}
    </Field>
  );
}
