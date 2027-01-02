import { describe, expect, it } from 'vitest';

import { staffCam } from '../../cams/camFixtures';
import type { StaffCam, StaffCamRow } from '../../cams/camTypes';
import { BOARD_NOW } from '../handlers/Flag/flagFixtures';
import { ROB_APPEAL } from '../handlers/Ticket/ticketFixtures';
import {
  MOREY_CAM,
  MOREY_DOWN,
  MOREY_HIDDEN,
  OWNER_EMAILED,
  OWNER_IN_APP,
  PLACE_FLAGS,
} from './camItems';
import { fixPath } from './FlagCamera';
import {
  askDone,
  askFacts,
  askLine,
  camGroups,
  replyOnceDown,
  senderDomain,
  showingWords,
  siteOf,
} from './ticketCams';

/** What an owner asked for, whether it's done, and the answer started for them. */

const noPage = (cam: StaffCam): StaffCam => {
  const { pageUrl: _, ...camera } = cam.camera;
  return { ...cam, camera };
};
const asVideo = (cam: StaffCam): StaffCam => ({
  ...cam,
  camera: { ...cam.camera, source: { kind: 'youtube', channelId: 'UC1' } as never },
});

describe('whether what they asked for is done', () => {
  it('a takedown is enough unless they wanted the link gone too; hiding it always is', () => {
    for (const wants of ['link_only', null] as const) {
      expect(askDone(MOREY_CAM, wants)).toBe(false);
      expect(askDone(MOREY_DOWN, wants)).toBe(true);
    }
    expect(askDone(MOREY_DOWN, 'nothing')).toBe(false);
    for (const wants of ['link_only', 'nothing', null] as const)
      expect(askDone(MOREY_HIDDEN, wants)).toBe(true);
    // No page of theirs, so down is nothing at all.
    expect(askDone(noPage(MOREY_DOWN), 'nothing')).toBe(true);
    expect(askDone(noPage(MOREY_CAM), 'nothing')).toBe(false);
  });

  it('names the button that does what they asked, then says it’s done', () => {
    expect(askLine(MOREY_CAM, 'link_only')).toContain('Take it down is enough');
    expect(askLine(MOREY_CAM, null)).toContain('If they don’t want that either');
    expect(askLine(MOREY_CAM, 'nothing')).toContain('Hide it completely does both');
    expect(askLine(MOREY_DOWN, 'nothing')).toContain('skaters still get the link');
    expect(askLine(MOREY_DOWN, 'link_only')).toContain('a link to their site instead');
    for (const wants of ['link_only', 'nothing'] as const)
      expect(askLine(noPage(MOREY_DOWN), wants)).toContain('no link either');
    expect(askLine(MOREY_HIDDEN, 'nothing')).toContain('not even the link');
  });

  it('says what the button will do only until it’s done', () => {
    expect(askFacts(MOREY_CAM, 'link_only').length).toBeGreaterThan(0);
    expect(askFacts(MOREY_CAM, 'nothing')).not.toEqual(askFacts(MOREY_CAM, 'link_only'));
    expect(askFacts(MOREY_DOWN, 'nothing').length).toBeGreaterThan(0);
    expect(askFacts(MOREY_DOWN, 'link_only')).toEqual([]);
  });

  it('says what stops as the camera’s own page does, for a picture we may not fetch', () => {
    const source = { kind: 'still', from: 'address', url: 'https://example.com/cam.jpg' } as const;
    const shut = {
      ...MOREY_CAM,
      camera: { ...MOREY_CAM.camera, source: { ...source, robotsDisallowed: true } },
    };
    // Skaters only ever had the link, so there's no picture to promise them the end of.
    expect(askFacts(shut, 'link_only')).not.toEqual(askFacts(MOREY_CAM, 'link_only'));
  });
});

describe('the answer we start', () => {
  const CHECK = 'is the camera yours?';
  it('says only what’s true of this camera, and always checks it’s theirs', () => {
    const copy = 'we’ve deleted the copy we had';
    const link = 'a link to your site instead';
    expect(replyOnceDown(MOREY_DOWN, true)).toContain(copy);
    expect(replyOnceDown(MOREY_DOWN, true)).toContain(link);
    expect(replyOnceDown(noPage(MOREY_DOWN), true)).not.toContain(link);
    expect(replyOnceDown(asVideo(MOREY_DOWN), true)).not.toContain(copy);
    // One we never fetched: there was no copy.
    expect(replyOnceDown({ ...MOREY_DOWN, recent: [] }, true)).not.toContain(copy);
    expect(replyOnceDown(MOREY_HIDDEN, true)).toContain('the link too');
    expect(replyOnceDown(MOREY_HIDDEN, true)).not.toContain(link);
    for (const cam of [MOREY_DOWN, MOREY_HIDDEN, asVideo(MOREY_DOWN)])
      expect(replyOnceDown(cam, true)).toContain(CHECK);
  });

  it('asks nothing where nobody would read the answer', () => {
    for (const cam of [MOREY_DOWN, MOREY_HIDDEN, noPage(MOREY_DOWN)]) {
      const words = replyOnceDown(cam, false);
      expect(words).not.toMatch(/\?|write back|tell us/);
      expect(replyOnceDown(cam, true).startsWith(words)).toBe(true);
    }
  });
});

