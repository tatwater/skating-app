import type { CameraSource } from './types';

/**
 * What a source is, apart from our key for it, so a camera somebody added by hand is recognized as
 * one of ours. Null when the source doesn't single a camera out: a page can hold several, and so can
 * a channel whose stream we have no words for.
 */
export function sourceIdentity(source: CameraSource): string | null {
  switch (source.type) {
    case 'youtube':
      if (source.onlyStreamOnChannel) return `youtube:${source.channelId}`;
      return source.matchWords.length > 0
        ? `youtube:${source.channelId}:${[...source.matchWords].sort().join('|')}`
        : null;
    case 'vermontRoads':
      return `vermontRoads:${source.cameraId}`;
    case 'usgs':
      return `usgs:${source.camId}`;
    case 'picture':
      // One server answers on both, and the owners' own pages use either.
      return `picture:${source.url.replace(/^https?:/, '')}`;
    case 'page':
      return null;
  }
}
