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
  checked: true,
  shows: { as: 'off', lastSeenAt: null },
} as unknown as LakeCamView;

export const cam = (over: Partial<LakeCamView>): LakeCamView => ({ ...RESORT, ...over });

export const LINK_ONLY = cam({
  _id: 'cam-link' as LakeCamView['_id'],
  kind: 'link',
  onlyALink: true,
  checked: false,
  shows: { as: 'link', url: 'https://www.lakemoreyresort.com/webcam' },
});

/** A link staff marked off: nobody but a skater can tell us it's back. */
export const LINK_OFF = cam({
  ...LINK_ONLY,
  _id: 'cam-link-off' as LakeCamView['_id'],
  shows: { as: 'off', lastSeenAt: null },
});
