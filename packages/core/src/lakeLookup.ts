import type { LatLng } from './geometry';
import { roundTo } from './units';

/**
 * How exactly a person's own position is sent when an app asks our server which lake they're at:
 * three decimals of a degree, about 100 m. The phone's open map and the website's *Use the lake I'm
 * at* both send it through `lakeLookupCoord`.
 *
 * **`PRIVACY.md` states this number.** Change one and the notice has to change with it
 * (`packages/guards/src/termsDocument.test.ts` holds them together). Any coarser and it could land
 * on the next lake over.
 */
export const LAKE_LOOKUP_ROUNDING_M = 100;
const DECIMALS = 3;

/** A person's position as it's sent to look up their lake: rounded, and nothing else about them. */
export function lakeLookupCoord(at: LatLng): LatLng {
  return { lat: roundTo(at.lat, DECIMALS), lng: roundTo(at.lng, DECIMALS) };
}
