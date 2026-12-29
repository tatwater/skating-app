/**
 * **OpenRouteService's address, once.** HeiGIT, who run it, moved it: `api.openrouteservice.org` was
 * deprecated on 2026-04-28 and has answered `410 Gone` since 2026-11-24. The new address takes the
 * same paths under `/openrouteservice`, the same key in the same `Authorization` header, and the
 * same bodies, and answers the same shapes
 * (https://ask.openrouteservice.org/t/deprecating-api-openrouteservice-org-in-favour-of-api-heigit-org/7912).
 *
 * Without a trailing slash: the doubled one that makes in a path is answered 405.
 */
export const ORS_API_BASE = 'https://api.heigit.org/openrouteservice/v2';

/** Drive-time isochrones: the server's one request per recompute (`isochrones.ts`). */
export const ORS_ISOCHRONE_URL = `${ORS_API_BASE}/isochrones/driving-car`;

/**
 * The `foot-hiking` **GeoJSON** directions endpoint.
 *
 * The GeoJSON variant rather than the default, deliberately: the plain endpoint returns an encoded
 * polyline and puts the summary somewhere subtly different per version, while this one puts
 * `summary.distance` and `ascent` in a documented place on `features[0].properties`. Same key, same
 * account, same free tier as Phase 04's `driving-car` isochrones (D87).
 */
export const ORS_FOOT_HIKING_URL = `${ORS_API_BASE}/directions/foot-hiking/geojson`;
