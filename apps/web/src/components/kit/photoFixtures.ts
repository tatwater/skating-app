import type { ViewerPhoto } from './photo-viewer';

/**
 * Drawn photos for the stories: a frame of its own shape with a rule at every edge, so a cropped one
 * shows, and a horizon. The thumbnail is the same picture at 400 px, as `photoPipeline` makes it.
 */
function drawn(width: number, height: number, hue: number, longEdge: number): string {
  const by = longEdge / Math.max(width, height);
  const [w, h] = [Math.round(width * by), Math.round(height * by)];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${width} ${height}">
<rect width="${width}" height="${height}" fill="oklch(0.86 0.05 ${hue})"/>
<path d="M0 ${height * 0.45} L${width * 0.3} ${height * 0.3} L${width * 0.62} ${height * 0.42} L${width} ${height * 0.34} V${height} H0Z" fill="oklch(0.5 0.07 ${hue})"/>
<rect y="${height * 0.56}" width="${width}" height="${height * 0.44}" fill="oklch(0.93 0.02 ${hue})"/>
<path d="M${width * 0.1} ${height * 0.95} Q${width * 0.5} ${height * 0.6} ${width * 0.9} ${height * 0.72}" fill="none" stroke="oklch(0.6 0.04 ${hue})" stroke-width="${width * 0.006}"/>
<rect x="6" y="6" width="${width - 12}" height="${height - 12}" fill="none" stroke="oklch(0.3 0.05 ${hue})" stroke-width="12"/>
</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export function storyPhoto(
  id: string,
  [width, height]: readonly [number, number],
  hue: number,
  more: Partial<ViewerPhoto> = {},
): ViewerPhoto {
  return {
    id,
    thumb: drawn(width, height, hue, 400),
    src: drawn(width, height, hue, 1600),
    by: 'Pat Lacasse',
    ...more,
  };
}

export const LANDSCAPE = [1600, 1200] as const;
export const PORTRAIT = [1200, 1600] as const;
export const PANORAMA = [2000, 620] as const;

/** A report's five: on their sides, upright and a panorama, two with something to say. */
export const FIVE: ViewerPhoto[] = [
  storyPhoto('one', LANDSCAPE, 230, { caption: 'The launch at Shaker Bridge' }),
  storyPhoto('two', PORTRAIT, 200),
  storyPhoto('three', PANORAMA, 250, { caption: 'North basin, from the islands' }),
  storyPhoto('four', LANDSCAPE, 160),
  storyPhoto('five', PORTRAIT, 80),
];
