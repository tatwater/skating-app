import { type CameraTrouble, cameraShowsNow, viewWedgeRing } from '@skating/core';

import type { Loadable } from '@/components/admin/reads/consoleReads';
import { loaded } from '@/components/admin/reads/consoleReads';
import { ageInWords, plural } from '@/lib/ages';
import type { StaffCam, StaffCamRow } from '../../../cams/camTypes';
import { dayMonthYear } from '../../../shell/timeWords';
import type { BodyMapScene, MapItem } from '../../map/mapDescriptors';

/** A lake's cameras as its page reads them: hidden ones too, by name. */
export interface CamsData {
  cams: Loadable<StaffCamRow[]>;
  servedAt: number;
}

export const camLit = (id: string) => `camera:${id}`;

/** The camera `?lit=` names, if it's one of this lake's. */
export const litCam = (data: CamsData | undefined, lit: string | null): StaffCamRow | null =>
  (data && loaded(data.cams)?.find((c) => camLit(c._id) === lit)) ?? null;

/** What a skater sees of a camera, in a few words. `at` is {@link useCameraClock}'s. */
export function seesWords(cam: Pick<StaffCamRow, 'shows'>, at: number): string {
  const shows = cameraShowsNow(cam.shows, at);
  switch (shows.as) {
    case 'picture':
      return `A picture, changed ${ageInWords(shows.changedAt, at).toLowerCase()}`;
    case 'video':
      return 'Live video';
    case 'link':
      return 'A link to the owner’s page';
    case 'off':
      if (shows.newUntil !== undefined) return 'That it’s just been added';
      return shows.lastSeenAt === null
        ? 'Off'
        : `Off, last seen ${ageInWords(shows.lastSeenAt, at).toLowerCase()}`;
    case 'hidden':
      return 'Nothing';
  }
}

const TROUBLE_WORDS: Readonly<Record<CameraTrouble, string>> = {
  dark: 'Nothing has come back',
  stuck: 'It keeps sending the same picture',
  tiny_file: 'The file is too small to be a picture',
  size_changed: 'The picture changed size',
  address_moved: 'Its address has moved',
  certificate: 'Their site’s certificate needs renewing',
  embedding_off: 'Its owner turned off playing it on other sites',
  unclear_match: 'More than one stream has its words in the title',
};

export const troubleWords = (spell: { trouble: CameraTrouble; startedAt: number }): string =>
  `${TROUBLE_WORDS[spell.trouble]}, since ${dayMonthYear(spell.startedAt)}`;

/** What staff need to put it right, where we know it. The new address is its server's word: read, never followed. */
export function troubleDetail(
  cam: Pick<StaffCam, 'movedTo' | 'certificateEndsAt'>,
  trouble: CameraTrouble,
  at: number,
): string | null {
  if (trouble === 'address_moved') return cam.movedTo;
  return trouble === 'certificate' && cam.certificateEndsAt !== null
    ? `${cam.certificateEndsAt <= at ? 'Ran out on' : 'Good until'} ${dayMonthYear(cam.certificateEndsAt)}`
    : null;
}

export const flagWords = (open: number): string =>
  `${plural(open, 'open flag', 'open flags')} from skaters`;

/** Every camera where it stands, and the lit one's view. */
export function camsMapScene(data: CamsData, lit: string | null): BodyMapScene {
  const cams = loaded(data.cams) ?? [];
  const items = cams.flatMap(({ _id, name, stands }): MapItem[] => {
    if (stands === null) return [];
    const { point, bearingDeg, widthDeg } = stands;
    const mark: MapItem = {
      kind: 'point',
      id: camLit(_id),
      layer: 'marks',
      at: [point.lng, point.lat],
      mark: 'cam',
      name,
      hoverKicker: 'Lake cam',
    };
    if (camLit(_id) !== lit || bearingDeg === null || widthDeg === null) return [mark];
    const ring = viewWedgeRing(point, { bearingDeg, widthDeg });
    return [
      {
        kind: 'outline',
        id: `camera-view:${_id}`,
        layer: 'marks',
        geometry: { type: 'Polygon', coordinates: [ring] },
        style: 'footprint',
      },
      mark,
    ];
  });
  return { items, lit: items.some((i) => i.id === lit) ? lit : null };
}
