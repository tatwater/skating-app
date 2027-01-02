import type { LakeCamView } from './camAskWords';

/** Cameras as `lakeCams.listForBody` lists them, for these forms' stories and tests. Invented. */
export const RESORT = {
  _id: 'cam-resort',
  waterBodyId: 'morey',
  name: 'Lake Morey Resort',
  place: 'Fairlee, VT',
  kind: 'still',
  ownerName: 'Lake Morey Resort',
  credit: null,
  pageUrl: 'https://www.lakemoreyresort.com/webcam',
  pin: null,
  facing: null,
  onlyALink: false,
  shows: { as: 'off', lastSeenAt: null },
} as unknown as LakeCamView;

export const cam = (over: Partial<LakeCamView>): LakeCamView => ({ ...RESORT, ...over });

export const LINK_ONLY = cam({
  _id: 'cam-link' as LakeCamView['_id'],
  kind: 'link',
  onlyALink: true,
  shows: { as: 'link', url: 'https://www.lakemoreyresort.com/webcam' },
});