describe('the facts beside it', () => {
  it('what skaters see now', () => {
    const shown = (shows: StaffCam['shows'], rest: Partial<StaffCam> = {}) =>
      showingWords({ ...MOREY_CAM, shows, ...rest }, BOARD_NOW);
    expect(shown(MOREY_CAM.shows)).toBe('Picture, every 5 min');
    expect(shown(MOREY_CAM.shows, { usualIntervalMs: null })).toBe('Picture');
    expect(shown({ as: 'video', videoId: 'aaaaaaaaaaa', confirmedAt: BOARD_NOW })).toBe(
      'Live video',
    );
    expect(shown(MOREY_DOWN.shows)).toBe('A link to their site');
    expect(shown(MOREY_HIDDEN.shows)).toBe('Nothing: it’s hidden');
    expect(shown({ as: 'off', lastSeenAt: null })).toBe('Nothing right now: it’s off');
    expect(shown({ as: 'off', lastSeenAt: null, newUntil: BOARD_NOW + 1 })).toBe(
      'Nothing yet: it’s just been added',
    );
  });

  it('their site and where they write from, as two domains to hold side by side', () => {
    expect(siteOf('https://www.lakemoreyresort.example/webcam?x=1')).toBe(
      'lakemoreyresort.example',
    );
    expect(siteOf('not an address')).toBeNull();
    expect(siteOf(null)).toBeNull();
    expect(senderDomain(OWNER_EMAILED.ticket)).toBe('lakemoreyresort.example');
    expect(senderDomain(OWNER_IN_APP.ticket)).toBe('lakemoreyresort.example');
    expect(senderDomain(ROB_APPEAL.ticket)).toBeNull();
    // A backend a deploy behind doesn't serve where they asked to be answered.
    const { replyTo: _, ...older } = ROB_APPEAL.ticket;
    expect(senderDomain(older as never)).toBeNull();
  });
});

describe('where each fix is', () => {
  const at = '/admin/inbox?item=x&lane=safety';
  it('its pin and direction on the placing queue, its lake on the lake’s page, each with the way back', () => {
    const place = fixPath(MOREY_CAM, 'wrong_place', at);
    expect(place).toMatch(/^\/admin\/corpus\?/);
    expect(new URLSearchParams(place?.split('?')[1]).get('item')).toBe(MOREY_CAM._id);
    expect(fixPath(MOREY_CAM, 'points_another_way', at)).toBe(place);
    const lake = fixPath(MOREY_CAM, 'not_this_lake', at);
    expect(lake).toContain(`/admin/body/${MOREY_CAM.waterBodyId}?`);
    expect(new URLSearchParams(lake?.split('?')[1]).get('from')).toBe(at);
  });
  it('a camera on no lake has no lake’s page', () => {
    const adrift = { ...MOREY_CAM, waterBodyId: null };
    expect(fixPath(adrift, 'not_this_lake', at)).toBeNull();
    expect(fixPath(adrift, 'wrong_place', at)).toContain('/admin/corpus?');
  });
  it('the fixtures hold one flag of each', () => {
    expect(PLACE_FLAGS.flags.map((f) => f.reason)).toHaveLength(3);
  });
});

describe('finding one for an email', () => {
  const row = (name: string, waterBodyName: string | null, shows = 'picture') =>
    ({ ...staffCam({ name, _id: name as never }), waterBodyName, shows: { as: shows } }) as never;
  const cams: StaffCamRow[] = [
    row('Town beach', 'Lake Morey'),
    row('Boathouse', 'Lake Morey', 'hidden'),
    row('Pier', null),
  ];
  const found = (query: string) => camGroups(cams, query)[0]?.items.map((i) => i.label) ?? [];
  it('by every word typed, in its name or its lake’s, in order of name', () => {
    expect(found('')).toEqual(['Boathouse', 'Pier', 'Town beach']);
    expect(found(' MOREY  beach ')).toEqual(['Town beach']);
    expect(found('pier')).toEqual(['Pier']);
    expect(camGroups(cams, 'nowhere')).toEqual([]);
  });
  it('a hidden one says so, and one on no lake', () => {
    const [boathouse, pier] = camGroups(cams, '')[0]?.items ?? [];
    expect(boathouse).toMatchObject({ meta: 'hidden', sub: 'Lake Morey' });
    expect(pier).toMatchObject({ sub: 'On no lake' });
    expect(pier).not.toHaveProperty('meta');
  });
});
