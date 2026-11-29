import { boxOf, outlineCoords } from '../../inbox/map/inboxMapFrame';

/**
 * **A lake's outline as a square thumbnail** (board 4.7's *Which lake* cards), pure: every ring of
 * the outline, north up, framed with 8 % of the larger span round it, east–west scaled by the
 * latitude's cosine so a lake keeps its shape. SVG path data, or `''` for an outline with no points.
 */
export function outlinePath(
  outline: GeoJSON.Polygon | GeoJSON.MultiPolygon,
  size: number,
  pad = 0.08,
): string {
  const box = boxOf(outlineCoords(outline));
  if (box === null) return '';
  const k = Math.cos((((box.minLat + box.maxLat) / 2) * Math.PI) / 180);
  const spanX = Math.max((box.maxLng - box.minLng) * k, 1e-9);
  const spanY = Math.max(box.maxLat - box.minLat, 1e-9);
  const scale = (size * (1 - 2 * pad)) / Math.max(spanX, spanY);
  const cx = (box.minLng + box.maxLng) / 2;
  const cy = (box.minLat + box.maxLat) / 2;
  const x = (lng: number) => Math.round((size / 2 + (lng - cx) * k * scale) * 10) / 10;
  const y = (lat: number) => Math.round((size / 2 - (lat - cy) * scale) * 10) / 10;
  const polys = outline.type === 'Polygon' ? [outline.coordinates] : outline.coordinates;
  return polys
    .flatMap((poly) => poly)
    .filter((ring) => ring.length >= 3)
    .map((ring) => `M${ring.map((p) => `${x(p[0] ?? 0)} ${y(p[1] ?? 0)}`).join('L')}Z`)
    .join('');
}
